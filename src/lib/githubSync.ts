import { useStore } from '../store/useStore';

const GIST_ID_KEY = 'github-gist-id';
const TOKEN_KEY = 'github-gist-token';
const DEFAULT_GIST_ID = 'a73fa25b1880ad0f638a54b305500809';

export function getSyncConfig() {
  return {
    token: localStorage.getItem(TOKEN_KEY) || '',
    gistId: localStorage.getItem(GIST_ID_KEY) || DEFAULT_GIST_ID,
  };
}

export function setSyncConfig(config: { token?: string; gistId?: string }) {
  if (config.token !== undefined) localStorage.setItem(TOKEN_KEY, config.token);
  if (config.gistId !== undefined) localStorage.setItem(GIST_ID_KEY, config.gistId);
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
  localStorage.setItem(TOKEN_KEY, entered.trim());
  localStorage.setItem(GIST_ID_KEY, DEFAULT_GIST_ID);
  return true;
}

export async function pushWorkspaceToGitHub(): Promise<{ ok: boolean; message: string }> {
  const { token, gistId } = getSyncConfig();
  if (!token) {
    return { ok: false, message: 'Sync not configured yet.' };
  }
  const s = useStore.getState();
  const state = {
    version: 1,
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
  };

  const response = await fetch(`https://api.github.com/gists/${gistId}`, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json',
      'X-GitHub-Api-Version': '2022-11-28',
    },
    body: JSON.stringify({
      description: 'JobPilot backup',
      public: false,
      files: {
        'jobpilot-backup.json': {
          content: JSON.stringify(state, null, 2),
        },
      },
    }),
  });

  if (!response.ok) {
    let message = `HTTP ${response.status}`;
    try {
      const err = await response.json();
      message = err.message ?? message;
    } catch {
      // ignore
    }
    return { ok: false, message };
  }
  return { ok: true, message: 'Saved to GitHub' };
}

export async function pullWorkspaceFromGitHub(): Promise<{ ok: boolean; message: string }> {
  const { token, gistId } = getSyncConfig();
  if (!token) return { ok: false, message: 'Sync not configured yet.' };
  const response = await fetch(`https://api.github.com/gists/${gistId}`, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
    },
  });
  if (!response.ok) {
    let message = `HTTP ${response.status}`;
    try {
      const err = await response.json();
      message = err.message ?? message;
    } catch {}
    return { ok: false, message };
  }
  const data = await response.json();
  const file = data.files?.['jobpilot-backup.json'];
  if (!file) return { ok: false, message: 'No backup file found.' };
  const imported = JSON.parse(file.content);
  useStore.getState().importState(imported);
  // rescore after import
  const { rescoreAll } = await import('../store/useStore');
  setTimeout(rescoreAll, 50);
  return { ok: true, message: 'Loaded from GitHub' };
}
