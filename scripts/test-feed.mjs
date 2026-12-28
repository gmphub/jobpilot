import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';
import {validateFeed} from './validate-feed.mjs';

execFileSync(process.execPath,['scripts/generate-automation.mjs','--check'],{stdio:'inherit'});
const data=JSON.parse(readFileSync('public/automation/jobs.json','utf8'));
validateFeed(data);
const now=Date.now();
const next={...data, generatedAt:new Date(now).toISOString()};
const previous={generatedAt:new Date(now-3600000).toISOString()};
validateFeed(next,previous,now);
for(const patch of [
  {jobs:{}},{count:data.count+1},{profile:{}},{sources:[]},{minScore:-1},
  {generatedAt:previous.generatedAt},{generatedAt:'invalid'},{sourceErrorCount:999},
  {count:1,eligible:1,jobs:[{title:'Example',description:'Example',source:'Example',url:'javascript:void(0)',score:90}]}
]) assert.throws(()=>validateFeed({...next,...patch},previous,now));
assert.throws(()=>validateFeed(next,previous,now+25*3600000));
const pages=readFileSync('.github/workflows/deploy-pages.yml','utf8');
assert(!pages.includes('node public/automation/scan.mjs'));
assert(pages.includes('cmp public/automation/jobs.json dist/automation/jobs.json'));
const app=readFileSync('src/pages/Automation.tsx','utf8');
for(const asset of ['job-scan.yml','scan.mjs','n8n-workflow.json']){
  assert(app.includes('${import.meta.env.BASE_URL}automation/'+asset));
  assert(readFileSync('public/automation/'+asset).length>0);
}
console.log('Feed publication checks passed');
