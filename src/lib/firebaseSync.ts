import { earlier } from './vacancy';
import { mergeEmployerCapture } from '../store/jobState';
import { standingAnswersOf } from './standingAnswers';
import { formIdentity } from './formIdentity';
import { decodeWorkspace, encodeWorkspace } from './workspaceCodec';
import { canonicalize, mergeApplicationBatches, mergeApplicationDrafts, mergeNewest, mergeProfile } from './workspaceData';
import { letterWinner, withLetterBookkeeping } from './autoDraft';
import {
  GoogleAuthProvider,
  browserPopupRedirectResolver,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  doc,
  getDocFromServer,
  onSnapshot,
  runTransaction,
  type Unsubscribe,
} from 'firebase/firestore';
import { firebaseAuth, firebaseDb } from './firebase';
import { BACKUP_PAYLOAD_VERSION, buildBackupPayload, leanJobsForSync } from './backup';
import { sanitizeRelevanceFeedback } from './scoring';
import { defaultProfile, jobChangedAt, useStore } from '../store/useStore';
import type { AppState, Job, RelevanceFeedback } from '../types';

declare global {
  interface Window {
    __jobPilotFirebaseStatus?: 'signed-out' | 'connecting' | 'saving' | 'synced' | 'offline' | 'error';
    __jobPilotWorkspaceHydrated?: boolean;
  }
}

const provider = new GoogleAuthProvider();
// Always show the account chooser — never silently reuse whatever Google account the browser happens to have active.
provider.setCustomParameters({ prompt: 'select_account' });
const WORKSPACE_VERSION = 2;
const SAVE_DEBOUNCE_MS = 700;

type SyncPayload = ReturnType<typeof buildBackupPayload>;
type WorkspaceEnvelope = { version: number; updatedAt?: string; state?: unknown };

let started = false;
let stopAuth: Unsubscribe | undefined;
let stopWorkspace: Unsubscribe | undefined;
let unsubscribeStore: (() => void) | undefined;
let saveTimer: number | undefined;
let saveInFlight: Promise<void> | undefined;
let saveQueued = false;
let suppressSave = false;
let retryDelay = 0;

// Both authorized Google accounts share one cloud workspace (see firestore.rules).
// Without this, signing in with the second account would see an empty workspace.
const SHARED_WORKSPACE_UID = 'xjND75zaEMUIOCMZKmkhV3TrnJL2';

function workspaceRef(_user: User) {
  return doc(firebaseDb, 'users', SHARED_WORKSPACE_UID, 'workspace', 'main');
}

// The extension connection is read-only. Do not mount the scanner or start a save subscription.
export async function readExtensionProfile(user: User) {
  if(firebaseAuth.currentUser?.uid!==user.uid)throw Error('Sign-in changed');
  const snapshot=await getDocFromServer(workspaceRef(user));
  if(!snapshot.exists())return undefined;
  const remote=validateRemoteState(await decodeWorkspace(snapshot.data()));
  if(firebaseAuth.currentUser?.uid!==user.uid || !remote)throw Error('Profile unavailable');
  if(!remote.profile)return undefined;
  const masters=(remote.cvs||[]).filter(cv=>cv.active!==false && cv.id!=='cv-master-default' && cv.extractedText)
    .map(({id,category,fileName,extractedText})=>({id,category,fileName,extractedText}));
  return {...formIdentity(remote.profile,remote.cvs),masters,attachTailoredCv:remote.settings?.attachTailoredCv!==false,standing:standingAnswersOf(remote.settings||{})};
}

function notify(name: string, detail?: unknown) {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(name, { detail }));
}

function status(status: 'signed-out' | 'connecting' | 'saving' | 'synced' | 'offline' | 'error', message?: string) {
  if (typeof window !== 'undefined') window.__jobPilotFirebaseStatus = status;
  notify('jobpilot:firebase-status', { status, message, at: new Date().toISOString() });
}

function markWorkspaceHydrated() {
  if (typeof window === 'undefined') return;
  window.__jobPilotWorkspaceHydrated = true;
  notify('jobpilot:workspace-hydrated', { at: new Date().toISOString() });
}

