import type { ApplicationDraft, CVAsset, Job } from '../types';
import { posting } from './posting';
export type BatchAnswerSource = 'profile' | 'cv' | 'user-entered' | 'generated' | 'jobpilot-generated' | 'linkedin' | 'website';
export type BatchEligibilityKey = 'location' | 'workAuthorization' | 'sponsorship' | 'salary' | 'availability' | 'consent' | 'demographic' | 'other';
export interface BatchAnswer { question: string; answer: string; source: BatchAnswerSource; confidence: 'high' | 'medium' | 'low'; }
export interface BatchEligibilityDecision { key: BatchEligibilityKey; value: string; source: 'owner-profile' | 'owner-entered' | 'employer-posting'; confirmed: boolean; }
export interface BatchManifestItem {
  jobId: string; employer: string; title: string; sourceUrl: string; employerUrl: string;
  /** True only after the direct employer ATS destination has been verified, not copied from the source listing. */
  employerUrlVerified: boolean;
  cvAssetId: string; cvSha256: string; tailoredCvSha256?: string; coverLetterSha256: string; jobSnapshotSha256?: string;
  answers: BatchAnswer[]; answersComplete: boolean; eligibility: BatchEligibilityDecision[]; eligible: boolean; readyForApproval?: boolean; blockers: string[];
}
export interface BatchManifest { version: 1; ownerId: string; createdAt: string; items: BatchManifestItem[]; }
export interface BatchApproval { manifestSha256: string; ownerId: string; approvedAt: string; }
const SHA256 = /^[a-f0-9]{64}$/i;
const HTTPS = /^https:\/\//i;
const REQUIRED_ELIGIBILITY: BatchEligibilityKey[] = ['location', 'workAuthorization', 'sponsorship', 'salary', 'availability', 'consent'];
const clean = (s: string) => s.trim().replace(/\r\n?/g, '\n');
function canonicalValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalValue);
  if (value && typeof value === 'object') {
    const o = value as Record<string, unknown>;
    return Object.fromEntries(Object.keys(o).sort().map((key) => [key, canonicalValue(o[key])]));
  }
  return value;
}
export function canonicalBatchManifest(manifest: BatchManifest): string {
  return JSON.stringify(canonicalValue(manifest));
}

// Firestore may reorder map keys but must never alter ordered answers or provenance.
export function sameApprovedAnswers(live: unknown, approved: BatchAnswer[]): boolean {
  return JSON.stringify(canonicalValue(live)) === JSON.stringify(canonicalValue(approved));
}

