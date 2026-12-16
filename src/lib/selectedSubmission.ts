import { posting } from './posting';
import type { ApplicationDraft, CVAsset, Job } from '../types';
import { draftReady, findDuplicateApplication } from './applicationAssistant';

export interface Selection {
  id: string;
  jobId: string;
  draftId: string;
  url: string;
  title: string;
  company: string;
  file: string;
  name: string;
  email: string;
  phone: string;
  /** Question label → answer for select/radio/free-text questions the runner may answer (see lib/formAnswers). */
  answers?: Record<string, string>;
}

export type Receipt = {
  id: string;
  jobId: string;
  draftId: string;
  url: string;
  at: string;
  /** 'ready' is progress, not an outcome: the form is filled and waiting for the owner's own final click. */
  result: 'confirmed' | 'uncertain' | 'blocked' | 'ready';
  message: string;
};

export function selectionBlock(job: Job, draft: ApplicationDraft, cv: CVAsset | undefined, jobs: Job[]) {
  if (/\brise(?:\s*data\s*labs)?\b/i.test(job.company) || /risedatalabs/i.test(job.url)) return 'Rise is deferred.';
  if (!posting(job.url)) return 'Use a direct LinkedIn Easy Apply, Lever, Greenhouse or Ashby posting URL.';
  if (
    job.id !== draft.jobId ||
    !['new', 'saved', 'tailoring'].includes(job.status) ||
    job.applicationUrl ||
    draft.evidence.some((e) => e.kind === 'confirmation') ||
    findDuplicateApplication(job, jobs)
  )
    return 'Check the Pipeline for an existing application.';
  if (!cv?.active || !cv.fileName || cv.id !== draft.cvAssetId) return 'Choose an active résumé with a file name.';
  if (
    !['approved', 'prepared', 'ready-for-approval'].includes(draft.state) ||
    !draftReady({ ...draft, state: 'ready-for-approval' })
  )
    return 'Confirm the answers and resolve all required checks first.';
  if (
    !draft.answers.find((a) => a.id === 'name')?.value.trim() ||
    !draft.answers.find((a) => a.id === 'email')?.value.includes('@')
  )
    return 'Complete your name and email first.';
}

declare global {
  interface Window {
    jobPilotFile?: (id: string) => Promise<string | undefined>;
    /** True when the runner stops before the final Submit button and leaves that click to the owner. */
    jobPilotSupervised?: boolean;
    jobPilotSend?: (selection: Selection) => Promise<Receipt>;
    jobPilotReceipt?: (id: string) => Promise<Receipt | null>;
  }
}
