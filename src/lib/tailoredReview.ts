import { auditPdfBytes, type AtsAudit } from './atsAudit';
import { buildTailoredCv, savedTailoringFor, tailoredContentKey, tailoredFileName, type TailoredJobInput } from './tailoredCv';
import { gapAdvice, tailorCV, type TailorResult } from './tailoring';
import type { CVAsset, Job, TailoredCvApproval } from '../types';

/**
 * Pre-Apply tailored-CV review and approval.
 *
 * The tailored PDF is generated before Apply is clicked, audited as the exact file that will be
 * sent, hashed, and shown to the owner with the evidence the posting's requirements are met by the
 * CV's own profile and the genuine gaps that remain. Only after explicit approval may the runner
 * ask for the file; at that point the bytes are regenerated from the same deterministic inputs and
 * verified against the approved SHA-256. If anything differs, nothing is served.
 */

const SHA256 = /^[a-f0-9]{64}$/;
const FILE_ID = /^[a-f0-9]{32}$/;
const MAX_CV_BYTES = 10 * 1024 * 1024;

export function tailoredPostingText(job: Pick<Job, 'title' | 'description' | 'tags'>): string {
  return `${job.title}\n${job.description ?? ''}\n${(job.tags ?? []).join(' ')}`;
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await crypto.subtle.digest('SHA-256', copy);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export interface TailoredReviewChanges {
  originalSummary: string;
  tailoredSummary: string;
  summaryEditedByOwner: boolean;
  bulletsEditedByOwner: boolean;
  selectedBulletCount: number;
  originalBulletCount: number;
  skillsOrdered: string[];
  toolsOrdered: string[];
  skillsReordered: boolean;
  toolsReordered: boolean;
}

export interface TailoredReviewEvidence {
  /** Posting competencies evidenced by the CV's confirmed profile. */
  matched: string[];
  /** Posting competencies the CV profile does not evidence — genuine gaps, never invented. */
  missing: string[];
  /** Plain guidance for each gap. */
  gapAdvice: string[];
  /** Competencies found in the generated PDF's own selectable text. */
  pdfMatched: string[];
  /** Posting competencies absent from the generated PDF text. */
  pdfMissing: string[];
  pdfCoverageChecked: boolean;
}

export interface TailoredReview {
  fileName: string;
  sha256: string;
  sizeBytes: number;
  contentKey: string;
  createdAt: string;
  fileId: string;
  cvAssetId: string;
  jobId: string;
  bytes: Uint8Array;
  audit: AtsAudit;
  tailoring: TailorResult;
  changes: TailoredReviewChanges;
  evidence: TailoredReviewEvidence;
}

export async function prepareTailoredReview(
  job: Job,
  cv: CVAsset,
  postingText?: string,
  pdfjs?: Parameters<typeof auditPdfBytes>[2]
): Promise<TailoredReview> {
  const built = buildTailoredCv(job, cv);
  const sha256 = await sha256Hex(built.bytes);
  const audit = await auditPdfBytes(built.bytes, postingText ?? tailoredPostingText(job), pdfjs);
  const tailored = tailorCV(job, cv.profile);
  const saved = savedTailoringFor(job, cv);
  const chosenBullets = saved.tailoredBullets?.length ? saved.tailoredBullets : tailored.bullets;
  const originalSummary = cv.profile.summary;
  const skillsReordered = tailored.skills.some((value, index) => value !== cv.profile.skills[index]);
  const toolsReordered = tailored.tools.some((value, index) => value !== cv.profile.tools[index]);
  const missing = tailored.missing;
  return {
    fileName: built.fileName,
    sha256,
    sizeBytes: built.bytes.length,
    contentKey: built.contentKey,
    createdAt: built.createdAt,
    fileId: built.fileId,
    cvAssetId: cv.id,
    jobId: job.id,
    bytes: built.bytes,
    audit,
    tailoring: tailored,
    changes: {
      originalSummary,
      tailoredSummary: built.summary,
      summaryEditedByOwner: !!saved.tailoredSummary?.trim(),
      bulletsEditedByOwner: !!saved.tailoredBullets?.length,
      selectedBulletCount: chosenBullets.length,
      originalBulletCount: cv.profile.experiences.reduce((count, experience) => count + experience.bullets.length, 0),
      skillsOrdered: tailored.skills,
      toolsOrdered: tailored.tools,
      skillsReordered,
      toolsReordered
    },
    evidence: {
      matched: tailored.matched,
      missing,
      gapAdvice: gapAdvice(missing),
      pdfMatched: audit.coverage?.matched ?? [],
      pdfMissing: audit.coverage?.missing ?? [],
      pdfCoverageChecked: !!audit.coverage
    }
  };
}

export function tailoredApprovalFromReview(review: TailoredReview, approvedAt: string): TailoredCvApproval {
  return {
    id: crypto.randomUUID(),
    fileName: review.fileName,
    sha256: review.sha256,
    sizeBytes: review.sizeBytes,
    cvAssetId: review.cvAssetId,
    jobId: review.jobId,
    contentKey: review.contentKey,
    createdAt: review.createdAt,
    fileId: review.fileId,
    approvedAt,
    atsScore: review.audit.score,
    atsVerdict: review.audit.verdict
  };
}

/** Why a stored approval cannot be used for this job/CV right now, or undefined when it is valid. */
export function tailoredApprovalIssue(
  job: TailoredJobInput,
  cv: CVAsset,
  approval: TailoredCvApproval | undefined
): string | undefined {
  if (!approval) return 'Review and approve the tailored CV before applying.';
  if (approval.jobId !== job.id || approval.cvAssetId !== cv.id)
    return 'The saved tailored approval belongs to a different job or CV. Review and approve the current tailored PDF.';
  if (
    !SHA256.test(approval.sha256) ||
    !FILE_ID.test(approval.fileId) ||
    !Number.isFinite(approval.sizeBytes) ||
    approval.sizeBytes <= 0 ||
    approval.sizeBytes > MAX_CV_BYTES
  )
    return 'The saved tailored approval is incomplete or invalid. Review and approve the tailored PDF again.';
  if (approval.fileName !== tailoredFileName(cv, job))
    return 'The tailored PDF filename changed since approval. Review and approve it again.';
  if (approval.contentKey !== tailoredContentKey(job, cv))
    return 'The job or CV changed after the tailored PDF was approved. Review and approve the new tailored PDF.';
  if (!Number.isFinite(Date.parse(approval.createdAt)) || !Number.isFinite(Date.parse(approval.approvedAt)))
    return 'The saved tailored approval has invalid metadata. Review and approve the tailored PDF again.';
  return undefined;
}

/** Checks the approval against the review currently on screen (not only the saved inputs). */
export function tailoredApprovalStatus(
  job: TailoredJobInput,
  cv: CVAsset,
  approval: TailoredCvApproval | undefined,
  review: TailoredReview | undefined
): string | undefined {
  const issue = tailoredApprovalIssue(job, cv, approval);
  if (issue || !approval || !review) return issue ?? 'Review and approve the tailored CV before applying.';
  if (
    approval.sha256 !== review.sha256 ||
    approval.sizeBytes !== review.sizeBytes ||
    approval.fileName !== review.fileName ||
    approval.contentKey !== review.contentKey ||
    approval.createdAt !== review.createdAt ||
    approval.fileId !== review.fileId
  )
    return 'The tailored PDF changed since approval. Review and approve the new file.';
  return undefined;
}

export type TailoredVerification =
  | { ok: true; bytes: Uint8Array; sha256: string; fileName: string }
  | { ok: false; reason: string };

/**
 * Reproduces the approved tailored PDF and proves its bytes still match the approved SHA-256.
 * This runs before a send starts and again inside the file bridge that feeds the runner, so the
 * runner can only ever receive the exact approved bytes.
 */
export async function verifyApprovedTailored(
  job: Job,
  cv: CVAsset,
  approval: TailoredCvApproval | undefined
): Promise<TailoredVerification> {
  const issue = tailoredApprovalIssue(job, cv, approval);
  if (issue || !approval) return { ok: false, reason: issue ?? 'No approved tailored CV.' };
  const built = buildTailoredCv(job, cv, { createdAt: approval.createdAt, fileId: approval.fileId });
  if (built.fileName !== approval.fileName || built.bytes.length !== approval.sizeBytes)
    return {
      ok: false,
      reason: 'The regenerated tailored PDF does not match the approved file. Nothing was sent; review and approve it again.'
    };
  const sha256 = await sha256Hex(built.bytes);
  if (sha256 !== approval.sha256)
    return {
      ok: false,
      reason: 'The regenerated tailored PDF does not match the approved SHA-256. Nothing was sent; review and approve it again.'
    };
  return { ok: true, bytes: built.bytes, sha256, fileName: built.fileName };
}
