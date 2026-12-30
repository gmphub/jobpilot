import { selectCV } from './applicationAssistant';
import { canTailorPdf } from './tailoredCv';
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
