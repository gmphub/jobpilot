import { useStore } from '../store/useStore';
import { firebaseAuth, firebaseDb } from './firebase';
import { isWorkspaceHydrated } from './firebaseSync';
import { isOwner } from './access';
import { agentQueue, type AgentPolicy, type AgentRow } from './agentQueue';
import { agentHash, destinationProblem, firstSeen, roleKey, vacancyIdentity, vacancyKey } from './vacancy';
import { availableJobs, rescoreJobs } from './scoring';
import { posting } from './posting';
import { findDuplicateApplication } from './applicationAssistant';
import { applicationTargetUrl } from './selectedSubmission';
import { scheduledJobsFromSnapshot } from './scheduledFeed';
import type { Job } from '../types';
import type { AgentMaterials } from './agentMaterials';

type Queue = ReturnType<typeof agentQueue>;
type State = ReturnType<typeof useStore.getState>;
type Outcome = Parameters<Queue['finish']>[2];
export interface AgentTask {
  key: string;
  token: string;
  url: string;
  title: string;
  company: string;
  answers: Record<string, string>;
  materials: AgentMaterials;
}

export function filterKey({ profile, settings }: State) {
  return agentHash(JSON.stringify([
    'jobpilot-autopilot-v1', profile.name, profile.email, profile.targetTitles, profile.excludeKeywords,
    profile.remoteOnly, settings.minScore, settings.searchTerms, settings.attachTailoredCv !== false,
    Object.entries(settings.enabledSources).sort()
  ]));
}

export function ready(uid: string) {
  return isOwner(uid) && firebaseAuth.currentUser?.uid === uid && useStore.persist.hasHydrated() &&
    isWorkspaceHydrated() && window.__jobPilotFirebaseStatus === 'synced' && navigator.onLine;
}

export function matches(state: State, jobs: Job[], started: number) {
  const { profile, settings, irrelevantFeedback } = state;
  return availableJobs(rescoreJobs(jobs.filter(j =>
    j.status === 'new' && !j.applicationUrl && !j.manualImportAt && !!j.firstSeenAt &&
    settings.enabledSources[j.source] !== false &&
    Date.parse(firstSeen(j)) > started && Date.parse(firstSeen(j)) <= Date.now()
  ), profile, { remoteOnly: profile.remoteOnly }), profile, irrelevantFeedback,
  { includeUnknownRemote: true, minScore: settings.minScore });
}

// A different employer URL or edited form evidence invalidates the current attempt.
function inputVersion(state: State, job: Job) {
  const { profile, settings, cvs } = state;
  return agentHash(JSON.stringify([
    job.id, job.title, job.company, job.url, job.applyUrl, job.description, job.location,
    job.salary, job.remoteScope, job.active, job.selectedCvId, profile, settings.standingAnswers,
    cvs.filter(cv => cv.active).map(cv => [cv.id,cv.updatedAt,cv.storageSha256,cv.profileConfirmed,cv.profile])
  ]));
}

export function preflight(job: Job, state: State) {
  const reason = destinationProblem(job);
  if (reason) return reason;
  const identity = vacancyIdentity(applicationTargetUrl(job));
  const known = posting(applicationTargetUrl(job));
  const history = state.jobs.filter(other => {
    const target = posting(other.applicationUrl || applicationTargetUrl(other));
    return !known || !target || known.site !== target.site || known.key === target.key;
  });
  if (findDuplicateApplication(job, history) || state.jobs.some(j => j.id !== job.id &&
    (j.applicationUrl || ['applied','interview','offer','rejected'].includes(j.status)) &&
    vacancyIdentity(j.applicationUrl || applicationTargetUrl(j)) === identity)) return 'Check for an existing application.';
  if (job.applicationDraftId || state.applicationDrafts['application:' + job.id] ||
    Object.values(state.applicationBatches).some(batch =>
      batch.manifest.items.some(i => i.jobId === job.id && i.eligible))) return 'A manual draft or batch owns this posting.';
  if (state.settings.standingAnswers?.locationEligibility === 'blocker') return 'A standing location rule blocks applications.';
}

async function catchUp(policy: AgentPolicy, assertActive: () => void) {
  const response = await fetch(import.meta.env.BASE_URL + 'automation/history.json', {
    cache: 'no-store', signal: AbortSignal.timeout(15000)
  });
  if (!response.ok) throw Error('Discovery history unavailable');
  const records = await response.json() as {first:string; job:NonNullable<Parameters<typeof scheduledJobsFromSnapshot>[0]['jobs']>[number]}[];
  assertActive();
  const state = useStore.getState();
  const known = new Set(state.jobs.map(roleKey));
  const jobs = records.flatMap(({ first, job }) => scheduledJobsFromSnapshot({ generatedAt: first, jobs: [job] }))
    .filter(j => !known.has(roleKey(j)) && !state.deletedJobIds.includes(j.id));
  const additions = matches(state, jobs, policy.started);
  if (additions.length) state.upsertJobs(additions);
}

