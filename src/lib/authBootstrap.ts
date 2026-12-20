/**
 * Bounded bootstrap for the first Firebase auth emission.
 *
 * RequireAuth used to wait on `onAuthStateChanged` with no deadline. Firebase
 * Auth initialization is a promise chain that is not bounded end-to-end, so a
 * stalled step leaves the app on "Checking your session…" forever.
 *
 * Fail closed: on the deadline (or an SDK error) report a signed-out state.
 * A later real emission still wins, so a slow-but-working bootstrap upgrades
 * to the workspace instead of staying on the sign-in screen.
 */
export type AuthStateListener<T> = (value: T | null) => void;
export type AuthErrorListener = (error: unknown) => void;
export type AuthSubscribe<T> = (
  onState: AuthStateListener<T>,
  onError: AuthErrorListener
) => () => void;

export const AUTH_BOOTSTRAP_TIMEOUT_MS = 8000;

export function watchFirstAuthState<T>(
  subscribe: AuthSubscribe<T>,
  timeoutMs: number,
  onState: AuthStateListener<T>
): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const settle = (value: T | null) => {
    if (stopped) return;
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
    onState(value);
  };

  timer = setTimeout(() => settle(null), timeoutMs);
  const stop = subscribe(settle, () => settle(null));

  return () => {
    stopped = true;
    if (timer !== undefined) clearTimeout(timer);
    stop();
  };
}
