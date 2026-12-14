/**
 * Job-deletion tombstones across scans and remote (cross-device / cross-account) merges.
 * Complements test-sync-merge.mts, which covers CV tombstones, status/draft precedence and clocks.
 */
import { strict as assert } from 'node:assert';
import { useStore } from '../src/store/useStore.ts';
import type { Job } from '../src/types/index.ts';

const job = (id: string, overrides: Partial<Job> = {}): Job => ({
  id,
  source: 'Test board',
  externalId: id.split(':')[1] ?? id,
  title: 'Learning Experience Designer',
  company: `Company ${id}`,
  location: 'Remote',
  remoteScope: 'worldwide',
  remoteEvidence: 'Worldwide remote',
  url: `https://example.test/${id}`,
  description: 'Design learning experiences.',
  tags: ['learning'],
  fetchedAt: '2026-12-08T10:00:00.000Z',
  status: 'new',
  notes: '',
  research: '',
  timeline: [],
  contacts: [],
  ...overrides
});

const ids = () => useStore.getState().jobs.map((item) => item.id).sort();
const reset = () => useStore.getState().resetAll();

// 1. A locally deleted job is tombstoned and a later remote copy cannot resurrect it.
reset();
useStore.setState({ jobs: [job('board:a'), job('board:b')] });
useStore.getState().removeJob('board:a');
assert.deepEqual(ids(), ['board:b']);
assert.ok(useStore.getState().deletedJobIds.includes('board:a'), 'removeJob records a tombstone');
useStore.getState().mergeRemoteState({ jobs: [job('board:a', { fetchedAt: '2026-12-09T10:00:00.000Z' }), job('board:b')] });
assert.deepEqual(ids(), ['board:b'], 'a stale remote copy must not resurrect a deleted job');

// 2. A scan (upsertJobs) re-fetching a deleted job must not bring it back either.
const scan = useStore.getState().upsertJobs([job('board:a', { fetchedAt: '2026-12-10T10:00:00.000Z' }), job('board:new')]);
assert.deepEqual(ids(), ['board:b', 'board:new'], 'a later scan must respect the tombstone but still add genuinely new jobs');
assert.deepEqual(scan, { added: 1, updated: 0 }, 'a skipped tombstoned job is not counted as added');

// 3. A tombstone arriving from the remote deletes the local copy and is kept locally.
reset();
useStore.setState({ jobs: [job('board:a'), job('board:b')] });
useStore.getState().mergeRemoteState({ deletedJobIds: ['board:a'] });
assert.deepEqual(ids(), ['board:b'], 'a remote tombstone removes the local job');
assert.ok(useStore.getState().deletedJobIds.includes('board:a'), 'remote tombstones are adopted locally');

// 4. Merging is idempotent: applying the same remote twice changes nothing.
const remote = { jobs: [job('board:c'), job('board:b', { notes: 'remote note' })], deletedJobIds: ['board:a'] };
useStore.getState().mergeRemoteState(remote);
const once = JSON.stringify({ jobs: useStore.getState().jobs, deleted: [...useStore.getState().deletedJobIds].sort() });
useStore.getState().mergeRemoteState(remote);
const twice = JSON.stringify({ jobs: useStore.getState().jobs, deleted: [...useStore.getState().deletedJobIds].sort() });
assert.equal(twice, once, 'merging the same remote state twice must be a no-op');

// 5. Order independence for two writers (two devices, or the two owner accounts of one workspace):
//    tombstones are unions, so the surviving job set must not depend on arrival order.
const deviceA = { jobs: [job('board:x'), job('board:y')], deletedJobIds: ['board:z'] };
const deviceB = { jobs: [job('board:y'), job('board:z')], deletedJobIds: ['board:x'] };
const survivors = (first: typeof deviceA, second: typeof deviceA) => {
  reset();
  useStore.getState().mergeRemoteState(first);
  useStore.getState().mergeRemoteState(second);
  return { jobs: ids(), deleted: [...useStore.getState().deletedJobIds].sort() };
};
const ab = survivors(deviceA, deviceB);
const ba = survivors(deviceB, deviceA);
assert.deepEqual(ab, ba, 'merge result must not depend on which writer arrives first');
assert.deepEqual(ab.jobs, ['board:y'], 'only the job nobody deleted survives');
assert.deepEqual(ab.deleted, ['board:x', 'board:z'], 'tombstones from both writers are kept');

// 6. Garbage in remote data must not crash the merge or wipe local data.
reset();
useStore.setState({ jobs: [job('board:keep')] });
useStore.getState().mergeRemoteState({ deletedJobIds: undefined, jobs: undefined } as never);
assert.deepEqual(ids(), ['board:keep'], 'a remote document with missing arrays leaves local data intact');

console.log('sync tombstone checks passed');
