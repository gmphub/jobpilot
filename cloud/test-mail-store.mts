// Run in a fresh loopback Firestore emulator using the deployed security rules.
import assert from 'node:assert/strict';
import { initializeApp, deleteApp } from 'firebase/app';
import { connectFirestoreEmulator, doc, getDocFromServer, getFirestore, setDoc,
  setLogLevel, updateDoc } from 'firebase/firestore';
import { gzipSync } from 'node:zlib';
import { OWNER_UIDS } from '../src/lib/access';
import { agentQueue } from '../src/lib/agentQueue';
import { roleReservationKey } from '../src/lib/roleReservation';
import { createMailStore, ReservationConflict } from './mailStore.mts';
import type { Job } from '../src/types';

const address=process.env.FIRESTORE_EMULATOR_HOST;
assert.ok(address && /^127\.0\.0\.1:\d+$/.test(address),'Fresh loopback Firestore emulator required');
const projectId='demo-jobpilot', uid=OWNER_UIDS[0];
const app=initializeApp({projectId},'mail-fixture');
const db=getFirestore(app);
connectFirestoreEmulator(db,'127.0.0.1',Number(address.split(':')[1]),{mockUserToken:{sub:uid}});
setLogLevel('silent');
const now=Math.floor(Date.now()/1000);
const b64=(value:object)=>Buffer.from(JSON.stringify(value)).toString('base64url');
const idToken=[b64({alg:'none',typ:'JWT'}),b64({iss:'https://securetoken.google.com/'+projectId,
  aud:projectId,sub:uid,user_id:uid,iat:now,auth_time:now,exp:now+3600,firebase:{sign_in_provider:'custom'}}),''].join('.');
const queue=agentQueue(db,uid);
const workspace=doc(db,'users',uid,'workspace','main');
let lostAck=false, conflict=false;
const loopback:typeof fetch=async (input,init)=>{
  const url=new URL(String(input));
  assert.equal(url.origin,'https://firestore.googleapis.com');
  assert.equal(init?.redirect,'error');
  assert.ok(url.pathname.startsWith('/v1/projects/'+projectId+'/databases/(default)/documents'));
  assert.equal(new Headers(init?.headers).get('authorization'),'Bearer '+idToken);
  if (conflict && url.pathname.endsWith(':commit')) {
    conflict=false;
    return new Response(null,{status:409});
  }
  if (url.pathname.endsWith(':commit')) {
    for (const write of JSON.parse(String(init.body)).writes) {
      if (write.updateMask) assert.ok(write.updateMask.fieldPaths.length,'No empty write masks, including heartbeats');
    }
  }
  const result=await fetch('http://'+address+url.pathname+url.search,init);
  if (lostAck && url.pathname.endsWith(':commit') && result.ok) {
    lostAck=false;
    await result.body?.cancel();
    throw Error('Simulated lost write acknowledgement');
  }
  return result;
};
const fake=(key:string,company=key)=>({key,jobId:'id-'+key,title:'Learning Designer',company,
  url:'https://example.invalid/'+key,discovered:Date.now()});
