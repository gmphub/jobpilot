import assert from 'node:assert/strict';
import { initializeApp, deleteApp } from 'firebase/app';
import { connectFirestoreEmulator, doc, getDocFromServer, getFirestore, setDoc } from 'firebase/firestore';
import { OWNER_UIDS } from '../src/lib/access.ts';

const address = process.env.FIRESTORE_EMULATOR_HOST;
assert.ok(address && /^127\.0\.0\.1:\d+$/.test(address), 'Use the loopback Firestore emulator only');
const denied = { code: 'permission-denied' };
const shared = `users/${OWNER_UIDS[0]}/workspace/main`;
const paths = new Set([
  shared,
  ...OWNER_UIDS.map(uid => `users/${uid}/workspace/main`),
  'users/another-user/workspace/main',
  `users/${OWNER_UIDS[0]}/workspace/other`
]);
for (const uid of [...OWNER_UIDS, 'another-user', null]) {
  const app = initializeApp({ projectId: 'demo-jobpilot' }, uid ?? 'anonymous');
  try {
    const db = getFirestore(app);
    connectFirestoreEmulator(db, '127.0.0.1', Number(address.split(':')[1]), uid ? { mockUserToken: { sub: uid } } : {});
    for (const path of paths) {
      const ref = doc(db, path);
      if (uid && OWNER_UIDS.includes(uid) && path === shared) {
        await setDoc(ref, { fixture: true });
        assert.equal((await getDocFromServer(ref)).get('fixture'), true);
      } else {
        await assert.rejects(getDocFromServer(ref), denied);
        await assert.rejects(setDoc(ref, { fixture: false }), denied);
      }
    }
  } finally { await deleteApp(app); }
}
console.log('Firestore emulator passed authorized accounts, other-account, anonymous and workspace-path assertions.');
