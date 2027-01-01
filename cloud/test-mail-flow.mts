// Run with a fresh demo Firestore emulator and the deployed rules. There is
// no browser, desktop runner, live sender, or real workspace in this test.
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { initializeApp, deleteApp } from 'firebase/app';
import { connectFirestoreEmulator, doc, getDocFromServer, getFirestore, setDoc, setLogLevel, updateDoc } from 'firebase/firestore';
import type { AppState, Profile } from '../src/types';
import { OWNER_UIDS } from '../src/lib/access';
import { agentQueue } from '../src/lib/agentQueue';
import { applicationView } from '../src/lib/applicationHistory';
import { DEFAULT_APPLICATION_ASSET_CONFIG } from '../src/lib/applicationAssistant';
import { filterKey, type HistoryRecord } from '../src/lib/mailEligibility';
import { emailClaimKey, type Sender } from '../runner/emailDispatch.mts';
import { createMailStore } from './mailStore.mts';
import { runMail } from './mail.mts';
import { mailPreparation } from './mailScheduler.mjs';
import { vacancyKey } from '../src/lib/vacancy';

const address=process.env.FIRESTORE_EMULATOR_HOST;
assert.ok(address && /^127\.0\.0\.1:\d+$/.test(address),'Fresh loopback Firestore emulator required');
const projectId='demo-jobpilot', uid=OWNER_UIDS[0];
const app=initializeApp({projectId},'cloud-mail-flow');
const db=getFirestore(app);
connectFirestoreEmulator(db,'127.0.0.1',Number(address.split(':')[1]),{mockUserToken:{sub:uid}});
setLogLevel('silent');
const now=Math.floor(Date.now()/1000);
const b64=(value:object)=>Buffer.from(JSON.stringify(value)).toString('base64url');
const idToken=[b64({alg:'none',typ:'JWT'}),b64({iss:'https://securetoken.google.com/'+projectId,
  aud:projectId,sub:uid,user_id:uid,iat:now,auth_time:now,exp:now+3600,firebase:{sign_in_provider:'custom'}}),''].join('.');
const queue=agentQueue(db,uid);
const workspace=doc(db,'users',uid,'workspace','main');
const network=globalThis.fetch;
let commits=0;
const loopback:typeof fetch=async (input,init)=>{
  const url=new URL(String(input));
  assert.equal(url.origin,'https://firestore.googleapis.com');
  assert.equal(init?.redirect,'error');
  assert.ok(url.pathname.startsWith('/v1/projects/'+projectId+'/databases/(default)/documents'));
  assert.equal(new Headers(init?.headers).get('authorization'),'Bearer '+idToken);
  if (url.pathname.endsWith(':commit')) commits++;
  return network('http://'+address+url.pathname+url.search,init);
};

const updatedAt=new Date().toISOString();
const profile:Profile={
  name:'Sandy Blake',email:'sandy@sample.invalidmail',firstName:'Sandy',lastName:'Blake',location:'Sennori, Italy',
  country:'Italy',phone:'',headline:'Learning designer',summary:'I design interactive online learning materials.',
  linkedin:'',portfolio:'https://sample.example/work',timezone:'Europe/Rome',remoteOnly:true,
  targetTitles:['Instructional Designer'],excludeKeywords:[],skills:['Instructional design'],tools:['Figma'],
  languages:[],education:[],certifications:[],updatedAt,
  experiences:[{id:'one',role:'Designer',organisation:'Learning unit',location:'Italy',period:'2021-2024',
    bullets:['Designed interactive courses for new employees.']}]
};
const state:AppState={
  profile,settings:{enabledSources:{Fixture:true},scanOnOpen:false,minScore:0,searchTerms:['instructional designer'],
    proxyUrl:'',digestEmail:profile.email,theme:'dark',onboardingComplete:true,includeUnknownRemote:true,
    notifyOnNewJobs:false,attachTailoredCv:true},
  cvs:[{id:'master',fileName:'Sample.pdf',source:'folder',label:'Learning CV',profile,category:'lxd',active:true,
    defaultForCategories:['lxd'],isMaster:true,createdAt:updatedAt,updatedAt}],
  // Compact sync omits untouched timelines and tags on unrelated jobs.
  jobs:[{id:'compact',title:'Designer',company:'Other',status:'new',source:'Fixture',
    url:'https://careers.other.example/jobs/5',fetchedAt:updatedAt} as AppState['jobs'][number]],deletedJobIds:[],deletedCvIds:[],irrelevantFeedback:[],preps:{},applicationDrafts:{},applicationBatches:{},
  applicationAssetConfig:DEFAULT_APPLICATION_ASSET_CONFIG,applicationRules:[]
};
const credentials:Sender={version:1,email:profile.email,clientId:'demo.apps.googleusercontent.com',
  clientSecret:'dummy-client-secret',refreshToken:'dummy-refresh-token'};