export interface BatchJobSnapshot {
  revision?: Record<string, unknown>;
  jobId: string; title: string; employer: string; sourceUrl: string; employerUrl: string;
  description: string; salary: string; location: string; postedAt: string; fetchedAt: string; status: string;
}
// Include data previously omitted from the posting digest. An old approval
// cannot silently authorize a new document revision or different contact field.
export function currentBatchSnapshot(job: Job, employerUrl: string, cv: CVAsset, draft: ApplicationDraft) {
  return batchJobSnapshotSha256({
    jobId: job.id, title: job.title, employer: job.company, sourceUrl: job.url, employerUrl,
    description: job.description ?? '', salary: job.salary ?? '', location: job.location ?? '',
    postedAt: job.postedAt ?? '', fetchedAt: job.fetchedAt ?? '', status: job.status,
    revision: {
      remoteScope: job.remoteScope, remoteEvidence: job.remoteEvidence, active: job.active,
      cvId: cv.id, cvName: cv.fileName, category: cv.category, updatedAt: cv.updatedAt,
      storageSha256: cv.storageSha256, size: cv.size,
      draftId: draft.id, answerIds: draft.answers.map(a => a.id)
    }
  });
}
export async function batchJobSnapshotSha256(snapshot: BatchJobSnapshot): Promise<string> {
  if (!globalThis.crypto?.subtle) throw new Error('Secure SHA-256 is unavailable.');
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(canonicalValue(snapshot))));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}
export function validateBatchManifest(manifest: BatchManifest): string[] {
  const errors: string[] = [];
  if (manifest.version !== 1) errors.push('Unsupported batch manifest version.');
  if (!clean(manifest.ownerId)) errors.push('Owner identity is required.');
  if (!Number.isFinite(Date.parse(manifest.createdAt))) errors.push('Manifest creation time is invalid.');
  if (!Array.isArray(manifest.items) || !manifest.items.length) errors.push('The batch must contain at least one application.');
  const seen = new Set<string>();
  for (const item of manifest.items ?? []) {
    if (!clean(item.jobId)) errors.push('Every application needs a stable job ID.');
    if (seen.has(item.jobId)) errors.push(`Duplicate job ID: ${item.jobId}`);
    seen.add(item.jobId);
    if (!clean(item.employer) || !clean(item.title)) errors.push(`Application ${item.jobId} is missing employer or title.`);
    if (!HTTPS.test(item.sourceUrl) || !HTTPS.test(item.employerUrl)) errors.push(`Application ${item.jobId} needs HTTPS source and employer URLs.`);
    if (item.eligible && !item.employerUrlVerified) errors.push(`Application ${item.jobId} cannot be eligible without a verified direct employer ATS destination.`);
    const employerTarget = posting(item.employerUrl);
    if (item.eligible && (!employerTarget || ['wwr','uxjobs','himalayas'].includes(employerTarget.site))) errors.push(`Application ${item.jobId} does not have a supported direct employer ATS destination.`);
    if (item.eligible && item.sourceUrl.trim() === item.employerUrl.trim() && employerTarget?.site !== 'linkedin') errors.push(`Application ${item.jobId} cannot use its source listing URL as the employer destination.`);
    if (!clean(item.cvAssetId) || !SHA256.test(item.cvSha256) || !SHA256.test(item.coverLetterSha256)) errors.push(`Application ${item.jobId} needs byte-verified CV and cover letter hashes.`);
    if (item.eligible && !SHA256.test(item.jobSnapshotSha256 ?? '')) errors.push(`Application ${item.jobId} needs a hash-bound posting snapshot.`);
    if (item.tailoredCvSha256 && !SHA256.test(item.tailoredCvSha256)) errors.push(`Application ${item.jobId} has an invalid tailored CV hash.`);
    const keys = item.eligibility.map((d) => d.key);
    if (new Set(keys).size !== keys.length) errors.push(`Application ${item.jobId} has duplicate eligibility decisions.`);
    const missingDecisions = REQUIRED_ELIGIBILITY.filter((key) => {
      const decision = item.eligibility.find((d) => d.key === key);
      return !decision || !decision.confirmed || !clean(decision.value);
    });
    if (item.eligible && missingDecisions.length) errors.push(`Application ${item.jobId} is missing confirmed eligibility or consent decisions: ${missingDecisions.join(', ')}.`);
    if (item.eligible && item.eligibility.some((d) => !d.confirmed || !clean(d.value))) errors.push(`Application ${item.jobId} contains an unconfirmed eligibility, demographic, or consent decision.`);
    if (item.eligible && !item.answersComplete) errors.push(`Application ${item.jobId} has unresolved employer answers.`);
    if (item.eligible && item.blockers.length) errors.push(`Application ${item.jobId} is eligible despite blockers.`);
    if (!item.eligible && !item.blockers.length) errors.push(`Application ${item.jobId} is blocked but has no recorded blocker reason.`);
  }
  return errors;
}
export async function batchManifestSha256(manifest: BatchManifest): Promise<string> {
  const errors = validateBatchManifest(manifest);
  if (errors.length) throw new Error(errors.join(' '));
  if (!globalThis.crypto?.subtle) throw new Error('Secure SHA-256 is unavailable.');
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonicalBatchManifest(manifest)));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}
export async function approveBatch(manifest: BatchManifest, ownerId: string, approvedAt = new Date().toISOString()): Promise<BatchApproval> {
  if (clean(ownerId) !== clean(manifest.ownerId)) throw new Error('Only the manifest owner may approve this batch.');
  if (!Number.isFinite(Date.parse(approvedAt))) throw new Error('Approval timestamp is invalid.');
  return { manifestSha256: await batchManifestSha256(manifest), ownerId, approvedAt };
}
export async function verifyBatchApproval(manifest: BatchManifest, approval: BatchApproval, ownerId: string): Promise<boolean> {
  if (clean(ownerId) !== clean(approval.ownerId) || clean(ownerId) !== clean(manifest.ownerId)) return false;
  try { return await batchManifestSha256(manifest) === approval.manifestSha256; } catch { return false; }
}
export async function eligibleApprovedItems(manifest: BatchManifest, approval: BatchApproval, ownerId: string) {
  if (!await verifyBatchApproval(manifest, approval, ownerId)) return [];
  return manifest.items.filter((item) => item.eligible && item.blockers.length === 0 && item.employerUrlVerified && item.answersComplete &&
    REQUIRED_ELIGIBILITY.every((key) => item.eligibility.some((d) => d.key === key && d.confirmed && clean(d.value))) &&
    !!posting(item.employerUrl) && !['wwr','uxjobs','himalayas'].includes(posting(item.employerUrl)!.site) &&
    HTTPS.test(item.employerUrl) && SHA256.test(item.cvSha256) && SHA256.test(item.coverLetterSha256) && SHA256.test(item.jobSnapshotSha256 ?? ''));
}

