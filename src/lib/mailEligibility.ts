// Shared by the authenticated desktop desk and the browser-free cloud sender.
// This module must not hydrate a browser store or initialize Firebase.
import type { AppState as State, Job } from '../types';
import type { AgentRow } from './agentQueue';
import { agentHash, dismissalKeys, wasDismissed, destinationProblem, earlier, firstSeen, isSubmitted, roleKey, sourceListingKey, submittedVacancies, vacancyIdentity } from './vacancy';
import { availableJobs, currentLocationBlock, isSearchMatch, italyRemoteEligibility, rescoreJobs } from './scoring';
import { jobSearchPreferences } from './jobSearch';
import { applicationPortalKey, posting } from './posting';
import { findDuplicateApplication } from './applicationAssistant';
import { byEmailOnly } from './emailApplication';
import { normalize } from './text';
import { applicationTargetUrl } from './selectedSubmission';
import { publicBoardPage } from './verifiedEmployerLinks';
import { scheduledJobsFromSnapshot } from './scheduledFeed';

// A role can still be marked new after the owner has started a manual submission.
export function manualApplicationOwns(job: Job, state: State): boolean {
  return !!job.applicationDraftId || !!state.applicationDrafts['application:' + job.id] ||
    Object.values(state.applicationBatches).some(batch =>
      batch.manifest.items.some(i => i.jobId === job.id && i.eligible));
}

/** The live scan and scheduled catch-up must agree on which links may be upgraded. */
export function canEnrichDestination(previous: Job, incoming: Job, state: State): boolean {
  return !!incoming.applyUrl && incoming.active !== false && previous.applyUrl === undefined && previous.status === 'new' &&
    !previous.manualImportAt && !previous.applicationUrl && previous.url === incoming.url &&
    applicationTargetUrl(previous) === previous.url &&
    previous.title === incoming.title && previous.company === incoming.company && !manualApplicationOwns(previous, state);
}

export function filterKey({ profile, settings }: Pick<State, 'profile' | 'settings'>) {
  return agentHash(JSON.stringify([
    'jobpilot-autopilot-v1', profile.name, profile.email, profile.targetTitles, profile.excludeKeywords,
    profile.remoteOnly, settings.minScore, settings.searchTerms, settings.attachTailoredCv !== false,
    Object.entries(settings.enabledSources).sort()
  ]));
}

export function matches(state: State, jobs: Job[], started: number) {
  const { profile, settings, irrelevantFeedback } = state;
  // matches() is also called with a single job. Compare against the entire
  // workspace, including applications confirmed manually before discovery.
  const submitted = submittedVacancies(state.jobs);
  const dismissed = dismissalKeys(state.jobs);
  // An older direct import and an outgoing link may have different URLs.
  // Choose one owner across the workspace, including single-job rechecks.
  const owners = new Map<string, Job | null>();
  for (const candidate of state.jobs) {
    const key = sourceListingKey(candidate);
    if (!key || owners.get(key) === null) continue;
    if (candidate.status !== 'new' || candidate.applicationUrl || candidate.manualImportAt ||
        manualApplicationOwns(candidate, state) || !(Date.parse(firstSeen(candidate)) > started)) {
      owners.set(key, null);
      continue;
    }
    const current = owners.get(key);
    if (candidate.active !== false && (!current ||
        Number(!!candidate.applyUrl) > Number(!!current.applyUrl) ||
        (!!candidate.applyUrl === !!current.applyUrl && candidate.id < current.id))) owners.set(key, candidate);
  }
  function ownsListing(job: Job) {
    const key = sourceListingKey(job);
    return !key || !owners.has(key) || owners.get(key)?.id === job.id;
  }
  return availableJobs(rescoreJobs(jobs.filter(j =>
    ownsListing(j) && j.status === 'new' && !j.applicationUrl && !j.manualImportAt && !!j.firstSeenAt && !wasDismissed(j,dismissed) && !isSubmitted(j,submitted) &&
    settings.enabledSources[j.source] !== false &&
    Date.parse(firstSeen(j)) > started && Date.parse(firstSeen(j)) <= Date.now()
  ), profile, { remoteOnly: profile.remoteOnly }), profile, irrelevantFeedback,
  { includeUnknownRemote: settings.includeUnknownRemote, minScore: settings.minScore });
}

