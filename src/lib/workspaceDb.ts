// Keep the workspace separate from Firebase sessions and the CV folder handle.
// Creating the database never changes the previous localStorage snapshot.
const snapshots = 'snapshots';

export function openWorkspaceDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('jobpilot-workspace', 1);
    let blocked = false;
    request.onupgradeneeded = () => request.result.createObjectStore(snapshots);
    request.onerror = () => reject(request.error);
    request.onblocked = () => {
      blocked = true;
      reject(new Error('Workspace upgrade blocked'));
    };
    request.onsuccess = () => {
      const db = request.result;
      if (blocked) return db.close();
      db.onversionchange = () => db.close();
      resolve(db);
    };
  });
}

type Reconcile = (latest: string, incoming: string) => string;

function decode(value: unknown) {
  // A missing entry still needs migration. A null entry was deliberately cleared.
  if (value === undefined || value === null) return value;
  if (!(value instanceof Uint8Array)) throw new Error('Unrecognized workspace snapshot');
  return new TextDecoder('utf-8', { fatal: true }).decode(value);
}

export function workspaceSnapshots(db: IDBDatabase) {
  let revision = 0;
  function read(key: string): Promise<string | null | undefined> {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(snapshots, 'readonly');
      const store = tx.objectStore(snapshots);
      const data = store.get(key);
      const stamp = store.get([key, 'revision']);
      tx.onabort = () => reject(tx.error);
      tx.oncomplete = () => {
        try {
          const value = decode(data.result);
          if ((value === undefined) !== (stamp.result === undefined)) throw new Error('Incomplete workspace');
          revision = stamp.result ?? 0;
          resolve(value);
        } catch (error) {
          reject(error);
        }
      };
    });
  }

  // Check and replace in a single transaction. Only fetch the large payload
  // again if another tab committed since this tab last read the workspace.
  function write(key: string, value: string | null, reconcile?: Reconcile): Promise<void> {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(snapshots, 'readwrite');
      const store = tx.objectStore(snapshots);
      const stamp = store.get([key, 'revision']);
      let ownRevision: number | undefined;
      function put(next: string | null, current: number) {
        store.put(next === null ? null : new TextEncoder().encode(next), key);
        store.put(current + 1, [key, 'revision']);
      }
      stamp.onsuccess = () => {
        const current = stamp.result ?? 0;
        if (current === revision) {
          ownRevision = current + 1;
          put(value, current);
          return;
        }
        // A stale tab must never erase another tab's local-only CVs or full
        // drafts. Keep reconciling until this tab hydrates the newer state.
        if (value === null || !reconcile) return tx.abort();
        const latest = store.get(key);
        latest.onsuccess = () => {
          try {
            const prior = decode(latest.result);
            if (!prior) return tx.abort();
            put(reconcile(prior, value), current);
          } catch {
            tx.abort();
          }
        };
      };
      // A successful put can still be rolled back, e.g. when the disk is full.
      tx.onabort = () => reject(tx.error ?? new Error('Workspace transaction aborted'));
      tx.oncomplete = () => {
        if (ownRevision !== undefined) revision = ownRevision;
        resolve();
      };
    });
  }
  return { read, write };
}
