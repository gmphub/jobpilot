import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';

const source = await readFile(new URL('./worker.js', import.meta.url), 'utf8');
let listener;
const sent = [];
const chrome = {
  runtime: {
    id:'extension-id',
    onMessage: { addListener(fn) { listener = fn; } },
    sendNativeMessage(host, message) {
      sent.push({host,message});
      return Promise.resolve({ok:true});
    }
  }
};
vm.runInNewContext(source, {chrome, URL});
assert.equal(typeof listener, 'function', 'background worker registers its message listener');

let reply;
const accepted = listener(
  {type:'jobpilot.autofill',file:false},
  {id:'extension-id',tab:{active:true},frameId:3,url:'https://jobs.ashbyhq.com/nerdwallet/bf483296-90a1-4025-a938-749d6aadcd5c/application'},
  value => { reply=value; }
);
assert.equal(accepted, true, 'supported Ashby iframe keeps the native-message channel open');
await new Promise(resolve => setImmediate(resolve));
assert.equal(sent.length, 1, 'supported ATS iframe reaches the native host');
assert.equal(sent[0].host, 'com.jobpilot.host');
assert.equal(sent[0].message.site, 'jobs.ashbyhq.com');
assert.equal(sent[0].message.job, '/nerdwallet/bf483296-90a1-4025-a938-749d6aadcd5c/application');
assert.deepEqual(reply, {ok:true});

const before = sent.length;
const rejected = listener(
  {type:'jobpilot.autofill',file:false},
  {id:'extension-id',tab:{active:true},frameId:4,url:'https://example.com/application'},
  () => {}
);
assert.equal(rejected, false, 'unapproved iframe origins are rejected');
assert.equal(sent.length, before, 'unapproved iframe never reaches native host');

console.log('Edge worker frame test: supported Ashby iframe allowed; unapproved frame rejected.');

// An extension update can leave a supported tab without a listener.
let installed;
let activeTab={active:true,id:31,url:'https://jobs.ashbyhq.com/example/job-123/application'};
const recovered=[];
let connected=false;
chrome.runtime.onInstalled={addListener(fn){installed=fn}};
chrome.tabs={
  query:async()=>[activeTab],
  onUpdated:{addListener(){}},onActivated:{addListener(){}},
  sendMessage:async()=>{if (!connected) throw Error('No receiving end');return {ready:true}}
};
chrome.scripting={executeScript:async details=>{recovered.push(details);connected=true}};
vm.runInNewContext(source,{chrome,URL});
const activate=async()=>{installed();await new Promise(r=>setImmediate(r))};
await activate();
assert.equal(recovered.length,1);
assert.deepEqual([...recovered[0].files],['automatic.js','confirmation.js']);
assert.equal(recovered[0].target.tabId,31);
await activate();
assert.equal(recovered.length,1,'avoid duplicate injection');
connected=false;
for(const url of ['https://unrelated.test/','https://jobs.ashbyhq.com/example/job-123','http://jobs.ashbyhq.com/example/job-123/application']){
  activeTab.url=url;
  await activate();
}
assert.equal(recovered.length,1,'only supported HTTPS application paths');

import {mkdtemp, rm, stat, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {receipts} from './receipts.mjs';

const queue = await mkdtemp(join(tmpdir(),'jp-test-'));
try {
  const list = async () => (await receipts({action:'list'},queue)).items;
  const quick = 'https://talent.aquent.com/quick-apply/123/submit';
  assert.equal((await receipts({action:'save',url:quick+'?session=private#fragment'},queue)).ok,true);
  const [saved] = await list();
  assert.equal(saved.url,quick);
  await receipts({action:'ack',id:saved.id},queue);
  assert.equal((await receipts({action:'save',url:'https://talent.aquent.com/account'},queue)).ok,false);
  const url = 'https://jobs.ashbyhq.com/example/role/application';
  assert.equal((await receipts({action:'save',url:'https://example.org/'},queue)).ok,false);
  await Promise.all([url + '?tracking=private#section','https://careers.firstam.com/apply?jobSeqNo=123&step=2']
    .map(url => receipts({action:'save',url},queue)));
  const items = await list();
  assert.deepEqual(items.map(i => i.url).sort(),['https://careers.firstam.com/apply?jobSeqNo=123',url]);
  const [first,second] = items;
  assert.equal((await stat(join(queue,first.id))).mode & 0o777,0o600);
  assert.equal((await receipts({action:'ack',id:'../automatic.json'},queue)).ok,false);
  assert.equal((await list()).length,2,'reading does not consume records');
  await Promise.all([1,2].map(() => receipts({action:'ack',id:first.id},queue)));
  assert.deepEqual(await list(),[second]);
  await writeFile(join(queue,second.id),JSON.stringify({...second,at:0}));
  assert.deepEqual(await list(),[]);
} finally { await rm(queue,{recursive:true,force:true}); }

let connect;
chrome.runtime.onConnect={addListener(fn){connect=fn}};
chrome.runtime.connectNative=()=>{throw Error('unauthorized native connection')};
vm.runInNewContext(source,{chrome,URL});
for (const [url,frameId] of [['https://gmphub.github.io/jobpilot/',1],['https://gmphub.github.io/other/',0],['https://jobs.lever.co/test/role/apply',0]]) {
  connect({name:'jobpilot.receipts',sender:{id:chrome.runtime.id,tab:{},frameId,url}});
}
console.log('Native receipt privacy, expiry, concurrent writes, acknowledgements and restricted access passed.');

const aquentSender={id:chrome.runtime.id,tab:{active:true},frameId:0,url:'https://talent.aquent.com/quick-apply/123/start?locale=en_GB'};
const requestAquent=(sender,file=false)=>listener({type:'jobpilot.autofill',file},sender,()=>{});
assert.equal(requestAquent(aquentSender),true);
assert.equal(sent.at(-1).message.job,'/quick-apply/123/start');
assert.equal(requestAquent(aquentSender,true),false);
assert.equal(requestAquent({...aquentSender,frameId:1}),false);
assert.equal(requestAquent({...aquentSender,url:'https://talent.aquent.com/account'}),false);
assert.equal(requestAquent({...aquentSender,url:'https://talent.aquent.com/quick-apply/123/submit'},true),true);
assert.equal(listener({type:'jobpilot.autofill',application:true,file:true},aquentSender,()=>{}),true);
assert.equal(sent.at(-1).message.application,true,'verified form can remain on the start URL');
