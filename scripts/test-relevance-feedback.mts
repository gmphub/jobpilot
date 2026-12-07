import { strict as assert } from 'node:assert';
import { isExcludedByFeedback, titleSignalsForFeedback } from '../src/lib/scoring.ts';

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
