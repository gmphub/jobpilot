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