export function createDesk(uid: string, scan: () => Promise<void>, queue = agentQueue(firebaseDb,uid)) {
  let policy: AgentPolicy | null = null;
  let rows: AgentRow[] = [];
  let stopped = false;
  let nextScan = 0;
  let active: { task: AgentTask; version: string; generation:string } | undefined;
  const seen = new Set<string>();
  let warning = '';
  const stop = queue.watch((current, list) => {
    if (policy?.generation !== current?.generation) { seen.clear(); nextScan = 0; }
    policy = current;
    rows = list;
  }, () => { stopped = true; warning = 'Queue access lost. Reload the runner.'; });

  function assertActive() {
    if (stopped || !ready(uid) || !policy?.enabled || policy.uid !== uid) throw Error('Runner is paused or offline.');
  }
  async function checkInputs(key: string, token: string) {
    assertActive();
    if (!active || active.task.key !== key || active.task.token !== token ||
        active.generation !== policy?.generation) throw Error('Inactive attempt.');
    const state = useStore.getState();
    const job = state.jobs.find(j => j.id === active!.task.materials.jobId);
    if (!job || !matches(state,[job],policy.started).length || preflight(job,state) ||
        await filterKey(state) !== policy.filterKey || await inputVersion(state,job) !== active.version) {
      throw Error('The job or workspace changed.');
    }
    assertActive();
    return active.task;
  }
  async function discover(current: AgentPolicy) {
    if (Date.now() >= nextScan) {
      nextScan = Date.now() + 30 * 60_000;
      warning = '';
      try { await catchUp(current,assertActive); }
      catch { warning = 'Catch-up unavailable. Retrying in 30 minutes.'; }
      // A regular app scan may already be in progress. useScan coalesces these.
      if (policy?.enabled && !stopped && firebaseAuth.currentUser?.uid === uid && !useStore.getState().settings.scanOnOpen) await scan();
      return;
    }
    const state = useStore.getState();
    for (const job of matches(state,state.jobs,current.started)) {
      const url = applicationTargetUrl(job);
      const key = await vacancyKey(url);
      if (seen.has(key) || rows.some(r => r.key === key)) continue;
      assertActive();
      await queue.enqueue({key,jobId:job.id,title:job.title,company:job.company,url,discovered:Date.parse(firstSeen(job))});
      seen.add(key);
    }
  }
  return {
    stop() { stopped = true; stop(); active = undefined; },
    status() { return warning; },
    async next(): Promise<AgentTask | null> {
      // Restore a confirmed receipt if the app crashed between queue commit and workspace sync.
      if (stopped || !ready(uid)) return null;
      const state = useStore.getState();
      for (const row of rows) {
        if (row.state !== 'confirmed' || row.uid !== uid) continue;
        const job = state.jobs.find(j => j.id === row.jobId && applicationTargetUrl(j) === row.url);
        if (job && job.status === 'new' && !job.applicationUrl &&
            (!job.userStateUpdatedAt || Date.parse(job.userStateUpdatedAt) < row.updated)) {
          state.markJobApplied(job.id, {applicationUrl:row.url, at:new Date(row.updated).toISOString()});
          return null;
        }
      }
      if (!policy?.enabled || policy.uid !== uid) { warning = ''; return null; }
      const current = policy;
      if (await filterKey(state) !== current.filterKey) {
        warning = 'Filters or applicant changed. Pause and authorize the new scope.';
        return null;
      }
      active = undefined;
      await discover(current);
      if (!ready(uid)) return null;
      for (const row of rows) {
        if (row.uid !== uid || row.started !== current.started ||
            !(row.state === 'queued' || (row.state === 'preparing' &&
              (row.leaseUntil < Date.now() || row.generation !== current.generation)))) continue;
        assertActive();
        const token = await queue.claim(row.key);
        if (!token) continue;
        try {
          const claimed = await queue.get(row.key);
          if (!claimed || claimed.uid !== uid || claimed.started !== current.started ||
              claimed.state !== 'preparing' || claimed.token !== token) throw Error('Stale claim.');
          const fresh = useStore.getState();
          const job = fresh.jobs.find(j => j.id === row.jobId);
          if (!job || applicationTargetUrl(job) !== row.url || job.title !== row.title || job.company !== row.company ||
              await vacancyKey(row.url) !== row.key || !matches(fresh,[job],current.started).length) {
            throw Error('Job changed, closed or no longer matches. Verify the posting.');
          }
          const reason = preflight(job,fresh);
          if (reason) throw Error(reason);
          const {agentMaterials} = await import('./agentMaterials');
          const materials = await agentMaterials(job,fresh.profile,fresh.cvs,fresh.settings);
          const task = {key:row.key,token,url:row.url,title:job.title,company:job.company,answers:claimed.answers,materials};
          active = {task,version:await inputVersion(fresh,job),generation:current.generation};
          return task;
        } catch (e) {
          await queue.finish(row.key,token,{state:'blocked',reason:e instanceof Error ? e.message.slice(0,240) : 'Preparation failed.'});
        }
      }
      return null;
    },
    async guard(key:string,token:string) {
      await checkInputs(key,token);
      await queue.check(key,token);
      assertActive();
    },
    async letter(key:string,token:string) {
      const task = await checkInputs(key,token);
      return (await import('./agentMaterials')).agentLetter(task.materials);
    },
    async reserve(key:string,token:string) {
      await checkInputs(key,token);
      await queue.reserve(key,token);
      // A revoked grant or lost session during the reservation means no click.
      // Keep that attempt locked even if this read fails.
      const current = await queue.policy();
      if (!current?.enabled || current.uid !== uid || current.generation !== active?.generation) {
        throw Error('Authorization changed.');
      }
      await checkInputs(key,token);
    },
    async finish(key:string,token:string,outcome:Outcome) {
      if (!active || active.task.key !== key || active.task.token !== token || firebaseAuth.currentUser?.uid !== uid) {
        throw Error('Application session changed.');
      }
      await queue.finish(key,token,outcome);
      active = undefined;
    }
  };
}

declare global {
  interface Window {
    jobPilotAgent?: ReturnType<typeof createDesk>;
    jobPilotRunner?: boolean;
  }
}
