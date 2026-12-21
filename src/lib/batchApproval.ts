import { posting } from './posting';
export type BatchAnswerSource = 'profile' | 'cv' | 'user-entered' | 'generated' | 'jobpilot-generated' | 'linkedin' | 'website';
export type BatchEligibilityKey = 'location' | 'workAuthorization' | 'sponsorship' | 'salary' | 'availability' | 'consent' | 'demographic' | 'other';
export interface BatchAnswer { question: string; answer: string; source: BatchAnswerSource; confidence: 'high' | 'medium' | 'low'; }
export interface BatchEligibilityDecision { key: BatchEligibilityKey; value: string; source: 'owner-profile' | 'owner-entered' | 'employer-posting'; confirmed: boolean; }
export interface BatchManifestItem {
  jobId: string; draftId: string; employer: string; title: string; sourceUrl: string; employerUrl: string;
  /** True only after the direct employer ATS destination has been verified, not copied from the source listing. */
  employerUrlVerified: boolean;
  cvAssetId: string; cvFileName?: string; cvSha256: string; tailoredCvSha256?: string;
  coverLetterText?: string; coverLetterSha256: string;
  postingStatus?: 'active' | 'closed' | 'unknown'; postingFreshness?: 'fresh' | 'stale' | 'unknown';
  ownerIdentity?: { name: string; email: string; phone?: string; location?: string; linkedin?: string; portfolio?: string };
  professionalContext?: {
    summary: string; skills: string[]; tools: string[]; languages: { name: string; level: string }[];
    experiences: { role: string; organisation: string; period: string; bullets: string[] }[];
    education: { degree: string; institution: string; period: string }[]; certifications: string[];
    portfolio: string; linkedin: string; targetRole: string; company: string; jobDescription: string;
  };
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

export function canonicalBatchManifestItem(item: BatchManifestItem): string {
  return JSON.stringify(canonicalValue(item));
}
export function validateBatchManifest(manifest: BatchManifest): string[] {
  const errors: string[] = [];
  if (manifest.version !== 1) errors.push('Unsupported batch manifest version.');
  if (!clean(manifest.ownerId)) errors.push('Owner identity is required.');
  if (!Number.isFinite(Date.parse(manifest.createdAt))) errors.push('Manifest creation time is invalid.');
  if (!Array.isArray(manifest.items) || !manifest.items.length) errors.push('The batch must contain at least one application.');
  const seen = new Set<string>();
  for (const item of manifest.items ?? []) {
    if (!clean(item.jobId) || !clean(item.draftId)) errors.push('Every application needs stable job and draft IDs.');
    if (seen.has(item.jobId)) errors.push(`Duplicate job ID: ${item.jobId}`);
    seen.add(item.jobId);
    if (!clean(item.employer) || !clean(item.title)) errors.push(`Application ${item.jobId} is missing employer or title.`);
    if (!HTTPS.test(item.sourceUrl) || !HTTPS.test(item.employerUrl)) errors.push(`Application ${item.jobId} needs HTTPS source and employer URLs.`);
    if (item.eligible && !item.employerUrlVerified) errors.push(`Application ${item.jobId} cannot be eligible without a verified direct employer ATS destination.`);
    const employerTarget = posting(item.employerUrl);
    if (item.eligible && (!employerTarget || employerTarget.site === 'wwr')) errors.push(`Application ${item.jobId} does not have a supported direct employer ATS destination.`);
    if (item.eligible && item.sourceUrl.trim() === item.employerUrl.trim() && employerTarget?.site !== 'linkedin') errors.push(`Application ${item.jobId} cannot use its source listing URL as the employer destination.`);
    if (!clean(item.cvAssetId) || !SHA256.test(item.cvSha256) || !SHA256.test(item.coverLetterSha256)) errors.push(`Application ${item.jobId} needs byte-verified CV and cover letter hashes.`);
    if (item.eligible && (!clean(item.cvFileName ?? '') || !item.coverLetterText?.trim() || !item.ownerIdentity?.name.trim() || !item.ownerIdentity?.email.includes('@') || !item.professionalContext)) errors.push(`Application ${item.jobId} is missing the approved CV filename, cover letter text, owner identity or professional context.`);
    if (item.eligible && (item.postingStatus !== 'active' || item.postingFreshness !== 'fresh')) errors.push(`Application ${item.jobId} is not a fresh, active posting.`);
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
export async function batchManifestItemSha256(item: BatchManifestItem): Promise<string> {
  if (!globalThis.crypto?.subtle) throw new Error('Secure SHA-256 is unavailable.');
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonicalBatchManifestItem(item)));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function batchManifestSha256(manifest: BatchManifest): Promise<string> {
  const errors = validateBatchManifest(manifest);
  if (errors.length) throw new Error(errors.join(' '));
  if (!globalThis.crypto?.subtle) throw new Error('Secure SHA-256 is unavailable.');
  for (const item of manifest.items) {
    if (item.eligible && item.coverLetterText !== undefined) {
      const letterDigest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(item.coverLetterText));
      const letterHash = Array.from(new Uint8Array(letterDigest), (b) => b.toString(16).padStart(2, '0')).join('');
      if (letterHash !== item.coverLetterSha256) throw new Error(`Application ${item.jobId} cover-letter bytes do not match the reviewed SHA-256.`);
    }
  }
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
    !!posting(item.employerUrl) && posting(item.employerUrl)?.site !== 'wwr' &&
    HTTPS.test(item.employerUrl) && SHA256.test(item.cvSha256) && SHA256.test(item.coverLetterSha256));
}

export type BatchExecutionStatus = 'queued' | 'running' | 'blocked' | 'submitted' | 'confirmed' | 'uncertain';
export interface BatchExecutionItem {
  jobId: string;
  status: BatchExecutionStatus;
  updatedAt: string;
  receiptId?: string;
  receiptMessage?: string;
  blocker?: string;
}
export interface StoredApplicationBatch {
  id: string;
  manifest: BatchManifest;
  manifestSha256: string;
  /** Per-item canonical digests used to reject stale or cross-batch receipts. */
  itemDigests: Record<string, string>;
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
