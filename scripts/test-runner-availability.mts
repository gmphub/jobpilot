import assert from 'node:assert/strict';
import { applyCardOffer, launchRunner, readRunnerHandoff, runnerAvailability, runnerLaunchUrl } from '../src/lib/runnerLaunch';

assert.equal(runnerLaunchUrl('jobicy:900001'), 'jobpilot-runner://apply?job=jobicy%3A900001');
assert.equal(runnerLaunchUrl('test'), 'jobpilot-runner://apply?job=test');

const ready = { connected: false, needsEmployerUrl: false, verifiableTarget: true, cvReady: true };
assert.deepEqual(runnerAvailability(ready), {
  code: 'ready',
  available: true,
  action: 'launch',
  detail: 'The runner opens in your Edge window.'
});
assert.equal(runnerAvailability({ ...ready, connected: true }).action, 'send');
assert.equal(runnerAvailability({ ...ready, connected: true }).available, true);

assert.deepEqual(runnerAvailability({ ...ready, needsEmployerUrl: true, verifiableTarget: false }), {
  code: 'missing-employer-url',
  available: false,
  action: 'find-link',
  detail: 'No verified employer application destination yet. Open the original listing and save its direct HTTPS ATS URL.'
});
assert.equal(
  runnerAvailability({ ...ready, verifiableTarget: false }).code,
  'unsupported-employer-url'
);
assert.equal(runnerAvailability({ ...ready, cvReady: false }).code, 'missing-cv');
assert.equal(runnerAvailability({ ...ready, cvReady: false }).action, 'blocked');
assert.equal(
  runnerAvailability({ ...ready, selectionReason: 'Check the Pipeline for an existing application.' }).code,
  'selection-blocked'
);
assert.equal(
  runnerAvailability({ ...ready, selectionReason: 'Check the Pipeline for an existing application.' }).detail,
  'Check the Pipeline for an existing application.'
);
assert.equal(runnerAvailability({ ...ready, topLevel: false }).code, 'unsupported-context');
assert.equal(runnerAvailability({ ...ready, topLevel: false }).available, false);

// A stored pending attempt renders no new Apply action. Without the connected bridge there is
// no launch button to offer, so the state is non-ready with the pending reason - never the promise.
const pending = runnerAvailability({ ...ready, attempt: 'pending' });
assert.deepEqual(pending, {
  code: 'attempt-pending',
  available: false,
  action: 'blocked',
  detail:
    'A run for this application is already pending and the runner is not connected in this window. Wait for its receipt before starting another.'
});
assert.equal(runnerAvailability({ ...ready, attempt: 'uncertain' }).code, 'submission-uncertain');
assert.equal(runnerAvailability({ ...ready, attempt: 'confirmed' }).code, 'selection-blocked');
assert.equal(runnerAvailability({ ...ready, attempt: 'blocked' }).code, 'ready');
// The connected bridge is itself a launch path: the runner can still work the pending attempt.
assert.equal(runnerAvailability({ ...ready, attempt: 'pending', connected: true }).code, 'ready');

// The Apply card may only promise a run when the runner can start; every other state
// contributes its explicit reason instead of the promise.
assert.deepEqual(applyCardOffer(runnerAvailability(ready)), { ready: true, showPromise: true });
for (const blocked of [
  runnerAvailability({ ...ready, needsEmployerUrl: true, verifiableTarget: false }),
  runnerAvailability({ ...ready, verifiableTarget: false }),
  runnerAvailability({ ...ready, cvReady: false }),
  runnerAvailability({ ...ready, selectionReason: 'Check the Pipeline for an existing application.' }),
  runnerAvailability({ ...ready, topLevel: false }),
  pending,
  runnerAvailability({ ...ready, attempt: 'uncertain' })
]) {
  assert.deepEqual(applyCardOffer(blocked), { ready: false, showPromise: false, notice: blocked.detail });
  assert.equal(blocked.available, false);
}
assert.equal(
  applyCardOffer(runnerAvailability({ ...ready, cvReady: false })).notice,
  'An active PDF CV is required before the runner can start.'
);

// In Node there is no window: launching reports an explicit blocked result instead of throwing.
const noWindow = launchRunner('test');
assert.equal(noWindow.ok, false);
assert.equal(noWindow.url, 'jobpilot-runner://apply?job=test');
assert.match(noWindow.reason ?? '', /only launch from the JobPilot page/);

console.log('Runner availability passed: explicit launch/send/find-link/blocked reasons, safe non-browser launch result, and the Apply card promise only in a ready state.');

// A custom URL launch is only a request. No window blur/focus change can promote it
// to an acknowledgement; after the bounded wait it is explicitly unacknowledged.
const originalWindow = (globalThis as any).window;
const handoffStore = new Map<string, string>();
const fakeWindow: any = {
  sessionStorage: {
    getItem: (key: string) => handoffStore.get(key) ?? null,
    setItem: (key: string, value: string) => handoffStore.set(key, value)
  },
  location: { href: '' },
  dispatchEvent: () => true,
  setTimeout: () => 1,
  __jobPilotRunnerHandoffs: {}
};
fakeWindow.top = fakeWindow;
fakeWindow.self = fakeWindow;
Object.defineProperty(globalThis, 'window', { configurable: true, value: fakeWindow });
try {
  const requested = launchRunner('scheduled:linkedin:4504337640');
  assert.equal(requested.ok, true);
  assert.equal(requested.handoff?.state, 'requested');
  assert.equal(readRunnerHandoff('scheduled:linkedin:4504337640')?.state, 'requested');
  const key = 'jobpilot:runner-handoff:scheduled%3Alinkedin%3A4504337640';
  const stored = JSON.parse(handoffStore.get(key)!);
  stored.requestedAt = Date.now() - 13_000;
  handoffStore.set(key, JSON.stringify(stored));
  assert.equal(readRunnerHandoff('scheduled:linkedin:4504337640')?.state, 'unacknowledged');
  assert.equal(readRunnerHandoff('scheduled:linkedin:4504337640')?.state === 'requested', false);
} finally {
  if (originalWindow === undefined) delete (globalThis as any).window;
  else Object.defineProperty(globalThis, 'window', { configurable: true, value: originalWindow });
}
