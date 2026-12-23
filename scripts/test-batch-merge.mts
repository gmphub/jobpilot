import assert from 'node:assert/strict';
import { mergeApplicationBatches } from '../src/lib/workspaceData.ts';
import type { StoredApplicationBatch } from '../src/lib/batchApproval.ts';

const now = '2026-12-21T17:00:00.000Z';
const approval = { ownerId: 'owner-1', manifestSha256: 'a'.repeat(64), approvedAt: now };
const manifest = {
  version: 1 as const, ownerId: 'owner-1', createdAt: now,
  items: [
    { jobId: 'job-a', eligible: true },
    { jobId: 'job-b', eligible: true }
  ]
};
const batch = (execution: StoredApplicationBatch['execution'], updatedAt: string, digest = 'a'.repeat(64)) => ({
  id: 'batch-1', manifest, manifestSha256: digest,
  approval: digest === approval.manifestSha256 ? approval : { ...approval, manifestSha256: digest },
  state: 'partial' as const, execution, createdAt: now, updatedAt
}) as unknown as StoredApplicationBatch;

const local = batch({
  'job-a': { jobId: 'job-a', status: 'confirmed', updatedAt: '2026-12-21T17:00:01.000Z' }
}, '2026-12-21T17:00:01.000Z');
const remote = batch({
  'job-b': { jobId: 'job-b', status: 'confirmed', updatedAt: '2026-12-21T17:00:02.000Z' }
}, '2026-12-21T17:00:02.000Z');
const merged = mergeApplicationBatches({ 'batch-1': local }, { 'batch-1': remote })['batch-1'];
assert.equal(merged.execution['job-a'].status, 'confirmed', 'local job receipt survives a newer remote batch clock');
assert.equal(merged.execution['job-b'].status, 'confirmed', 'remote job receipt is merged independently');
assert.equal(merged.state, 'completed', 'merged batch state is derived from all eligible job receipts');

const differentManifest = batch({
  'job-a': { jobId: 'job-a', status: 'queued', updatedAt: '2026-12-21T17:00:03.000Z' }
}, '2026-12-21T17:00:03.000Z', 'b'.repeat(64));
const isolated = mergeApplicationBatches({ 'batch-1': merged }, { 'batch-1': differentManifest })['batch-1'];
assert.equal(isolated.manifestSha256, 'b'.repeat(64));
assert.deepEqual(Object.keys(isolated.execution), ['job-a'], 'different manifest digests are never merged together');
console.log('Batch sync merge checks passed: per-job receipt union, derived state, and digest isolation.');
