import { canEnrichDestination, manualApplicationOwns, useStore } from '../store/useStore';
import { firebaseAuth, firebaseDb } from './firebase';
import { isWorkspaceHydrated } from './firebaseSync';
import { isOwner } from './access';
import { agentQueue, claimable, type AgentPolicy, type AgentRow } from './agentQueue';
import { agentHash, dismissalKeys, wasDismissed, destinationProblem, earlier, firstSeen, isSubmitted, roleKey, submittedVacancies, vacancyIdentity, vacancyKey } from './vacancy';
import { availableJobs, isSearchMatch, rescoreJobs } from './scoring';
import { jobSearchPreferences } from './jobSearch';
import { applicationBoardKey, applicationPortalKey, posting } from './posting';
import { findDuplicateApplication } from './applicationAssistant';
import { byEmailOnly } from './emailApplication';
import { normalize } from './text';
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
  email?: {id:string; title:string; company:string; url:string; description:string};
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
  // matches() is also called with a single job. Compare against the entire
  // workspace, including applications confirmed manually before discovery.
  const submitted = submittedVacancies(state.jobs);
  const dismissed = dismissalKeys(state.jobs);
  return availableJobs(rescoreJobs(jobs.filter(j =>
    j.status === 'new' && !j.applicationUrl && !j.manualImportAt && !!j.firstSeenAt && !wasDismissed(j,dismissed) && !isSubmitted(j,submitted) &&
    settings.enabledSources[j.source] !== false &&
    Date.parse(firstSeen(j)) > started && Date.parse(firstSeen(j)) <= Date.now()
  ), profile, { remoteOnly: profile.remoteOnly }), profile, irrelevantFeedback,
  { includeUnknownRemote: settings.includeUnknownRemote, minScore: settings.minScore });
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

// Recognize exact portal requisitions for duplicate checks only. Destination
// permission is still decided separately by destinationProblem.
function postingIdentity(url: string) {
  const known = posting(url);
  if (known) return known;
  const key = applicationPortalKey(url);
  if (key) return {site:key.split('/')[0], key};
}

// Only an explicit email application can replace a missing employer form.
// Never override an unsafe destination, a known form or a deferred employer.
function emailTarget(job: Job) {
  if (job.applyUrl || job.applicationUrl || !job.description || applicationTargetUrl(job) !== job.url ||
      !destinationProblem(job)?.startsWith(missingDestination) || !byEmailOnly(job.description)) return;
  const {id,title,company,url,description} = job;
  return {id,title,company,url,description};
}

export function preflight(job: Job, state: State) {
  const reason = destinationProblem(job);
  const email = emailTarget(job);
  if (reason && !email) return reason;
  if (email && state.jobs.some(other => other.id !== job.id &&
    normalize(job.company) === normalize(other.company) && normalize(job.title) === normalize(other.title) &&
    (other.applicationUrl || ['applied','interview','offer','rejected'].includes(other.status) ||
     manualApplicationOwns(other, state)))) return 'Check for an existing application.';
  const identity = vacancyIdentity(applicationTargetUrl(job));
  const known = postingIdentity(applicationTargetUrl(job));
  const history = state.jobs.filter(other => {
    const target = postingIdentity(other.applicationUrl || applicationTargetUrl(other));
    return !known || !target || known.site !== target.site || known.key === target.key;
  });
  if (findDuplicateApplication(job, history) || state.jobs.some(j => j.id !== job.id &&
    (j.applicationUrl || ['applied','interview','offer','rejected'].includes(j.status)) &&
    vacancyIdentity(j.applicationUrl || applicationTargetUrl(j)) === identity)) return 'Check for an existing application.';
  if (manualApplicationOwns(job, state) || (known && state.jobs.some(other => other.id !== job.id &&
    manualApplicationOwns(other, state) && postingIdentity(applicationTargetUrl(other))?.key === known.key)))
    return 'A manual draft or batch owns this posting.';
  if (state.settings.standingAnswers?.locationEligibility === 'blocker') return 'A standing location rule blocks applications.';
}

