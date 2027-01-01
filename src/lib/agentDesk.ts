import { useStore } from '../store/useStore';
import { firebaseAuth, firebaseDb } from './firebase';
import { isWorkspaceHydrated } from './firebaseSync';
import { isOwner } from './access';
import { receiptChannel, receiptMethod } from './applicationHistory';
import { agentQueue, claimable, type AgentPolicy, type AgentRow } from './agentQueue';
import { destinationProblem, firstSeen, roleKey, submittedVacancies, vacancyIdentity, vacancyKey } from './vacancy';
import { applicationBoardKey } from './posting';
import { applicationTargetUrl } from './selectedSubmission';
import {
  eligibilityHold, emailTarget, filterKey, heldBySearch, inputVersion, manualApplicationOwns, matches, missingDestination,
  postingIdentity, preflight, publishedJobs, queuedVacancy, recoverHistory, restricted, type HistoryRecord
} from './mailEligibility';
export { filterKey, heldBySearch, matches, preflight, queuedVacancy, recoverHistory } from './mailEligibility';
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
  email?: {id:string; title:string; company:string; url:string; description:string; location?:string};
}

export function ready(uid: string) {
  return isOwner(uid) && firebaseAuth.currentUser?.uid === uid && useStore.persist.hasHydrated() &&
    isWorkspaceHydrated() && window.__jobPilotFirebaseStatus === 'synced' && navigator.onLine;
}

// Only idle work can be put aside by preferences. In-flight submissions
// and uncertain receipts must always remain visible.
export function filteredQueueKeys(state: State, rows: AgentRow[]) {
  return new Set(rows.filter(row => ['queued','review','blocked'].includes(row.state) &&
    heldBySearch(state, row)).map(row => row.key));
}

function needsDestination(job: Job) {
  return !job.applyUrl && !emailTarget(job) && destinationProblem(job)?.startsWith(missingDestination);
}

function replacementDestination(job: Job, row: AgentRow) {
  if (job.id !== row.jobId || job.url !== row.url || job.title !== row.title || job.company !== row.company ||
      (postingIdentity(row.url) && !applicationBoardKey(row.url))) return;
  const url = applicationTargetUrl(job);
  if (applicationBoardKey(url) || vacancyIdentity(url) === vacancyIdentity(job.url) || destinationProblem(job)) return;
  return postingIdentity(url);
}

// A blocked board URL is a permanent audit row. Only a separate, verified
// employer destination for that exact opening can supersede its prompt.
function replacementPosting(job: Job, row: AgentRow) {
  if (row.state === 'blocked' && row.reason.startsWith(missingDestination)) return replacementDestination(job,row);
}

// A compact workspace may lack both description and the old target. Resolve
// only the original ID, never a title match or a cross-device alias.
function retirement(state: State, row: AgentRow, exclusions: Set<string>): Outcome | undefined {
  const job = state.jobs.find(j => j.id === row.jobId);
  if (!job || state.deletedJobIds.includes(row.jobId) || job.title !== row.title || job.company !== row.company ||
      (row.url !== job.url && row.url !== applicationTargetUrl(job)) || job.applicationUrl) return;
  if (job.status === 'dismissed') return {state:'excluded',reason:'This listing was dismissed.'};
  if (job.status !== 'new') return;
  if (restricted(job, exclusions)) {
    return {state:'excluded',reason:'The public listing explicitly limits eligibility to another country.'};
  }
  if (job.active !== false && !job.manualImportAt && !manualApplicationOwns(job,state) && replacementDestination(job,row)) {
    return {state:'blocked',reason:missingDestination + '. The original listing has a separate employer destination.'};
  }
}

export function resolvedAlerts(jobs: Job[], rows: AgentRow[]) {
  const submitted = submittedVacancies(jobs);
  const byId = new Map(jobs.map(j => [j.id,j]));
  const resolved = new Map<string, 'applied' | 'dismissed' | 'superseded'>();
  for (const row of rows) {
    if (!['blocked','review','queued','preparing'].includes(row.state)) continue;
    const job = byId.get(row.jobId);
    if (!job || job.title !== row.title || job.company !== row.company) continue;
    // The owner may have completed this exact application outside the runner.
    // Hide its stale prompt without changing the queue or creating a receipt.
    if ((row.state === 'blocked' || row.state === 'review') && job.applicationUrl &&
        ['applied','interview','offer','rejected'].includes(job.status) &&
        (row.url === job.url || row.url === job.applicationUrl)) {
      resolved.set(row.key, 'applied');
      continue;
    }
    const employer = replacementPosting(job, row);
    if (employer && submitted.has(employer.key)) {
      resolved.set(row.key, 'applied');
      continue;
    }
    // A link by itself is not a receipt. Keep the prompt until the exact
    // ATS queue row is visible in this owner's activation, even on a cold sync.
    if (employer && job.status === 'new' && job.active !== false && !job.manualImportAt && !job.applicationDraftId &&
        rows.some(next => next.key !== row.key && next.uid === row.uid && next.started === row.started &&
          next.title === row.title && next.company === row.company && postingIdentity(next.url)?.key === employer.key)) {
      resolved.set(row.key, 'superseded');
      continue;
    }
    if (job.status === 'dismissed' && !job.applicationUrl &&
        (job.url === row.url || applicationTargetUrl(job) === row.url)) {
      resolved.set(row.key, 'dismissed');
    }
  }
  return resolved;
}