// A different employer URL or edited form evidence invalidates the current attempt.
export function inputVersion(state: State, job: Job) {
  const { profile, settings, cvs } = state;
  return agentHash(JSON.stringify([
    job.id, job.title, job.company, job.url, job.applyUrl, job.description, job.location,
    job.salary, job.remoteScope, job.remoteEvidence, job.locationBlock, job.active, job.selectedCvId, profile, settings.standingAnswers,
    job.coverLetter, job.coverLetterTone, job.letterSavedFor, job.tags,
    cvs.filter(cv => cv.active).map(cv => [cv.id,cv.updatedAt,cv.storageSha256,cv.profileConfirmed,cv.profile])
  ]));
}

// Including uncertain geography in the feed never authorizes sharing a CV.
// Only the owner can verify a specific unresolved posting. Keep this decision
// separate from work authorization and from any employer's form answers.
const eligibilityPrefix = 'eligibility:italy:';
const verified = 'Yes, I verified this';
const skip = 'No, skip this vacancy';
export async function eligibilityHold(job: Job, answers: Record<string,string> = {}) {
  const {eligible, reason} = italyRemoteEligibility(job);
  if (currentLocationBlock(job) || (!eligible && reason !== 'unknown: remote geography not stated')) {
    return {state:'excluded' as const, reason:'This posting does not meet the remote work requirements for Italy.'};
  }
  if (Object.entries(answers).some(([id,value]) => id.startsWith(eligibilityPrefix) && value === skip)) {
    return {state:'excluded' as const, reason:'You chose to skip this vacancy during the Italy eligibility review.'};
  }
  const direct = job.source==='Employer careers';
  const conflict = direct && /\b(?:poland|belgium)\b/i.test(job.location) &&
    /\b(?:europe|european)\b/i.test(job.description);
  const shipped = direct && /\bshipped\b/i.test(job.description) &&
    /\b(?:pc|console)\b/i.test(job.description) && /\bunreal engine\b/i.test(job.description);
  if (eligible && reason !== 'ok: remote signal' && !conflict && !shipped) return;
  const id = eligibilityPrefix + await agentHash(JSON.stringify([
    job.id, job.company, job.title, job.url, applicationTargetUrl(job),
    job.location, job.remoteScope, job.remoteEvidence, job.description
  ]));
  const approve = conflict ? 'Yes, apply from Italy' : verified;
  if (Object.hasOwn(answers,id) && answers[id] === approve) return;
  if (conflict || shipped) {
    const label = conflict
      ? 'The employer lists '+job.location+' but also mentions Europe. Apply from Italy with your actual location?'
      : 'Have you verified the required game UI experience, shipped PC or console title, portfolio and Unreal Engine skills?';
    return {state:'review' as const,reason:'Confirm the employer requirements before sharing your information.',
      questions:[{id,label,options:[approve,skip]}]};
  }
  return {
    state:'review' as const,
    reason:'Check the current employer posting for permission to work remotely from Italy. Leave unanswered if uncertain.',
    questions:[{id, label:'Have you verified that this employer accepts applicants working remotely from Italy?',
      options:[verified,skip]}]
  };
}

// Recognize exact portal requisitions for duplicate checks only. Destination
// permission is still decided separately by destinationProblem.
export function postingIdentity(url: string) {
  const known = posting(url);
  if (known) return known;
  const key = applicationPortalKey(url);
  if (key) return {site:key.split('/')[0], key};
}

