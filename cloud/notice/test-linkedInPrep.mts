import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { notifyLinkedInPrep } from './linkedInPrep.mts';
import { DEFAULT_APPLICATION_ASSET_CONFIG } from '../../src/lib/applicationAssistant';
import { defaultProfile, defaultSettings } from '../../src/store/workspaceMigration';
import { leanJobsForSync } from '../../src/lib/backup';
import { filterKey, type HistoryRecord } from '../../src/lib/mailEligibility';
import { scheduledJobsFromSnapshot } from '../../src/lib/scheduledFeed';
import { destinationProblem, vacancyKey } from '../../src/lib/vacancy';
import type { AgentRow } from '../../src/lib/agentQueue';
import type { AppState } from '../../src/types';

globalThis.fetch = async()=>{ throw Error('All external requests disabled'); };
const now = Date.now();
const first = new Date(now-3000).toISOString();
const auth = {uid:'owner',ownerUid:'owner',projectId:'demo',idToken:'fake',started:new Date(now-5000).toISOString()};
const topic = 'private-fixture';
const version = first;

function storage(t: TestContext) {
  const db = new DatabaseSync(':memory:');
  t.after(()=>db.close());
  let synced = false;
  const store = {
    sql:{exec:(sql:string,...args:string[])=>db.prepare(sql).all(...args)},
    transactionSync<T>(fn:()=>T) {
      db.exec('BEGIN IMMEDIATE');
      try {const value=fn(); db.exec('COMMIT'); synced=false; return value;}
      catch(e){db.exec('ROLLBACK');throw e;}
    },
    async sync(){ synced=true; }
  };
  return {db,store,synced:()=>synced};
}

async function example(id='123456789', company='Learning Co') {
  const record: HistoryRecord = {first,job:{
    id:'linkedin:'+id, source:'LinkedIn alert', title:'Senior Instructional Designer',company,
    description:'LinkedIn job alert match. Remote worldwide. The alert email carries no job description.',
    location:'Remote worldwide', remoteScope:'worldwide', employmentType:'full-time',
    url:'https://www.linkedin.com/jobs/view/'+id, tags:['LinkedIn job alert','LinkedIn Easy Apply']
  }};
  const job = scheduledJobsFromSnapshot({generatedAt:first,jobs:[record.job]})[0];
  const profile = {...defaultProfile,name:'Avery North',email:'avery@designstudio.dev',phone:'+39 321 809 4012',
    location:'Milan, Italy',summary:'I create helpful training materials.',experiences:[
      {id:'private',role:'Learning Designer',organisation:'Private Studio',location:'Italy',period:'2020',bullets:['Designed onboarding.']}
    ],jobSearch:{titles:['instructional'],levels:['senior'],types:['full-time'],confirmedRemoteOnly:true}};
  const state: AppState = {profile,settings:{...structuredClone(defaultSettings),minScore:0},jobs:leanJobsForSync([job],[],true),
    cvs:[{id:'owner-cv',fileName:'Private.pdf',label:'Private CV',category:'general',isMaster:true,
      profile,active:true,defaultForCategories:[],createdAt:first,updatedAt:first}],
    preps:{},applicationDrafts:{},applicationBatches:{},applicationRules:[],
    applicationAssetConfig:DEFAULT_APPLICATION_ASSET_CONFIG,irrelevantFeedback:[],deletedJobIds:[],deletedCvIds:[]};
  const policy={enabled:true,uid:auth.uid,started:Date.parse(auth.started),generation:'grant',filterKey:await filterKey(state)};
  const row:AgentRow={uid:policy.uid,started:policy.started,generation:policy.generation,key:await vacancyKey(job.url),
    company:job.company,title:job.title,jobId:job.id,url:job.url,discovered:Date.parse(first),
    updated:now-1000,token:'',leaseUntil:0,state:'blocked',questions:[],answers:{},reason:destinationProblem(job)!};
  return {record,state,policy,row,snapshot:async()=>({policy,rows:[row],state,version})};
}