function isTransientSyncError(error: unknown): boolean {
  const record = error && typeof error === 'object' ? error as { code?: string; message?: string } : {};
  const value = `${record.code ?? ''} ${record.message ?? error ?? ''}`.toLowerCase();
  return ['aborted', 'deadline-exceeded', 'unavailable', 'internal', 'resource-exhausted', 'failed-precondition', 'transaction'].some((term) => value.includes(term));
}

function comparableWorkspace(payload: unknown = buildBackupPayload({ sync: true })) {
  const { exportedAt: _exportedAt, ...workspace } = payload as Record<string, unknown>;
  return JSON.stringify(canonicalize(workspace));
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function validateRemoteState(data: unknown): Partial<AppState> | undefined {
  const envelope = asRecord(data) as WorkspaceEnvelope | undefined;
  const state = asRecord(envelope?.state);
  if (!envelope || !state) return undefined;
  if (![1, WORKSPACE_VERSION].includes(Number(envelope.version))) return undefined;
  if (state.version !== undefined && ![1, BACKUP_PAYLOAD_VERSION].includes(Number(state.version))) return undefined;
  if (Number(state.version) === 1) state.version = BACKUP_PAYLOAD_VERSION;
  if (state.jobs !== undefined && !Array.isArray(state.jobs)) return undefined;
  if (state.irrelevantFeedback !== undefined && !Array.isArray(state.irrelevantFeedback)) return undefined;
  if (state.applicationBatches !== undefined && (!state.applicationBatches || typeof state.applicationBatches !== 'object' || Array.isArray(state.applicationBatches))) return undefined;
  const remote = state as Partial<AppState>;
  if (Array.isArray(remote.cvs)) {
    // Keep storageUrl (small) but strip localDataUrl (large) to stay under 1 MiB doc limit
    remote.cvs = remote.cvs.map(({ localDataUrl: _localDataUrl, ...cv }) => cv);
  }
  return remote;
}

/** Exported for the auto-draft save-path test: jobs merge before a workspace is written. */
export function mergeJobs(local: Job[], remote: Job[]): Job[] {
  const map = new Map(local.map((job) => [job.id, job]));
  for (const incoming of remote) {
    const current = map.get(incoming.id);
    if (!current) {
      map.set(incoming.id, incoming);
      continue;
    }
    const source = (incoming.fetchedAt ?? '') >= (current.fetchedAt ?? '') ? incoming : current;
    const user = jobChangedAt(incoming) >= jobChangedAt(current) ? incoming : current;
    const merged = { ...current, ...source, ...(current.firstSeenAt || incoming.firstSeenAt ? { firstSeenAt: earlier(current, incoming) } : {}) };
    // Older clients omit aliases even on newer edits. Honor an explicit owner clear ([]).
    const aliases = user.applicationAliases ?? current.applicationAliases ?? incoming.applicationAliases;
    if (aliases) merged.applicationAliases = aliases;
    // A compact record from an older client can carry an empty source ID.
    merged.externalId = source.externalId || current.externalId || incoming.externalId || '';
    const mergedRecord = merged as Record<string, unknown>;
    const userRecord = user as unknown as Record<string, unknown>;
    for (const field of ['status', 'notes', 'research', 'tailoredSummary', 'tailoredBullets', 'tailoredCvId', 'coverLetter', 'coverLetterTone', 'followUpAt', 'selectedCvId', 'applicationDraftId', 'applicationUrl', 'applyUrl', 'contacts', 'userStateUpdatedAt', 'applicationUpdatedAt', 'manualImportAt'] as const) {
      const value = userRecord[field];
      // The synced projection omits fields instead of clearing them: never let an
      // omitted field erase the richer browser copy. Intentional clears are '' or [].
      if (value === undefined) continue;
      mergedRecord[field] = value;
    }
    // The cover letter is decided by who wrote it, not by the fetch clock: a letter the owner
    // wrote or edited always beats an auto-generated one — including a stale device pushing
    // its draft back with a newer fetchedAt — and an empty slot can still be filled by the
    // other side's draft. The auto-draft stamp is bookkeeping, so it travels with the letter
    // it belongs to instead of riding along on the fetch-newer side.
    const letter = letterWinner(current, incoming, user);
    merged.coverLetter = letter.coverLetter;
    merged.coverLetterTone = letter.coverLetterTone ?? user.coverLetterTone ?? current.coverLetterTone;
    merged.timeline = [...new Map([...(current.timeline ?? []), ...(incoming.timeline ?? [])].map((event) => [event.id, event])).values()]
      .sort((a, b) => a.date.localeCompare(b.date));
    map.set(incoming.id, mergeEmployerCapture(withLetterBookkeeping(merged, letter), current, incoming));
  }
  return [...map.values()];
}

function newestByTimestamp<T extends { updatedAt?: string }>(local: Record<string, T>, remote: Record<string, T>): Record<string, T> {
  const merged = { ...local };
  for (const [id, item] of Object.entries(remote)) {
    const current = merged[id];
    // A newer record wins per key, but a sparse one (pruned payload or older
    // client) must not erase fields only the other copy still has.
    merged[id] = current ? mergeNewest(current, item, (entry) => entry.updatedAt ?? '') : item;
  }
  return merged;
}

/** Exported for the sync-merge test: the Firebase save path's whole-payload reconcile. */
export function mergeSyncPayload(local: SyncPayload, remote: Partial<AppState> | undefined): SyncPayload {
  if (!remote) return local;
  const feedback = new Map<string, RelevanceFeedback>();
  for (const item of sanitizeRelevanceFeedback([...(local.irrelevantFeedback ?? []), ...(remote.irrelevantFeedback ?? [])])) feedback.set(`${item.jobId}|${item.createdAt}`, item);
  const profile = remote.profile ? mergeProfile(local.profile, remote.profile) : local.profile;
  const lastScan = mergeNewest(local.lastScan, remote.lastScan, (entry) => entry.finishedAt ?? '');
  const deletedJobs = new Set([...(local.deletedJobIds ?? []), ...(remote.deletedJobIds ?? [])]);
  const deletedCvs = new Set([...(local.deletedCvIds ?? []), ...(remote.deletedCvIds ?? [])]);
  const realCv = (cv: { id: string }) => cv.id !== 'cv-master-default';
  const cvs = Object.fromEntries(Object.entries(newestByTimestamp(Object.fromEntries((local.cvs ?? []).filter(realCv).map((cv) => [cv.id, cv])), Object.fromEntries((remote.cvs ?? []).filter(realCv).map((cv) => [cv.id, cv])))).filter(([id]) => !deletedCvs.has(id)));
  const applicationDrafts = mergeApplicationDrafts(local.applicationDrafts ?? {}, remote.applicationDrafts ?? {});
  const preps = newestByTimestamp(local.preps ?? {}, remote.preps ?? {});
  const ruleMap = new Map([...(local.applicationRules ?? []), ...(remote.applicationRules ?? [])].map((rule) => [rule.id, rule]));
  const settings = remote.settings &&
    (remote.settings.settingsUpdatedAt ?? '') >= (local.settings.settingsUpdatedAt ?? '')
    ? {
        ...local.settings,
        ...remote.settings,
        enabledSources: { ...local.settings.enabledSources, ...(remote.settings.enabledSources ?? {}) }
      }
    : local.settings;
  return {
    ...local,
    profile,
    jobs: mergeJobs(local.jobs ?? [], remote.jobs ?? []).filter(job => !deletedJobs.has(job.id)),
    preps,
    settings,
    lastScan,
    cvs: Object.values(cvs),
    applicationDrafts,
    applicationBatches: mergeApplicationBatches(local.applicationBatches ?? {}, remote.applicationBatches ?? {}),
    irrelevantFeedback: [...feedback.values()],
    applicationRules: [...ruleMap.values()].sort((a, b) => a.priority - b.priority),
    applicationAssetConfig: remote.applicationAssetConfig ?? local.applicationAssetConfig,
    deletedJobIds: [...deletedJobs],
    deletedCvIds: [...deletedCvs]
  };
}

function committedJobs(user:User,jobs:Partial<AppState>['jobs']){
  if(firebaseAuth.currentUser?.uid!==user.uid)return;
  const receipts=(jobs||[]).flatMap(job=>(job.timeline||[]).map(t=>[job.id,t.id,job.status]));
  notify('jobpilot:committed',JSON.stringify({owner:useStore.getState().profile.email,receipts}));
}

async function saveWorkspace(user: User): Promise<void> {
  const local = buildBackupPayload({ sync: true });
  const committed=await runTransaction(firebaseDb, async (transaction) => {
    const snapshot = await transaction.get(workspaceRef(user));
    const remote = snapshot.exists() ? validateRemoteState(await decodeWorkspace(snapshot.data())) : undefined;
    if (snapshot.exists() && !remote) throw new Error('Firebase workspace has an unsupported or malformed version');
    const merged = mergeSyncPayload(local, remote);
    const lean = { ...merged, jobs: leanJobsForSync(merged.jobs ?? [], (merged.irrelevantFeedback ?? []).map((item) => item.jobId), merged.profile.jobSearch?.confirmedRemoteOnly) };
    if (remote && comparableWorkspace(lean) === comparableWorkspace(remote)) return lean.jobs;
    const encoded = await encodeWorkspace(lean);
    // The free scheduler can poll one timestamp without downloading the
    // applicant profile, selected filters or compressed workspace.
    const filtersChanged = remote && (remote.settings?.includeUnknownRemote !== lean.settings.includeUnknownRemote ||
      remote.profile?.jobSearchUpdatedAt !== lean.profile.jobSearchUpdatedAt);
    const searchClock = filtersChanged ? new Date().toISOString() :
      snapshot.data()?.jobSearchUpdatedAt ?? lean.profile.jobSearchUpdatedAt;
    transaction.set(workspaceRef(user), { ...encoded, updatedAt: new Date().toISOString(),
      ...(searchClock ? { jobSearchUpdatedAt: searchClock } : {}) });
    return lean.jobs;
  });
  committedJobs(user,committed);
}

function queueSave(user: User, delay = SAVE_DEBOUNCE_MS) {
  saveQueued = true;
  if (!retryDelay) status('saving');
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => void flushSave(user), Math.max(delay, retryDelay));
}

