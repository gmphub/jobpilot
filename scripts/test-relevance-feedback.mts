import { strict as assert } from 'node:assert';

// Minimal localStorage so the store can load; reason-level semantics are exercised through the real store.
(globalThis as any).localStorage = (() => {
  const store = new Map<string, string>();
  return {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, String(value)),
    removeItem: (key: string) => void store.delete(key)
  };
})();

const { useStore } = await import('../src/store/useStore.ts');
const { isExcludedByFeedback, titleSignalsForFeedback } = await import('../src/lib/scoring.ts');

// Seed one job and mark it not-relevant with different reasons.
const job = {
  id: 'test:astrophysics-1', source: 'test', externalId: 'astrophysics-1', title: 'Online Astrophysics Teacher',
  company: 'Example School', location: 'Remote', remoteScope: 'worldwide' as const,
  remoteEvidence: 'Worldwide remote', url: 'https://example.com', tags: [], fetchedAt: new Date().toISOString(),
  status: 'new' as const, notes: '', research: '', timeline: [], contacts: []
};
useStore.setState((state) => ({
  jobs: [...state.jobs.filter((j) => j.id !== job.id), job],
  irrelevantFeedback: []
}));

useStore.getState().markJobNotRelevant(job.id, 'duplicate');
let feedbackLog = useStore.getState().irrelevantFeedback;
assert.equal(feedbackLog[0]?.reason, 'duplicate', 'reason should be recorded');
assert.deepEqual(feedbackLog[0]?.titleSignals, [], 'duplicate reason must not learn title signals');

useStore.setState((state) => ({ jobs: state.jobs.map((j) => (j.id === job.id ? { ...j, status: 'new' as const } : j)), irrelevantFeedback: [] }));
useStore.getState().markJobNotRelevant(job.id, 'role');
feedbackLog = useStore.getState().irrelevantFeedback;
assert.deepEqual(feedbackLog[0]?.titleSignals, ['astrophysics'], 'role reason keeps learned title signals');
assert.equal(useStore.getState().jobs.find((j) => j.id === job.id)?.status, 'dismissed', 'job is dismissed');

useStore.setState((state) => ({ jobs: state.jobs.map((j) => (j.id === job.id ? { ...j, status: 'new' as const } : j)), irrelevantFeedback: [] }));
useStore.getState().markJobNotRelevant(job.id, 'location');
feedbackLog = useStore.getState().irrelevantFeedback;
assert.deepEqual(feedbackLog[0]?.titleSignals, [], 'location reason must not learn title signals');

useStore.setState((state) => ({ jobs: state.jobs.map((j) => (j.id === job.id ? { ...j, status: 'new' as const } : j)), irrelevantFeedback: [] }));
useStore.getState().markJobNotRelevant(job.id, 'not-remote');
feedbackLog = useStore.getState().irrelevantFeedback;
assert.equal(feedbackLog[0]?.reason, 'not-remote', 'not-remote reason should be recorded');
assert.deepEqual(feedbackLog[0]?.titleSignals, [], 'not-remote reason must not learn title signals');
assert.equal(useStore.getState().jobs.find((j) => j.id === job.id)?.status, 'dismissed', 'not-remote dismisses the posting');

useStore.setState((state) => ({ jobs: state.jobs.map((j) => (j.id === job.id ? { ...j, status: 'new' as const } : j)), irrelevantFeedback: [] }));
useStore.getState().markJobNotRelevant(job.id);
feedbackLog = useStore.getState().irrelevantFeedback;
assert.equal(feedbackLog[0]?.reason, 'role', 'omitted reason defaults to role');

const { NOT_RELEVANT_REASONS, reasonLabel } = await import('../src/lib/notRelevant.ts');
assert.equal(reasonLabel('not-remote'), 'Not remote', 'not-remote has a menu label');
assert.equal(new Set(NOT_RELEVANT_REASONS.map((reason) => reason.id)).size, NOT_RELEVANT_REASONS.length, 'reason ids stay unique');
assert.equal(NOT_RELEVANT_REASONS.filter((reason) => reason.id === 'not-remote').length, 1, 'not-remote appears exactly once in the menu');
assert.ok(NOT_RELEVANT_REASONS.some((reason) => reason.id === 'location'), 'location reason is preserved');

