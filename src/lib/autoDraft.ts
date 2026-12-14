import { generateCoverLetter } from './coverLetter';
import type { Job, Profile, Settings } from '../types';

/** Default match score a job needs before a cover letter is drafted for it automatically. */
export const AUTO_DRAFT_DEFAULT_MIN_SCORE = 70;
/** At most this many letters are drafted per scan, so a first import cannot flood the pipeline. */
export const AUTO_DRAFT_PER_SCAN = 5;
/** Below this length a "description" is a snippet or placeholder, not enough to write from. */
const MIN_DESCRIPTION_CHARS = 300;
const PLACEHOLDER_DESCRIPTION = /(alert email carries no job description|open the posting on linkedin)/i;

export const AUTO_DRAFT_LABEL = 'Cover letter auto-drafted (review before use)';

export function autoDraftEnabled(settings: Pick<Settings, 'autoDraftLetters'>): boolean {
  return settings.autoDraftLetters !== false;
}

export function autoDraftMinScore(settings: Pick<Settings, 'autoDraftMinScore'>): number {
  const value = settings.autoDraftMinScore;
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(100, Math.max(0, value)) : AUTO_DRAFT_DEFAULT_MIN_SCORE;
}

/** A job has enough real posting text to draft from (LinkedIn alert placeholders do not). */
export function hasDraftableDescription(job: Pick<Job, 'description'>): boolean {
  const text = (job.description ?? '').trim();
  return text.length >= MIN_DESCRIPTION_CHARS && !PLACEHOLDER_DESCRIPTION.test(text);
}

/**
 * Jobs that should get an automatic first-draft cover letter: strong match, still an open
 * lead, real posting text, and — above all — no letter yet. A letter the owner wrote or
 * edited is never touched.
 */
export function jobsNeedingDraft(
  jobs: Job[],
  settings: Pick<Settings, 'autoDraftLetters' | 'autoDraftMinScore'>,
  limit = AUTO_DRAFT_PER_SCAN
): Job[] {
  if (!autoDraftEnabled(settings)) return [];
  const min = autoDraftMinScore(settings);
  return jobs
    .filter(
      (job) =>
        job.active !== false &&
        (job.status === 'new' || job.status === 'saved') &&
        !job.coverLetter?.trim() &&
        (job.score?.total ?? 0) >= min &&
        hasDraftableDescription(job)
    )
    .sort((a, b) => (b.score?.total ?? 0) - (a.score?.total ?? 0))
    .slice(0, limit);
}

/** Pure: the letters to save for this scan. The caller persists them. */
export function planAutoDrafts(
  jobs: Job[],
  profile: Profile,
  settings: Pick<Settings, 'autoDraftLetters' | 'autoDraftMinScore'>,
  limit = AUTO_DRAFT_PER_SCAN
): { id: string; letter: string }[] {
  // Without a name the letter would end with an empty signature.
  if (!profile.name?.trim()) return [];
  return jobsNeedingDraft(jobs, settings, limit).map((job) => ({
    id: job.id,
    letter: generateCoverLetter(job, profile, job.coverLetterTone ?? 'direct')
  }));
}
