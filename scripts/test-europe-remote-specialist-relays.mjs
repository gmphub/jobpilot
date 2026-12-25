import { strict as assert } from 'node:assert';
import relay from '../worker/relay.mjs';
const originalFetch = globalThis.fetch;
globalThis.fetch = async (input) => {
  const url = new URL(String(input));
  if (url.hostname === 'www.workingnomads.com') {
    return new Response(JSON.stringify([
      {url:'https://www.workingnomads.com/job/go/1/',title:'Instructional Designer',company_name:'Europe Learning Co',location:'Europe',description:'<p>Remote role open to candidates in Europe.</p>',pub_date:'2026-12-24'},
      {url:'https://www.workingnomads.com/job/go/2/',title:'Instructional Designer',company_name:'US Only Co',location:'United States',description:'<p>Must live in the United States.</p>',pub_date:'2026-12-24'},
      {url:'https://www.workingnomads.com/job/go/3/',title:'Data Engineer',company_name:'Other',location:'Worldwide',description:'Data engineering.',pub_date:'2026-12-24'}
    ]),{status:200,headers:{'content-type':'application/json'}});
  }
  if (url.hostname === 'www.remoterocketship.com') {
    if (url.pathname.includes('/country/')) return new Response('<a href="/publicjobs/company/example/jobs/instructional-designer-remote-italy/">job</a>',{status:200});
    if (url.pathname.includes('/publicjobs/')) return new Response(`<script type="application/ld+json">${JSON.stringify({
      '@context':'https://schema.org','@type':'JobPosting','title':'Instructional Designer',
      'description':'Remote instructional design role available in Italy.',
      'hiringOrganization':{'@type':'Organization','name':'Italy Learning Co'},
      'applicantLocationRequirements':{'@type':'Country','name':'Italy'}
    })}</script>`,{status:200});
  }
  return new Response('not found',{status:404});
};
try {
 const a=await relay.fetch(new Request('https://relay.test/api/relay/working-nomads'));
 assert.equal(a.status,200); const ap=await a.json();
 assert.equal(ap.jobs.length,2);
 assert.equal(ap.jobs.find(j=>j.company==='Europe Learning Co').remoteScope,'region');
 assert.equal(ap.jobs.find(j=>j.company==='US Only Co').remoteScope,'country');
 const b=await relay.fetch(new Request('https://relay.test/api/relay/remote-rocketship'));
 assert.equal(b.status,200); const bp=await b.json();
 assert.equal(bp.jobs.length,1); assert.equal(bp.jobs[0].remoteScope,'region');
 console.log('Europe remote boards: API parsing, direct job URLs and geo checks passed.');
} finally { globalThis.fetch=originalFetch; }
