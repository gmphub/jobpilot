import { isSearchMatch } from './scoring';
import { jobSearchPreferences } from './jobSearch';
import { generateCoverLetter } from './coverLetter';
import type { Job, Profile, Settings } from '../types';

/** Default match score a job needs before a cover letter is drafted for it automatically. */
export const AUTO_DRAFT_DEFAULT_MIN_SCORE = 70;
/** At most this many letters are auto-drafted per UTC day, across every browser (per day, not per scan). */
export const AUTO_DRAFT_PER_DAY = 5;
/** Below this length a "description" is a snippet or placeholder, not enough to write from. */
const MIN_DESCRIPTION_CHARS = 300;
const PLACEHOLDER_DESCRIPTION = /(alert email carries no job description|open the posting on linkedin)/i;
/**
 * Below this many non-whitespace characters a letter is only a slot worth filling when it is
 * a recognised stub. Never infer that a short letter is disposable from its length alone.
 */
const MIN_LETTER_CHARS = 20;
/** Unmistakably not a letter: the seeded profile name, a bare greeting or valediction. */
const STUB_LETTERS = new Set(['yourname', 'yourfullname', 'dear', 'dearsir', 'dearmadam',
  'dearsirmadam', 'dearhiringmanager', 'dearhiringteam', 'dearteam', 'hello', 'hi', 'sincerely',
  'regards', 'best', 'bestregards', 'yours', 'yourssincerely', 'yourstruly', 'thankyou',
  'thanks', 'yournamesincerely']);

export const AUTO_DRAFT_LABEL = 'Cover letter auto-drafted (review before use)';

/**
 * Per-job auto-draft bookkeeping. Deliberately not part of the Job type: it is machine state,
 * not user state, so it must never feed the user-mutation clock (jobChangedAt) that decides
 * cross-browser merges. Read and written only through the helpers below.
 */
const AUTO_DRAFT_AT_FIELD = 'autoDraftAt';

export function autoDraftEnabled(settings: Pick<Settings, 'autoDraftLetters'> | undefined): boolean {
  return settings?.autoDraftLetters !== false;
}

export function autoDraftMinScore(settings: Pick<Settings, 'autoDraftMinScore'> | undefined): number {
  const value = settings?.autoDraftMinScore;
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(100, Math.max(0, value)) : AUTO_DRAFT_DEFAULT_MIN_SCORE;
}

/** A job has enough real posting text to draft from (LinkedIn alert placeholders do not). */
export function hasDraftableDescription(job: Pick<Job, 'description'>): boolean {
  const text = (job?.description ?? '').trim();
  return text.length >= MIN_DESCRIPTION_CHARS && !PLACEHOLDER_DESCRIPTION.test(text);
}

/**
 * A cover-letter slot counts as empty when it is blank, whitespace-only, or a known stub. A
 * short letter the owner wrote is NOT empty: the length floor only ever disqualifies text that
 * also matches a fixed stub, so no real letter — however brief — is drafted over.
 */
export function isEmptyCoverLetter(value: string | undefined): boolean {
  const text = typeof value === 'string' ? value : '';
  const compact = text.replace(/\s/g, '');
  if (compact.length === 0) return true;                 // missing, blank, whitespace-only
  if (compact.length >= MIN_LETTER_CHARS) return false;  // real text — never drafted over, however short
  return STUB_LETTERS.has(text.toLowerCase().replace(/[^a-z0-9]/g, '')); // short: stub only if known
}

/** True when the letter on the job is text the owner wrote or edited, never machine-generated. */
export function hasUserCoverLetter(job: Pick<Job, 'coverLetter'>): boolean {
  return !isEmptyCoverLetter(job.coverLetter);
}

/** When this job was last auto-drafted, if ever. Bookkeeping only — never a user mutation. */
export function autoDraftedAt(job: object): string | undefined {
  const value = (job as Record<string, unknown>)[AUTO_DRAFT_AT_FIELD];
  return typeof value === 'string' && value ? value : undefined;
}

/** Stamp the auto-draft bookkeeping. Never touches userStateUpdatedAt: that stays the owner's clock. */
export function withAutoDraftAt(job: Job, at: string): Job {
  return { ...job, [AUTO_DRAFT_AT_FIELD]: at } as Job;
}

/** Drop the auto-draft bookkeeping — the letter it belonged to lost, so the stamp goes with it. */
export function withoutAutoDraftAt(job: Job): Job {
  const copy: Record<string, unknown> = { ...job };
  delete copy[AUTO_DRAFT_AT_FIELD];
  return copy as unknown as Job;
}

/** Keep the bookkeeping of the job whose letter won; the loser's stamp is dropped with it. */
export function withLetterBookkeeping(job: Job, letter: Job): Job {
  const at = autoDraftedAt(letter);
  const copy = at === undefined ? withoutAutoDraftAt(job) : withAutoDraftAt(job, at);
  if (letter.letterSavedFor) copy.letterSavedFor = letter.letterSavedFor;
  else delete copy.letterSavedFor;
  return copy;
}

/** Timeline events written by auto-drafting are not evidence of a user mutation. */
export function isAutoDraftEvent(event: { label: string }): boolean {
  return /auto-drafted/i.test(event.label ?? '');
}

