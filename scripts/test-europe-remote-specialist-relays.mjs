import { strict as assert } from 'node:assert';
import relay from '../worker/relay.mjs';
const originalFetch = globalThis.fetch;
let requests = 0;
globalThis.fetch = async (input) => {
  requests++;
  const url = new URL(String(input));
  if (url.hostname === 'www.workingnomads.com') {
    return new Response(JSON.stringify([
      {url:'https://www.workingnomads.com/job/go/1/',title:'Instructional Designer',company_name:'Europe Learning Co',location:'Europe',description:'<p>Remote role open to candidates in Europe.</p>',pub_date:'2026-12-24'},
      {url:'https://www.workingnomads.com/job/go/2/',title:'Instructional Designer',company_name:'US Only Co',location:'United States',description:'<p>Must live in the United States.</p>',pub_date:'2026-12-24'},
      {url:'https://www.workingnomads.com/job/go/3/',title:'Data Engineer',company_name:'Other',location:'Worldwide',description:'Data engineering.',pub_date:'2026-12-24'}
    ]),{status:200,headers:{'content-type':'application/json'}});
  }
  return new Response('not found',{status:404});
};
try {
 const a=await relay.fetch(new Request('https://relay.test/api/relay/working-nomads'));
 assert.equal(a.status,200); const ap=await a.json();
 assert.equal(ap.jobs.length,2);
 assert.equal(ap.jobs.find(j=>j.company==='Europe Learning Co').remoteScope,'region');
 assert.equal(ap.jobs.find(j=>j.company==='US Only Co').remoteScope,'country');
 const before = requests;
 const b=await relay.fetch(new Request('https://relay.test/api/relay/remote-rocketship'));
 assert.equal(b.status, 404, 'manual-only board has no relay endpoint');
 assert.equal(requests, before, 'removed endpoint must never make an upstream request');
 console.log('Working Nomads geography and manual-only source checks passed.');
} finally { globalThis.fetch=originalFetch; }
