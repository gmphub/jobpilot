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
useStore.getState().markJobNotRelevant(job.id);
feedbackLog = useStore.getState().irrelevantFeedback;
assert.equal(feedbackLog[0]?.reason, 'role', 'omitted reason defaults to role');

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