const job={id:'fixture',title:'Designer',status:'new',timeline:[],active:true,score:91.5} as unknown as Job;
const state={profile:{email:'test@example.invalid'},settings:{active:true},cvs:[],jobs:[job],unknown:{content:'kept'}};
try {
  assert.equal(await queue.policy(),null,'Use a fresh emulator');
  await queue.enable('email-fixture');
  const grant=(await queue.policy())!;
  const auth={projectId,uid,ownerUid:uid,idToken,started:new Date(grant.started).toISOString()};
  const store=createMailStore(auth,loopback);
  await assert.rejects(store.snapshot());
  await setDoc(workspace,{version:2,state,updatedAt:'initial',jobSearchUpdatedAt:'preserved',extra:'untouched'});
  await assert.rejects(createMailStore({...auth,started:new Date(1).toISOString()},loopback).snapshot());
  const snap=await store.snapshot();
  assert.deepEqual(snap.state.jobs,[job]);
  assert.equal(snap.policy.filterKey,grant.filterKey);
  const updated={...job,active:false};
  await store.saveJobs(snap,[updated]);
  const after=(await getDocFromServer(workspace)).data()!;
  assert.equal(after.extra,'untouched');
  assert.equal(after.jobSearchUpdatedAt,'preserved');
  assert.deepEqual(after.state,{...state,jobs:[updated]});
  await assert.rejects(store.saveJobs(snap,[job]),'Stale workspace writes must fail');
  await setDoc(workspace,{version:3,gzip:gzipSync(JSON.stringify(state)).toString('base64'),extra:'compressed'});
  const compressed=await store.snapshot();
  compressed.state.profile.email='accidental-edit@example.invalid';
  await store.saveJobs(compressed,[updated]);
  const reloaded=await store.snapshot();
  assert.deepEqual(reloaded.state,{...state,jobs:[updated]});
  const envelope=(await getDocFromServer(workspace)).data()!;
  assert.equal(envelope.version,3);
  assert.equal(envelope.extra,'compressed');
  assert.ok(!envelope.state && envelope.gzip);
  await assert.rejects(store.enqueue({...fake('old'),discovered:1},snap.policy));
  await queue.reserveLegacy('manual','manual-reservation',[],fake('manual'));
  assert.equal(await store.enqueue(fake('manual'),snap.policy),false);

  const first=fake('mail');
  assert.equal(await store.enqueue(first,snap.policy),true);
  assert.equal(await store.enqueue(first,snap.policy),false);
  assert.equal((await queue.get(first.key))?.state,'queued');
  const migration = [{from:first.key,to:fake('other-route').key}];
  const before = await store.snapshot();
  await store.saveJobs(before,before.state.jobs,migration);
  const seen = await store.snapshot();
  const token=await store.claim(first.key,snap.policy);
  await assert.rejects(store.saveJobs(seen,seen.state.jobs,migration),'A concurrent claim must prevent stale recovery');
  assert.ok(token);
  assert.equal(await queue.claim(first.key),null);
  await assert.rejects(store.guard(first.key,'wrong',snap.policy));
  await store.guard(first.key,token,snap.policy);
  await assert.rejects(store.finish(first.key,token,{state:'confirmed',reason:'Premature'}));
  await store.finish(first.key,token,{state:'review',reason:'Check the recipient.',
    questions:[{id:'review:email',label:'Confirm address',options:[]}]});
  await queue.answer(first.key,{'review:email':'review@example.invalid'});
  assert.equal(await store.claim(first.key,snap.policy),null,'Never claim using answers from a stale snapshot');
  const approved=await store.snapshot();
  assert.equal(approved.rows[0].answers['review:email'],'review@example.invalid');
  const finalToken=await store.claim(first.key,approved.policy);
  assert.ok(finalToken);
  await updateDoc(workspace,{extra:'concurrent edit'});
  await assert.rejects(store.guard(first.key,finalToken,approved.policy,approved.version));
  await assert.rejects(store.reserve(first.key,finalToken,approved.policy,approved.version));
  assert.equal((await queue.get(first.key))?.state,'preparing');
  const current=await store.snapshot();
  conflict=true;
  await assert.rejects(store.guard(first.key,finalToken,current.policy),ReservationConflict);
  assert.equal((await queue.get(first.key))?.state,'preparing');
  assert.equal(conflict,false);
  await store.reserve(first.key,finalToken,current.policy);
  await assert.rejects(store.reserve(first.key,finalToken,current.policy));
  const role=await roleReservationKey(first);
  const marker=doc(db,'users',uid,'agent','policy','legacy',role);
  assert.equal((await getDocFromServer(marker)).get('selectionId'),'email:'+first.key);
  await store.finish(first.key,finalToken,{state:'confirmed',reason:'Gmail confirmed dispatch of the application.'});
  assert.equal((await queue.get(first.key))?.state,'confirmed');
  assert.equal(await store.claim(first.key,current.policy),null);
  assert.equal(await queue.claim(first.key),null);
  const alias=fake('differentBoard',first.company);
  await store.enqueue(alias,current.policy);
  const aliasToken=await store.claim(alias.key,current.policy);
  assert.ok(aliasToken);
  await assert.rejects(store.reserve(alias.key,aliasToken,current.policy));
  assert.equal((await queue.get(alias.key))?.state,'preparing','Conflicting marker must abort the complete transaction');
  await assert.rejects(queue.reserve(alias.key,aliasToken),/attempt exists/);
  await assert.rejects(queue.reserve(alias.key,aliasToken,'email'),/attempt exists/);
  await assert.rejects(queue.reserveLegacy('batchAlias','manual',[],alias),/attempt exists/);
  await store.finish(alias.key,aliasToken,{state:'blocked',reason:'Duplicate'});

  const form=fake('form');
  await queue.enqueue(form);
  const formToken=await queue.claim(form.key);
  assert.ok(formToken);
  await queue.reserve(form.key,formToken);
  const mac=fake('mac');
  await queue.enqueue(mac);
  const macToken=await queue.claim(mac.key);
  assert.ok(macToken);
  await queue.reserve(mac.key,macToken,'email');
  for (const company of [form.company,'manual',mac.company]) {
    const alt=fake('emailFor'+company,company);
    await store.enqueue(alt,current.policy);
    const token=await store.claim(alt.key,current.policy);
    assert.ok(token);
    await assert.rejects(store.reserve(alt.key,token,current.policy));
    assert.equal((await queue.get(alt.key))?.state,'preparing');
  }

  const ambiguous=fake('ambiguous');
  await store.enqueue(ambiguous,current.policy);
  const pending=await store.claim(ambiguous.key,current.policy);
  assert.ok(pending);
  lostAck=true;
  await assert.rejects(store.reserve(ambiguous.key,pending,current.policy),/lost write/);
  assert.equal((await queue.get(ambiguous.key))?.state,'reserved');
  assert.equal(await store.claim(ambiguous.key,current.policy),null);
  await queue.pause();
  await store.finish(ambiguous.key,pending,{state:'uncertain',reason:'Check Sent.'});
  assert.equal((await queue.get(ambiguous.key))?.state,'uncertain');
  await assert.rejects(store.enqueue(fake('paused'),current.policy));
  await queue.enable('email-fixture');
  await assert.rejects(store.enqueue(fake('differentGeneration'),current.policy));
  const resumed=await store.snapshot();
  assert.equal(await store.claim(ambiguous.key,resumed.policy),null);
  const race=fake('race');
  await store.enqueue(race,resumed.policy);
  const claims=await Promise.allSettled([store.claim(race.key,resumed.policy),queue.claim(race.key)]);
  assert.equal(claims.filter(c=>c.status==='fulfilled' && c.value).length,1);
  const mailSide=fake('mailSide','Cross Channel'), formSide=fake('formSide','CROSS-CHANNEL');
  await store.enqueue(mailSide,resumed.policy);
  await queue.enqueue(formSide);
  const mailLease=await store.claim(mailSide.key,resumed.policy);
  const formLease=await queue.claim(formSide.key);
  assert.ok(mailLease && formLease);
  const reserved=await Promise.allSettled([
    store.reserve(mailSide.key,mailLease,resumed.policy),queue.reserve(formSide.key,formLease)
  ]);
  assert.equal(reserved.filter(r=>r.status==='fulfilled').length,1);
  assert.equal((await store.snapshot()).rows.filter(row=>
    [mailSide.key,formSide.key].includes(row.key) && row.state==='reserved').length,1);
  console.log('Firestore REST mail checks passed for SDK coexistence, CAS updates, compressed state, pause, duplicates and lost acknowledgements.');
} finally {
  await deleteApp(app);
}
