/**
 * Folder-backed CVs.
 *
 * The user picks a folder once; JobPilot then reads PDFs straight from disk.
 * Nothing is copied into the app or the cloud — the folder is the source of truth,
 * so updating a CV means replacing the file there, like any other file manager flow.
 *
 * The directory handle is persisted in IndexedDB (it is structured-cloneable),
 * so the folder survives reloads without re-picking it. Permissions are
 * re-checked per session: reads outside a user gesture only proceed when the
 * browser still reports 'granted'.
 */
import type { CVAsset } from '../types';
import { downloadDataUrl } from './export';

const DB_NAME = 'jobpilot-files';
const STORE = 'handles';
const HANDLE_KEY = 'cv-folder';

export interface FolderCvEntry {
  name: string;
  size: number;
  lastModified: number;
}

/** Minimal structural types — keeps us independent of lib.dom version quirks. */
interface DirHandleLike {
  name: string;
  entries(): AsyncIterableIterator<[string, { kind: string } & Partial<FileSystemFileHandle>]>;
  getFileHandle(name: string): Promise<{ getFile(): Promise<File> }>;
  queryPermission?(desc: { mode: string }): Promise<PermissionState>;
  requestPermission?(desc: { mode: string }): Promise<PermissionState>;
}

declare global {
  interface Window {
    showDirectoryPicker?: (options?: { id?: string; mode?: 'read' | 'readwrite' }) => Promise<DirHandleLike>;
  }
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('indexedDB unavailable'));
  });
}

async function idbGet<T>(key: string): Promise<T | undefined> {
  const db = await openDb();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly');
      const req = tx.objectStore(STORE).get(key);
      req.onsuccess = () => resolve(req.result as T | undefined);
      req.onerror = () => reject(req.error ?? new Error('read failed'));
    });
  } finally {
    db.close();
  }
}

async function idbSet(key: string, value: unknown): Promise<void> {
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('write failed'));
    });
  } finally {
    db.close();
  }
}

async function idbDel(key: string): Promise<void> {
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('delete failed'));
    });
  } finally {
    db.close();
  }
}

export function isCvFolderSupported(): boolean {
  return typeof window !== 'undefined' && !!window.showDirectoryPicker && typeof indexedDB !== 'undefined';
}

/** Ask the user to pick the folder. Must be called from a click handler. */
export async function connectCvFolder(): Promise<string> {
  if (!isCvFolderSupported()) throw new Error('unsupported');
  const handle = await window.showDirectoryPicker!({ id: 'gmp-jobpilot-cv', mode: 'read' });
  await idbSet(HANDLE_KEY, handle);
  return handle.name;
}

export async function getConnectedFolderName(): Promise<string | null> {
  try {
    const handle = await idbGet<DirHandleLike>(HANDLE_KEY);
    return handle?.name ?? null;
  } catch {
    return null;
  }
}

export async function disconnectCvFolder(): Promise<void> {
  await idbDel(HANDLE_KEY).catch(() => undefined);
}

async function folderHandle(): Promise<DirHandleLike | null> {
  try {
    return (await idbGet<DirHandleLike>(HANDLE_KEY)) ?? null;
  } catch {
    return null;
  }
}

async function permission(handle: DirHandleLike, request: boolean): Promise<boolean> {
  try {
    const current = (await handle.queryPermission?.({ mode: 'read' })) ?? 'granted';
    if (current === 'granted') return true;
    if (!request) return false;
    return (await handle.requestPermission?.({ mode: 'read' })) === 'granted';
  } catch {
    return false;
  }
}

/**
 * List PDFs in the connected folder, A–Z. Pass request=false to avoid
 * prompting (e.g. on page load); pass true from a click handler.
 */
export async function listCvPdfs(request = true): Promise<FolderCvEntry[]> {
  const handle = await folderHandle();
  if (!handle) return [];
  if (!(await permission(handle, request))) throw new Error('cv-folder-permission');
  const out: FolderCvEntry[] = [];
  for await (const [name, entry] of handle.entries()) {
    if (entry.kind === 'file' && /\.pdf$/i.test(name)) {
      const file = await (entry as FileSystemFileHandle).getFile();
      out.push({ name, size: file.size, lastModified: file.lastModified });
    }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

export async function readCvPdf(name: string): Promise<File> {
  const handle = await folderHandle();
  if (!handle) throw new Error('cv-folder-not-connected');
  if (!(await permission(handle, true))) throw new Error('cv-folder-permission');
  const file = await handle.getFileHandle(name);
  return file.getFile();
}

/** Download the CV exactly as it exists — never re-rendered, always the original bytes and name. */
export async function downloadCvAsset(cv: CVAsset): Promise<'ok' | 'unavailable'> {
  if (cv.localDataUrl) {
    downloadDataUrl(cv.fileName ?? cv.label, cv.localDataUrl);
    return 'ok';
  }
  if (cv.source === 'folder' && cv.fileName) {
    try {
      const file = await readCvPdf(cv.fileName);
      const url = URL.createObjectURL(file);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = cv.fileName;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
      return 'ok';
    } catch {
      return 'unavailable';
    }
  }
  return 'unavailable';
}

/** Open the original file in a tab for printing. Must be called from a user gesture. */
export async function openCvAsset(cv: CVAsset): Promise<'ok' | 'unavailable'> {
  if (cv.localDataUrl) {
    const win = window.open(cv.localDataUrl, '_blank');
    return win ? 'ok' : 'unavailable';
  }
  if (cv.source === 'folder' && cv.fileName) {
    try {
      const file = await readCvPdf(cv.fileName);
      const url = URL.createObjectURL(file);
      const win = window.open(url, '_blank');
      if (!win) return 'unavailable';
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
      return 'ok';
    } catch {
      return 'unavailable';
    }
  }
  return 'unavailable';
}
