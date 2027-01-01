import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { gzipSync } from 'node:zlib';
import { checkFirst, deliverFirst, storageLedger, notice, readFirstRest, verifyFirst } from './first.mjs';

// No outbound traffic permitted, even if a fixture forgets to inject a transport.
globalThis.fetch=async()=>{throw Error('Network disabled for tests')};
const started='2026-03-01T10:00:00.123Z';
const uid='testUser', ownerUid='sharedOwner';
const policy={enabled:true,uid,started};
const row={uid,started,answers:{},key:'requisition1',jobId:'scheduled:learn:777',state:'confirmed',
  url:'https://example.invalid/opening',company:'Learning Co',title:'Designer',
  updated:'2026-03-01T10:14:00.456385Z',discovered:Date.parse(started)+30,
  reason:'Your application was successfully submitted. We’ll contact you if there are next steps.'};
const job={id:row.jobId,title:row.title,company:row.company,applicationUrl:row.url,
  applicationUpdatedAt:'2026-03-01T10:14:00.456Z',status:'applied'};
const inspect=(rows=[row],jobs=[job],override={})=>verifyFirst({policy,rows,jobs,uid,started,...override});
const first=inspect();
test('a provider dispatch requires the same Pipeline evidence and unattended attempt',()=>{
  const mail={...row,reason:'Gmail confirmed dispatch of the application.'};
  assert.ok(inspect([mail]).verified);
  assert.equal(inspect([mail],[]).verified,false);
  assert.equal(inspect([{...mail,answers:{recipient:'reviewed'}}]),null);
  assert.equal(inspect([{...mail,reason:'Email sent'}]).verified,false);
});
const topic='jobpilot-fixture';
test('exact employer receipt and Pipeline time, fallback ID, strict scope',()=>{
  assert.equal(first.verified,true);
  assert.equal(first.recordId,job.id);
  for(const reason of ["Your application was successfully submitted. We'll contact you if there are next steps.",'Thank you for applying!', 'Candidatura ricevuta.', 'Application submitted successfully!'])
    assert.ok(inspect([{...row,reason}]).verified);
  for(const state of ['uncertain','blocked','reserved','queued','excluded','preparing','review'])
    assert.equal(inspect([{...row,state}]),null);
  for(const patch of [{uid:'someone'},{started:'2000-01-01T00:00:00Z'}])assert.equal(inspect([{...row,...patch}]),null);
  for(const patch of [{reason:'We will submit your application.'},{discovered:0},{discovered:Date.parse(row.updated)+1}])
    assert.equal(inspect([{...row,...patch}]).verified,false);
  for(const patch of [{company:'Different company'},{title:'Different role'},{applicationUrl:row.url+'2'},{applicationUpdatedAt:started},{status:'saved'},{id:'other'}])
    assert.equal(inspect([row],[{...job,...patch}]).verified,false);
  assert.equal(inspect([row],[]).verified,false);
  assert.equal(inspect([row,row]).verified,false);
  assert.equal(inspect([row],[job,job]).verified,false);
  assert.equal(inspect([row,{...row,key:'other',state:'blocked'}]).verified,false);
  const alias={...job,id:'alias',url:row.url,applicationUpdatedAt:undefined,status:'interview',timeline:[{id:'one-applied',date:job.applicationUpdatedAt}]};
  assert.equal(inspect([row],[alias]).recordId,alias.id);
  assert.equal(inspect([row],[alias,{id:row.jobId}]).verified,false);
  assert.throws(()=>inspect([row],[job],{uid:'other'}));
  assert.throws(()=>inspect([row],[job],{started:'2000-01-01T00:00:00Z'}));
  assert.ok(inspect([row],[job],{policy:{...policy,enabled:false}}).verified);
  assert.equal(inspect([{...row,reason:'Missing confirmation'},{...row,key:'new',url:row.url+'new',updated:'2026-03-01T11:00:00Z'}]).verified,false);
});
function encode(value) {
  if(typeof value==='number')return {integerValue:String(value)};
  if(typeof value==='boolean')return {booleanValue:value};
  if(typeof value==='string')return {stringValue:value};
  if(Array.isArray(value))return {arrayValue:{values:value.map(encode)}};
  return {mapValue:{fields:Object.fromEntries(Object.entries(value).map(([field,item])=>[field,encode(item)]))}};
}
function database({queue=[row],jobs=[job],version=3,changed=false,corrupt=false}={}) {
  const calls=[];
  const root='https://firestore.googleapis.com/v1/projects/example-project/databases/(default)/documents/users/'+ownerUid;
  const token='synthetic-user';
  const rest=async(url,params)=>{
    assert.equal(params.headers.Authorization,'Bearer '+token);
    assert.equal(params.redirect,'error');
    const base=url.split('?')[0];
    const masks=new URL(url).searchParams.getAll('mask.fieldPaths');
    if(base===root+'/agent/policy'){
      assert.equal(params.method,'GET');
      assert.ok(masks.includes('started')&&masks.includes('uid'));
      const prior=calls.includes('policy');
      calls.push('policy');
      const fields=encode(policy).mapValue.fields;
      fields.started={timestampValue:started};
      if(prior&&changed)fields.uid={stringValue:'other-account'};
      return Response.json({fields});
    }
    if(base===root+'/workspace/main'){
      calls.push('workspace');
      assert.equal(params.method,'GET');
      assert.deepEqual(masks,['version','state.jobs','gzip']);
      const data=version===3?{version,gzip:corrupt?'bad-data':gzipSync(JSON.stringify({jobs})).toString('base64')}:{version,state:{jobs}};
      return Response.json(encode(data).mapValue);
    }
    assert.equal(base,root+'/agent/policy:runQuery');
    assert.equal(params.method,'POST');
    const {from,where,select}=JSON.parse(params.body).structuredQuery;
    assert.deepEqual(from,[{collectionId:'queue'}]);
    assert.ok(!select.fields.some(f=>['token','questions','answers'].includes(f.fieldPath)));
    const filters=where.compositeFilter?.filters;
    const {field,op,value}=filters?.[0].fieldFilter ?? where.fieldFilter;
    if(field.fieldPath==='state'){
      assert.equal(where.compositeFilter.op,'AND');
      assert.deepEqual(filters.slice(1),[
        {fieldFilter:{field:{fieldPath:'answers'},op:'EQUAL',value:{mapValue:{fields:{}}}}}
      ]);
    } else assert.equal(filters,undefined);
    assert.equal(op,'EQUAL');
    calls.push(field.fieldPath);
    const matches=queue.filter(q=>q[field.fieldPath]===value.stringValue &&
      (!filters || (q.answers && !Object.keys(q.answers).length)));
    if(!matches.length)return Response.json([{readTime:started}]);
    return Response.json(matches.map(q=>{
      const fields=encode(Object.fromEntries(select.fields.map(({fieldPath})=>[fieldPath,q[fieldPath]]))).mapValue.fields;
      fields.started={timestampValue:q.started};
      fields.updated={timestampValue:q.updated};
      return {document:{fields,name:'queue/'+q.key,updateTime:q.updated}};
    }));
  };
  return {calls,options:{ownerUid,uid,projectId:'example-project',idToken:token,started,request:rest}};
}
test('REST selects confirmed rows only, validates scope and decodes compact workspaces',async()=>{
  for(const version of [1,2,3]){
    const {calls,options}=database({version});
    assert.deepEqual(await readFirstRest(options),first);
    assert.deepEqual(calls,['policy','state','url','workspace','policy']);
  }
  const {calls,options}=database({queue:[{...row,state:'reserved'}]});
  assert.equal(await readFirstRest(options),null);
  assert.deepEqual(calls,['policy','state']);
  for(const params of [{uid:'different'},{started:'2000-01-01T00:00:00Z'},{projectId:'unsafe/path'},{idToken:''}])
    await assert.rejects(readFirstRest({...options,...params}),/Unable to verify/);
  for(const opts of [{corrupt:true},{changed:true},{version:7}])
    await assert.rejects(readFirstRest(database(opts).options),/Unable to verify/);
  for(const opts of [{jobs:[]},{queue:[row,{...row,key:'second',state:'reserved'}]}])
    assert.equal((await readFirstRest(database(opts).options)).verified,false);
  await assert.rejects(readFirstRest({...options,request:async()=>{throw Error('private-detail');}}),e=>!e.message.includes('private-detail'));
});
test('Daily Review cannot consume the first unattended alert or hide a duplicate',async()=>{
  for(const answers of [undefined,null,[],false,'',{followup:'reviewed'}])
    assert.equal(inspect([{...row,answers}]),null);
  const assisted={...row,answers:{followup:'reviewed'},key:'assisted',url:row.url+'2',
    updated:'2026-03-01T10:13:00.456385Z'};
  const {calls,options}=database({queue:[assisted]});
  assert.equal(await readFirstRest(options),null);
  assert.deepEqual(calls,['policy','state']);
  assert.deepEqual(inspect([assisted,row]),first);
  assert.deepEqual(await readFirstRest(database({queue:[assisted,row]}).options),first);
  assert.equal((await readFirstRest(database({queue:[{...assisted,url:row.url},row]}).options)).verified,false);
  const {options:check}=database({});
  await assert.rejects(readFirstRest({...check,request:async(url,params)=>{
    const response=await check.request(url,params);
    if(!params.body || !JSON.parse(params.body).structuredQuery.where.fieldFilter)return response;
    const result=await response.json();
    result[0].document.updateTime='2026-03-01T11:14:00Z';
    return Response.json(result);
  }}),/Unable to verify/);
});
function sqlite(t){
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  const storage={
    sql:{exec:(statement,...args)=>db.prepare(statement).all(...args)},
    transactionSync(fn) {
      db.exec('BEGIN IMMEDIATE');
      try {const value=fn();db.exec('COMMIT');return value;}
      catch(e){db.exec('ROLLBACK');throw e;}
    },
    async sync(){ /* In-memory SQLite already committed synchronously. */ }
  };
  return {db,storage,ledger:storageLedger(storage)};
}
function mockNtfy({fail,prior,delayed}={}) {
  const calls=[];
  let entry=prior;
  const request=async(url,params)=>{
    assert.equal(params.redirect,'error');
    if(!params.method){
      assert.equal(url,'https://ntfy.sh/'+topic+'/json?poll=1&since=all');
      calls.push('GET');
      return new Response(entry?JSON.stringify(entry)+'\n':'');
    }
    assert.equal(params.method,'POST');
    assert.equal(url,'https://ntfy.sh/'+topic);
    calls.push('POST');
    assert.match(params.headers['X-Sequence-ID'],/^jp-first-[a-f0-9]{24}$/);
    if(fail)return fail();
    entry={event:'message',topic,id:'fixture-id',title:params.headers.Title,click:params.headers.Click,message:params.body};
    if(delayed)throw Error('Acknowledgment lost');
    return Response.json(entry);
  };
  return {calls,request};
}
test('one protected message with company, role and JobPilot link only',async t=>{
  const {request,calls}=mockNtfy();
  const {db,storage,ledger}=sqlite(t);
  const send=receipt=>deliverFirst({first:receipt,topic,ledger,request});
  for(const receipt of [null,{...first,verified:false},{...first,inPipeline:false},{...first,receipt:null}])
    assert.equal(await send(receipt),'waiting');
  assert.equal(calls.length,0);
  assert.equal(notice(first).message,'Learning Co\nDesigner\nhttps://gmphub.github.io/jobpilot/jobs/scheduled%3Alearn%3A777');
  assert.throws(()=>notice({...first,recordId:'bad?token=redacted'}));
  await Promise.all([send(first),send(first)]);
  assert.equal(calls.filter(s=>s==='POST').length,1);
  assert.equal(ledger.status(),'accepted');
  assert.equal(await deliverFirst({first,topic,ledger:storageLedger(storage),request}),'accepted');
  assert.equal(calls.filter(s=>s==='POST').length,1);
  assert.deepEqual({...db.prepare('SELECT * FROM jobpilot_first_notice').get()}, {id:1,state:'accepted',marker:'fixture-id'});
});
test('recover lost acknowledgement or prior desktop message, no duplicate send after ambiguous failure',async t=>{
  const ledger=sqlite(t).ledger;
  const {request,calls}=mockNtfy({delayed:true});
  assert.equal(await deliverFirst({first,topic,ledger,request}),'unconfirmed');
  assert.equal(await deliverFirst({first,topic,ledger,request}),'accepted');
  assert.deepEqual(calls,['GET','POST','GET']);
  const old=mockNtfy({prior:{...notice(first),event:'message',id:'legacy',topic}});
  assert.equal(await deliverFirst({first,topic,ledger:sqlite(t).ledger,request:old.request}),'accepted');
  assert.deepEqual(old.calls,['GET']);
  const uncertain=mockNtfy({fail:()=>new Response('',{status:500})});
  const {storage}=sqlite(t);
  for(let i=0;i<3;i++)assert.equal(await deliverFirst({first,topic,ledger:storageLedger(storage),request:uncertain.request}),'unconfirmed');
  assert.equal(uncertain.calls.filter(s=>s==='POST').length,1);
});
test('only definitely unsent requests are retried; no accidental delivery during history failure',async t=>{
  for(const fail of [()=>new Response('',{status:429}),()=>{throw Object.assign(Error(),{cause:{code:'ENOTFOUND'}})}]){
    const ledger=sqlite(t).ledger;
    const blocked=mockNtfy({fail});
    assert.equal(await deliverFirst({first,topic,ledger,request:blocked.request}),'retry');
    assert.equal(ledger.status(),'retry');
    assert.equal(await deliverFirst({first,topic,ledger,request:mockNtfy().request}),'accepted');
  }
  const ledger=sqlite(t).ledger;
  assert.equal(await deliverFirst({first,topic,ledger,request:async()=>new Response('',{status:503})}),'retry');
  assert.equal(ledger.status(),'open');
  await assert.rejects(deliverFirst({first,topic:'invalid/topic',ledger}));
});
test('atomic SQL claims survive instance turnover and reject foreign releases',async t=>{
  const {storage,ledger:a}=sqlite(t);
  const b=storageLedger(storage);
  assert.equal(await a.claim('owner'),true);
  assert.equal(await b.claim('competitor'),false);
  await b.release('competitor');
  assert.equal(a.status(),'pending');
  await a.release('owner');
  assert.equal(b.status(),'retry');
  const {request,calls}=mockNtfy();
  await Promise.all([a,b].map(ledger=>deliverFirst({first,topic,ledger,request})));
  assert.equal(calls.filter(s=>s==='POST').length,1);
  assert.equal(b.status(),'accepted');
  await a.release('owner');
  assert.equal(storageLedger(storage).status(),'accepted');
});
test('unequivocal persistence before any network side effect',async t=>{
  const {storage,ledger}=sqlite(t);
  storage.sync=async()=>{throw Error('unavailable')};
  const {calls,request}=mockNtfy();
  await assert.rejects(deliverFirst({first,topic,ledger,request}),/ledger/);
  assert.deepEqual(calls,['GET']);
});

test('a transient receipt outage leaves the alarm free to process other work',async t=>{
  const ledger=sqlite(t).ledger;
  const {request,calls}=mockNtfy();
  const check=read=>checkFirst({read,ledger,enabled:true,topic,request});
  assert.deepEqual(await check(async()=>{throw Error('offline');}),{state:'error',reconcile:false});
  assert.equal(ledger.status(),'open');
  assert.deepEqual(await check(async()=>({...first,inPipeline:false,verified:false})),{state:'waiting',reconcile:true});
  assert.deepEqual(calls,[]);
  assert.deepEqual(await check(async()=>first),{state:'accepted',reconcile:false});
  assert.deepEqual(await check(async()=>{throw Error('unnecessary lookup');}),{state:'accepted',reconcile:false});
  assert.deepEqual(calls,['GET','POST']);
});
