import { strict as assert } from 'node:assert';
import { isExcludedByFeedback, titleSignalsForFeedback } from '../src/lib/scoring.ts';

const feedback = [
  {
    jobId: 'source:teacher-1',
    company: 'Example School',
    title: 'Online English Teacher',
    titleSignals: titleSignalsForFeedback('Online English Teacher'),
    createdAt: new Date().toISOString()
  }
];

assert.deepEqual(titleSignalsForFeedback('Online English Teacher'), ['teacher']);
assert.ok(
  isExcludedByFeedback(
    { id: 'source:teacher-1', company: 'Example School', title: 'Online English Teacher' },
    feedback
  ),
  'the exact marked job should remain suppressed'
);
assert.ok(
  isExcludedByFeedback(
    { id: 'another-source:teacher-2', company: 'Another School', title: 'Primary Teacher' },
    feedback
  ),
  'a matching learned teacher title should be suppressed on a later scan'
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