// A job ID can differ across devices or predate stable workspace IDs. Only
// recover an orphaned reference when the exact posting is unambiguous.
export function queuedVacancy(state: State, row: Pick<AgentRow,'jobId'|'title'|'company'|'url'>) {
  if (state.deletedJobIds.includes(row.jobId)) return;
  const original = state.jobs.find(j => j.id === row.jobId);
  if (original) return applicationTargetUrl(original) === row.url ? original : undefined;
  const candidates = state.jobs.filter(j => j.title === row.title && j.company === row.company &&
    applicationTargetUrl(j) === row.url);
  return candidates.length === 1 ? candidates[0] : undefined;
}

// Keep the single queue row intact. A later preference edit can make it
// actionable again without re-enqueueing it or acquiring a second lease.
export function heldBySearch(state: State, row: AgentRow) {
  const job = queuedVacancy(state, row);
  return !!job && ((state.settings.includeUnknownRemote === false && job.remoteScope === 'unknown') ||
    (!!state.profile.jobSearch && !isSearchMatch(job, jobSearchPreferences(state.profile))));
}

// Only idle work can be put aside by preferences. In-flight submissions
// and uncertain receipts must always remain visible.
export function filteredQueueKeys(state: State, rows: AgentRow[]) {
  return new Set(rows.filter(row => ['queued','review','blocked'].includes(row.state) &&
    heldBySearch(state, row)).map(row => row.key));
}

export function recoverHistory(state: State, history: Job[], started: number) {
  const known = new Map(state.jobs.map(j => [roleKey(j), j]));
  const ids = new Set(state.jobs.map(j => j.id));
  const deleted = new Set(state.deletedJobIds);
  const additions: Job[] = [];
  const restored: Job[] = [];
  for (const job of history) {
    if (deleted.has(job.id)) continue;
    const existing = known.get(roleKey(job));
    if (!existing) {
      // A reused board ID is not proof of the same vacancy.
      if (!ids.has(job.id)) additions.push(job);
      continue;
    }
    if (!existing.firstSeenAt || existing.status !== 'new' || existing.active === false ||
      existing.manualImportAt || existing.applicationUrl || deleted.has(existing.id)) continue;
    // The compact Firebase projection omits descriptions. Recover the missing
    // text and upgrade a missing destination without changing owner data.
    const firstSeenAt = earlier(existing, job);
    const upgrade = canEnrichDestination(existing, job, state);
    const refreshSource = upgrade && !existing.capturedDescriptionAt;
    const needsText = (!existing.description?.trim() || refreshSource) && !!job.description?.trim();
    const restoreType = !existing.employmentType && job.employmentType && existing.url === job.url &&
      existing.title === job.title && existing.company === job.company;
    if (needsText || upgrade || restoreType || existing.firstSeenAt !== firstSeenAt) {
      restored.push({
        ...existing, firstSeenAt,
        ...(restoreType ? { employmentType: job.employmentType } : {}),
        ...(upgrade ? { applyUrl: job.applyUrl } : {}),
        ...(refreshSource ? {
          location: job.location, remoteScope: job.remoteScope, remoteEvidence: job.remoteEvidence
        } : {}),
        ...(needsText ? {
          description: job.description, remoteEvidence: refreshSource ? job.remoteEvidence : existing.remoteEvidence || job.remoteEvidence,
          tags: existing.tags?.length ? existing.tags : job.tags
        } : {})
      });
    }
  }
  return [...restored, ...matches(state, additions, started)];
}

const missingDestination = 'Verify and save the exact employer link';

function needsDestination(job: Job) {
  return !job.applyUrl && !emailTarget(job) && destinationProblem(job)?.startsWith(missingDestination);
}