async function flushSave(user: User) {
  if (!saveQueued || saveInFlight) return;
  saveQueued = false;
  saveInFlight = saveWorkspace(user)
    .then(() => {
      retryDelay = 0;
      if (!saveQueued && firebaseAuth.currentUser?.uid === user.uid) {
        status('synced');
        notify('jobpilot:firebase-synced');
      }
    })
    .catch((error) => {
      const message = error instanceof Error ? error.message : 'Firebase save failed';
      retryDelay = retryDelay ? Math.min(retryDelay * 2, 30_000) : 1_000;
      const transient = isTransientSyncError(error);
      status(
        navigator.onLine === false ? 'offline' : transient && retryDelay < 30_000 ? 'saving' : 'error',
        transient && retryDelay < 30_000 ? 'Temporary Firebase contention; retrying automatically' : message
      );
      notify('jobpilot:firebase-error', message);
      saveQueued = true;
    })
    .finally(() => {
      saveInFlight = undefined;
      if (saveQueued && firebaseAuth.currentUser) queueSave(firebaseAuth.currentUser);
    });
  await saveInFlight;
}

let snapshotGeneration = 0;
function stopWorkspaceSync() {
  snapshotGeneration++;
  stopWorkspace?.();
  stopWorkspace = undefined;
  window.clearTimeout(saveTimer);
  saveTimer = undefined;
  saveQueued = false;
  retryDelay = 0;
}

