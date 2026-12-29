// Private browser entry point. Never serve this in the public Pages application.
// Run only in a fresh, isolated context with local, trusted desk assets.
import { deleteApp, initializeApp } from 'firebase/app';
import {
  browserSessionPersistence, inMemoryPersistence, initializeAuth,
  setPersistence, updateCurrentUser
} from 'firebase/auth';
import { doc, getDocFromServer } from 'firebase/firestore';
import { firebaseAuth, firebaseDb } from '../src/lib/firebase';
import { isWorkspaceHydrated, startFirebaseSync, stopFirebaseSync } from '../src/lib/firebaseSync';
import { decodeWorkspace } from '../src/lib/workspaceCodec';
import { OWNER_UIDS, isOwner } from '../src/lib/access';
import { agentQueue, claimable, type AgentPolicy, type AgentRow } from '../src/lib/agentQueue';
import { coveredAlerts, createDesk, filterKey, heldBySearch, ready } from '../src/lib/agentDesk';
import { emailTarget, queuedVacancy } from '../src/lib/mailEligibility';
import { useStore } from '../src/store/useStore';

type Session = { idToken: string; uid: string; started: string | number; cloudMail?: boolean };
const now = () => Date.now();
const sleep = () => new Promise(resolve => setTimeout(resolve, 125));
const margin = 5 * 60_000;
let initialized = false;
let cloudMail = false;
let uid = '';
let expires = 0;
let activation = 0;
let policy: AgentPolicy | null = null;
let rows: AgentRow[] = [];
let watching = false;
let failed = false;
let desk: ReturnType<typeof createDesk> | undefined;

async function waitFor(test: () => boolean, message: string) {
  const end = now() + 30_000;
  while (!test()) {
    if (failed || now() >= end || window.__jobPilotFirebaseStatus === 'error') throw Error(message);
    await sleep();
  }
}

async function authenticate(session: Session) {
  const { idToken, uid } = session;
  const { apiKey, projectId } = firebaseAuth.app.options;
  if (!apiKey || !projectId || typeof idToken !== 'string' || !idToken || !isOwner(uid)) throw Error();
  await firebaseAuth.authStateReady();
  if (firebaseAuth.currentUser) throw Error();
  await setPersistence(firebaseAuth, inMemoryPersistence);

  // The Web SDK has no public signInWithIdToken. Restore its session format
  // in a nonce-named temporary app, verify with the Auth service, then use
  // updateCurrentUser to clone the account into the real in-memory client.
  // Never send a refresh credential to this browser or write to IndexedDB.
  const name = 'jobpilot-desk-' + crypto.randomUUID();
  const app = initializeApp(firebaseAuth.app.options, name);
  const key = 'firebase:authUser:' + apiKey + ':' + name;
  try {
    sessionStorage.setItem(key, JSON.stringify({
      uid, emailVerified: false, isAnonymous: false, providerData: [], apiKey, appName: name,
      stsTokenManager: { accessToken: idToken, refreshToken: null, expirationTime: now() + 3_600_000 }
    }));
    const auth = initializeAuth(app, { persistence: browserSessionPersistence });
    await auth.authStateReady();
    await setPersistence(auth, inMemoryPersistence);
    const user = auth.currentUser;
    if (!user || user.uid !== uid) throw Error();
    await user.reload(); // A cached user alone is not proof of an authorized session.
    const { claims, expirationTime } = await user.getIdTokenResult();
    const exp = Date.parse(expirationTime);
    if (user.uid !== uid || user.isAnonymous || claims.sub !== uid || claims.aud !== projectId ||
        claims.iss !== 'https://securetoken.google.com/' + projectId ||
        !Number.isFinite(exp) || exp <= now() + margin) throw Error();
    await updateCurrentUser(firebaseAuth, user);
    return exp;
  } finally {
    sessionStorage.removeItem(key);
    await deleteApp(app);
  }
}

