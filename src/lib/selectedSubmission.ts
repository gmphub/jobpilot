import { posting } from './posting';
import type { ApplicationDraft, CVAsset, Job } from '../types';
import { draftReady, findDuplicateApplication, isUploadablePdfAsset } from './applicationAssistant';
import { identityPlaceholderLabel, isSyntheticIdentityValue, type IdentityField } from './identity';
import { employerApplicationTargetUrl } from './verifiedEmployerLinks';

export interface ProfessionalContext {
  summary: string;
  skills: string[];
  tools: string[];
  languages: { name: string; level: string }[];
  experiences: { role: string; organisation: string; period: string; bullets: string[] }[];
  education: { degree: string; institution: string; period: string }[];
  certifications: string[];
  portfolio: string;
  linkedin: string;
  targetRole: string;
  company: string;
  jobDescription: string;
}

export interface AnswerEvidence {
  question: string;
  answer: string;
  source: 'profile' | 'cv' | 'user-entered' | 'generated' | 'jobpilot-generated';
  confidence: 'high' | 'medium' | 'low';
}

export interface Selection {
  id: string;
  jobId: string;
  draftId: string;
  url: string;
  title: string;
  company: string;
  file: string;
  /** SHA-256 of the exact approved PDF bytes; the runner verifies the served payload before upload. */
  fileSha256?: string;
  coverLetter?: string;
  name: string;
  email: string;
  phone: string;
  location?: string;
  linkedin?: string;
  portfolio?: string;
  /** Explicit, owner-approved answers prepared for employer-specific form questions. */
  formAnswers?: { question: string; answer: string; source?: AnswerEvidence['source']; confidence?: AnswerEvidence['confidence'] }[];
  answerEvidence?: AnswerEvidence[];
  /** Role-relevant, evidence-backed context for generic professional narrative questions. */
  professionalContext?: ProfessionalContext;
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
  /** Provenance for answers filled during this attempt. */
  answerEvidence?: AnswerEvidence[];
};

export function applicationTargetUrl(job: Pick<Job, 'id' | 'source' | 'url' | 'title' | 'company' | 'applyUrl' | 'externalId' | 'description'>): string {
  return employerApplicationTargetUrl(job);
}

export function selectionBlock(
  job: Job,
  draft: ApplicationDraft,
  cv: CVAsset | undefined,
  jobs: Job[],
  options: { allowMissingDestination?: boolean } = {}
) {
  const targetUrl = applicationTargetUrl(job);
  if (/\brise(?:\s*data\s*labs)?\b/i.test(job.company) || /risedatalabs/i.test(job.url)) return 'Rise is deferred.';
  if (!posting(targetUrl) && !options.allowMissingDestination)
    return 'Add the employer’s direct application link below. Supported destinations: LinkedIn Easy Apply, Lever, Greenhouse or Ashby.';
  if (
    job.id !== draft.jobId ||
    !['new', 'saved', 'tailoring'].includes(job.status) ||
    job.applicationUrl ||
    draft.evidence.some((e) => e.kind === 'confirmation') ||
    findDuplicateApplication(job, jobs)
  )
    return 'Check the Pipeline for an existing application.';
  if (!isUploadablePdfAsset(cv) || cv.id !== draft.cvAssetId) return 'No real PDF CV is available for this application. Upload or reconnect an actual PDF in CV Studio; the built-in profile placeholder cannot be uploaded.';
  if (
    !['approved', 'prepared', 'ready-for-approval'].includes(draft.state) ||
    // Clicking Apply is the owner's approval of the answers; it is recorded in the draft when they click.
    !draftReady({ ...draft, state: 'ready-for-approval', answers: draft.answers.map((a) => ({ ...a, approved: true })) })
  )
    return 'Confirm the answers and resolve all required checks first.';
  const identityFields: { id: string; field: IdentityField }[] = [
    { id: 'name', field: 'name' },
    { id: 'email', field: 'email' },
    { id: 'phone', field: 'phone' },
    { id: 'location', field: 'location' },
    { id: 'linkedin', field: 'linkedin' }
  ];
  for (const item of identityFields) {
    const value = draft.answers.find((answer) => answer.id === item.id)?.value ?? '';
    if (isSyntheticIdentityValue(item.field, value))
      return 'The saved ' + identityPlaceholderLabel(item.field) + ' is demo/fixture data. Correct it in CV Studio before autofilling; no form fields will be filled.';
  }
  if (
    !draft.answers.find((a) => a.id === 'name')?.value.trim() ||
    !draft.answers.find((a) => a.id === 'email')?.value.includes('@')
  )
    return 'Complete your real name and email in CV Studio first.';
}

declare global {
  interface Window {
    jobPilotFile?: (id: string) => Promise<string | undefined>;
    jobPilotSend?: (selection: Selection) => Promise<Receipt>;
    jobPilotReceipt?: (id: string) => Promise<Receipt | null>;
  }
}

declare global {
  interface Window {
    jobPilotBatchSnapshot?: () => Promise<import('./batchApproval').StoredApplicationBatch[]>;
    jobPilotPrepareBatchItem?: (batchId: string, jobId: string) => Promise<import('./batchRunnerBridge').PreparedBatchSelection>;
    jobPilotPersistBatchExecution?: (batchId: string, item: import('./batchApproval').BatchExecutionItem, state?: import('./batchApproval').StoredApplicationBatch['state']) => void;
    jobPilotRecordBatchReceipt?: (receipt: Receipt) => void;
    jobPilotPersistBatchState?: (batchId: string, state: import('./batchApproval').StoredApplicationBatch['state']) => void;
    jobPilotCheckBatchItem?: (batchId: string, jobId: string, digest: string, selectionId: string) => Promise<boolean>;
    jobPilotVerifyBatchItem?: (batchId: string, jobId: string, digest: string, selectionId: string) => Promise<boolean>;
    jobPilotBatchLive?: (batchId: string, jobId: string, digest: string) => boolean;
    jobPilotRecoverBatchBeforeSubmit?: (batchId: string, jobId: string, receiptId: string) => boolean;
  }
}
