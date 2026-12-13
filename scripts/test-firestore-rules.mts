import assert from 'node:assert/strict';
import { initializeApp, deleteApp } from 'firebase/app';
import { connectFirestoreEmulator, doc, getDocFromServer, getFirestore, setDoc } from 'firebase/firestore';
import { OWNER_UID } from '../src/lib/access.ts';

const address = process.env.FIRESTORE_EMULATOR_HOST;
assert.ok(address && /^127\.0\.0\.1:\d+$/.test(address), 'Use the loopback Firestore emulator only');
const denied = { code: 'permission-denied' };
for (const uid of [OWNER_UID, 'another-user', null]) {
  const app = initializeApp({ projectId: 'demo-jobpilot' }, uid ? (uid === OWNER_UID ? 'owner' : 'other') : 'anonymous');
  try {
    const db = getFirestore(app);
    connectFirestoreEmulator(db, '127.0.0.1', Number(address.split(':')[1]), uid ? { mockUserToken: { sub: uid } } : {});
    for (const path of [`users/${OWNER_UID}/workspace/main`, 'users/another-user/workspace/main', `users/${OWNER_UID}/workspace/other`]) {
      const ref = doc(db, path);
      if (uid === OWNER_UID && path === `users/${OWNER_UID}/workspace/main`) {
        await setDoc(ref, { fixture: true });
        assert.equal((await getDocFromServer(ref)).get('fixture'), true);
      } else {
        await assert.rejects(getDocFromServer(ref), denied);
        await assert.rejects(setDoc(ref, { fixture: false }), denied);
      }
    }
  } finally { await deleteApp(app); }
}
console.log('Firestore emulator passed owner, other-account, anonymous and workspace-path assertions.');
