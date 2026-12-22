import { useEffect, useState } from 'react';
import { useStore } from '../store/useStore';

export type RemoteWorkspaceHydration = 'waiting' | 'settled' | 'signed-out' | 'error';
export type ApplyRouteGateState = 'loading' | 'ready' | 'missing' | 'unavailable';

export interface ApplyRouteGate {
  state: ApplyRouteGateState;
  detail: string;
}

export function applyRouteGate(input: {
  localReady: boolean;
  jobPresent: boolean;
  remote: RemoteWorkspaceHydration;
  timedOut: boolean;
}): ApplyRouteGate {
  if (input.jobPresent) return { state: 'ready', detail: 'The application is available in this workspace.' };
  if (!input.localReady) return { state: 'loading', detail: 'Restoring your saved JobPilot workspace…' };
  if (input.remote === 'waiting' && !input.timedOut) {
    return { state: 'loading', detail: 'Checking the signed-in cloud workspace before deciding whether this job is missing…' };
  }
  if (input.remote === 'error') {
    return {
      state: 'unavailable',
      detail: 'The cloud workspace could not be checked. This job may still exist in your synced workspace. Retry after the connection recovers.'
    };
  }
  if (input.remote === 'waiting' && input.timedOut) {
    return {
      state: 'unavailable',
      detail: 'Workspace loading took longer than expected. JobPilot has not concluded that this job is missing.'
    };
  }
  return { state: 'missing', detail: 'This job is not present in the fully loaded workspace.' };
}

/**
 * Distinguishes an actually absent job from a deep link that arrived before local persistence
 * or the first Firebase workspace snapshot. A timeout is an unavailable state, never "missing".
 */
export function useWorkspaceHydration(jobPresent: boolean, timeoutMs = 12_000) {
  const [localReady, setLocalReady] = useState(() => useStore.persist.hasHydrated());
  const [remote, setRemote] = useState<RemoteWorkspaceHydration>(() => {
    if (typeof window === 'undefined') return 'waiting';
    if (window.__jobPilotFirebaseStatus === 'signed-out') return 'signed-out';
    return window.__jobPilotWorkspaceHydrated ? 'settled' : 'waiting';
  });
  const [timedOut, setTimedOut] = useState(false);

  useEffect(() => {
    if (useStore.persist.hasHydrated()) {
      setLocalReady(true);
      return;
    }
    return useStore.persist.onFinishHydration(() => setLocalReady(true));
  }, []);

  useEffect(() => {
    const onStatus = (event: Event) => {
      const status = (event as CustomEvent<{ status?: string }>).detail?.status;
      if (status === 'signed-out') setRemote('signed-out');
      else if (status === 'synced' && window.__jobPilotWorkspaceHydrated) setRemote('settled');
      else if (status === 'error' || status === 'offline') setRemote('error');
      else if (status === 'connecting' || (status === 'saving' && !window.__jobPilotWorkspaceHydrated)) setRemote('waiting');
    };
    const onHydrated = () => setRemote('settled');
    const onDisconnected = () => setRemote('signed-out');
    window.addEventListener('jobpilot:firebase-status', onStatus);
    window.addEventListener('jobpilot:workspace-hydrated', onHydrated);
    window.addEventListener('jobpilot:firebase-disconnected', onDisconnected);
    return () => {
      window.removeEventListener('jobpilot:firebase-status', onStatus);
      window.removeEventListener('jobpilot:workspace-hydrated', onHydrated);
      window.removeEventListener('jobpilot:firebase-disconnected', onDisconnected);
    };
  }, []);

  useEffect(() => {
    setTimedOut(false);
    if (jobPresent || !localReady || remote !== 'waiting') return;
    const timer = window.setTimeout(() => setTimedOut(true), timeoutMs);
    return () => window.clearTimeout(timer);
  }, [jobPresent, localReady, remote, timeoutMs]);

  return applyRouteGate({ localReady, jobPresent, remote, timedOut });
}
