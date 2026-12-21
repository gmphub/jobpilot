/**
 * Workspace hydration tracking for routes that can be deep-linked.
 *
 * The browser copy rehydrates through Zustand persist, and a signed-in
 * workspace is merged asynchronously from the first Firebase snapshot. This
 * module records the remote half of that state for the Apply route gate and
 * exposes the bounded React hook the page uses.
 */
import { useEffect, useMemo, useState } from 'react';
import { useStore } from '../store/useStore';
import { applyRouteGate, type ApplyRouteGate, type RemoteHydrationState } from './applyRouteGate';

export const WORKSPACE_HYDRATION_TIMEOUT_MS = 8000;

declare global {
  interface Window {
    /** Test hook: shorten the bounded hydration wait in an isolated fixture. */
    __jobPilotHydrationTimeoutMs?: number;
  }
}

let remoteState: RemoteHydrationState = 'unknown';
const remoteListeners = new Set<(state: RemoteHydrationState) => void>();

export function remoteWorkspaceState(): RemoteHydrationState {
  return remoteState;
}

/** Called by Firebase sync as auth and the first workspace snapshot resolve. */
export function setRemoteWorkspaceState(next: RemoteHydrationState): void {
  if (remoteState === next) return;
  remoteState = next;
  for (const listener of remoteListeners) listener(next);
}

export function subscribeRemoteWorkspace(listener: (state: RemoteHydrationState) => void): () => void {
  remoteListeners.add(listener);
  return () => remoteListeners.delete(listener);
}

/** Reset for an isolated fixture or a full app teardown. */
export function resetRemoteWorkspaceState(): void {
  setRemoteWorkspaceState('unknown');
}

function hydrationTimeoutMs(): number {
  const override = typeof window !== 'undefined' ? Number(window.__jobPilotHydrationTimeoutMs) : NaN;
  return Number.isFinite(override) && override > 0 ? override : WORKSPACE_HYDRATION_TIMEOUT_MS;
}

export interface WorkspaceHydration {
  phase: ApplyRouteGate['state'];
  gate: ApplyRouteGate;
  remote: RemoteHydrationState;
  timeoutMs: number;
  /** Restart the bounded wait (a recovery action, not a guarantee of a new snapshot). */
  retry: () => void;
}

/**
 * Bounded hydration barrier for the Apply route.
 *
 * `jobFound` comes from the page's own workspace subscription, so a job merged
 * by Firebase (or by a later local write) re-renders the gate as ready. While
 * the workspace is unresolved the gate stays in `loading`; after the timeout
 * it reports `unavailable` instead of pretending the job is gone.
 */
export function useWorkspaceHydration(jobFound: boolean, resetKey = ''): WorkspaceHydration {
  const timeoutMs = useMemo(hydrationTimeoutMs, []);
  const persistApi = useStore.persist;
  const [localHydrated, setLocalHydrated] = useState(() => persistApi?.hasHydrated?.() ?? !persistApi);
  const [remote, setRemote] = useState<RemoteHydrationState>(() => remoteWorkspaceState());
  const [startupProbeDone, setStartupProbeDone] = useState(false);
  const [timedOut, setTimedOut] = useState(false);
  const [retryToken, setRetryToken] = useState(0);

  useEffect(() => {
    setRemote(remoteWorkspaceState());
    return subscribeRemoteWorkspace(setRemote);
  }, []);

  useEffect(() => {
    if (localHydrated) return;
    if (!persistApi) {
      setLocalHydrated(true);
      return;
    }
    if (persistApi.hasHydrated()) {
      setLocalHydrated(true);
      return;
    }
    return persistApi.onFinishHydration(() => setLocalHydrated(true));
  }, [localHydrated, persistApi]);

  // Layout starts Firebase sync in its own mount effect. One macrotask later a
  // sync that is going to run has run, so `unknown` can safely mean local-only.
  useEffect(() => {
    const timer = setTimeout(() => setStartupProbeDone(true), 0);
    return () => clearTimeout(timer);
  }, [retryToken, resetKey]);

  useEffect(() => {
    setTimedOut(false);
    const timer = setTimeout(() => setTimedOut(true), timeoutMs);
    return () => clearTimeout(timer);
  }, [timeoutMs, retryToken, resetKey]);

  const gate = useMemo(
    () => applyRouteGate({ localReady: localHydrated, jobPresent: jobFound, remote, remoteProbeDone: startupProbeDone, timedOut }),
    [localHydrated, jobFound, remote, startupProbeDone, timedOut]
  );

  return {
    phase: gate.state,
    gate,
    remote,
    timeoutMs,
    retry: () => setRetryToken((token) => token + 1)
  };
}