function startWorkspaceSync(user: User) {
  stopWorkspaceSync();
  window.__jobPilotWorkspaceHydrated = false;
  status('connecting');
  stopWorkspace = onSnapshot(workspaceRef(user), async (snapshot) => {
    if (snapshot.metadata.hasPendingWrites) return;
    const generation = ++snapshotGeneration;
    if (!snapshot.exists()) {
      markWorkspaceHydrated();
      queueSave(user);
      return;
    }
    let remote: Partial<AppState> | undefined;
    try {
      remote = validateRemoteState(await decodeWorkspace(snapshot.data()));
    } catch {
      if (generation !== snapshotGeneration) return;
      const message = 'Could not read the compressed workspace. Update your browser and retry. Local data is unchanged.';
      status('error', message);
      notify('jobpilot:firebase-error', message);
      return;
    }
    if (generation !== snapshotGeneration) return;
    if (!remote) {
      const message = 'Firebase workspace has an unsupported or malformed version';
      status('error', message);
      notify('jobpilot:firebase-error', message);
      return;
    }
    markWorkspaceHydrated();
    if(!snapshot.metadata.fromCache)committedJobs(user,remote.jobs);
    const before = comparableWorkspace();
    suppressSave = true;
    try {
      useStore.getState().mergeRemoteState(remote);
    } finally {
      suppressSave = false;
    }
    // A reload can interrupt the debounce timer. When the local edit wins
    // the merge, comparing local state before and after cannot detect it.
    const { profile, settings } = useStore.getState();
    const localEdit = (profile.updatedAt > defaultProfile.updatedAt &&
      profile.updatedAt > (remote.profile?.updatedAt ?? '')) ||
      (profile.jobSearchUpdatedAt ?? '') > (remote.profile?.jobSearchUpdatedAt ?? '') ||
      (settings.settingsUpdatedAt ?? '') > (remote.settings?.settingsUpdatedAt ?? '');
    if (localEdit || comparableWorkspace() !== before) {
      queueSave(user);
    } else if (!saveQueued && !saveInFlight) {
      status('synced');
      notify('jobpilot:firebase-synced');
    }
  }, (error) => {
    snapshotGeneration++;
    const transient = isTransientSyncError(error);
    status(navigator.onLine === false ? 'offline' : transient ? 'connecting' : 'error', transient ? 'Reconnecting to Firebase…' : error.message);
    notify('jobpilot:firebase-error', error.message);
  });
}

