import type { StateStorage } from 'zustand/middleware';
import { openWorkspaceDb, workspaceSnapshots } from './workspaceDb';
import { gzipSync, gunzipSync, strFromU8, strToU8 } from 'fflate';

// Keep small workspaces in their original format. Switch only after a real
// quota error, and replace the saved value atomically, never remove it first.
const prefix = 'jp-gzip-1:';
export function workspaceStorage(storage: Storage, warn: (failed: boolean) => void) {
  let compressed = false;
  let level: 1 | 9 = 1;
  let unreadable = false;
  let failed = false;
  function notify(next: boolean) {
    if (failed === next) return;
    failed = next;
    warn(next);
  }
  return {
    getItem(key: string) {
      const raw = storage.getItem(key);
      compressed = !!raw?.startsWith(prefix);
      if (!raw || !compressed) return raw;
      try {
        const bytes = Uint8Array.from(atob(raw.slice(prefix.length)), c => c.charCodeAt(0));
        const json = strFromU8(gunzipSync(bytes));
        JSON.parse(json);
        return json;
      } catch {
        unreadable = true;
        notify(true);
        return null;
      }
    },
    setItem(key: string, value: string) {
      if (unreadable) return;
      try {
        if (!compressed) {
          try {
            storage.setItem(key, value);
            notify(false);
            return;
          } catch (error) {
            if ((error as Error)?.name !== 'QuotaExceededError') throw error;
          }
        }
        const input = strToU8(value);
        function saveCompressed() {
          const bytes = gzipSync(input, { level });
          let binary = '';
          for (let i=0; i<bytes.length; i+=8192) binary += String.fromCharCode(...bytes.subarray(i,i+8192));
          storage.setItem(key,prefix+btoa(binary));
        }
        try {
          saveCompressed();
        } catch (error) {
          if (level === 9 || (error as Error)?.name !== 'QuotaExceededError') throw error;
          // Keep the same on-disk format and avoid two gzip passes on future saves.
          level = 9;
          saveCompressed();
        }
        compressed = true;
        notify(false);
      } catch {
        notify(true);
      }
    },
    removeItem(key: string) { storage.removeItem(key); }
  };
}

export const workspaceKey = 'gmp-jobpilot-v1';
type SaveStatus = 'idle' | 'restored' | 'saving' | 'saved' | 'failed';
let status: SaveStatus = 'idle';
let prepared: StateStorage | undefined;
type Reconcile = (latest: string, incoming: string) => string;
let reconcile: Reconcile | undefined;
// Migration of an earlier Zustand schema writes the upgraded envelope during
// hydration. Wait for that transaction as well before mounting the app.
let latestSave = Promise.resolve();
export function waitForLocalSave() { return latestSave; }
export function localSaveStatus() { return status; }
export function localSaveFailed() { return status === 'failed'; }

function setStatus(next: SaveStatus) {
  if (status === next) return;
  status = next;
  window.dispatchEvent(new Event('jobpilot:local-save-status'));
}

function legacyStorage() {
  return workspaceStorage(window.localStorage, failed => setStatus(failed ? 'failed' : 'saved'));
}

export function browserWorkspaceStorage(merge?: Reconcile): StateStorage {
  reconcile = merge;
  return prepared ?? legacyStorage();
}

// Bootstrap before importing the store. Its synchronous merge then finishes
// before React can start cloud sync, inbox processing or a scan on open.
export async function prepareBrowserWorkspace() {
  if (!('indexedDB' in window)) return;
  const db = await openWorkspaceDb();
  const snapshots = workspaceSnapshots(db);
  async function load(key: string) {
    const stored = await snapshots.read(key);
    let value = stored;
    if (stored === undefined) {
      let unreadable = false;
      value = workspaceStorage(window.localStorage, failed => { unreadable = failed; }).getItem(key);
      if (unreadable) throw new Error('Unreadable legacy workspace');
    }
    if (value != null) {
      const envelope = JSON.parse(value);
      if (!envelope?.state || typeof envelope.state !== 'object' || Array.isArray(envelope.state)) {
        throw new Error('Invalid local workspace');
      }
    }
    return value ?? null;
  }

  let first: string | null | undefined;
  try {
    first = await load(workspaceKey);
  } catch (error) {
    db.close();
    throw error;
  }
  if (first !== null) setStatus('restored');

  let generation = 0;
  async function save(key: string, value: string | null) {
    const current = ++generation;
    setStatus('saving');
    try {
      await snapshots.write(key, value, reconcile);
      if (generation === current) setStatus('saved');
    } catch {
      if (generation === current) setStatus('failed');
    }
  }
  prepared = {
    getItem(key) {
      if (key !== workspaceKey || first === undefined) return load(key);
      const initial = first;
      first = undefined;
      return initial;
    },
    setItem: (key, value) => (latestSave = save(key, value)),
    removeItem: key => save(key, null)
  };
}
