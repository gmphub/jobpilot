import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { initializeApp, deleteApp, type FirebaseApp } from 'firebase/app';
import {
  connectFirestoreEmulator, deleteDoc, disableNetwork, doc, enableNetwork, getDocFromServer, getFirestore, serverTimestamp,
  setDoc, setLogLevel, updateDoc
} from 'firebase/firestore';
import { agentQueue, claimable, claimOrder, type AgentRow } from '../src/lib/agentQueue.ts';
import { OWNER_UIDS } from '../src/lib/access.ts';
import { roleReservationKey } from '../src/lib/roleReservation.ts';
import { vacancyKey } from '../src/lib/vacancy.ts';
import { createMailStore, ReservationConflict } from '../cloud/mailStore.mts';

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

// Exercise the real Cloudflare REST store against the same rules as both Mac
// SDK clients. Every REST request goes to the isolated demo emulator.
function cloudClient(started: number, leaseSeconds = 120, interruptGuard = false) {
  const projectId = 'demo-jobpilot';
  const now = Math.floor(Date.now()/1000);
  const b64 = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const idToken = [b64({alg:'none',typ:'JWT'}),b64({iss:'https://securetoken.google.com/'+projectId,
    aud:projectId,sub:owner,user_id:owner,iat:now,auth_time:now,exp:now+3600,firebase:{sign_in_provider:'custom'}}),''].join('.');
  return createMailStore({projectId,uid:owner,ownerUid:owner,idToken,started:new Date(started).toISOString()},
    async (input,init) => {
      const url = new URL(String(input));
      assert.equal(url.origin,'https://firestore.googleapis.com');
      assert.match(url.pathname,/^\/v1\/projects\/demo-jobpilot\/databases\/\(default\)\/documents(?:\/|:)/);
      assert.equal(init?.redirect,'error');
      // A real, short emulator lease lets a later preparation take over.
      // Preserve the server clock, preconditions, identity and transaction.
      if (leaseSeconds !== 120 && url.pathname.endsWith(':commit')) {
        const payload = JSON.parse(String(init.body));
        const fields = payload.writes[0].update.fields;
        if (fields.state?.stringValue === 'preparing' && fields.leaseSeconds) {
          assert.equal(fields.leaseSeconds.integerValue,'120');
          fields.leaseSeconds.integerValue=String(leaseSeconds);
          init = {...init,body:JSON.stringify(payload)};
        } else if (interruptGuard && fields.state?.stringValue === 'preparing') {
          interruptGuard = false;
          return new Response(null,{status:409});
        }
      }
      return fetch('http://127.0.0.1:'+port+url.pathname+url.search,init);
    });
}