export function startFirebaseSync() {
  if (started) return;
  started = true;
  unsubscribeStore = useStore.subscribe(() => {
    if (suppressSave || !firebaseAuth.currentUser) return;
    queueSave(firebaseAuth.currentUser);
  });
  stopAuth = onAuthStateChanged(firebaseAuth, (user) => {
    if (user) {
      startWorkspaceSync(user);
      notify('jobpilot:firebase-connected', user.email ?? user.displayName ?? 'Signed in');
    } else {
      stopWorkspaceSync();
      status('signed-out');
      notify('jobpilot:firebase-disconnected');
    }
  });
}

export function observeFirebaseUser(callback: (user: User | null) => void, onError?: (error: Error) => void) {
  return onAuthStateChanged(firebaseAuth, callback, onError);
}

export async function signInToFirebase() {
  // The redirect resolver is passed here instead of at Auth initialization so
  // its gapi iframe can never load (and stall) during app startup.
  await signInWithPopup(firebaseAuth, provider, browserPopupRedirectResolver);
}

export async function signOutOfFirebase() {
  const user = firebaseAuth.currentUser;
  if (user && saveQueued) await flushSave(user);
  if (saveInFlight) await saveInFlight;
  await signOut(firebaseAuth);
}

export function stopFirebaseSync() {
  stopWorkspaceSync();
  stopAuth?.();
  stopAuth = undefined;
  unsubscribeStore?.();
  unsubscribeStore = undefined;
  started = false;
  status('signed-out');
}


/** True only after the authenticated workspace snapshot has been validated and merged. */
export function isWorkspaceHydrated(): boolean {
  return typeof window !== 'undefined' && window.__jobPilotWorkspaceHydrated === true;
}

