import type { AppState, Job } from '../types';
import type { AgentPolicy, AgentRow } from './agentQueue';
import { emailApplication, needsEmployerLink } from './emailApplication';
import { emailTarget, manualApplicationOwns, matches, missingDestination } from './mailEligibility';
import { posting } from './posting';
import { destinationProblem } from './vacancy';
import { employerApplicationTargetUrl, publicBoardPage } from './verifiedEmployerLinks';

// Broader than a valid vacancy. Never offer the generic employer verification
// checkbox for a LinkedIn redirect, search page or malformed posting.
export function isLinkedInRow(row: Pick<AgentRow, 'url'>): boolean {
  try {
    return /(^|\.)(linkedin\.com|lnkd\.in)\.?$/i.test(new URL(row.url).hostname);
  } catch { return false; }
}

// The same cross-channel conflict boundary as roleReservationKey. Used only
// to set a handoff aside, never to merge records or establish submission.
function role(item: Pick<Job, 'company' | 'title'>) {
  return JSON.stringify([item.company, item.title].map(value =>
    value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')));
}

type Review = { job: Job; easyApply: boolean };

/** Read-only projection. Supply the entire owner queue, including older locks.
 * Recompute on workspace updates and again before recording a manual outcome. */
export function linkedInReviews(state: AppState, rows: AgentRow[], policy?: AgentPolicy | null): Map<string, Review> {
  const result = new Map<string, Review>();
  if (!policy?.enabled || !policy.uid || !(policy.started > 0) ||
      state.settings.standingAnswers?.locationEligibility === 'blocker') return result;

  const owned = rows.filter(row => row.uid === policy.uid);
  const candidates = owned.filter(row => row.started === policy.started && needsEmployerLink(row) &&
    isLinkedInRow(row) && row.key && Number.isSafeInteger(row.discovered) &&
    row.discovered > row.started && row.discovered <= Date.now() && row.updated >= row.discovered &&
    Array.isArray(row.questions) && !row.questions.length && row.answers && !Object.keys(row.answers).length);
  if (!candidates.length) return result;

  const byId = new Map<string, Job | null>();
  for (const job of state.jobs) byId.set(job.id, byId.has(job.id) ? null : job);
  const pending = new Map<string, AgentRow>();
  const roles = new Set<string>();
  for (const row of candidates) {
    const job = byId.get(row.jobId);
    if (!job || job.source !== 'LinkedIn alert' || job.url !== row.url || publicBoardPage(job) !== row.url ||
        !job.company?.trim() || !job.title?.trim() || job.company !== row.company || job.title !== row.title ||
        job.applyUrl || state.deletedJobIds.includes(job.id) || manualApplicationOwns(job, state) ||
        !(Date.parse(job.firstSeenAt ?? '') <= row.discovered) ||
        (job.expiresAt && !(Date.parse(job.expiresAt) > Date.now()))) continue;
    const reason = destinationProblem(job);
    if (!reason?.startsWith(missingDestination) || (row.reason !== reason && row.reason !== missingDestination) ||
        employerApplicationTargetUrl(job) !== job.url || emailTarget(job)) continue;
    // The same listing under another id, another owner of its queue row, or
    // an uncertain receipt must be resolved outside the manual handoff.
    const listing = posting(row.url)?.key;
    if (!listing || owned.filter(other => other.key === row.key || other.jobId === row.jobId ||
        posting(other.url)?.key === listing).length !== 1) continue;
    pending.set(job.id, row);
    roles.add(role(job));
  }
  if (!pending.size) return result;

  for (const row of owned) {
    if (pending.get(row.jobId) === row) continue;
    if (['reserved', 'uncertain', 'confirmed'].includes(row.state) ||
        (row.started === policy.started && row.state !== 'excluded')) roles.delete(role(row));
  }
  // An employer route can arrive in the feed before its queue row exists.
  for (const job of state.jobs) {
    const key = role(job);
    if (!roles.has(key)) continue;
    if (job.applicationUrl || (job.status !== 'new' && job.status !== 'dismissed') ||
        manualApplicationOwns(job, state) ||
        (job.active !== false && job.status === 'new' && (!destinationProblem(job) || emailTarget(job)))) {
      roles.delete(key);
    }
  }

  // Compact synced jobs can lack tags and descriptions. Never guess a badge
  // from arbitrary posting text. Rescore against the owner's current settings.
  const jobs = [...pending.keys()].map(id => {
    const job = byId.get(id)!;
    return { ...job, tags: job.tags ?? [], description: job.description ?? '' };
  });
  const selected = new Map<string, AgentRow>();
  for (const job of matches(state, jobs, policy.started)) {
    const key = role(job);
    if (!roles.has(key)) continue;
    const row = pending.get(job.id)!;
    const easyApply = job.tags.includes('LinkedIn Easy Apply');
    const prior = selected.get(key);
    if (prior) {
      const wasEasy = result.get(prior.key)!.easyApply;
      if (wasEasy && !easyApply) continue;
      if (easyApply === wasEasy && prior.discovered >= row.discovered) continue;
      result.delete(prior.key);
    }
    selected.set(key, row);
    result.set(row.key, {job, easyApply});
  }
  return result;
}

// Keep suppressed board aliases claimed in Feed while counting only the
// actionable cards. These are display decisions and never submission evidence.
export function linkedInReviewView(state: AppState, rows: AgentRow[], policy?: AgentPolicy | null) {
  const handoffs = linkedInReviews(state, rows, policy);
  const hidden = new Set(rows.filter(row => row.uid === policy?.uid && row.started === policy.started &&
    needsEmployerLink(row) && isLinkedInRow(row) && !handoffs.has(row.key) &&
    !emailApplication(row, state.jobs.find(j => j.id === row.jobId))).map(row => row.key));
  return {handoffs, hidden};
}