// Scheduler counts use only the keys. Never infer a submission from this set.
export function coveredAlerts(jobs: Job[], rows: AgentRow[]) {
  return new Set(resolvedAlerts(jobs,rows).keys());
}

// A separate manual batch can also reserve a posting as "excluded". Only
// explicit final outcomes from the form runner describe an ineligible role.
const postingExclusions = new Set([
  'The vacancy has closed.',
  'Posting no longer available.',
  'The employer excludes applicants in Italy or requires on-site attendance.',
  'The required residence choices exclude Italy.'
]);

function reconcileExclusion(state: State, rows: AgentRow[], policy: AgentPolicy) {
  for (const row of rows) {
    if (row.state !== 'excluded' || row.uid !== policy.uid || row.started !== policy.started ||
        !postingExclusions.has(row.reason) || !(row.discovered > policy.started && row.updated >= row.discovered)) continue;
    const job = state.jobs.find(j => j.id === row.jobId);
    if (!job || job.status !== 'new' || job.applicationUrl || job.manualImportAt || job.applicationDraftId ||
        job.company !== row.company || job.title !== row.title || applicationTargetUrl(job) !== row.url ||
        !(Date.parse(firstSeen(job)) <= row.discovered) ||
        (job.userStateUpdatedAt && !(Date.parse(job.userStateUpdatedAt) < row.updated))) continue;
    if (rows.some(other => other.jobId === row.jobId &&
      ['reserved','uncertain','confirmed'].includes(other.state))) continue;
    // Do not create relevance feedback: the next requisition with this title
    // and employer may be eligible. The queue retains the exact outcome.
    state.updateJob(job.id, {
      status: 'dismissed',
      timeline: [...job.timeline, {id: row.key + '-excluded', date: new Date(row.updated).toISOString(),
        label: 'Excluded · ' + row.reason}]
    });
    return true;
  }
  return false;
}

async function catchUp(policy: AgentPolicy, assertActive: () => void, exclusions: Set<string>) {
  const response = await fetch((import.meta.env?.BASE_URL ?? '/') + 'automation/history.json', {
    cache: 'no-store', signal: AbortSignal.timeout(15000)
  });
  if (!response.ok) throw Error('Discovery history unavailable');
  const records = await response.json() as HistoryRecord[];
  assertActive();
  const state = useStore.getState();
  const jobs = publishedJobs(records, exclusions);
  const additions = recoverHistory(state, jobs, policy.started);
  if (additions.length) state.upsertJobs(additions);
  return jobs;
}

