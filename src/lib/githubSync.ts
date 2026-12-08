import { useStore } from '../store/useStore';
import type { AppState } from '../types';

const GIST_ID_KEY = 'github-gist-id';
const TOKEN_KEY = 'github-gist-token';
const LAST_SYNC_KEY = 'github-gist-last-sync';
const DEFAULT_GIST_ID = 'a73fa25b1880ad0f638a54b305500809';
const BACKUP_FILE = 'jobpilot-backup.json';
const SYNC_POLL_MS = 15_000;

export function getSyncConfig() {
  return {
    token: localStorage.getItem(TOKEN_KEY) || '',
    gistId: localStorage.getItem(GIST_ID_KEY) || DEFAULT_GIST_ID,
  };
}

export function setSyncConfig(config: { token?: string; gistId?: string }) {
  if (config.token !== undefined) localStorage.setItem(TOKEN_KEY, config.token);
  if (config.gistId !== undefined) localStorage.setItem(GIST_ID_KEY, config.gistId);
  window.dispatchEvent(new CustomEvent('jobpilot:sync-connected'));
}

/** Remove only this browser's token so a replacement can be entered without losing the shared Gist ID. */
export function clearSyncToken() {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(LAST_SYNC_KEY);
  window.dispatchEvent(new CustomEvent('jobpilot:sync-disconnected'));
}

export function isSyncConfigured() {
  const { token } = getSyncConfig();
  return Boolean(token);
}

export function ensureSyncConfiguredInteractive(): boolean {
  const { token } = getSyncConfig();
  if (token) return true;
  const entered = window.prompt('Paste the GitHub sync key (one-time setup):');
  if (!entered || !entered.trim()) return false;
  setSyncConfig({ token: entered.trim(), gistId: DEFAULT_GIST_ID });
  return true;
}

/** Timestamp of the last successful push/pull, for the Settings "Last synced" line. */
export function getLastSyncAt(): string | null {
  return localStorage.getItem(LAST_SYNC_KEY);
}

/**
 * The canonical backup payload. Everything needed to rebuild the workspace is
 * included — CVs, drafts, feedback, application rules and deletion tombstones,
 * not just jobs/settings (an earlier partial export lost data silently).
 */
export function buildBackupPayload() {
  const s = useStore.getState();
  return {
    version: 2,
    exportedAt: new Date().toISOString(),
    profile: s.profile,
    jobs: s.jobs,
    preps: s.preps,
    settings: s.settings,
    lastScan: s.lastScan,
    cvs: s.cvs,
    applicationDrafts: s.applicationDrafts,
    irrelevantFeedback: s.irrelevantFeedback,
    applicationRules: s.applicationRules,
    applicationAssetConfig: s.applicationAssetConfig,
    deletedJobIds: s.deletedJobIds,
  };
}

/** Snapshot used only for change detection / echo suppression. */
function snapshotState(): string {
  const s = useStore.getState();
  return JSON.stringify({
    jobs: s.jobs,
    profile: s.profile,
    settings: s.settings,
    preps: s.preps,
    cvs: s.cvs,
    applicationDrafts: s.applicationDrafts,
    irrelevantFeedback: s.irrelevantFeedback,
    applicationRules: s.applicationRules,
    applicationAssetConfig: s.applicationAssetConfig,
    deletedJobIds: s.deletedJobIds,
  });
}

let lastSyncedSnapshot = '';
let suppressAutoPush = false;
let autoSyncInstalled = false;
let inflightSync: Promise<{ ok: boolean; message: string; merged: boolean }> | null = null;

function markSynced() {
  lastSyncedSnapshot = snapshotState();
  localStorage.setItem(LAST_SYNC_KEY, new Date().toISOString());
}

