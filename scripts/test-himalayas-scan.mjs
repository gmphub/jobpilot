import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {himalayasSnapshot,himalayasJobs,isItalyEligibleRemote} from '../public/automation/scan.mjs';
import {himalayasSeconds,himalayasRetry} from './himalayas.mjs';
import {validateHimalayas} from './validate-himalayas.mjs';

const hour=3600000;
const start=Date.parse('2026-03-04T13:00:00Z');
const iso=t=>new Date(t).toISOString();
const role=(id,changes={})=>({
  title:'Learning Experience Designer',description:'<p>Remote learning design role based in Italy.</p>',
  guid:'https://himalayas.app/companies/example/jobs/'+id,
  applicationLink:'https://himalayas.app/companies/example/jobs/'+id+'?utm_source=api',
  companyName:'Sample',pubDate:(start-hour)/1000,expiryDate:(start+48*hour)/1000,
  locationRestrictions:['Italy'],credentials:'never-copy-this',...changes
});
async function scan(previous,pages,now=start){
  const calls=[],waits=[];
  const data=await himalayasSnapshot({previous,clock:()=>now,wait:ms=>{waits.push(ms);},
    request:async(url,init)=>{
      const u=new URL(url);
      assert.equal(u.origin,'https://himalayas.app');
      assert.equal(u.pathname,'/jobs/api/search');
      assert.equal(u.searchParams.get('country'),'IT');
      assert.equal(u.searchParams.get('sort'),'recent');
      assert.equal(init.redirect,'error');
      const n=Number(u.searchParams.get('page'));
      calls.push(n);
      const value=pages[n];
      if(value instanceof Error)throw value;
      if(value instanceof Response)return value;
      return Response.json({jobs:value??[]});
    }});
  const result=validateHimalayas(JSON.parse(JSON.stringify(data)));
  assert.equal(calls.length,result.requests);
  assert(waits.every(ms=>ms>=4000));
  assert.equal(waits.length,Math.max(0,calls.length-1));
  assert(!JSON.stringify(result).includes('never-copy-this'));
  return {result,calls};
}
test('UTC seconds, milliseconds and ISO dates preserve live postings, reject expired ones',async()=>{
  for(const stamp of [start/1000,String(start/1000),start,iso(start)])assert.equal(himalayasSeconds(stamp),start/1000);
  const a=role('one');
  const {result,calls}=await scan(null,{
    1:[a,role('closed',{expiryDate:start/1000}),role('bad',{expiryDate:'invalid'})],
    2:[a,role('two',{expiryDate:start+hour}),role('wrong',{title:'Chief Financial Officer'})],
    3:[role('three',{expiryDate:iso(start+hour),locationRestrictions:['United States']})]
  });
  assert.deepEqual(calls,[1,2,3,4]);
  assert.equal(result.status,'ok');
  assert.equal(result.jobs.length,3);
  const jobs=himalayasJobs(result);
  assert.equal(jobs.find(j=>j.url===a.applicationLink).expiresAt,iso(start+48*hour));
  assert.equal(jobs.find(j=>j.url===a.applicationLink).description,'Remote learning design role based in Italy.');
  assert.equal(jobs.find(j=>j.url===a.applicationLink).postedAt,iso(start-hour));
  assert(!isItalyEligibleRemote(jobs.find(j=>j.url.includes('/three?'))));
});
test('a 429 preserves earlier pages and prior matches and survives a restart with no early request',async()=>{
  const base=(await scan(null,{1:[role('old'),role('closing',{expiryDate:(start+2*hour)/1000})]})).result;
  const limited=await scan(base,{1:[role('new')],2:new Response('',{status:429,headers:{'retry-after':'7200'}})},start+hour);
  assert.deepEqual(limited.calls,[1,2]);
  assert.equal(limited.result.status,'partial');
  assert.equal(limited.result.reason,'rate-limit');
  assert.equal(limited.result.retryAt,iso(start+3*hour));
  assert.equal(limited.result.jobs.length,3);
  const waiting=await scan(limited.result,{},start+2*hour);
  assert.deepEqual(waiting.calls,[]);
  assert.equal(waiting.result.jobs.length,2);
  const resumed=await scan(waiting.result,{1:[role('new')],2:[role('old'),role('recovered')]},start+3*hour);
  assert.deepEqual(resumed.calls,[2,1,3]);
  assert.equal(resumed.result.status,'ok');
  assert.equal(resumed.result.jobs.length,3);
  assert.equal(resumed.result.retryAt,undefined);
});
test('an HTTP date is respected, a missing Retry-After gives an hour and a failed head never clears good rows',async()=>{
  assert.equal(himalayasRetry(new Date(start+3*hour).toUTCString(),start),iso(start+3*hour));
  for(const value of [null,'','invalid','0','-1'])assert.equal(himalayasRetry(value,start),iso(start+hour));
  const ok=(await scan(null,{1:[role('kept')]})).result;
  for(const error of [[],new Error('timeout'),Response.json({error:'upstream'}),new Response('',{status:503}),new Response('',{status:429})]){
    const {result,calls}=await scan(ok,{1:error},start+hour);
    assert.deepEqual(calls,[1]);
    assert.equal(result.status,'partial');
    assert.equal(result.jobs.length,1);
    assert.equal(result.fetchedAt,ok.fetchedAt);
  }
});
test('bounded pagination overlaps one older page, catches new head and reaches later openings',async()=>{
  const pages=Object.fromEntries(Array.from({length:10},(_,i)=>[i+1,[role('r'+(i+1))]]));
  const first=await scan(null,pages);
  assert.deepEqual(first.calls,[1,2,3,4,5,6]);
  assert.equal(first.result.nextPage,7);
  const second=await scan(first.result,{...pages,1:[role('extra'),role('r1')]},start+hour);
  assert.deepEqual(second.calls,[1,2,6,7,8,9]);
  assert.equal(second.result.nextPage,10);
  assert.equal(second.result.jobs.length,10);
  const third=await scan(second.result,pages,start+2*hour);
  assert.deepEqual(third.calls,[1,2,9,10,11]);
  assert.equal(third.result.nextPage,3);
  assert.equal(third.result.jobs.length,11);
});
test('only approved first-party public data enters the snapshot',()=>{
  const feed=validateHimalayas(JSON.parse(readFileSync('public/automation/himalayas.json','utf8')));
  for(const patch of [{credential:'no'},{version:4},{requests:40},{jobs:[{}]},{jobs:[role('bad',{applicationLink:'file:///etc/hosts'})]}])
    assert.throws(()=>validateHimalayas({...feed,...patch}));
  for(const name of ['.github/workflows/job-scan.yml','.github/workflows/deploy-pages.yml']){
    const workflow=readFileSync(name,'utf8');
    assert.match(workflow,/himalayas\.json/);
    assert.match(workflow,/validate-himalayas/);
  }
  assert(!readFileSync('public/automation/scan.mjs','utf8').includes("from './scripts/himalayas.mjs'"));
});
test('a permanently unavailable older page never starves the newest vacancies',async()=>{
  const pages={1:[role('first')],2:[role('second')],3:new Response('',{status:404})};
  const first=await scan(null,pages);
  const retry=await scan(first.result,{...pages,1:[role('newest')],3:new Response('',{status:404})},start+hour);
  assert.deepEqual(retry.calls,[1,2,3]);
  assert.equal(retry.result.status,'partial');
  assert.equal(retry.result.jobs.length,3);
  assert(retry.result.jobs.some(j=>j.guid.endsWith('/newest')));
});
test('a second multi-hour cooldown on an older page returns to fresh postings first',async()=>{
  const limited=()=>new Response('',{status:429,headers:{'retry-after':'7200'}});
  const pages={1:[role('first')],2:[role('second')],3:limited()};
  const first=await scan(null,pages);
  const pause=await scan(first.result,{},start+hour);
  const repeated=await scan(pause.result,{3:limited()},start+2*hour);
  assert.deepEqual(repeated.calls,[3]);
  const wait=await scan(repeated.result,{},start+3*hour);
  assert.deepEqual([...pause.calls,...wait.calls],[]);
  const fresh=await scan(wait.result,{...pages,1:[role('fresh')],3:limited()},start+4*hour);
  assert.deepEqual(fresh.calls,[1,2,3]);
  assert(fresh.result.jobs.some(j=>j.guid.endsWith('/fresh')));
});