/**
 * Who last wrote this job's cover letter: the owner, the auto-drafter, or nobody.
 * A tie (same millisecond) goes to the owner: the machine never wins a race it did not
 * clearly win, so an owner edit landing in the same tick as a draft stays the owner's.
 */
export function coverLetterAuthor(job: Pick<Job, 'coverLetter' | 'userStateUpdatedAt'>): 'user' | 'auto' | 'none' {
  if (isEmptyCoverLetter(job.coverLetter)) return 'none';
  const draftedAt = autoDraftedAt(job);
  return draftedAt !== undefined && draftedAt > (job.userStateUpdatedAt ?? '') ? 'auto' : 'user';
}

/** When this side's cover letter was last written, by whoever wrote it ('' when there is none). */
export function coverLetterWrittenAt(job: Pick<Job, 'coverLetter' | 'userStateUpdatedAt'>): string {
  const author = coverLetterAuthor(job);
  if (author === 'auto') return autoDraftedAt(job) ?? '';
  return author === 'user' ? job.userStateUpdatedAt ?? '' : '';
}

/**
 * Which side's cover letter a merge must keep. A letter the owner wrote or edited always beats
 * anything auto-generated — including a newer stamp a stale device pushes back; an empty slot
 * (missing, blank or placeholder) may be filled by the other side's draft; two letters of the
 * same kind resolve by when they were written. With no letter anywhere the user-mutation clock
 * decides, as before.
 */
export function letterWinner(local: Job, remote: Job, user: Job): Job {
  const localAuthor = coverLetterAuthor(local);
  const remoteAuthor = coverLetterAuthor(remote);
  if (localAuthor === 'user' && remoteAuthor !== 'user') return local;
  if (remoteAuthor === 'user' && localAuthor !== 'user') return remote;
  if (localAuthor === 'none' && remoteAuthor === 'none') return user;
  if (localAuthor === 'none') return remote;
  if (remoteAuthor === 'none') return local;
  return coverLetterWrittenAt(remote) >= coverLetterWrittenAt(local) ? remote : local;
}

/** UTC day key, so the cap counts the same day in every browser regardless of local timezone. */
function utcDay(at: string): string {
  return at.slice(0, 10);
}

/** Letters already auto-drafted on this UTC day: the part of the per-day budget already spent. */
export function autoDraftedTodayCount(jobs: Job[], now: Date = new Date()): number {
  if (!Array.isArray(jobs)) return 0;
  const today = utcDay(now.toISOString());
  // Only a letter the machine still owns spends budget. A stamp on a job whose letter the
  // owner edited or cleared no longer describes a draft on offer, so counting it would let
  // obsolete stamps deadlock all drafting until midnight.
  return jobs.filter((job) => {
    const at = autoDraftedAt(job);
    return at !== undefined && utcDay(at) === today && coverLetterAuthor(job) === 'auto';
  }).length;
}

/**
 * Jobs that should get an automatic first-draft cover letter: strong match, still an open
 * lead, real posting text, and — above all — no letter yet. A letter the owner wrote or
 * edited is never touched.
 */
export function jobsNeedingDraft(
  jobs: Job[],
  settings: Pick<Settings, 'autoDraftLetters' | 'autoDraftMinScore'>,
  limit = AUTO_DRAFT_PER_DAY
): Job[] {
  // A missing or non-object settings object means the caller has no usable configuration:
  // skip rather than draft with guessed defaults.
  if (!Array.isArray(jobs) || !settings || typeof settings !== 'object' || !autoDraftEnabled(settings)) return [];
  const min = autoDraftMinScore(settings);
  // A malformed limit falls back to the daily default rather than drafting nothing (or everything).
  const cap = Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : AUTO_DRAFT_PER_DAY;
  return jobs
    .filter(
      (job) =>
        job.active !== false &&
        (job.status === 'new' || job.status === 'saved') &&
        isEmptyCoverLetter(job.coverLetter) &&
        (job.score?.total ?? 0) >= min &&
        hasDraftableDescription(job)
    )
    .sort((a, b) => (b.score?.total ?? 0) - (a.score?.total ?? 0))
    .slice(0, cap);
}

/** Pure: the letters to save for this scan. The caller persists them. */
export function planAutoDrafts(
  jobs: Job[],
  profile: Profile,
  settings: Pick<Settings, 'autoDraftLetters' | 'autoDraftMinScore'>,
  now: Date = new Date()
): { id: string; letter: string }[] {
  // Without a name the letter would end with an empty signature.
  if (!profile?.name?.trim()) return [];
  // Per-UTC-day budget, not per scan: what was already drafted today — in any browser — is
  // persisted bookkeeping, so a scan in each of ten browsers cannot each draft its own five.
  const budget = Math.max(0, AUTO_DRAFT_PER_DAY - autoDraftedTodayCount(jobs, now));
  const search = profile.jobSearch && jobSearchPreferences(profile);
  const candidates = search && Array.isArray(jobs) ? jobs.filter(job =>
    job.opportunityChannel === 'freelance' || job.manualImportAt || isSearchMatch(job, search)) : jobs;
  return jobsNeedingDraft(candidates, settings, budget).map((job) => ({
    id: job.id,
    letter: generateCoverLetter(job, profile, job.coverLetterTone ?? 'direct')
  }));
}
export function letterTarget(job: Pick<Job, 'id' | 'company' | 'title'>) {
  return JSON.stringify([job.id, job.company, job.title]);
}
