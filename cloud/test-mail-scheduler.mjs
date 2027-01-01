// Run from the repository root. The actor, encrypted configuration, Gmail
// transport, alarm and quota checks are real. No network calls may escape.
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { runInThisContext } from 'node:vm';
const stubs={
  'cloudflare:workers':'export class DurableObject {constructor(ctx,env){this.ctx=ctx;this.env=env}}',
  '@cloudflare/playwright':'export const limits=async binding=>binding; export const launch=()=>{throw Error("no browser")}',
  './dist/payload.mjs':'export const deskSource="",inspectSource=""',
  './run.mts':'export const processDesk=()=>{throw Error("no browser")}',
  './mailStore.mts':'export const createMailStore=()=>({})',
  './mail.mts':'export const runMail=opts=>globalThis.mockScan(opts)'
};
const js=await build({entryPoints:['cloud/worker.mjs'],bundle:true,write:false,platform:'node',format:'cjs',
  plugins:[{name:'mocks',setup(ctx){
    ctx.onResolve({filter:/.*/},({path})=>Object.hasOwn(stubs,path)?{path,namespace:'mock'}:undefined);
    ctx.onLoad({filter:/.*/,namespace:'mock'},({path})=>({contents:stubs[path]}));
  }}]});
const compiled={exports:{}};
runInThisContext('(function(module,require){'+js.outputFiles[0].text+'})')(compiled,createRequire(import.meta.url));
const uid='demo', started=new Date(Date.now()-60000).toISOString();
const email='sender@example.org';
const sender={email,version:1,refreshToken:'test-only',clientId:'demo.apps.googleusercontent.com',clientSecret:'fixture'};
const answers={version:1,email,confirmedAt:started,answers:{}};
const env={REVISION:'test',CONTROL:'a'.repeat(64),VERIFIED_FREE_MAX:'4',
  BROWSER:{maxConcurrentSessions:4,usedBrowserTimeSeconds:540,allowedBrowserAcquisitions:0,activeSessions:[]}};