async function gistFetch(path: string, init?: RequestInit) {
  const { token } = getSyncConfig();
  return fetch(`https://api.github.com${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json',
      'X-GitHub-Api-Version': '2022-11-28',
      ...(init?.headers ?? {}),
    },
  });
}

function githubError(status: number, message: string): string {
  if (status === 401) return 'GitHub rejected this token (bad credentials or expired token). Replace it in Settings › GitHub Sync.';
  if (status === 403) return 'GitHub denied this token. Check that it has Gists read/write permission, then replace it in Settings › GitHub Sync.';
  return message;
}

export async function pushWorkspaceToGitHub(): Promise<{ ok: boolean; message: string }> {
  const { token, gistId } = getSyncConfig();
  if (!token) {
    return { ok: false, message: 'Sync not configured yet.' };
  }
  const payload = buildBackupPayload();
  const body = JSON.stringify({
    description: 'JobPilot backup',
    public: false,
    files: {
      [BACKUP_FILE]: {
        content: JSON.stringify(payload, null, 2),
      },
    },
  });
  try {
    // No gist configured yet → create one and remember its id (first-time setup).
    if (!gistId) {
      const created = await gistFetch('/gists', { method: 'POST', body });
      if (!created.ok) return { ok: false, message: githubError(created.status, `HTTP ${created.status}`) };
      const data = await created.json();
      if (data?.id) localStorage.setItem(GIST_ID_KEY, data.id);
      markSynced();
      return { ok: true, message: `Backup created in new Gist ${String(data?.id ?? '').slice(0, 8)}…` };
    }
    const response = await gistFetch(`/gists/${gistId}`, {
      method: 'PATCH',
      body,
    });
    if (!response.ok) {
      let message = `HTTP ${response.status}`;
      try {
        const err = await response.json();
        message = err.message ?? message;
      } catch {
        // keep generic message
      }
      return { ok: false, message: githubError(response.status, message) };
    }
    markSynced();
    return { ok: true, message: 'Saved to GitHub' };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : 'Push failed' };
  }
}

/**
 * Pull the shared backup from the gist and merge it into this browser's state
 * (union by id for collections, newest timestamp wins for scalar entities).
 * Afterwards the merged state is pushed back so the gist converges to the union.
 * Safe to run at any time — it never discards local-only data.
 */
export function pullWorkspaceFromGitHub(): Promise<{ ok: boolean; message: string; merged: boolean }> {
  if (inflightSync) return inflightSync;
  inflightSync = doPull().finally(() => {
    inflightSync = null;
  });
  return inflightSync;
}

/** Alias used by scan/update flows. */
export const syncFromGitHub = pullWorkspaceFromGitHub;

async function doPull(): Promise<{ ok: boolean; message: string; merged: boolean }> {
  const { token, gistId } = getSyncConfig();
  if (!token) return { ok: false, message: 'Sync not configured yet.', merged: false };
  if (!gistId) return { ok: false, message: 'No Gist ID set. Save one in Settings › GitHub Sync.', merged: false };

  let response: Response;
  try {
    response = await gistFetch(`/gists/${gistId}`);
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : 'Network error', merged: false };
  }
  if (!response.ok) {
    let message = `HTTP ${response.status}`;
    try {
      const err = await response.json();
      message = err.message ?? message;
    } catch {
      // keep generic message
    }
    return { ok: false, message: githubError(response.status, message), merged: false };
  }

  let remote: Partial<AppState> | null = null;
  try {
    const data = await response.json();
    const file = data.files?.[BACKUP_FILE];
    if (!file?.content) return { ok: false, message: 'No backup file found in the Gist yet.', merged: false };
    remote = JSON.parse(file.content) as Partial<AppState>;
  } catch {
    return { ok: false, message: 'Backup file is not valid JSON.', merged: false };
  }

  const before = snapshotState();
  suppressAutoPush = true;
  try {
    useStore.getState().mergeRemoteState(remote);
  } finally {
    suppressAutoPush = false;
  }
  const merged = snapshotState() !== before;

  // Push the union back so the gist becomes the shared reference for everyone.
  const push = await pushWorkspaceToGitHub();
  if (!push.ok) {
    // Keep auto-push armed so a later change re-tries carrying the merged data.
    lastSyncedSnapshot = '';
    return { ok: true, message: `Merged from GitHub, but re-push failed: ${push.message}`, merged };
  }
  return { ok: true, message: merged ? 'Merged changes from GitHub' : 'Already up to date', merged };
}

/**
 * Installs the debounced auto-push on every store change. Call once at startup.
 * Pulls are explicit (launch, scan, manual buttons) — pushes stay automatic.
 */
export function installAutoSync(): void {
  if (autoSyncInstalled) return;
  autoSyncInstalled = true;
  lastSyncedSnapshot = snapshotState();

  let timer: number | undefined;
  useStore.subscribe(() => {
    if (suppressAutoPush) return;
    if (!isSyncConfigured()) return;
    const snapshot = snapshotState();
    if (snapshot === lastSyncedSnapshot) return;
    window.clearTimeout(timer);
    timer = window.setTimeout(async () => {
      const current = snapshotState();
      if (current === lastSyncedSnapshot) return;
      const result = await pushWorkspaceToGitHub();
      if (result.ok) {
        lastSyncedSnapshot = current;
        window.dispatchEvent(new CustomEvent('jobpilot:synced'));
      } else {
        console.warn('Auto-sync failed:', result.message);
        window.dispatchEvent(new CustomEvent('jobpilot:sync-error', { detail: result.message }));
      }
    }, 1500);
  });

  const pullLatest = () => {
    if (document.visibilityState !== 'visible' || !isSyncConfigured()) return;
    void pullWorkspaceFromGitHub().then((result) => {
      if (result.ok) {
        window.dispatchEvent(new CustomEvent('jobpilot:synced', { detail: result.message }));
      } else if (result.message !== 'Sync not configured yet.') {
        window.dispatchEvent(new CustomEvent('jobpilot:sync-error', { detail: result.message }));
      }
    });
  };

  // Keep multiple open browsers aligned without requiring a scan or reload.
  window.setInterval(pullLatest, SYNC_POLL_MS);
  window.addEventListener('focus', pullLatest);
  document.addEventListener('visibilitychange', pullLatest);
  window.addEventListener('jobpilot:sync-connected', pullLatest);
}
