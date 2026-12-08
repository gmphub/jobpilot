import {
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  doc,
  onSnapshot,
  setDoc,
  type Unsubscribe,
} from 'firebase/firestore';
import { firebaseAuth, firebaseDb } from './firebase';
import { buildBackupPayload } from './backup';
import { useStore } from '../store/useStore';
import type { AppState } from '../types';

const provider = new GoogleAuthProvider();
const WORKSPACE_VERSION = 1;

let started = false;
let stopAuth: Unsubscribe | undefined;
let stopWorkspace: Unsubscribe | undefined;
let unsubscribeStore: (() => void) | undefined;
let saveTimer: number | undefined;
let suppressSave = false;

function workspaceRef(user: User) {
  return doc(firebaseDb, 'users', user.uid, 'workspace', 'main');
}

function notify(name: string, detail?: string) {
  window.dispatchEvent(new CustomEvent(name, { detail }));
}

function comparableWorkspace() {
  const { exportedAt: _exportedAt, ...workspace } = buildBackupPayload();
  return JSON.stringify(workspace);
}

async function saveWorkspace(user: User) {
  await setDoc(workspaceRef(user), {
    version: WORKSPACE_VERSION,
    updatedAt: new Date().toISOString(),
    state: buildBackupPayload(),
  });
}

function stopWorkspaceSync() {
  stopWorkspace?.();
  stopWorkspace = undefined;
}

function startWorkspaceSync(user: User) {
  stopWorkspaceSync();
  stopWorkspace = onSnapshot(workspaceRef(user), (snapshot) => {
    const remote = snapshot.data()?.state as Partial<AppState> | undefined;
    if (!remote) {
      void saveWorkspace(user).catch((error) => notify('jobpilot:firebase-error', error instanceof Error ? error.message : 'Firebase save failed'));
      return;
    }
    const before = comparableWorkspace();
    suppressSave = true;
    try {
      useStore.getState().mergeRemoteState(remote);
    } finally {
      suppressSave = false;
    }
    // mergeRemoteState deliberately suppresses store-triggered writes. Persist
    // the merged union once when local data contributed anything, otherwise
    // another browser can remain stuck on an older workspace snapshot.
    if (comparableWorkspace() !== before) {
      void saveWorkspace(user).catch((error) => notify('jobpilot:firebase-error', error instanceof Error ? error.message : 'Firebase save failed'));
    }
    notify('jobpilot:firebase-synced');
  }, (error) => notify('jobpilot:firebase-error', error.message));
}

export function startFirebaseSync() {
  if (started) return;
  started = true;
  unsubscribeStore = useStore.subscribe(() => {
    if (suppressSave || !firebaseAuth.currentUser) return;
    window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => {
      const user = firebaseAuth.currentUser;
      if (!user) return;
      void saveWorkspace(user)
        .then(() => notify('jobpilot:firebase-synced'))
        .catch((error) => notify('jobpilot:firebase-error', error instanceof Error ? error.message : 'Firebase save failed'));
    }, 1000);
  });
  stopAuth = onAuthStateChanged(firebaseAuth, (user) => {
    if (user) {
      startWorkspaceSync(user);
      notify('jobpilot:firebase-connected', user.email ?? user.displayName ?? 'Signed in');
    } else {
      stopWorkspaceSync();
      notify('jobpilot:firebase-disconnected');
    }
  });
}

export function observeFirebaseUser(callback: (user: User | null) => void) {
  return onAuthStateChanged(firebaseAuth, callback);
}

export async function signInToFirebase() {
  await signInWithPopup(firebaseAuth, provider);
}

export async function signOutOfFirebase() {
  await signOut(firebaseAuth);
}

export function stopFirebaseSync() {
  stopWorkspaceSync();
  stopAuth?.();
  unsubscribeStore?.();
  started = false;
}
