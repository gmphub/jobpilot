/**
 * Pre-Apply tailored-CV review and approval.
 *
 * The PDF is generated before Apply, audited as the exact bytes that will be sent, hashed, and
 * approved explicitly. This checks the contract that makes that safe: identical inputs give
 * identical bytes, any input change changes the content key and invalidates the approval, and the
 * bytes verified at send time either match the approved SHA-256 or nothing is served.
 *
 * Pure logic only — plain tsx, node:assert/strict, no browser.
 * Run: ./node_modules/.bin/tsx scripts/test-tailored-review.mts
 */
import assert from 'node:assert/strict';
// @ts-expect-error — legacy Node build ships without types here
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { buildTailoredCv, tailoredContentKey, tailoredFileName } from '../src/lib/tailoredCv.ts';
import {
  prepareTailoredReview,
  sha256Hex,
  tailoredApprovalFromReview,
  tailoredApprovalIssue,
  tailoredApprovalStatus,
  verifyApprovedTailored
} from '../src/lib/tailoredReview.ts';
import { useStore } from '../src/store/useStore.ts';
import type { CVAsset, Job } from '../src/types/index.ts';

const profile = { ...useStore.getState().profile, name: 'Gian Mario Pintus', email: 'owner@example.org', phone: '+39 333 000 0000' };
const cv: CVAsset = {
  id: 'cv:master',
  label: 'Master CV',
  category: 'lxd',
  fileName: 'Gian_Mario_Pintus_LearningExperience_EN.pdf',
  active: true,
  isMaster: true,
  defaultForCategories: ['lxd'],
  profile,
  createdAt: '',
  updatedAt: ''
} as CVAsset;
const job = {
  id: 'job:1',
  title: 'Learning Architect',
  company: 'Code Path',
  description: 'Own the learner experience, learner journeys, adult learning, Figma, LMS and storyboards.',
  tags: [],
  tailoredSummary: undefined,
  tailoredBullets: undefined
} as unknown as Job;

// ---- Determinism: the same inputs must produce the same bytes, or no hash could be approved ----
const first = buildTailoredCv(job, cv);
const second = buildTailoredCv(job, cv);
assert.equal(Buffer.compare(Buffer.from(first.bytes), Buffer.from(second.bytes)), 0, 'two builds of the same inputs are byte-identical');
assert.equal(await sha256Hex(first.bytes), await sha256Hex(second.bytes));
assert.equal(first.contentKey, second.contentKey);
assert.equal(first.fileId, second.contentKey, 'the trailer /ID is derived from the content key');
assert.match(first.fileId, /^[a-f0-9]{32}$/);

// Any input that shapes the PDF changes the content key (and so invalidates an approval).
const otherJob = { ...job, description: job.description + ' SCORM.' } as Job;
assert.notEqual(tailoredContentKey(job, cv), tailoredContentKey(otherJob, cv), 'job text is part of the identity');
assert.notEqual(tailoredContentKey(job, cv), tailoredContentKey({ ...job, tailoredSummary: 'Owner text' } as Job, cv));
assert.notEqual(tailoredContentKey(job, cv), tailoredContentKey(job, { ...cv, profile: { ...profile, summary: 'Different summary' } }));

// ---- The review audits the exact PDF bytes and reports evidence separately from gaps ----
const review = await prepareTailoredReview(job, cv, `${job.title} ${job.description}`, pdfjs);
assert.equal(review.fileName, tailoredFileName(cv, job));
assert.equal(review.sha256, await sha256Hex(review.bytes), 'the displayed hash is the hash of the displayed bytes');
assert.equal(review.sizeBytes, review.bytes.length);
assert.equal(review.contentKey, first.contentKey);
assert.equal(review.cvAssetId, cv.id);
assert.equal(review.jobId, job.id);
assert.ok(review.audit.textLength > 0, 'the audit read the real text layer');
assert.ok(review.audit.coverage, 'a posting was supplied, so coverage is checked, never shown as 0% without one');
assert.ok(Array.isArray(review.evidence.matched) && Array.isArray(review.evidence.missing));
assert.equal(review.evidence.pdfCoverageChecked, true);
assert.deepEqual(review.evidence.pdfMatched, review.audit.coverage?.matched);
assert.deepEqual(review.evidence.pdfMissing, review.audit.coverage?.missing);
assert.ok(review.evidence.gapAdvice.length <= 6, 'gap advice is bounded and only for real gaps');
assert.equal(review.evidence.gapAdvice.length, Math.min(6, review.evidence.missing.length));
assert.ok(!review.evidence.matched.some((item) => review.evidence.missing.includes(item)), 'a competency is either evidenced or a gap, never both');
assert.equal(review.changes.tailoredSummary, first.summary);
assert.equal(review.changes.originalSummary, profile.summary);
assert.ok(review.changes.originalBulletCount >= review.changes.selectedBulletCount);

