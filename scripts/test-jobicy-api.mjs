import assert from 'node:assert/strict';
import { fetchJobicy } from '../src/lib/sources.ts';
import { jobicy } from '../public/automation/scan.mjs';
const originalFetch=globalThis.fetch;const requests=[];
const rows=[
{id:1,url:'https://jobicy.com/jobs/1',jobTitle:'Learning Experience Designer',companyName:'Italy Co',jobGeo:'Italy',jobDescription:'Remote role.',jobType:['Full-Time'],pubDate:'2026-12-22T10:00:00Z'},
{id:2,url:'https://jobicy.com/jobs/2',jobTitle:'Instructional Designer',companyName:'US Co',jobGeo:'USA',jobDescription:'Remote role.',jobType:'Contract',pubDate:'2026-12-22T10:00:00Z'},
{id:3,url:'https://jobicy.com/jobs/3',jobTitle:'Instructional Designer',companyName:'Restricted EU Co',jobGeo:'Czechia, Hungary, Poland',jobDescription:'Remote role.',pubDate:'2026-12-22T10:00:00Z'},
{id:4,url:'https://jobicy.com/jobs/4',jobTitle:'Instructional Designer',companyName:'Global Co',jobGeo:'Worldwide',jobDescription:'Work from anywhere.',pubDate:'2026-12-22T10:00:00Z'},
{id:5,url:'javascript:alert(1)',jobTitle:'Instructional Designer',companyName:'Unsafe',jobGeo:'Italy',jobDescription:'Remote role.'}
];
globalThis.fetch=async(input)=>{const u=new URL(String(input));requests.push(u);assert.equal(u.hostname,'jobicy.com');assert.equal(u.pathname,'/api/jobs');return new Response(JSON.stringify({jobs:rows}),{status:200,headers:{'content-type':'application/json'}});};
try{const jobs=await fetchJobicy();assert.equal(requests.length,3);assert.equal(jobs.length,4);const byId=new Map(jobs.map(j=>[j.externalId,j]));assert.equal(byId.get('1').remoteScope,'region');assert.equal(byId.get('2').remoteScope,'country');assert.equal(byId.get('3').remoteScope,'country');assert.equal(byId.get('4').remoteScope,'worldwide');assert.equal(byId.get('1').sourceUrl,'https://jobicy.com');
  assert.equal(byId.get('2').employmentType, 'Contract');
  assert.deepEqual(byId.get('2').tags, ['Contract']);
  const scheduled = await jobicy();
  assert.equal(scheduled.length, 4, 'three overlapping queries produce four distinct safe records');
  for (const job of scheduled) {
    const direct = byId.get(job.id.split(':')[1]);
    assert.equal(job.employmentType, direct.employmentType);
    assert.equal(job.remoteScope, direct.remoteScope);
    assert.equal(job.url, direct.url);
  }
  console.log('Jobicy unified API and geography regression passed.');}finally{globalThis.fetch=originalFetch;}
