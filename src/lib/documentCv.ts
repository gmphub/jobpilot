import { selectCV } from './applicationAssistant';
import type { CVAsset, Job } from '../types';

/** Respect a specific choice. Never put another CV's text under its label. */
export function documentCv(job: Job, cvs: CVAsset[], draftCvId?: string) {
  const verified = cvs.filter(cv => canTailorPdf(cv, cvs));
  const preferred = job.selectedCvId || draftCvId;
  if (preferred) return verified.find(cv => cv.id === preferred);
  return selectCV(job, verified).cv ?? verified.find(cv => cv.isMaster) ?? verified[0];
}

export function hasPostingText(job: Pick<Job, 'description'>) {
  return !!job.description?.trim() &&
    !/metadata.only listing|linkedin job alert match|alert email carries no job description|open the posting on linkedin/i.test(job.description);
}

/**
 * True when a tailored PDF may be generated from this CV's structured profile.
 *
 * Only a genuine master CV carries its own content: the owner-flagged master, the Learning Experience CV,
 * or a CV the owner made the default for LXD. Every other uploaded CV is still a copy of the master
 * profile, so generating a PDF from it would send Learning Experience content under that CV's label —
 * unless the owner confirmed the profile matches. Being the first active CV is never enough, so the
 * second argument is kept for call-site compatibility only.
 */
export function canTailorPdf(cv: CVAsset | undefined, allCvs: CVAsset[]): boolean {
  if (!cv?.active) return false;
  return (
    cv.profileConfirmed === true ||
    cv.isMaster === true ||
    cv.category === 'lxd' ||
    cv.defaultForCategories.includes('lxd')
  );
}