const answers={version:1,email:profile.email,confirmedAt:updatedAt,answers:{preferredName:'Sandy'}};
const claims=new Set<string>();
const claim=async (key:string)=>{
  assert.match(key,/^[a-f0-9]{64}$/);
  if (claims.has(key)) return false;
  claims.add(key);
  return true;
};
const sends:string[]=[];
const denied:string[]=[];
let loseResponse=false;
globalThis.fetch=async (input,init)=>{
  const req=new Request(input,init);
  if (req.url==='https://oauth2.googleapis.com/token' && req.method==='POST') {
    assert.equal((await req.formData()).get('refresh_token'),credentials.refreshToken);
    return Response.json({access_token:'fake-token',token_type:'Bearer',
      scope:'openid https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/gmail.send'});
  }
  if (req.headers.get('authorization')==='Bearer fake-token') {
    if (req.url==='https://openidconnect.googleapis.com/v1/userinfo' && req.method==='GET')
      return Response.json({email:credentials.email,email_verified:true});
    if (req.url==='https://gmail.googleapis.com/gmail/v1/users/me/messages/send' && req.method==='POST') {
      const {raw}=await req.json() as {raw:string};
      sends.push(Buffer.from(raw,'base64url').toString('utf8'));
      if (loseResponse) throw Error('Simulated lost Gmail response after dispatch.');
      return Response.json({id:'simulated',labelIds:['SENT']});
    }
  }
  denied.push(req.method+' '+new URL(req.url).origin);
  throw Error('Network access disabled during mail test.');
};