const feedback = [
  {
    jobId: 'source:astrophysics-1',
    company: 'Example School',
    title: 'Online Astrophysics Teacher',
    titleSignals: titleSignalsForFeedback('Online Astrophysics Teacher'),
    createdAt: new Date().toISOString()
  }
];

assert.deepEqual(titleSignalsForFeedback('Online English Teacher'), [], 'relevant English teaching must stay eligible');
assert.deepEqual(titleSignalsForFeedback('Online Italian Tutor'), [], 'relevant Italian teaching must stay eligible');
assert.deepEqual(titleSignalsForFeedback('Digital Media Teacher'), [], 'relevant digital-media teaching must stay eligible');
assert.deepEqual(titleSignalsForFeedback('Online Astrophysics Teacher'), ['astrophysics']);
assert.ok(
  isExcludedByFeedback(
    { id: 'source:astrophysics-1', company: 'Example School', title: 'Online Astrophysics Teacher' },
    feedback
  ),
  'the exact marked job should remain suppressed'
);
assert.ok(
  isExcludedByFeedback(
    { id: 'another-source:astrophysics-2', company: 'Another School', title: 'Remote Astrophysics Tutor' },
    feedback
  ),
  'a matching learned subject title should be suppressed on a later scan'
);
assert.ok(
  !isExcludedByFeedback(
    { id: 'english-1', company: 'Another School', title: 'Remote English Teacher' },
    feedback
  ),
  'relevant English teaching must not be suppressed by astrophysics feedback'
);
assert.ok(
  !isExcludedByFeedback(
    { id: 'lxd-1', company: 'Example Learning', title: 'Learning Experience Designer' },
    feedback
  ),
  'learning-design roles must not be suppressed by teacher feedback'
);
assert.deepEqual(titleSignalsForFeedback('Instructional Designer'), [], 'unrelated feedback must stay conservative');
console.log('relevance feedback checks passed');

// A deliberate manual re-import should survive older feedback without deleting it or
// unblocking other jobs. A later dismissal must still take precedence across sync.
const olderFeedback = [{ jobId: 'old', title: 'AI Enablement and Learning Specialist', company: 'Superside', titleSignals: ['enablement'], createdAt: '2026-01-01T00:00:00.000Z' }];
const manual = { ...job, id: 'manual:override', source: 'Manual import', title: 'AI Enablement and Learning Specialist', company: 'Superside', description: 'Remote role', manualImportAt: '2026-02-01T00:00:00.000Z' };
assert.equal(isExcludedByFeedback(manual, olderFeedback), false);
assert.equal(isExcludedByFeedback({ ...manual, id: 'other', manualImportAt: undefined }, olderFeedback), true);
assert.equal(isExcludedByFeedback(manual, [...olderFeedback, { ...olderFeedback[0], jobId: manual.id, createdAt: '2026-03-01T00:00:00.000Z' }]), true);
useStore.setState({ jobs: [], irrelevantFeedback: olderFeedback, deletedJobIds: [] });
useStore.getState().upsertJobs([manual]);
assert.ok(useStore.getState().jobs.some((item) => item.id === manual.id), 'manual import remains in workspace');
assert.equal(useStore.getState().irrelevantFeedback.length, 1, 'earlier feedback is preserved');
useStore.getState().mergeRemoteState({ jobs: [manual], irrelevantFeedback: olderFeedback });
assert.ok(useStore.getState().jobs.some((item) => item.id === manual.id), 'manual import survives cloud merge');
const unrelated = { ...job, id: 'existing:unrelated', title: 'Unrelated title', description: 'Unrelated source text', tags: [] };
useStore.setState({ jobs: [unrelated], irrelevantFeedback: olderFeedback, deletedJobIds: [] });
useStore.getState().upsertJobs([manual]);
assert.ok(useStore.getState().jobs.some((item) => item.id === unrelated.id), 'manual import does not refilter existing jobs');