const entries=new Map([['installed',true],['enabled',true]]);
let next=0, syncs=0, messages=0, scans=0, active=true, fail=false;
const storage={
  sql:{exec:()=>[{state:'accepted'}]},
  get:key=>Array.isArray(key)?new Map(key.map(k=>[k,entries.get(k)])):entries.get(key),
  put:(key,value)=>entries.set(key,value),delete:key=>[].concat(key).forEach(k=>entries.delete(k)),
  transaction:fn=>fn(storage),getAlarm:()=>next,setAlarm:at=>{next=at;},sync:()=>{syncs++;}
};
const actor=new compiled.exports.Daily({storage},env);
const original=globalThis.fetch;
globalThis.fetch=async (input,init)=>{
  const req=new Request(input,init);
  const {hostname,pathname}=new URL(req.url);
  if (hostname==='securetoken.googleapis.com') return Response.json({user_id:uid,id_token:'fixture',refresh_token:'session'});
  if (hostname==='firestore.googleapis.com') {
    if (pathname.endsWith('/agent/policy')) return Response.json({fields:{uid:{stringValue:uid},
      started:{timestampValue:started},enabled:{booleanValue:active}}});
    if (pathname.endsWith(':runQuery')) return Response.json([]);
    if (pathname.endsWith('workspace/main')) return Response.json({updateTime:started});
  }
  if (hostname==='gmphub.github.io') return Response.json([]);
  if (hostname==='oauth2.googleapis.com') return Response.json({access_token:'test',token_type:'Bearer',
    scope:'openid email https://www.googleapis.com/auth/gmail.send'});
  if (hostname==='openidconnect.googleapis.com') return Response.json({email,email_verified:true});
  if (hostname==='gmail.googleapis.com') {
    messages++;
    assert.equal(storage.get('mailTest').state,'reserved');
    assert.ok(syncs>0);
    const mime=Buffer.from((await req.json()).raw,'base64url').toString();
    assert.match(mime,/^To: sender@example\.org\r?$/m);
    assert.doesNotMatch(mime,/attachment|example\.invalid/i);
    if(fail) throw Error('Acknowledgement lost');
    return Response.json({id:'example',labelIds:['SENT']});
  }
  throw Error('Unexpected request');
};
globalThis.mockScan=async ({probe})=>{
  if(probe) return {action:'probe',documents:true,facts:true};
  scans++;
  return {action:'idle'};
};
try {
  await actor.save({uid,started,projectId:'demo',refreshToken:'session',answers});
  const body={revision:env.REVISION,sender,answers,locks:[]};
  assert.ok((await actor.execute('mail-connect',{...body,revision:'other'})).error);
  assert.ok((await actor.execute('mail-connect',{...body,sender:{...sender,email:'other@example.org'}})).error);
  assert.ok((await actor.execute('mail-connect',body)).mail.connected);
  assert.ok((await actor.execute('mail-on')).error);
  assert.ok((await actor.execute('mail-check')).mail.proof.documents);
  assert.equal((await actor.execute('mail-test',{to:'attacker@example.invalid'})).mail.test.state,'queued');
  assert.equal(messages,0);
  assert.ok(next>Date.now());
  await actor.alarm();
  assert.equal((await actor.status()).mail.test.state,'confirmed');
  assert.equal(messages,1);
  assert.equal(scans,0);
  assert.equal((await actor.execute('mail-test')).mail.test.state,'confirmed');
  assert.ok((await actor.execute('mail-on')).mail.enabled);
  await actor.alarm();
  assert.equal((await actor.status()).last.action,'daily-limit');
  assert.equal(scans,1);
  await actor.alarm();
  assert.equal(scans,1,'unchanged workspace skipped');
  assert.equal(messages,1);
  assert.doesNotMatch(JSON.stringify(await actor.status()),/sender@|test-only|fixture/);
  storage.delete('mailCursor');
  const normalScan=globalThis.mockScan;
  const key='1'.repeat(64),role='2'.repeat(64);
  const attempts=[];
  globalThis.mockScan=async ({preparation,onStep})=>{
    attempts.push(await preparation.begin(key,role));
    onStep('first-guard');
    return {action:'retry'};
  };
  await actor.alarm();
  assert.equal((await actor.status()).mail.last.step,'first-guard');
  await actor.alarm();
  await actor.alarm();
  assert.deepEqual(attempts,['first','retry','exhausted']);
  assert.equal(storage.get('mailPrep:'+key),2);
  assert.equal(storage.get('mailCursor'),undefined);
  storage.put('mailKey:'+role,true);
  await actor.alarm();
  assert.equal(attempts.at(-1),'locked');
  assert.equal(storage.get('mailKey:'+role),true);
  assert.equal(messages,1);
  globalThis.mockScan=async ({onStep})=>{onStep('second-guard');throw Error('private data');};
  await actor.alarm();
  const failure=(await actor.status()).mail.last;
  assert.equal(failure.action,'error');
  assert.equal(failure.step,'second-guard');
  assert.doesNotMatch(JSON.stringify(failure),/private data/);
  globalThis.mockScan=normalScan;
  active=false;
  storage.delete('mailCursor');
  await actor.alarm();
  assert.equal(scans,1);
  active=true;
  // Simulate a separate installation and a lost acknowledgement.
  storage.delete('mailTest');
  fail=true;
  await actor.execute('mail-test');
  await actor.alarm();
  assert.equal((await actor.status()).mail.test.state,'uncertain');
  await actor.execute('mail-test');
  await actor.alarm();
  assert.equal(messages,2);
  assert.equal((await actor.execute('mail-off')).mail.enabled,false);
  console.log('Scheduled mail passed with no available browser, one self-test per installation, pause and lost-response checks.');
} finally {
  globalThis.fetch=original;
  delete globalThis.mockScan;
}
