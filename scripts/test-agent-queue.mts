import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { initializeApp, deleteApp, type FirebaseApp } from 'firebase/app';
import {
  connectFirestoreEmulator, deleteDoc, disableNetwork, doc, enableNetwork, getDocFromServer, getFirestore, serverTimestamp,
  setDoc, setLogLevel, updateDoc
} from 'firebase/firestore';
import { agentQueue, claimable } from '../src/lib/agentQueue.ts';
import { OWNER_UIDS } from '../src/lib/access.ts';
import { roleReservationKey } from '../src/lib/roleReservation.ts';

const address = process.env.FIRESTORE_EMULATOR_HOST;
assert.ok(address && /^127\.0\.0\.1:\d+$/.test(address), 'Use the loopback Firestore emulator only');
const port = Number(address.split(':')[1]);
const applications: FirebaseApp[] = [];
function client(id: string | null) {
  const app = initializeApp({ projectId: 'demo-jobpilot' }, 'queue-' + applications.length);
  applications.push(app);
  const db = getFirestore(app);
  connectFirestoreEmulator(db, '127.0.0.1', port, id ? { mockUserToken: { sub: id } } : {});
  return { db, q: agentQueue(db, id ?? '') };
}
const [owner, other] = OWNER_UIDS;
const alice = client(owner);
const bob = client(owner); // same user, a second device
const secondAccount = client(other);
const a = alice.q;
const b = bob.q;
const denied = { code: 'permission-denied' };
const base = 'users/' + owner + '/agent/policy';
const row = (key: string) => doc(alice.db, base, 'queue', key);
const vacancy = (key: string) => ({
  key, jobId: 'job-' + key, title: 'Designer', company: 'Example',
  url: 'https://example.invalid/' + key, discovered: Date.now()
});
setLogLevel('silent');
try {
  assert.equal(await a.policy(), null, 'run in a fresh demo emulator');
  for (const id of ['stranger', null]) {
    const { db, q } = client(id);
    await assert.rejects(q.policy(), denied);
    await assert.rejects(q.get('forbidden'), denied);
    await assert.rejects(setDoc(doc(db, base), { enabled:true }), denied);
    await assert.rejects(getDocFromServer(doc(db, base, 'legacy', 'example')), denied);
  }
  await assert.rejects(a.enqueue(vacancy('paused')), /paused/);
  const prior = { ...vacancy('old'), company:'Older vacancy' };
  await assert.rejects(a.reserveLegacy('old','approved-batch'), /Missing vacancy/);
  await a.reserveLegacy('old', 'approved-batch', [], prior);
  const priorRole = doc(alice.db, base, 'legacy', await roleReservationKey(prior));
  assert.equal((await getDocFromServer(priorRole)).get('selectionId'), 'form:old');
  await assert.rejects(b.reserveLegacy('old', 'other-batch'), /attempt exists/);
  await assert.rejects(secondAccount.q.reserveLegacy('old','new',['approved-batch']), /attempt exists/);
  await assert.rejects(b.reserveLegacy('old','new',['different-receipt']), /attempt exists/);
  const marker = doc(alice.db, base, 'legacy', 'old');
  await assert.rejects(updateDoc(marker, { selectionId:'unverified', reserved:serverTimestamp() }), denied);
  await assert.rejects(updateDoc(marker, { selectionId:'new', replaces:'invalid', reserved:serverTimestamp() }), denied);
  const retries = await Promise.allSettled([a.reserveLegacy('old','retry-1',['approved-batch'],prior),
    b.reserveLegacy('old','retry-2',['approved-batch'],prior)]);
  assert.equal(retries.filter(r=>r.status==='fulfilled').length,1);
  assert.equal((await getDocFromServer(marker)).data()?.replaces, 'approved-batch');
  await assert.rejects(a.reserveLegacy('old','stale-retry',['approved-batch']), /attempt exists/);
  await assert.rejects(deleteDoc(marker), denied);
  await a.enable('filters');
  const policy = await b.policy();
  assert.ok(policy?.enabled);
  await assert.rejects(a.enable('other'), /Pause/);
  await assert.rejects(a.enqueue({ ...vacancy('before'), discovered: Math.floor(policy.started) }), /predates/);
  await sleep(20);
  const previewJob = {...vacancy('preview'), company:'Example Preview'};
  await a.enqueue(previewJob);
  const preparation = await a.claim('preview');
  assert.ok(preparation);
  await a.finish('preview',preparation,{state:'blocked',reason:'The posting needs a full description.'});
  const preview = (await a.get('preview'))!;
  await assert.rejects(a.answer('preview',{},{...preview,updated:preview.updated-1}),/preview changed/);
  await assert.rejects(a.answer('preview',{},{...preview,url:'https://example.invalid/other'}),/preview changed/);
  await a.answer('preview',{},preview);
  assert.equal((await a.get('preview'))?.state,'queued');
  const retry = await a.claim('preview');
  assert.ok(retry);
  await a.finish('preview',retry,{state:'blocked',reason:'Sign in to continue.'});
  await assert.rejects(a.answer('preview',{},(await a.get('preview'))!),/preview changed/);
  assert.equal((await a.get('preview'))?.state,'blocked');
  await a.enqueue(vacancy('old'));
  assert.equal(await b.get('old'), null);
  const observed = new Promise<void>((resolve, reject) => {
    const stop = b.watch((p, rows) => {
      if (p?.uid === owner && rows.find(r => r.key === 'one')) { stop(); resolve(); }
    }, reject);
  });
  const first = vacancy('one');
  await Promise.all([a.enqueue(first), b.enqueue(first)]);
  await observed;
  const queued = (await a.get('one'))!;
  const midnight = Date.parse('2026-03-02T00:00:00Z');
  assert.equal(claimable(queued,policy.generation,midnight,midnight-1),true);
  assert.equal(claimable(queued,policy.generation,midnight,midnight),false);
  assert.equal(claimable(queued,policy.generation,midnight,midnight+1000),false);
  for (const until of [0,Date.now(),NaN,Infinity])
    assert.equal(await b.claim('one',120,until),null,'No fresh claim without a live handoff');
  await assert.rejects(secondAccount.q.claim('one'), /authorization/);
  await assert.rejects(agentQueue(secondAccount.db, owner).claim('one'), denied);
  await assert.rejects(updateDoc(row('one'), { state: 'reserved', updated: serverTimestamp() }), denied);
  await assert.rejects(updateDoc(row('one'), { url: 'https://other.invalid/', updated: serverTimestamp() }), denied);
  const claims = await Promise.all([a.claim('one'), b.claim('one',120,Date.now()+60_000)]);
  const token = claims[0] ?? claims[1];
  assert.ok(token);
  assert.equal(claims.filter(Boolean).length, 1);
  await a.check('one', token);
  await assert.rejects(b.reserveLegacy('one', 'batch'), /attempt exists/);
  await assert.rejects(a.finish('one', token, { state: 'confirmed', reason: 'without click' }), /reservation/);
  const attempts = await Promise.allSettled([a.reserve('one', token), b.reserve('one', token)]);
  assert.equal(attempts.filter(result => result.status === 'fulfilled').length, 1);
  const role = doc(alice.db, base, 'legacy', await roleReservationKey(first));
  assert.equal((await getDocFromServer(role)).get('selectionId'), 'form:one');
  assert.equal(await b.claim('one'), null, 'A crashed runner must never repeat an attempt.');
  assert.equal(await b.claim('one',120,0), null);
  await assert.rejects(b.answer('one', {}));
  await assert.rejects(updateDoc(row('one'), { state:'queued', updated: serverTimestamp() }), denied);
  await assert.rejects(deleteDoc(row('one')), denied);
  await a.finish('one', token, { state: 'uncertain', reason: 'lost connection' });
  assert.equal(await a.claim('one'), null);
  assert.equal(await b.claim('one',120,Date.now()+60_000),null);
  await assert.rejects(b.reserveLegacy('one', 'batch'), /attempt exists/);
  await a.pause();
  await b.finish('one', token, { state: 'confirmed', reason: 'verified receipt' });
  assert.equal((await a.get('one'))?.state, 'confirmed');
  await a.enable('filters');
  assert.equal(await b.claim('one',120,0),null);
  assert.equal((await a.policy())?.started, policy.started);
  await assert.rejects(b.reserveLegacy('one', 'batch'), /attempt exists/);

  await a.enqueue(vacancy('other-requisition'));
  const otherToken = await a.claim('other-requisition');
  assert.ok(otherToken);
  await assert.rejects(a.reserve('other-requisition', otherToken, 'email'), /attempt exists/);
  await a.reserve('other-requisition', otherToken);
  assert.equal((await getDocFromServer(role)).get('selectionId'), 'form:one');
  const alias = { ...vacancy('other-board'), company:'Other Inc.' };
  const emailMarker = doc(alice.db,base,'legacy',await roleReservationKey({ ...alias, company:'OTHER INC' }));
  await a.enqueue({ ...vacancy('email-board'), company:'OTHER INC' });
  const mailToken = await a.claim('email-board');
  assert.ok(mailToken);
  await a.reserve('email-board', mailToken, 'email');
  assert.equal((await getDocFromServer(emailMarker)).get('selectionId'),'email:email-board');
  await assert.rejects(a.reserveLegacy('old-alias','approved',[],alias), /attempt exists/);
  await b.enqueue(alias);
  await assert.rejects(b.reserveLegacy(alias.key,'approved'), /attempt exists/);
  const aliasToken = await b.claim(alias.key);
  assert.ok(aliasToken);
  await assert.rejects(b.reserve(alias.key,aliasToken), /attempt exists/);
  await assert.rejects(b.reserve(alias.key,aliasToken,'email'), /attempt exists/);
  assert.equal((await a.get(alias.key))?.state,'preparing');

  await a.enqueue(vacancy('two'));
  const two = await a.claim('two', 1);
  assert.ok(two);
  assert.equal(await b.claim('two'), null);
  assert.equal(await b.claim('two',120,0),null,'An active preparation is still owned');
  await sleep(1100);
  await assert.rejects(a.reserve('two', two), /expired/);
  const recover = await Promise.all([a.claim('two',120,0),b.claim('two',120,Date.now()-1)]);
  assert.equal(recover.filter(Boolean).length,1,'Only one standby device can recover an expired lease');
  const takeover = recover[0] ?? recover[1];
  assert.ok(takeover && takeover !== two);
  await assert.rejects(a.check('two', two), /expired/);
  await secondAccount.q.pause();
  await assert.rejects(b.reserve('two', takeover), /paused/);
  await b.enable('filters');
  await assert.rejects(b.reserve('two', takeover), /expired/);
  assert.equal(await a.claim('two',120,0),null,'Standby requires time expiry even after a grant change');
  const fresh = await b.claim('two');
  assert.ok(fresh);
  await b.finish('two', fresh, { state:'review', reason:'required', questions:[
    { id:'choice', label:'Select an answer', options:['Yes','No'] }
  ] });
  assert.equal(await a.claim('two',120,0),null);
  await assert.rejects(a.answer('two',{ unrelated:'Yes' }), /required/);
  await assert.rejects(a.answer('two',{ choice:'Unknown' }), /required/);
  await assert.rejects(updateDoc(row('two'), { state:'queued', reason:'', questions:[], questionIds:[],
    answers:{ unrelated:'Yes' }, leaseSeconds:0, token:'', updated:serverTimestamp() }), denied);
  await a.answer('two',{ choice:'No' });
  assert.equal(await b.claim('two',120,0),null,'Review answers requeue fresh work for the cloud');
  const resumed = await a.claim('two',120,Date.now()+60_000);
  assert.ok(resumed);
  assert.deepEqual((await b.get('two'))?.answers, { choice:'No' });
  await a.finish('two', resumed, { state:'blocked', reason:'login' });
  await a.answer('two', {});
  await b.reserveLegacy('two', 'batch');
  assert.equal(await a.claim('two'), null);
  assert.equal((await a.get('two'))?.state, 'excluded');
  await disableNetwork(bob.db);
  try {
    await assert.rejects(b.policy(), { code:'unavailable' });
    await assert.rejects(b.get('two'), { code:'unavailable' });
  } finally { await enableNetwork(bob.db); }

  await a.enqueue(vacancy('three'));
  const collision = await Promise.allSettled([a.claim('three'), b.reserveLegacy('three', 'batch')]);
  assert.equal(collision.filter((c,i) => c.status === 'fulfilled' && (i === 1 || c.value)).length, 1);
  await a.pause();
  await secondAccount.q.enable('changed');
  assert.ok((await a.policy())!.started > policy.started);
  await assert.rejects(secondAccount.q.claim('three'), /authorization/);
  await assert.rejects(secondAccount.q.reserveLegacy('one','batch'), /attempt exists/);
  console.log('Private queue passed owner, activation, concurrent runner, lease, legacy, email, review, pause and receipt cases.');
} finally {
  await Promise.all(applications.map(app => deleteApp(app)));
}
