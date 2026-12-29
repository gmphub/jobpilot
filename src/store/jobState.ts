import { earlier } from '../lib/vacancy';
import { currentLocationBlock, explicitLocationBlock, italyRemoteEligibility } from '../lib/scoring';
import type { Job } from '../types';
import { isAutoDraftEvent, letterWinner, withLetterBookkeeping } from '../lib/autoDraft';

/** Return the newest evidence for user-managed job state, never source freshness. */
export function jobChangedAt(job: Pick<Job, 'userStateUpdatedAt' | 'timeline'>): string {
  // Auto-drafted timeline entries are machine bookkeeping, not a mutation by the owner: counting
  // them would let a stale device's replay outrank real user state in the cross-browser merge.
  return [job.userStateUpdatedAt, ...(job.timeline ?? []).filter((event) => !isAutoDraftEvent(event)).map((event) => event.date)]
    .filter(Boolean)
    .sort()
    .at(-1) ?? '';
}

const SOURCE_JOB_FIELDS: (keyof Job)[] = [
  'title', 'company', 'companyLogo', 'sourceUrl', 'description', 'url', 'salary', 'employmentType',
  'postedAt', 'fetchedAt', 'expiresAt', 'location', 'remoteScope', 'remoteEvidence', 'locationBlock', 'tags', 'score', 'active'
];

export function withUserJobMutation(job: Job, at: string, patch: Partial<Job> = {}): Job {
  return { ...job, ...patch, userStateUpdatedAt: at };
}

// Fill in omitted fields only after resolving a remote job against local state.
// Doing this before the merge would turn missing fields into explicit clears.
export function hydrateSyncedJob(job: Job): Job {
  return {
    ...job,
    externalId: job.externalId ?? '',
    location: job.location ?? '',
    remoteScope: job.remoteScope ?? 'unknown',
    remoteEvidence: job.remoteEvidence ?? '',
    description: job.description ?? '',
    tags: job.tags ?? [],
    notes: job.notes ?? '',
    research: job.research ?? '',
    timeline: job.timeline ?? [],
    contacts: job.contacts ?? []
  };
}

export function mergeJobState(local: Job, remote: Job): Job {
  const source = (remote.fetchedAt ?? '') >= (local.fetchedAt ?? '') ? remote : local;
  const user = jobChangedAt(remote) >= jobChangedAt(local) ? remote : local;
  const merged: Job = { ...local, ...(local.firstSeenAt || remote.firstSeenAt ? { firstSeenAt: earlier(local, remote) } : {}) };
  // Older clients omit aliases even on newer edits. Honor an explicit owner clear ([]).
  const aliases = user.applicationAliases ?? local.applicationAliases ?? remote.applicationAliases;
  if (aliases) merged.applicationAliases = aliases;
  // A compact record from an older client can carry an empty source ID.
  merged.externalId = source.externalId || local.externalId || remote.externalId || '';
  for (const field of SOURCE_JOB_FIELDS) {
    // Skip undefined/empty so a leaned-down sync payload (descriptions blanked to fit
    // the Firestore document limit) never erases locally held text.
    const value = source[field];
    if (value === undefined) continue;
    if ((field === 'description' || field === 'location') && value === '') continue;
    merged[field] = value as never;
  }
  if (merged.locationBlock && merged.locationBlock.at !== merged.fetchedAt) delete merged.locationBlock;
  // Do not stamp a stale restriction with a newer fetch date. Preserve
  // owner-captured descriptions and ordinary, non-conflicting source text.
  if (remote.fetchedAt > local.fetchedAt && !local.capturedDescriptionAt && !remote.description &&
      !currentLocationBlock(remote) && explicitLocationBlock(local) && italyRemoteEligibility(remote).eligible) {
    merged.description = '';
    merged.remoteEvidence = remote.remoteEvidence ?? '';
  }
  for (const field of ['status', 'notes', 'research', 'tailoredSummary', 'tailoredBullets', 'coverLetter', 'coverLetterTone', 'followUpAt', 'selectedCvId', 'applicationDraftId', 'applicationUrl', 'applyUrl', 'contacts', 'userStateUpdatedAt', 'applicationUpdatedAt', 'manualImportAt'] as const) {
    const value = user[field];
    // The synced projection omits fields instead of clearing them (see leanJobsForSync):
    // an omitted field must never erase the richer browser copy. Intentional clears are
    // '' or [], which are defined and still win.
    if (value === undefined) continue;
    merged[field] = value as never;
  }
  // The cover letter is decided by who wrote it, not by the user-mutation clock: a letter the
  // owner wrote or edited in any browser always beats an auto-generated one, even when a stale
  // device pushes the draft back with a newer stamp; an empty slot can still be filled by the
  // other side's draft. The auto-draft stamp is bookkeeping, so it travels with the letter it
  // belongs to instead of being round-tripped through the user-state fields above.
  const letter = letterWinner(local, remote, user);
  merged.coverLetter = letter.coverLetter;
  merged.coverLetterTone = letter.coverLetterTone ?? user.coverLetterTone ?? local.coverLetterTone;
  const timeline = new Map([...(local.timeline ?? []), ...(remote.timeline ?? [])].map((event) => [event.id, event]));
  merged.timeline = [...timeline.values()].sort((a, b) => a.date.localeCompare(b.date));
  return withLetterBookkeeping(merged, letter);
}