// A blocked board URL is a permanent audit row. Only a separate, verified
// employer destination for that exact opening can supersede its prompt.
function replacementPosting(job: Job, row: AgentRow) {
  if (row.state !== 'blocked' || !row.reason.startsWith(missingDestination) ||
      job.url !== row.url || job.title !== row.title || job.company !== row.company) return;
  const url = applicationTargetUrl(job);
  if (applicationBoardKey(url) || vacancyIdentity(url) === vacancyIdentity(job.url) || destinationProblem(job)) return;
  return postingIdentity(url);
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

// An explicit restriction on one posting must never hide a different job
// with the same title or mutate the owner's existing workspace record.
function openingKey(job: Partial<Job>, id = job.id) {
  return JSON.stringify([id?.replace(/^scheduled:/, ''),job.title,job.company,job.url]);
}

function restricted(job: Job, exclusions: Set<string>) {
  return exclusions.size > 0 && (exclusions.has(openingKey(job)) ||
    (!!job.latestSourceId && exclusions.has(openingKey(job, job.latestSourceId))));
}

async function catchUp(policy: AgentPolicy, assertActive: () => void, exclusions: Set<string>) {
  const response = await fetch((import.meta.env?.BASE_URL ?? '/') + 'automation/history.json', {
    cache: 'no-store', signal: AbortSignal.timeout(15000)
  });
  if (!response.ok) throw Error('Discovery history unavailable');
  const records = await response.json() as {first:string; restricted?:boolean; job:NonNullable<Parameters<typeof scheduledJobsFromSnapshot>[0]['jobs']>[number]}[];
  assertActive();
  const state = useStore.getState();
  for (const record of records) {
    const { job } = record;
    if (record.restricted && job.active === false && job.remoteScope === 'country' &&
        job.id && job.title && job.company && job.url) exclusions.add(openingKey(job));
  }
  const jobs = records.flatMap(({ first, job, restricted }) => restricted ? [] :
    scheduledJobsFromSnapshot({ generatedAt: first, jobs: [job] })).filter(job => !restricted(job, exclusions));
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
      // A portal alias may have an older queue key. Check both identities
      // before considering another source ID for an existing reservation.
      const identity = vacancyIdentity(url);
      if (seen.has(key) || rows.some(r => r.key === key || (identity && vacancyIdentity(r.url) === identity) ||
        (r.jobId === job.id && ['preparing','reserved','uncertain','confirmed','review','excluded'].includes(r.state)))) continue;
      assertActive();
      await queue.enqueue({key,jobId:job.id,title:job.title,company:job.company,url,discovered:Date.parse(firstSeen(job))});
      seen.add(key);
    }
  }
  async function next(validUntil?: number): Promise<AgentTask | null> {
    // Restore a confirmed receipt if the app crashed between queue commit and workspace sync.
    if (stopped || !ready(uid)) return null;
    const state = useStore.getState();
    for (const row of rows) {
      if (row.state !== 'confirmed' || row.uid !== uid) continue;
      const job = queuedVacancy(state,row);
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
      if (heldBySearch(useStore.getState(), row)) continue;
      assertActive();
      const token = await queue.claim(row.key,undefined,validUntil);
      if (!token) continue;
      try {
        const claimed = await queue.get(row.key);
        if (!claimed || claimed.uid !== uid || claimed.started !== current.started ||
            claimed.state !== 'preparing' || claimed.token !== token) throw Error('Stale claim.');
        const fresh = useStore.getState();
        const job = queuedVacancy(fresh,claimed);
        if (!job || applicationTargetUrl(job) !== row.url || job.title !== row.title || job.company !== row.company ||
            await vacancyKey(row.url) !== row.key || !matches(fresh,[job],current.started).length) {
          throw Error('Job changed, closed or no longer matches. Verify the posting.');
        }
        if (restricted(job, exclusions)) {
          // This is a public eligibility update, not a submission or an
          // owner dismissal. Retire only the exact pending queue entry.
          await queue.finish(row.key, token, {state:'excluded',reason:'The public listing explicitly limits eligibility to another country.'});
          continue;
        }
        const reason = preflight(job,fresh);
        if (reason) throw Error(reason);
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
