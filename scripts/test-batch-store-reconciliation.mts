import assert from 'node:assert/strict';
import { approveBatch, type BatchManifest, type StoredApplicationBatch } from '../src/lib/batchApproval.ts';
import { useStore } from '../src/store/useStore.ts';
import type { ApplicationDraft, Job } from '../src/types/index.ts';

const now = '2026-12-21T12:00:00.000Z';
const makeJob = (id: string): Job => ({
  id, source: 'fixture', externalId: id, title: 'Learning Designer', company: 'Example Employer',
  location: 'Remote', remoteScope: 'worldwide', remoteEvidence: 'Fixture says worldwide remote',
  applyUrl: 'https://boards.greenhouse.io/example/jobs/1', url: 'https://www.linkedin.com/jobs/view/1',
  description: 'Learning design role', tags: [], fetchedAt: now, status: 'saved', notes: '', research: '',
  timeline: [], contacts: [], applicationDraftId: 'draft-' + id
});
const makeDraft = (jobId: string): ApplicationDraft => ({
  id: 'draft-' + jobId, jobId, ats: 'greenhouse', state: 'submission-uncertain',
  cvAssetId: 'cv-1', answers: [], checks: [], decision: {} as ApplicationDraft['decision'],
  uploads: [], evidence: [], blockers: [], warnings: [], selectedReason: '', createdAt: now, updatedAt: now,
  sendAttempt: { id: 'receipt-' + jobId, url: 'https://boards.greenhouse.io/example/jobs/1', status: 'uncertain', message: 'Connection lost' }
});
const makeBatch = async (jobId: string): Promise<StoredApplicationBatch> => {
  const manifest: BatchManifest = {
    version: 1, ownerId: 'owner-1', createdAt: now,
    items: [{
      jobId, employer: 'Example Employer', title: 'Learning Designer',
      sourceUrl: 'https://www.linkedin.com/jobs/view/1', employerUrl: 'https://boards.greenhouse.io/example/jobs/1',
      employerUrlVerified: true, cvAssetId: 'cv-1', cvSha256: 'a'.repeat(64),
      coverLetterSha256: 'b'.repeat(64), jobSnapshotSha256: 'c'.repeat(64),
      answers: [], answersComplete: true,
      eligibility: [
        { key: 'location', value: 'Remote', source: 'employer-posting', confirmed: true },
        { key: 'workAuthorization', value: 'Owner confirmed', source: 'owner-profile', confirmed: true },
        { key: 'sponsorship', value: 'No sponsorship', source: 'owner-profile', confirmed: true },
        { key: 'salary', value: 'Owner decision', source: 'owner-profile', confirmed: true },
        { key: 'availability', value: 'Immediate', source: 'owner-profile', confirmed: true },
        { key: 'consent', value: 'Exact batch approved', source: 'owner-entered', confirmed: true }
      ], eligible: true, blockers: []
    }]
  };
  const approval = await approveBatch(manifest, 'owner-1', now);
  return {
    id: 'batch-' + jobId, manifest, manifestSha256: approval.manifestSha256, approval,
    state: 'partial',
    execution: { [jobId]: { jobId, status: 'uncertain', updatedAt: now, receiptId: 'receipt-' + jobId } },
    createdAt: now, updatedAt: now
  };
};

useStore.getState().resetAll();
const jobA = makeJob('job-a');
const draftA = makeDraft('job-a');
const batchA = await makeBatch('job-a');
useStore.setState({ jobs: [jobA], applicationDrafts: { [draftA.id]: draftA }, applicationBatches: { [batchA.id]: batchA } });
assert.equal(useStore.getState().resolveApplicationBatchItem(batchA.id, 'job-a', 'wrong-owner', 'confirmed'), false);
assert.equal(useStore.getState().resolveApplicationBatchItem(batchA.id, 'job-a', 'owner-1', 'confirmed'), true);
assert.equal(useStore.getState().applicationDrafts[draftA.id].sendAttempt?.status, 'confirmed');
assert.equal(useStore.getState().jobs[0].status, 'applied');
assert.equal(useStore.getState().applicationBatches[batchA.id].execution['job-a'].status, 'confirmed');
assert.equal(useStore.getState().applicationBatches[batchA.id].state, 'completed');

useStore.getState().resetAll();
const jobB = makeJob('job-b');
const draftB = makeDraft('job-b');
const batchB = await makeBatch('job-b');
useStore.setState({ jobs: [jobB], applicationDrafts: { [draftB.id]: draftB }, applicationBatches: { [batchB.id]: batchB } });
assert.equal(useStore.getState().resolveApplicationBatchItem(batchB.id, 'job-b', 'owner-1', 'not-submitted'), true);
assert.equal(useStore.getState().applicationDrafts[draftB.id].sendAttempt, undefined);
assert.equal(useStore.getState().applicationBatches[batchB.id].execution['job-b'].status, 'queued');
assert.equal(useStore.getState().applicationBatches[batchB.id].execution['job-b'].retryAuthorizedBy, 'owner-1');
assert.equal(useStore.getState().applicationBatches[batchB.id].execution['job-b'].receiptId, 'receipt-job-b');
assert.equal(useStore.getState().applicationBatches[batchB.id].state, 'approved');
assert.ok(useStore.getState().applicationDrafts[draftB.id].evidence.some(e =>
  e.id === `batch-retry:${batchB.id}:job-b:receipt-job-b` && e.source === 'user-entered'));

useStore.getState().resetAll();
const jobC = makeJob('job-c');
const draftC = makeDraft('job-c');
draftC.sendAttempt = { id: 'selection-c', url: 'https://boards.greenhouse.io/example/jobs/1', status: 'pending', message: 'Ready to submit' };
const batchC = await makeBatch('job-c');
batchC.execution['job-c'] = { jobId: 'job-c', status: 'running', updatedAt: now, receiptId: 'selection-c' };
useStore.setState({ jobs: [jobC], applicationDrafts: { [draftC.id]: draftC }, applicationBatches: { [batchC.id]: batchC } });
assert.equal(useStore.getState().recoverApplicationBatchBeforeSubmit(batchC.id, 'job-c', 'wrong-selection', 'owner-1'), false);
assert.equal(useStore.getState().recoverApplicationBatchBeforeSubmit(batchC.id, 'job-c', 'selection-c', 'wrong-owner'), false);
assert.equal(useStore.getState().recoverApplicationBatchBeforeSubmit(batchC.id, 'job-c', 'selection-c', 'owner-1'), true);
assert.equal(useStore.getState().applicationDrafts[draftC.id].sendAttempt, undefined);
assert.equal(useStore.getState().applicationBatches[batchC.id].execution['job-c'].status, 'queued');
console.log('Batch store reconciliation checks passed: owner-bound manual confirmation and explicit no-submit retry.');
