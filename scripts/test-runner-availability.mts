import assert from 'node:assert/strict';
import { applyCardOffer, launchRunner, readRunnerHandoff, runnerAvailability, runnerHandoffDetail, runnerLaunchUrl } from '../src/lib/runnerLaunch';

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
assert.match(noWindow.url, /^jobpilot-runner:\/\/apply\?job=test&nonce=/);
assert.match(noWindow.reason ?? '', /only launch from the JobPilot page/);

// Handoff status copy stays owner-only about Submit until the batch contract lands.
assert.match(runnerHandoffDetail('requested'), /Waiting for the runner to confirm/);
assert.match(runnerHandoffDetail('focus-lost-unverified'), /does not prove the runner started/);
assert.match(runnerHandoffDetail('acknowledged'), /you review and click Submit yourself/);
assert.match(runnerHandoffDetail('unacknowledged'), /No Runner confirmation/i);
assert.match(runnerHandoffDetail('unacknowledged'), /Nothing was submitted/);

// A browser handoff is not fire-and-forget and a focus loss is NOT a launch proof:
// only a runner callback carrying the matching one-time nonce acknowledges it.
function fakeTarget() {
  const listeners = new Map<string, Set<(event?: unknown) => void>>();
  return {
    addEventListener(type: string, fn: (event?: unknown) => void) {
      const set = listeners.get(type) ?? new Set();
      set.add(fn);
      listeners.set(type, set);
    },
    removeEventListener(type: string, fn: (event?: unknown) => void) {
      listeners.get(type)?.delete(fn);
    },
    dispatch(type: string, event: unknown = { type }) {
      for (const fn of [...(listeners.get(type) ?? [])]) fn(event);
    }
  };
}
const windowTarget = fakeTarget();
const documentTarget = fakeTarget();
const session = new Map<string, string>();
const fakeWindow: Record<string, unknown> = {
  ...windowTarget,
  top: undefined,
  self: undefined,
  setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms),
  clearTimeout: (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
  sessionStorage: {
    getItem: (key: string) => session.get(key) ?? null,
    setItem: (key: string, value: string) => session.set(key, value),
    removeItem: (key: string) => session.delete(key)
  },
  __jobPilotRunnerLaunches: [] as string[],
  __jobPilotRunnerAckTimeoutMs: 500
};
fakeWindow.top = fakeWindow;
fakeWindow.self = fakeWindow;
(globalThis as Record<string, unknown>).window = fakeWindow;
(globalThis as Record<string, unknown>).document = { ...documentTarget, visibilityState: 'visible' };

const scheduledId = 'scheduled:linkedin:4504337640';
const launched = launchRunner(scheduledId);
assert.equal(launched.ok, true);
const launchedHandoff = launched.handoff!;
assert.equal(launchedHandoff.handoff.state, 'requested');
const launchUrl = new URL(launchedHandoff.handoff.url);
assert.equal(launchUrl.searchParams.get('job'), scheduledId, 'the handoff URL carries the job');
const nonce = launchUrl.searchParams.get('nonce');
assert.ok(nonce, 'the handoff URL carries a one-time nonce');

// An unrelated blur (owner switches tab or app) is recorded as unverified, never acknowledged.
windowTarget.dispatch('blur');
assert.equal(readRunnerHandoff(scheduledId)?.state, 'focus-lost-unverified', 'a blur is not an acknowledgement');
assert.notEqual(readRunnerHandoff(scheduledId)?.state, 'acknowledged');

// A callback with a stale or wrong nonce is ignored.
windowTarget.dispatch('jobpilot:runner-ack', { detail: { jobId: scheduledId, nonce: 'stale-nonce' } });
assert.equal(readRunnerHandoff(scheduledId)?.state, 'focus-lost-unverified', 'a wrong nonce never confirms');
// ... and so is a callback for another job.
windowTarget.dispatch('jobpilot:runner-ack', { detail: { jobId: 'other-job', nonce } });
assert.equal(readRunnerHandoff(scheduledId)?.state, 'focus-lost-unverified', 'another job never confirms this one');

// The matching job id + nonce is the acknowledgement.
windowTarget.dispatch('jobpilot:runner-ack', { detail: { jobId: scheduledId, nonce } });
const acknowledged = await launchedHandoff.done;
assert.equal(acknowledged.state, 'acknowledged');

// One job, one live handoff: an old nonce cannot settle a newer launch.
fakeWindow.__jobPilotRunnerAckTimeoutMs = 500;
const first = launchRunner(scheduledId);
const firstNonce = new URL(first.handoff!.handoff.url).searchParams.get('nonce');
const second = launchRunner(scheduledId);
windowTarget.dispatch('jobpilot:runner-ack', { detail: { jobId: scheduledId, nonce: firstNonce } });
assert.equal(readRunnerHandoff(scheduledId)?.state, 'requested', 'the superseded nonce is ignored');
windowTarget.dispatch('jobpilot:runner-ack', { detail: { jobId: scheduledId, nonce: new URL(second.handoff!.handoff.url).searchParams.get('nonce') } });
assert.equal((await second.handoff!.done).state, 'acknowledged');

// A silent handoff expires to unacknowledged and is not retried automatically.
fakeWindow.__jobPilotRunnerAckTimeoutMs = 5;
const launchesBefore = (fakeWindow.__jobPilotRunnerLaunches as string[]).length;
const silent = launchRunner(scheduledId);
assert.equal((await silent.handoff!.done).state, 'unacknowledged');
assert.equal((fakeWindow.__jobPilotRunnerLaunches as string[]).length, launchesBefore + 1, 'no automatic retry launch');
delete (globalThis as Record<string, unknown>).window;
delete (globalThis as Record<string, unknown>).document;

console.log('Runner availability passed: explicit launch/send/find-link/blocked reasons, safe non-browser launch result, nonce-bound handoff acknowledgement (blur is unverified, stale/wrong nonces ignored, one live handoff per job, no auto retry), and the Apply card promise only in a ready state.');