try {
  assert.equal(await queue.policy(),null,'Use a fresh Firestore emulator');
  const filter=await filterKey(state);
  await queue.enable(filter);
  const grant=(await queue.policy())!;
  const store=createMailStore({projectId,uid,ownerUid:uid,idToken,started:new Date(grant.started).toISOString()},loopback);
  await setDoc(workspace,{version:2,state,updatedAt,extra:'preserved'});
  const title='Instructional Designer';
  const first=new Date().toISOString();
  assert.ok(Date.parse(first)>grant.started);
  const record=(company:string,n=1):HistoryRecord=>{
    const host=company.toLowerCase()+'.example';
    return {first,job:{source:'Fixture',id:'mail-'+company+n,title,company,
      remoteScope:'worldwide',location:'Remote',url:'https://careers.'+host+'/jobs/'+n,
      description:'Worldwide remote. Design interactive learning experiences and instructional design courses. '+
        'Email your CV to careers@'+host+' with "Course designer" as the subject.'}};
  };
  const run=(records:HistoryRecord[],probe=false)=>runMail({db:store,records,credentials,answers,claim,probe});
  const role=record('Lumenleaf');
  const mirrors=[record('Lumenleaf',2),record('Lumenleaf',3)];
  const before=await store.snapshot();
  assert.deepEqual(await run([role],true),{action:'probe',matching:1,documents:true,facts:true});
  assert.equal(commits,0);
  assert.equal((await store.snapshot()).version,before.version);
  assert.equal(claims.size,0);
  assert.equal(sends.length,0);

  await queue.pause();
  assert.equal((await run([role])).action,'paused');
  assert.equal(commits,0);
  assert.equal(sends.length,0);
  await queue.enable(filter);
  assert.equal((await run([role])).action,'changed');
  assert.equal(sends.length,0);
  const steps:string[]=[];
  const confirmed=await runMail({db:store,records:[role],credentials,answers,claim,onStep:s=>steps.push(s)});
  assert.equal(confirmed.action,'confirmed');
  assert.deepEqual(steps,['snapshot','eligibility','claim','eligibility','materials','plan','first-guard',
    'second-guard','email-lock','role-lock','delivery','receipt','finish','pipeline']);
  assert.equal(sends.length,1);
  assert.ok(claims.has(emailClaimKey(profile.email,'Lumenleaf',title)));
  assert.deepEqual(sends[0].match(/^(?:To|Cc|Bcc): .*$/gim),['To: careers@lumenleaf.example']);
  assert.match(sends[0],/^Content-Disposition: attachment; filename="CV.pdf"\r$/m);
  assert.match(sends[0],/^JVBERi0/m);
  const delivered=await store.snapshot();
  const view=applicationView(delivered.state.jobs,delivered.rows);
  assert.equal(view.appliedCount,1);
  assert.equal(view.history.length,1);
  assert.equal(view.history[0].evidence,'automated');
  assert.equal(view.history[0].receipt,'email-provider');
  assert.deepEqual(view.pipeline.map(j=>[j.status,j.applicationUrl]),[['applied',role.job.url]]);
  assert.equal(delivered.rows.filter(r=>r.state==='confirmed').length,1);
  assert.equal((await getDocFromServer(workspace)).get('extra'),'preserved');
  assert.deepEqual(delivered.state.profile,state.profile);

  // The next wake starts from compressed, synchronized state. A board can
  // change its listing ID and URL without creating a second application.
  await setDoc(workspace,{version:3,gzip:gzipSync(JSON.stringify(delivered.state)).toString('base64'),extra:'compressed'});
  await run([role,...mirrors]);
  await run(mirrors);
  assert.equal(sends.length,1);
  const kept=await store.snapshot();
  assert.equal(applicationView(kept.state.jobs,kept.rows).appliedCount,1);
  assert.equal(kept.rows.filter(r=>r.state==='confirmed').length,1);

  const lost=record('Glaciercloud');
  assert.equal((await run([lost])).action,'changed');
  loseResponse=true;
  assert.equal((await run([lost])).action,'uncertain');
  loseResponse=false;
  await run([lost,record('Glaciercloud',2)]);
  await run([lost]);
  assert.equal(sends.length,2);
  assert.deepEqual(sends[1].match(/^(?:To|Cc|Bcc): .*$/gim),['To: careers@glaciercloud.example']);
  const final=await store.snapshot();
  assert.equal(final.rows.filter(r=>r.state==='uncertain').length,1);
  assert.equal(final.rows.filter(r=>r.state==='confirmed').length,1);
  assert.equal(applicationView(final.state.jobs,final.rows).appliedCount,1);
  assert.equal(final.state.settings.theme,'dark');
  const envelope=(await getDocFromServer(workspace)).data()!;
  assert.ok(envelope.version===3 && envelope.gzip && !envelope.state && envelope.extra==='compressed');
  assert.doesNotMatch(JSON.stringify(final),/dummy-client-secret|dummy-refresh-token|fake-token/);

  // Simulate two interruptions after Gmail success. The next alarms have no
  // feed data. They must use the receipt, then repair only the Pipeline write.
  const interrupted=record('Starfern');
  assert.equal((await run([interrupted])).action,'changed');
  type Receipt={key:string;token:string};
  let pending:Receipt|undefined;
  const receipt={
    async read(){return pending;},
    async save(value:Receipt){pending=value;},
    async clear(){pending=undefined;}
  };
  const recover=(db:typeof store,records:HistoryRecord[]=[])=>runMail({db,records,credentials,answers,claim,receipt});
  await assert.rejects(recover({...store,async finish(){throw Error('Queue interrupted');}},[interrupted]),/Queue interrupted/);
  assert.ok(pending);
  assert.equal(sends.length,3);
  assert.equal((await store.snapshot()).rows.filter(r=>r.state==='reserved').length,1);
  await assert.rejects(recover({...store,async saveJobs(){throw Error('Pipeline interrupted');}}),/Pipeline interrupted/);
  assert.equal(pending,undefined);
  assert.equal((await store.snapshot()).rows.filter(r=>r.state==='confirmed').length,2);
  assert.equal((await recover(store)).action,'reconciled');
  assert.equal((await run([interrupted,record('Starfern',2)])).action,'idle');
  const recovered=await store.snapshot();
  assert.equal(applicationView(recovered.state.jobs,recovered.rows).appliedCount,2);
  assert.equal(recovered.state.jobs.filter(j=>j.applicationUrl===interrupted.job.url && j.status==='applied').length,1);
  assert.equal(claims.size,3);
  assert.equal(sends.length,3);
  const renamed=record('Summerfield');
  const url=renamed.job.url!;
  const key=await vacancyKey(url);
  await store.enqueue({key,jobId:'original',company:'Summerfield',title,url,discovered:Date.parse(first)},recovered.policy);
  assert.equal((await run([renamed])).action,'blocked');
  assert.equal((await queue.get(key))?.state,'blocked');
  assert.equal(sends.length,3);
  // The visibility preference permits discovery, never disclosure. A complete
  // application with synthetic CV and sender must wait for this specific answer.
  const remote=record('Amberfern');
  remote.job.remoteScope='unknown';
  remote.job.description=remote.job.description!.replace('Worldwide remote.','Fully remote.');
  const remoteKey=await vacancyKey(remote.job.url!);
  assert.equal((await run([remote])).action,'changed');
  assert.equal((await run([remote])).action,'review');
  const review=(await queue.get(remoteKey))!;
  assert.equal(review.state,'review');
  assert.equal(review.questions.length,1);
  assert.match(review.questions[0].label,/Italy/);
  assert.equal((await run([remote])).action,'idle');
  assert.equal(claims.size,3);
  assert.equal(sends.length,3);
  await queue.answer(remoteKey,{[review.questions[0].id]:review.questions[0].options[0]});
  assert.equal((await run([remote])).action,'confirmed');
  assert.equal((await run([remote])).action,'idle');
  assert.equal(sends.length,4);
  assert.deepEqual(sends[3].match(/^(?:To|Cc|Bcc): .*$/gim),['To: careers@amberfern.example']);
  const approved=await store.snapshot();
  const entry=applicationView(approved.state.jobs,approved.rows).history.find(
    entry=>entry.job.applicationUrl===remote.job.url);
  assert.equal(entry?.evidence,'assisted');
  assert.equal(entry?.receipt,'email-provider');

  // Use one-second leases and the real queue rules. The first interrupted
  // preparation must yield to new work, then resume on a fresh snapshot.
  const attempts=new Map<string,number>();
  const preparation=mailPreparation({
    get:(key:string)=>key.startsWith('mailKey:') ? claims.has(key.slice(8)) : attempts.get(key),
    put:(key:string,n:number)=>attempts.set(key,n),delete:(key:string)=>attempts.delete(key),sync:()=>{}
  });
  const resilient=(db:typeof store,records:HistoryRecord[])=>runMail({db,records,credentials,answers,claim,preparation});
  const stale={...store,claim:(key:string)=>queue.claim(key,1),
    guard:async(...args:Parameters<typeof store.guard>)=>{
      await updateDoc(workspace,{extra:'concurrent edit '+args[0]});
      await store.guard(...args);
    }};
  const one=record('Meadowfern'),healthy=record('Goldenleaf');
  const oneKey=await vacancyKey(one.job.url!);
  assert.equal((await resilient(store,[one])).action,'changed');
  assert.equal((await resilient(stale,[one])).action,'retry');
  assert.equal((await queue.get(oneKey))?.state,'preparing');
  assert.equal(attempts.get('mailPrep:'+oneKey),1);
  assert.equal(claims.size,4);
  assert.equal(sends.length,4);
  await new Promise(resolve=>setTimeout(resolve,1200));
  assert.equal((await resilient(store,[one,healthy])).action,'changed');
  assert.equal((await resilient(store,[one,healthy])).action,'confirmed');
  assert.match(sends[4],/^To: careers@goldenleaf\.example\r?$/m);
  assert.equal((await resilient(store,[one])).action,'confirmed');
  assert.match(sends[5],/^To: careers@meadowfern\.example\r?$/m);
  assert.equal((await resilient(store,[one,healthy])).action,'idle');
  assert.equal(attempts.size,0);

  const twice=record('Mossflower');
  const twiceKey=await vacancyKey(twice.job.url!);
  assert.equal((await resilient(store,[twice])).action,'changed');
  assert.equal((await resilient(stale,[twice])).action,'retry');
  await new Promise(resolve=>setTimeout(resolve,1200));
  let guards=0;
  assert.equal((await resilient({...store,guard:async(...args)=>{
    if (++guards===2) await updateDoc(workspace,{extra:'second edit'});
    await store.guard(...args);
  }},[twice])).action,'blocked');
  assert.equal(guards,2);
  const held=await queue.get(twiceKey);
  assert.equal(held?.state,'blocked');
  assert.match(held!.reason,/interrupted twice/);
  assert.equal((await resilient(store,[twice])).action,'idle');
  assert.equal(attempts.size,0);
  assert.equal(claims.size,6);
  assert.equal(sends.length,6);

  // A pre-existing email lock or lost acknowledgement is never a retry.
  const locked=record('Berryhill');
  claims.add(emailClaimKey(profile.email,locked.job.company!,title));
  assert.equal((await resilient(store,[locked])).action,'changed');
  assert.equal((await resilient(store,[locked])).action,'blocked');
  assert.match((await queue.get(await vacancyKey(locked.job.url!)))!.reason,/already locked/);
  const reservation=record('Asterbay');
  assert.equal((await resilient(store,[reservation])).action,'changed');
  await assert.rejects(resilient({...store,reserve:async(...args)=>{
    await store.reserve(...args);
    throw Error('reservation acknowledgement lost');
  }},[reservation]),/reservation could not be verified/);
  assert.equal((await queue.get(await vacancyKey(reservation.job.url!)))?.state,'reserved');
  assert.equal((await resilient(store,[locked,reservation,lost,twice])).action,'idle');
  assert.equal(sends.length,6);
  assert.deepEqual(denied,[]);
  console.log('Cloud email flow passed probe, pause, dispatch, Pipeline, mirrors, compression, bounded preparation, locks and receipt recovery.');
} finally {
  globalThis.fetch=network;
  await deleteApp(app);
}