function harness(t: TestContext) {
  const {db,store,synced} = storage(t);
  const calls:string[] = [];
  let receipt:Record<string,unknown>|undefined;
  const request:typeof fetch = async(url,init={})=>{
    assert.equal(init.redirect,'error');
    if (!init.method) {
      calls.push('GET');
      assert.equal(url,'https://ntfy.sh/'+topic+'/json?poll=1&since=all');
      return new Response(receipt?JSON.stringify(receipt):'');
    }
    calls.push('POST');
    assert.equal(init.method,'POST');
    assert.equal(url,'https://ntfy.sh/'+topic);
    assert.ok(synced(),'claim must survive interruption before ntfy');
    const headers=new Headers(init.headers);
    const id=headers.get('Click')!.split('/').at(-1);
    assert.equal(headers.get('Actions'),'view, My answers, https://gmphub.github.io/jobpilot/automation?linkedin='+id);
    assert.match(headers.get('X-Sequence-ID')!,/^jp-li-prep-[a-f0-9]{24}$/);
    receipt={event:'message',topic,id:'fixture',title:headers.get('Title'),click:headers.get('Click'),message:init.body};
    return Response.json(receipt);
  };
  const send = (sample:Awaited<ReturnType<typeof example>>, extra: Partial<Parameters<typeof notifyLinkedInPrep>[0]>={}) =>
    notifyLinkedInPrep({store,auth,topic,request,now,records:[sample.record],version,snapshot:sample.snapshot,...extra});
  return {db,calls,request,send,read:()=>receipt};
}

test('prepared alert and compact workspace, exact links, no personal content or Pipeline writes',async t=>{
  const h=harness(t), sample=await example();
  const before=structuredClone(await sample.snapshot());
  assert.equal(sample.state.jobs[0].description,undefined);
  await Promise.all([h.send(sample),h.send(sample)]);
  assert.deepEqual(h.calls,['POST']);
  assert.deepEqual(h.read(),{event:'message',topic,id:'fixture',title:'JobPilot | Easy Apply details prepared',
    click:sample.record.job.url,message:'Learning Co\nSenior Instructional Designer\nYour details and CV selection are ready in JobPilot.\nCheck remote eligibility and answers, then submit yourself on LinkedIn.\nhttps://gmphub.github.io/jobpilot/automation?linkedin=123456789'});
  assert.deepEqual(await sample.snapshot(),before);
  assert.equal(h.db.prepare("SELECT name FROM sqlite_master WHERE name='jobpilot_first_notice'").get(),undefined);
  const unread=async()=>{throw Error('Unnecessary private workspace read');};
  await h.send(sample,{snapshot:unread});
  await h.send(await example('123456780','LEARNING CO.'),{snapshot:unread});
  await h.send(await example('123456789','Renamed Co'),{snapshot:unread});
  await h.send(await example('123456788','Other Co'));
  assert.deepEqual(h.calls,['POST','POST']);
});

test('the same canonical listing in a pre-schedule workspace still gets a single notice',async t=>{
  const h=harness(t), sample=await example();
  sample.state.jobs[0].id = sample.row.jobId = 'linkedin:123456789';
  assert.equal((await h.send(sample)).accepted,1);
  assert.equal((await h.send(await example())).accepted,0);
  assert.deepEqual(h.calls,['POST']);
});

test('a later vacancy with a new ID can qualify after the alias window closes',async t=>{
  const h=harness(t), old=await example(), later=await example('123456780');
  assert.equal((await h.send(old)).accepted,1);
  assert.equal((await h.send(later)).accepted,0);
  h.db.prepare('UPDATE jobpilot_linkedin_prep SET claimed=?').run(new Date(now-8*86400000).toISOString());
  assert.equal((await h.send(later)).accepted,1);
  assert.equal((await h.send(old)).accepted,0);
  assert.deepEqual(h.calls,['POST','POST']);
});

