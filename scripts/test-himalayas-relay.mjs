import assert from 'node:assert/strict';

const originalFetch = globalThis.fetch;
const requests = [];
globalThis.fetch = async (input) => {
  const url = new URL(String(input));
  requests.push(url);
  assert.equal(url.hostname, 'himalayas.app');
  assert.equal(url.pathname, '/jobs/api/search');
  assert.equal(url.searchParams.get('country'), 'IT');
  assert.equal(url.searchParams.get('worldwide'), null);
  return new Response(JSON.stringify({ jobs: [
    { guid:'it', title:'Learning Experience Designer', companyName:'Italy Co', locationRestrictions:['Italy'], description:'Remote role.', applicationLink:'https://example.test/it', pubDate:1766400000 },
    { guid:'global', title:'Instructional Designer', companyName:'Global Co', locationRestrictions:[], description:'Work from anywhere.', applicationLink:'https://example.test/global', pubDate:1766400000 },
    { guid:'us', title:'Instructional Designer', companyName:'US Co', locationRestrictions:['United States'], description:'Remote role.', applicationLink:'https://example.test/us', pubDate:1766400000 }
  ] }), {status:200,headers:{'content-type':'application/json'}});
};

try {
  const relay=(await import('../worker/relay.mjs')).default;
  const response=await relay.fetch(new Request('https://relay.test/api/relay/himalayas?term=learning%20experience%20designer'));
  assert.equal(response.status,200);
  const payload=await response.json();
  assert.equal(payload.source,'Himalayas');
  assert.equal(payload.jobs.length,3);
  assert.equal(requests.length,1);
  console.log('Himalayas relay Italy-country query regression passed.');
} finally { globalThis.fetch=originalFetch; }