export function createDesk(uid: string, scan: () => Promise<void>, queue = agentQueue(firebaseDb,uid)) {
  let policy: AgentPolicy | null = null;
  let rows: AgentRow[] = [];
  let stopped = false;
  let nextScan = 0;
  let pendingHistory = false;
  let nextHistory = 0;
  const exclusions = new Set<string>();
  const waitingSince = new Map<string,number>();
  let publishedWithoutLink = new Set<string>();
  let active: { task: AgentTask; version: string; generation:string } | undefined;
  const seen = new Set<string>();
  let warning = '';
  const stop = queue.watch((current, list) => {
    if (policy?.generation !== current?.generation) { seen.clear(); waitingSince.clear(); publishedWithoutLink.clear(); nextScan = 0; }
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
    if (!job || restricted(job, exclusions) || !matches(state,[job],policy.started).length || preflight(job,state) ||
        await filterKey(state) !== policy.filterKey || await inputVersion(state,job) !== active.version ||
        await eligibilityHold(job,active.task.answers) || useStore.getState() !== state) {
      throw Error('The job or workspace changed.');
    }
    assertActive();
    return active.task;
  }
  async function discover(current: AgentPolicy) {
    if (Date.now() >= nextScan) {
      nextScan = Date.now() + 30 * 60_000;
      warning = '';
      pendingHistory = true;
      // A live scan marks unseen source IDs inactive. Finish it before adding
      // roles seen only during sleep. The normal app schedules its own scans.
      if (!useStore.getState().settings.scanOnOpen) await scan();
    }
    // A compact board listing can arrive between history polls. Check the
    // publication once immediately, without delaying unrelated tasks on repeats.
    const now = Date.now();
    const snapshot = useStore.getState();
    for (const job of snapshot.jobs) {
      if (job.status !== 'new' || job.active === false || job.manualImportAt || job.applicationUrl ||
          Date.parse(firstSeen(job)) <= current.started || waitingSince.has(job.id) || !needsDestination(job) ||
          publishedWithoutLink.has(roleKey(job)) || manualApplicationOwns(job, snapshot) || restricted(job, exclusions)) continue;
      waitingSince.set(job.id, now);
      pendingHistory = true;
    }
    // Pick up new publications between full source scans.
    if (pendingHistory || Date.now() >= nextHistory) {
      // A successful scan sets Firebase to 'saving'. Defer history until the
      // next synced poll instead of losing catch-up for this whole interval.
      if (!ready(uid) || policy?.generation !== current.generation) return;
      try {
        const published = await catchUp(current,assertActive,exclusions);
        if (policy?.generation !== current.generation) return;
        publishedWithoutLink = new Set(published.filter(needsDestination).map(roleKey));
        warning = '';
      }
      catch {
        if (!ready(uid)) return;
        warning = 'Catch-up unavailable. Retrying in 5 minutes.';
      }
      nextHistory = Date.now() + 5 * 60_000;
      pendingHistory = false;
      return;
    }
    const state = useStore.getState();
    for (const job of matches(state,state.jobs,current.started)) {
      // A stale Pages edge can lag the feed. Give it one regular refresh
      // before falling back to destination review. Never send to a raw alert.
      if (manualApplicationOwns(job, state) || restricted(job, exclusions)) continue;
      if (needsDestination(job) && !publishedWithoutLink.has(roleKey(job)) &&
          now - (waitingSince.get(job.id) ?? now) < 5 * 60_000) continue;
      const url = applicationTargetUrl(job);
      const key = await vacancyKey(url);
      const preview = rows.find(row => row.key === key);
      const boardKey = preview?.state === 'blocked' ? await vacancyKey(job.url) : '';
      if (preview?.state === 'blocked' && preview.reason === 'The posting needs a full description.' &&
          preview.uid === uid && preview.started === current.started && preview.generation === current.generation &&
          preview.jobId === job.id && preview.company === job.company && preview.title === job.title &&
          preview.url === url && url === job.applyUrl && job.source === 'UX Jobs' &&
          Date.parse(job.capturedDescriptionAt ?? '') > preview.updated && job.description?.trim() &&
          !/^Metadata-only listing/i.test(job.description) && !preview.questions.length &&
          !Object.keys(preview.answers).length && !preflight(job,state) &&
          !rows.some(r => r.key !== key && (vacancyIdentity(r.url) === vacancyIdentity(url) ||
            (r.jobId === job.id && (r.uid !== uid || r.started !== current.started ||
              r.key !== boardKey || !replacementPosting(job,r)))))) {
        assertActive();
        await queue.answer(key,{},preview).catch(() => undefined);
        continue;
      }
      // A portal alias may have an older queue key. Check both identities
      // before considering another source ID for an existing reservation.
      const identity = vacancyIdentity(url);
      if (seen.has(key) || rows.some(r => r.key === key || (identity && vacancyIdentity(r.url) === identity))) continue;
      // Retire the board lease first. Only that exact missing-link audit row
      // can be followed by a distinct employer row, never another kind of block.
      const prior = rows.filter(r => r.jobId === job.id);
      if (prior.length && (prior.length !== 1 || prior[0].uid !== uid || prior[0].started !== current.started ||
          !replacementPosting(job,prior[0]) || await vacancyKey(job.url) !== prior[0].key)) continue;
      assertActive();
      await queue.enqueue({key,jobId:job.id,title:job.title,company:job.company,url,discovered:Date.parse(firstSeen(job))});
      seen.add(key);
    }
  }
  async function next(validUntil?: number, formsOnly = false): Promise<AgentTask | null> {
    // Restore a confirmed receipt if the app crashed between queue commit and workspace sync.
    if (stopped || !ready(uid)) return null;
    const state = useStore.getState();
    for (const row of rows) {
      const channel = receiptChannel(row, rows);
      if (!channel || row.uid !== uid) continue;
      const job = queuedVacancy(state,row);
      if (channel === 'email-provider' && job?.url !== row.url) continue;
      // Reused board IDs and URLs are not enough to transfer a receipt.
      // Match the exact labels checked by History and the cloud sender.
      if (job && job.title === row.title && job.company === row.company && job.status === 'new' && !job.applicationUrl &&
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
    if (stopped || !ready(uid) || !policy?.enabled || policy.generation !== current.generation) return null;
    active = undefined;
    if (reconcileExclusion(useStore.getState(), rows, current)) return null;
    await discover(current);
    if (!ready(uid)) return null;
    for (const row of rows) {
      if (row.uid !== uid || row.started !== current.started ||
          !claimable(row,current.generation,validUntil)) continue;
      // A temporary search restriction must not consume this role's one queue
      // record. The current state is checked again after claim and before submit.
      const snapshot = useStore.getState();
      const retiring = retirement(snapshot,row,exclusions);
      if (!retiring && heldBySearch(snapshot, row)) continue;
      if (!retiring && formsOnly) {
        // A queue listener can beat the workspace or description update. A
        // missing board description is not proof this task is a web form.
        const candidate = queuedVacancy(snapshot, row);
        if (!candidate || candidate.status === 'dismissed' || restricted(candidate,exclusions) || emailTarget(candidate) ||
            (!candidate.description?.trim() && needsDestination(candidate))) continue;
      }
      if (await vacancyKey(row.url) !== row.key || policy?.generation !== current.generation) continue;
      assertActive();
      const token = await queue.claim(row.key,undefined,validUntil);
      if (!token) continue;
      const claimed = await queue.get(row.key);
      const fresh = useStore.getState();
      if (!claimed || claimed.uid !== uid || claimed.started !== current.started || claimed.key !== row.key ||
          claimed.jobId !== row.jobId || claimed.title !== row.title || claimed.company !== row.company ||
          claimed.url !== row.url || claimed.generation !== current.generation ||
          claimed.state !== 'preparing' || claimed.token !== token ||
          await filterKey(fresh) !== current.filterKey || useStore.getState() !== fresh ||
          policy?.generation !== current.generation || !(claimed.leaseUntil > Date.now())) continue;
      assertActive();
      const outcome = retirement(fresh,claimed,exclusions);
      if (outcome) {
        await queue.finish(row.key,token,outcome);
        continue;
      }
      // If the evidence disappeared while claiming, let this lease expire.
      // Never change a retirement into a submission or a different block.
      if (retiring || heldBySearch(fresh,claimed)) continue;
      try {
        const job = queuedVacancy(fresh,claimed);
        if (job && (restricted(job, exclusions) || job.status === 'dismissed')) continue;
        if (!job || applicationTargetUrl(job) !== row.url || job.title !== row.title || job.company !== row.company ||
            !matches(fresh,[job],current.started).length) {
          throw Error('Job changed, closed or no longer matches. Verify the posting.');
        }
        // Recheck the channel after the asynchronous claim. A concurrent
        // description update must not turn a forms-only lease into a send.
        if (formsOnly && emailTarget(job)) continue;
        const reason = preflight(job,fresh);
        if (reason) throw Error(reason);
        const hold = await eligibilityHold(job,claimed.answers);
        if (hold) {
          await queue.finish(row.key,token,hold);
          continue;
        }
        const {agentMaterials} = await import('./agentMaterials');
        const materials = await agentMaterials(job,fresh.profile,fresh.cvs,fresh.settings);
        const email = emailTarget(job);
        const task = {key:row.key,token,url:row.url,title:job.title,company:job.company,answers:claimed.answers,
          materials,...(email ? {email} : {})};
        active = {task,version:await inputVersion(fresh,job),generation:current.generation};
        return task;
      } catch (e) {
        await queue.finish(row.key,token,{state:'blocked',reason:e instanceof Error ? e.message.slice(0,240) : 'Preparation failed.'});
      }
    }
    return null;
  }
  return {
    stop() { stopped = true; stop(); active = undefined; },
    status() { return warning; },
    next: () => next(),
    nextDeferred: () => next(0),
    nextForms: (validUntil?: number) => next(validUntil, true),
    nextUntil: (validUntil: number) => next(validUntil ?? 0),
    async guard(key:string,token:string) {
      await checkInputs(key,token);
      await queue.check(key,token);
      assertActive();
    },
    async letter(key:string,token:string,indices?:number[]) {
      const task = await checkInputs(key,token);
      return (await import('./agentMaterials')).agentLetter(task.materials,indices);
    },
    async reserve(key:string,token:string) {
      const task = await checkInputs(key,token);
      await queue.reserve(key,token,task.email ? 'email' : 'form');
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
      const expected = active.task.email ? 'email-provider' : 'employer';
      const mismatch = outcome.state === 'confirmed' && receiptMethod(outcome.reason) !== expected;
      await queue.finish(key,token,mismatch ? {
        state:'uncertain', reason:'The receipt does not match the submission method. Verify this attempt before retrying.'
      } : outcome);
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