test('missing badge, restricted duplicate, stale and external listings skip private reads',async t=>{
  const h=harness(t), sample=await example();
  const snapshot=async()=>{throw Error('Should not read the workspace');};
  const {record}=sample;
  for (const changes of [{active:false},{tags:[]},{id:'linkedin:123456780'},{applyUrl:'https://example.org/'},
    {url:record.job.url+'?x=1'},{company:'reply@employer.org'},{title:'Designer\nLink'},
    {remoteScope:'country' as const,location:'Canada only',description:'Remote but based in Canada only.'}]) {
    await h.send(sample,{snapshot,records:[{first,job:{...record.job,...changes}}]});
  }
  await h.send(sample,{snapshot,records:[record,{...record,restricted:true}]});
  await h.send(sample,{snapshot,now:now+8*86400000});
  await h.send(sample,{snapshot,topic:'invalid/topic'});
  assert.deepEqual(h.calls,[]);
});

test('require current matching private grant, exact task, complete details, CV and confirmed geography',async t=>{
  const h=harness(t);
  const edits:((s:Awaited<ReturnType<typeof example>>)=>void)[]=[
    s=>s.policy.enabled=false,s=>s.policy.uid='other',s=>s.policy.filterKey='old',s=>s.policy.started-=1000,
    s=>s.state.cvs=[],s=>s.state.profile.name='',s=>s.state.jobs[0].tags=[],s=>s.row.key='different',
    s=>s.state.profile.jobSearch!.levels=['entry'],s=>s.state.jobs[0].status='applied',s=>s.row.state='uncertain',
    s=>s.record.job.employmentType='part-time',s=>s.record.job.title='Other title',s=>s.state.settings.enabledSources['LinkedIn alert']=false,
    s=>{s.state.settings.includeUnknownRemote=true;s.state.profile.jobSearch!.confirmedRemoteOnly=false;
      Object.assign(s.state.jobs[0],{remoteScope:'unknown',remoteEvidence:'',location:'Remote'});}
  ];
  for (const edit of edits) {
    const sample=await example(); edit(sample);
    await h.send(sample);
    assert.equal(h.calls.length,0,String(edit));
  }
  await h.send(await example(),{version:'stale'});
  assert.deepEqual(h.calls,[]);
});

test('uncertain geography is for manual review only when both records and owner settings agree',async t=>{
  const h=harness(t), sample=await example();
  const details={remoteScope:'unknown' as const,remoteEvidence:'',location:'Remote',description:'LinkedIn job alert match.'};
  Object.assign(sample.record.job,details);
  Object.assign(sample.state.jobs[0],details);
  const settings = sample.state.settings;
  settings.includeUnknownRemote=true;
  await h.send(sample);
  sample.state.profile.jobSearch!.confirmedRemoteOnly=false;
  settings.includeUnknownRemote=false;
  await h.send(sample);
  assert.deepEqual(h.calls,[]);
  settings.includeUnknownRemote=true;
  assert.equal((await h.send(sample)).accepted,1);
  assert.match(String(h.read()?.message),/Check remote eligibility/);
  assert.equal(sample.row.state,'blocked');
  assert.equal(sample.state.jobs[0].status,'new');
});

test('reconcile a lost acknowledgement exactly, never blindly retry, release explicit rate limit',async t=>{
  const sample=await example();
  const h=harness(t);
  await h.send(sample,{request:async(...args)=>{await h.request(...args);throw Error('Ack lost');}});
  assert.equal((await h.send(sample)).accepted,1);
  await h.send(sample);
  assert.deepEqual(h.calls,['POST','GET']);
  const lost=harness(t);
  await lost.send(sample,{request:async()=>new Response('',{status:503})});
  assert.equal((await lost.send(sample)).pending,1);
  assert.deepEqual(lost.calls,['GET']);
  const rate=harness(t);
  assert.equal((await rate.send(sample,{request:async()=>new Response('',{status:429})})).retry,1);
  assert.equal((await rate.send(sample)).accepted,1);
});
