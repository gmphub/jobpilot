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

let failed = false;
export function localSaveFailed() { return failed; }
export function browserWorkspaceStorage() {
  return workspaceStorage(window.localStorage, value => {
    failed = value;
    window.dispatchEvent(new Event('jobpilot:local-save-status'));
  });
}