async function collisionAfterSend(started: number, first?: 'mail'|'mac'|'batch'|'interrupted') {
  const name = 'race-' + (first ?? 'concurrent');
  const listing = vacancy(name);
  const key = await vacancyKey(listing.url);
  const opening = {...listing,key,company:name};
  await a.enqueue(opening);
  const sends: string[] = [];
  const crash = new Error('Simulated crash after dispatch, before receipt');
  function dispatch(channel: string): never {
    sends.push(channel);
    throw crash;
  }
  async function attempt(mac: typeof a, batch: typeof b, lead?: typeof first) {
    // The emulator can hold transaction locks for several seconds during
    // the real race. Do not expire the preparation inside that lock wait.
    const leaseSeconds = lead==='interrupted' ? 3 : lead ? 120 : 12;
    const mail = cloudClient(started,leaseSeconds,lead==='interrupted');
    let interrupted = '';
    const snap = await mail.snapshot();
    const hosts = {
      mail: async () => {
        const token = await mail.claim(key,snap.policy);
        if (!token) return;
        try {
          await mail.guard(key,token,snap.policy,snap.version);
        } catch (error) {
          if (!(error instanceof ReservationConflict)) throw error;
          // Only pre-reservation contention can leave everybody without a
          // send. Never recover a lost reservation acknowledgement here.
          interrupted = token;
          return;
        }
        await mail.reserve(key,token,snap.policy,snap.version);
        dispatch('mail');
      },
      mac: async () => {
        const token = await mac.claim(key,120,Date.now()+60_000);
        if (!token) return;
        await mac.check(key,token);
        await mac.reserve(key,token,'form');
        dispatch('mac');
      },
      batch: async () => {
        await batch.reserveLegacy(key,'approved-'+name,[],opening);
        dispatch('batch');
      }
    };
    // Run a real race and also force each possible winner so an untested
    // code path cannot pass just by always losing the race.
    if (lead==='interrupted') {
      await hosts.mail();
      assert.ok(interrupted);
    } else if (lead) await assert.rejects(hosts[lead](),error => error === crash);
    const priorMailSends = sends.filter(channel => channel === 'mail').length;
    const results = await Promise.allSettled(Object.values(hosts).map(run => run()));
    for (const [index,result] of results.entries()) {
      if (result.status === 'fulfilled' || result.reason === crash) continue;
      if (result.reason instanceof ReservationConflict) {
        assert.equal(Object.keys(hosts)[index],'mail');
        assert.equal(sends.length,1,'A transaction conflict must have a separate winner');
        assert.equal(sends.filter(channel => channel === 'mail').length, priorMailSends,'No dispatch from the losing REST transaction');
        continue;
      }
      assert.match(String(result.reason),/attempt exists|permission-denied|storage request failed \(403\)/);
    }
    if (interrupted && sends.length) {
      // A competitor may already have won. Its durable reservation is
      // checked below, and the interrupted client must not try to recover.
      assert.equal(sends.length,1);
      assert.notEqual(sends[0],'mail');
    } else if (interrupted) {
      assert.equal(sends.length,0);
      const waiting = await mac.get(key);
      assert.equal(waiting?.state,'preparing');
      assert.equal(waiting?.token,interrupted);
      assert.ok(waiting && waiting.leaseUntil - waiting.updated === leaseSeconds * 1000);
      for (const id of [key,await roleReservationKey(opening)]) {
        assert.equal((await getDocFromServer(doc(alice.db,base,'legacy',id))).exists(),false);
      }
      // Mirror the next scheduled pass. Re-read all inputs after lease
      // expiry. Require a different token and one durable reservation.
      await sleep(Math.max(0,waiting.leaseUntil-Date.now()+100));
      const recovered=cloudClient(started);
      const fresh=await recovered.snapshot();
      const token=await recovered.claim(key,fresh.policy);
      assert.ok(token && token!==interrupted);
      await assert.rejects(mail.guard(key,interrupted,snap.policy,snap.version));
      await recovered.guard(key,token,fresh.policy,fresh.version);
      await recovered.reserve(key,token,fresh.policy,fresh.version);
      assert.throws(()=>dispatch('mail'),error=>error===crash);
    }
  }
  await attempt(a,b,first);
  assert.equal(sends.length,1);
  if (first) assert.equal(sends[0],first==='interrupted' ? 'mail' : first);
  const restarted = client(owner).q;
  const after = await restarted.get(key);
  assert.equal(after?.state,sends[0]==='batch' ? 'excluded' : 'reserved');
  if (sends[0]==='batch') {
    assert.equal((await getDocFromServer(doc(bob.db,base,'legacy',key))).get('selectionId'),'approved-'+name);
  }
  await attempt(restarted,client(owner).q);
  await assert.rejects(restarted.reserveLegacy(key,'new-approval-'+name,[],opening), /attempt exists/);
  assert.equal(sends.length,1,'A missing receipt must stay locked across clients and restarts');
  assert.deepEqual(await restarted.get(key),after);
}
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
  const cycle: AgentRow[] = [
    {...queued,key:'deferred-again',state:'preparing',updated:midnight-200000,leaseUntil:midnight-80000},
    {...queued,key:'deferred-first',state:'preparing',updated:midnight-300000,leaseUntil:midnight-180000},
    {...queued,key:'active',state:'preparing',updated:midnight-10,leaseUntil:midnight+119990},
    ...(['blocked','review','reserved','uncertain','confirmed','excluded'] as const).map(state=>({...queued,key:state,state})),
    {...queued,key:'newer',discovered:midnight-1000},
    {...queued,key:'older',discovered:midnight-2000}
  ];
  const order = (until?:number) => claimOrder(cycle,policy.generation,until,midnight).map(row=>row.key);
  assert.deepEqual(order(),['older','newer','deferred-first','deferred-again']);
  assert.deepEqual(order(0),['deferred-first','deferred-again']);
  assert.deepEqual(order(midnight),order(0));
  assert.deepEqual(order(midnight+1),order());
  assert.equal(cycle[0].key,'deferred-again');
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
  await setDoc(doc(alice.db,'users',owner,'workspace','main'),{version:2,
    state:{profile:{email:'fixture@example.invalid'},settings:{},cvs:[],jobs:[]}});
  for (const first of [undefined,'mail','mac','batch','interrupted'] as const) await collisionAfterSend(policy.started,first);

  // Both runners are prepared when a second authorized client pauses the
  // policy. Re-enabling the same filters cannot revive either old token.
  await a.enqueue(vacancy('pause-mail'));
  await a.enqueue(vacancy('pause-mac'));
  const mail = cloudClient(policy.started);
  const snap = await mail.snapshot();
  const mailLease = await mail.claim('pause-mail',snap.policy);
  const macLease = await b.claim('pause-mac');
  assert.ok(mailLease && macLease);
  const history = await b.get('one');
  await secondAccount.q.pause();
  for (const resumed of [false,true]) {
    if (resumed) await a.enable('filters');
    await assert.rejects(mail.reserve('pause-mail',mailLease,snap.policy,snap.version),/stale/);
    await assert.rejects(b.reserve('pause-mac',macLease),/paused|expired/);
    assert.equal((await a.get('pause-mail'))?.state,'preparing');
    assert.equal((await a.get('pause-mac'))?.state,'preparing');
    assert.deepEqual(await b.get('one'),history);
  }
  console.log('Cloud email, Mac form and approved batch race, crash, restart and revocation passed.');
  await a.pause();
  await secondAccount.q.enable('changed');
  assert.ok((await a.policy())!.started > policy.started);
  await assert.rejects(secondAccount.q.claim('three'), /authorization/);
  await assert.rejects(secondAccount.q.reserveLegacy('one','batch'), /attempt exists/);
  console.log('Private queue passed owner, activation, concurrent runner, lease, legacy, email, review, pause and receipt cases.');
} finally {
  await Promise.all(applications.map(app => deleteApp(app)));
}