// Preparing again is stable: the same review, not a new random document.
const again = await prepareTailoredReview(job, cv, `${job.title} ${job.description}`, pdfjs);
assert.equal(again.sha256, review.sha256, 'reopening the review reproduces the same PDF');
assert.equal(Buffer.compare(Buffer.from(again.bytes), Buffer.from(review.bytes)), 0);

// ---- Approval validity ----
assert.match(tailoredApprovalIssue(job, cv, undefined) ?? '', /review and approve/i, 'no approval blocks Apply');
const approval = tailoredApprovalFromReview(review, '2026-12-18T18:00:00.000Z');
assert.equal(tailoredApprovalIssue(job, cv, approval), undefined, 'a fresh approval is valid');
assert.equal(tailoredApprovalStatus(job, cv, approval, review), undefined);
assert.match(tailoredApprovalIssue(otherJob, cv, approval) ?? '', /changed/i, 'changed job text invalidates the approval');
assert.match(tailoredApprovalIssue(job, { ...cv, id: 'cv:other' }, approval) ?? '', /different job or CV/i);
assert.match(tailoredApprovalIssue(job, cv, { ...approval, sha256: 'not-a-hash' }) ?? '', /invalid/i);
assert.match(tailoredApprovalIssue(job, cv, { ...approval, fileId: 'zzz' }) ?? '', /invalid/i);
assert.match(tailoredApprovalIssue(job, cv, { ...approval, sizeBytes: 0 }) ?? '', /invalid/i);
assert.match(tailoredApprovalIssue(job, cv, { ...approval, fileName: 'other.pdf' }) ?? '', /filename changed/i);
assert.match(tailoredApprovalIssue(job, cv, { ...approval, approvedAt: 'not a date' }) ?? '', /invalid metadata/i);
assert.match(
  tailoredApprovalStatus(job, cv, approval, { ...review, sha256: 'f'.repeat(64) }) ?? '',
  /changed since approval/i,
  'the on-screen document must be the approved one, not only the same inputs'
);

// ---- Send-time verification: exact approved bytes or nothing ----
const verified = await verifyApprovedTailored(job, cv, approval);
assert.equal(verified.ok, true, verified.ok ? '' : verified.reason);
if (verified.ok) {
  assert.equal(verified.sha256, approval.sha256);
  assert.equal(verified.fileName, approval.fileName);
  assert.equal(Buffer.compare(Buffer.from(verified.bytes), Buffer.from(review.bytes)), 0, 'the served bytes are the reviewed bytes');
}
const flipped = approval.sha256[0] === 'a' ? 'b' : 'a';
const tampered = await verifyApprovedTailored(job, cv, { ...approval, sha256: flipped + approval.sha256.slice(1) });
assert.equal(tampered.ok, false);
assert.match(tampered.ok ? '' : tampered.reason, /SHA-256|does not match/i, 'a hash mismatch serves nothing');
const resized = await verifyApprovedTailored(job, cv, { ...approval, sizeBytes: approval.sizeBytes + 1 });
assert.equal(resized.ok, false);
assert.match(resized.ok ? '' : resized.reason, /does not match/i);
const staleJob = await verifyApprovedTailored(otherJob, cv, approval);
assert.equal(staleJob.ok, false);
const noApproval = await verifyApprovedTailored(job, cv, undefined);
assert.equal(noApproval.ok, false);

console.log('tailored review checks passed: deterministic bytes, exact-byte audit, evidence vs gaps, approval invalidation, verified serving.');