async function health() {
  const synced = window.__jobPilotFirebaseStatus === 'synced';
  const hydrated = isWorkspaceHydrated();
  const state = useStore.getState();
  const scope = !!policy && policy.uid === uid && policy.started === activation &&
    policy.filterKey === await filterKey(state);
  const enabled = !!policy?.enabled;
  const active = rows.filter(r => r.uid === uid && r.started === activation);
  const covered = coveredAlerts(state.jobs, active);
  const counts = { queued:0, preparing:0, review:0, blocked:0, excluded:0, reserved:0, uncertain:0, confirmed:0 };
  let held = 0;
  for (const row of active) {
    if (policy && claimable(row, policy.generation)) {
      // The alarm owns mail. A held duplicate must not keep starting a web
      // browser while the queue and published history remain unchanged.
      const job = cloudMail && queuedVacancy(state, row);
      if (heldBySearch(state, row) || (job && emailTarget(job))) {
        held++;
        continue;
      }
    }
    if (!covered.has(row.key) && Object.hasOwn(counts,row.state)) counts[row.state]++;
  }
  const warning = failed ? 'Queue disconnected.' : expires <= now() + margin ? 'Session expired.' :
    !watching ? 'Connecting.' : !scope ? 'Authorization changed.' : !enabled ? 'Paused.' :
      desk?.status() || '';
  return { ready: !!desk && !warning && ready(uid), synced, hydrated, scope, enabled, warning,
    ...counts, held, pending: counts.queued + counts.preparing };
}

async function start(session: Session) {
  if (initialized || window.top !== window || location.origin !== 'https://gmphub.github.io' ||
      !location.pathname.startsWith('/jobpilot/') || window.jobPilotAgent) throw Error('Invalid desk context.');
  initialized = true;
  cloudMail = session.cloudMail === true;
  let stage = 'authentication';
  try {
    expires = await authenticate(session);
    uid = session.uid;
    const started = typeof session.started === 'number' ? session.started : Date.parse(session.started);
    stage = 'authorization';
    const queue = agentQueue(firebaseDb,uid);
    const grant = await queue.policy();
    if (!grant || grant.uid !== uid || !Number.isFinite(started) ||
        Math.floor(grant.started) !== Math.floor(started)) throw Error();
    activation = grant.started;
    // Refuse to bootstrap a missing workspace from the app's local defaults.
    stage = 'workspace';
    const snap = await getDocFromServer(doc(firebaseDb,'users',OWNER_UIDS[0],'workspace','main'));
    const record = await decodeWorkspace(snap.data()) as {state?: {jobs?:unknown; profile?:unknown; settings?:unknown; cvs?:unknown}};
    const state = record?.state;
    if (!snap.exists() || !state?.profile || !state.settings || !Array.isArray(state.jobs) ||
        !Array.isArray(state.cvs)) throw Error();
    startFirebaseSync();
    await waitFor(() => ready(uid), 'Workspace unavailable.');
    stage = 'queue';
    // The scheduled public history supplies discovery. No direct source scans,
    // extra queue listeners, changes to filters, or new authorization.
    desk = createDesk(uid, async () => {}, {
      ...queue,
      watch(onChange, onError) {
        return queue.watch((current,list) => {
          policy = current;
          rows = list;
          watching = true;
          onChange(current,list);
        }, error => {
          failed = true;
          onError(error);
        });
      }
    });
    await waitFor(() => watching, 'Queue unavailable.');
    const live = desk;
    window.jobPilotAgent = {
      ...live,
      async next() {
        if (!(await health()).ready) return null;
        return cloudMail ? live.nextForms() : live.next();
      }
    };
    return await health();
  } catch {
    failed = true;
    desk?.stop();
    delete window.jobPilotAgent;
    stopFirebaseSync();
    throw Error('Cloud desk failed at ' + stage + '.');
  }
}

const cloudDesk = Object.freeze({ start, health });
declare global {
  interface Window { cloudDesk: typeof cloudDesk }
}
window.cloudDesk = cloudDesk;