// Only an explicit email application can replace a missing employer form.
// Never override an unsafe destination, a known form or a deferred employer.
export function emailTarget(job: Job) {
  if (job.applyUrl || job.applicationUrl || !job.description || !/@|e-?mail/i.test(job.description) ||
      !byEmailOnly(job.description) || applicationTargetUrl(job) !== job.url ||
      !destinationProblem(job)?.startsWith(missingDestination)) return;
  const {id,title,company,url,description} = job;
  return {id,title,company,url,description,...(job.source==='Employer careers' ? {location:job.location} : {})};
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

export function recoverHistory(state: State, history: Job[], started: number, includeNew?: (job: Job) => boolean) {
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
      if (!ids.has(job.id) && (!includeNew || includeNew(job))) additions.push(job);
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
    // A repeat alert may change only the badge. Replace just that signal on
    // the same posting. Leave owner edits and unrelated tags untouched.
    const badge = 'LinkedIn Easy Apply';
    const oldTags = existing.tags ?? [];
    const refreshBadge = job.source === 'LinkedIn alert' && existing.source === job.source &&
      openingKey(existing) === openingKey(job) && publicBoardPage(job) === job.url &&
      publicBoardPage(existing) === existing.url && Array.isArray(job.tags) &&
      oldTags.includes(badge) !== job.tags.includes(badge);
    if (needsText || upgrade || restoreType || refreshBadge || existing.firstSeenAt !== firstSeenAt) {
      restored.push({
        ...existing, firstSeenAt,
        ...(restoreType ? { employmentType: job.employmentType } : {}),
        ...(upgrade ? { applyUrl: job.applyUrl } : {}),
        ...(refreshSource ? {
          location: job.location, remoteScope: job.remoteScope, remoteEvidence: job.remoteEvidence
        } : {}),
        ...(needsText ? {
          description: job.description, remoteEvidence: refreshSource ? job.remoteEvidence : existing.remoteEvidence || job.remoteEvidence,
          tags: oldTags.length ? oldTags : job.tags
        } : {}),
        ...(refreshBadge ? {tags:job.tags.includes(badge) ? [...oldTags,badge] : oldTags.filter(tag => tag !== badge)} : {})
      });
    }
  }
  return [...restored, ...matches(state, additions, started)];
}

export const missingDestination = 'Verify and save the exact employer link';

// An explicit restriction on one posting must never hide a different job
// with the same title or mutate the owner's existing workspace record.
function openingKey(job: Partial<Job>, id = job.id) {
  return JSON.stringify([id?.replace(/^scheduled:/, ''),job.title,job.company,job.url]);
}

export function restricted(job: Job, exclusions: Set<string>) {
  return exclusions.size > 0 && (exclusions.has(openingKey(job)) ||
    (!!job.latestSourceId && exclusions.has(openingKey(job, job.latestSourceId))));
}

export type HistoryRecord = {
  first: string;
  restricted?: boolean;
  job: NonNullable<Parameters<typeof scheduledJobsFromSnapshot>[0]['jobs']>[number];
};

export function publishedJobs(records: HistoryRecord[], exclusions: Set<string>) {
  for (const record of records) {
    const { job } = record;
    if (record.restricted && job.active === false && job.remoteScope === 'country' &&
        job.id && job.title && job.company && job.url) exclusions.add(openingKey(job));
  }
  return records.flatMap(({ first, job, restricted }) => restricted ? [] :
    scheduledJobsFromSnapshot({ generatedAt: first, jobs: [job] })).filter(job => !restricted(job, exclusions));
}

/** Recover compact records in memory. Persist only the job being handled.
 * The caller still checks preflight against the full workspace before sending. */
export function jobsForEmail(state: State, records: HistoryRecord[], started: number): Job[] {
  const exclusions = new Set<string>();
  const history = publishedJobs(records, exclusions);
  const jobs = new Map(state.jobs.map(job => [job.id, job]));
  const deleted = new Set(state.deletedJobIds);
  // Normalise every restriction and restore existing records, including earlier
  // publication dates and verified forms. Skip scoring unrelated new web forms.
  for (const job of recoverHistory(state, history, started, job => !!emailTarget(job))) jobs.set(job.id, job);
  const candidates = [...jobs.values()].filter(job => job.status === 'new' && !deleted.has(job.id) &&
    !restricted(job, exclusions) && emailTarget(job) && !manualApplicationOwns(job, state));
  return matches(state, candidates, started);
}