export type BatchExecutionStatus = 'queued' | 'running' | 'blocked' | 'prepared' | 'submitted' | 'confirmed' | 'uncertain';
export interface BatchExecutionItem {
  jobId: string;
  status: BatchExecutionStatus;
  updatedAt: string;
  receiptId?: string;
  receiptMessage?: string;
  blocker?: string;
  retryAuthorizedBy?: string;
  retryAuthorizedAt?: string;
}
export interface StoredApplicationBatch {
  id: string;
  manifest: BatchManifest;
  manifestSha256: string;
  approval?: BatchApproval;
  state: 'draft' | 'approved' | 'running' | 'completed' | 'partial' | 'blocked';
  execution: Record<string, BatchExecutionItem>;
  createdAt: string;
  updatedAt: string;
}

/** A stored approval is usable only for its exact immutable manifest and owner. */
export function storedBatchApprovalMatches(batch: StoredApplicationBatch, ownerId: string): boolean {
  return !!batch.approval &&
    batch.approval.ownerId === ownerId &&
    batch.manifest.ownerId === ownerId &&
    batch.approval.manifestSha256 === batch.manifestSha256;
}


export type VerifiedBatchResult =
  | { ok: true; digest: string; eligibleItems: BatchManifestItem[] }
  | { ok: false; reason: string };

/**
 * Runner-side verification. The stored digest is not trusted: recompute it from
 * the complete canonical manifest and compare it independently with both stored
 * digest fields and the authenticated workspace owner.
 */
export async function verifyStoredApplicationBatch(
  batch: StoredApplicationBatch,
  authenticatedOwnerId: string
): Promise<VerifiedBatchResult> {
  if (!authenticatedOwnerId.trim()) return { ok: false, reason: 'Authenticated owner identity is missing.' };
  if (!batch || !batch.id || !batch.manifest || !batch.approval) {
    return { ok: false, reason: 'The stored batch or its owner approval is missing.' };
  }
  if (!['approved', 'running', 'partial'].includes(batch.state)) {
    return { ok: false, reason: 'The batch is not in an executable or recoverable state.' };
  }
  if (batch.manifest.ownerId !== authenticatedOwnerId || batch.approval.ownerId !== authenticatedOwnerId) {
    return { ok: false, reason: 'The authenticated owner does not match the manifest and approval owner.' };
  }
  let digest: string;
  try {
    digest = await batchManifestSha256(batch.manifest);
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : 'The manifest is invalid.' };
  }
  if (digest !== batch.manifestSha256 || digest !== batch.approval.manifestSha256) {
    return { ok: false, reason: 'The manifest changed after approval. Rebuild and approve a new batch.' };
  }
  const knownJobs = new Set(batch.manifest.items.map((item) => item.jobId));
  for (const [jobId, execution] of Object.entries(batch.execution ?? {})) {
    if (!knownJobs.has(jobId) || execution.jobId !== jobId) {
      return { ok: false, reason: 'Execution state contains a job outside the approved manifest.' };
    }
    if (!Number.isFinite(Date.parse(execution.updatedAt)) ||
        !['queued', 'running', 'blocked', 'prepared', 'submitted', 'confirmed', 'uncertain'].includes(execution.status) ||
        ((execution.retryAuthorizedBy || execution.retryAuthorizedAt) &&
          (execution.retryAuthorizedBy !== authenticatedOwnerId || !Number.isFinite(Date.parse(execution.retryAuthorizedAt ?? ''))))) {
      return { ok: false, reason: 'Execution state contains an invalid status or timestamp.' };
    }
  }
  const eligibleItems = await eligibleApprovedItems(batch.manifest, batch.approval, authenticatedOwnerId);
  for (const item of eligibleItems) {
    if (!batch.execution?.[item.jobId]) {
      return { ok: false, reason: `Eligible application ${item.jobId} has no persisted queue state; execution is refused.` };
    }
  }
  return { ok: true, digest, eligibleItems };
}
