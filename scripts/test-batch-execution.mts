import assert from 'node:assert/strict';
import { approveBatch, type BatchManifest, type StoredApplicationBatch } from '../src/lib/batchApproval.ts';
import { runApprovedBatch } from '../runner/batchExecution.mts';
import type { Receipt } from '../src/lib/selectedSubmission';

const manifest: BatchManifest = {
  version: 1, ownerId: 'owner-1', createdAt: '2026-12-21T12:00:00.000Z',
  items: [
    { jobId: 'job-a', employer: 'Example A', title: 'Designer', sourceUrl: 'https://www.linkedin.com/jobs/view/1',
      employerUrl: 'https://boards.greenhouse.io/example/jobs/1', employerUrlVerified: true,
      cvAssetId: 'cv-1', cvSha256: 'a'.repeat(64), coverLetterSha256: 'b'.repeat(64), jobSnapshotSha256: 'c'.repeat(64),
      answers: [{ question: 'Why?', answer: 'Evidence', source: 'cv', confidence: 'high' }], answersComplete: true,
      eligibility: [
        { key: 'location', value: 'Remote from Italy', source: 'employer-posting', confirmed: true },
        { key: 'workAuthorization', value: 'Owner confirmed', source: 'owner-profile', confirmed: true },
        { key: 'sponsorship', value: 'No sponsorship', source: 'owner-profile', confirmed: true },
        { key: 'salary', value: 'Owner decision', source: 'owner-profile', confirmed: true },
        { key: 'availability', value: 'Immediate', source: 'owner-profile', confirmed: true },
        { key: 'consent', value: 'Exact batch approved', source: 'owner-entered', confirmed: true }
      ], eligible: true, blockers: [] },
    { jobId: 'job-b', employer: 'Example B', title: 'Designer', sourceUrl: 'https://www.linkedin.com/jobs/view/2',
      employerUrl: 'https://boards.greenhouse.io/example/jobs/2', employerUrlVerified: true,
      cvAssetId: 'cv-1', cvSha256: 'a'.repeat(64), coverLetterSha256: 'b'.repeat(64),
      answers: [], answersComplete: false,
      eligibility: [], eligible: false, blockers: ['Missing work authorisation'] }
  ]
};
const approval = await approveBatch(manifest, 'owner-1', '2026-12-21T12:01:00.000Z');
const batch: StoredApplicationBatch = {
  id: 'batch-1', manifest, manifestSha256: approval.manifestSha256, approval,
  state: 'approved', execution: { 'job-a': { jobId: 'job-a', status: 'queued', updatedAt: approval.approvedAt } },
  createdAt: approval.approvedAt, updatedAt: approval.approvedAt
};
const persisted: string[] = [];
const receipt: Receipt = { id: 'receipt-a', jobId: 'job-a', draftId: 'draft-a', url: manifest.items[0].employerUrl,
  at: approval.approvedAt, result: 'confirmed', message: 'Confirmed · Thank you for applying!' };
const result = await runApprovedBatch(batch, {
  ownerId: 'owner-1',
  execute: async () => receipt,
  persist: async (item) => { persisted.push(item.status); },
  now: () => approval.approvedAt
});
assert.deepEqual(result.confirmed, ['job-a']);
assert.deepEqual(result.blocked, ['job-b']);
assert.equal(result.state, 'completed', 'all eligible applications confirmed completes the batch');
assert.deepEqual(persisted, ['blocked', 'running', 'confirmed']);

let executions = 0;
const uncertainBatch: StoredApplicationBatch = {
  ...batch, state: 'partial',
  execution: { 'job-a': { jobId: 'job-a', status: 'uncertain', updatedAt: approval.approvedAt, receiptMessage: 'Connection lost' } }
};
const uncertain = await runApprovedBatch(uncertainBatch, {
  ownerId: 'owner-1',
  execute: async () => { executions += 1; return receipt; },
  reconcile: async () => ({ outcome: 'unknown', authoritative: false, message: 'Employer state unavailable' }),
  persist: async () => {},
  now: () => approval.approvedAt
});
assert.equal(executions, 0, 'uncertain submissions are never retried without authoritative reconciliation');
assert.deepEqual(uncertain.uncertain, ['job-a']);

for (const [label, suspect, authoritative] of [
  ['another job', {...receipt, jobId:'job-b'}, true],
  ['another posting', {...receipt, url:manifest.items[1].employerUrl}, true],
  ['another attempt', {...receipt, id:'other-id'}, true],
  ['no evidence', {...receipt, message:'Pending'}, true],
  ['unverified record', receipt, false]
] as const) {
  const prior = structuredClone(uncertainBatch);
  prior.execution['job-a'].receiptId = receipt.id;
  const outcome = await runApprovedBatch(prior, {
    ownerId:'owner-1', execute:async () => { executions++; return receipt; },
    reconcile:async () => ({outcome:'confirmed', authoritative, receipt:suspect}),
    persist:async () => {}
  });
  assert.deepEqual(outcome.uncertain, ['job-a'], label);
  assert.equal(executions,0);
}
const crossed = await runApprovedBatch(batch, {
  ownerId:'owner-1', execute:async () => ({...receipt, jobId:'job-b'}), persist:async () => {}
});
assert.deepEqual(crossed.uncertain, ['job-a']);
assert.equal(crossed.execution['job-a'].receiptId, undefined);

const tampered = structuredClone(batch);
tampered.manifest.items[0].title = 'Tampered title';
await assert.rejects(() => runApprovedBatch(tampered, {
  ownerId: 'owner-1', execute: async () => receipt, persist: async () => {}
}), /manifest changed after approval/i);
await assert.rejects(() => runApprovedBatch(batch, {
  ownerId: 'other-owner', execute: async () => receipt, persist: async () => {}
}), /owner/i);
console.log('Batch runner checks passed: owner/digest verification, per-job isolation, durable state transitions, and no blind retry.');
