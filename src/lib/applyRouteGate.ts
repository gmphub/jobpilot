/**
 * Pure decision for the Apply route's hydration barrier.
 *
 * A deep link into Apply can mount before the workspace has finished loading:
 * the browser copy is rehydrated by Zustand persist, and a signed-in workspace
 * is merged asynchronously from the first Firebase snapshot. Deciding "this job
 * is gone" during that window is wrong, and rendering the Apply promise before
 * the job state exists is worse. This gate keeps the route in an explicit
 * loading state until the workspace has resolved, and only then distinguishes
 * a genuinely absent job from a workspace that could not be read.
 */

export type RemoteHydrationState =
  /** Firebase sync has not reported yet (or is not running in this context). */
  | 'unknown'
  /** Signed in; waiting for the first workspace snapshot. */
  | 'waiting'
  /** The first snapshot arrived (or there is no remote workspace): local is the truth. */
  | 'settled'
  /** No signed-in account: the browser copy is the whole workspace. */
  | 'signed-out'
  /** The cloud workspace could not be read; it may still exist there. */
  | 'error';

export interface ApplyRouteGateInput {
  /** Zustand persist finished reading this browser's saved workspace. */
  localReady: boolean;
  /** The route's job id exists in the current workspace. */
  jobPresent: boolean;
  /** Firebase auth/workspace snapshot state for this page. */
  remote: RemoteHydrationState;
  /**
   * A macrotask has elapsed since mount. Layout starts Firebase sync in its own
   * mount effect, so a sync that will run has started by then; without this a
   * page rendered outside Layout (an isolated test) would wait forever.
   */
  remoteProbeDone: boolean;
  /** The bounded wait elapsed without the workspace resolving. */
  timedOut: boolean;
}

export type ApplyRouteGate =
  | { state: 'loading'; detail: string }
  | { state: 'ready' }
  | { state: 'missing'; detail: string }
  | { state: 'unavailable'; detail: string; retry: true };

const MISSING = 'This job is no longer available in your workspace.';

export function applyRouteGate(input: ApplyRouteGateInput): ApplyRouteGate {
  if (!input.localReady) {
    return { state: 'loading', detail: 'Reading your saved workspace from this browser…' };
  }
  if (input.jobPresent) return { state: 'ready' };
  if (input.remote === 'error') {
    return {
      state: 'unavailable',
      retry: true,
      detail: 'The cloud workspace could not be read. This job may still exist in your synced workspace.'
    };
  }
  if (input.timedOut) {
    if (input.remote === 'waiting' || input.remote === 'unknown') {
      return {
        state: 'unavailable',
        retry: true,
        detail: 'The workspace did not finish loading within the time limit. This job may still exist in your synced workspace.'
      };
    }
    return { state: 'missing', detail: MISSING };
  }
  if (input.remote === 'settled' || input.remote === 'signed-out') {
    return { state: 'missing', detail: MISSING };
  }
  if (input.remote === 'unknown' && input.remoteProbeDone) {
    // No remote hydration is running in this context: the browser copy is the truth.
    return { state: 'missing', detail: MISSING };
  }
  return { state: 'loading', detail: 'Waiting for your saved workspace and its cloud snapshot…' };
}
