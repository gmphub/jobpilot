import assert from 'node:assert/strict';

const originalFetch = globalThis.fetch;
const requests = [];
globalThis.fetch = async (input) => {
  const url = new URL(String(input));
  requests.push(url);
  if (url.hostname !== 'himalayas.app' || url.pathname !== '/jobs/api/search') {
    return new Response('unexpected upstream ' + url.toString(), { status:404 });
  }
  assert.equal(url.searchParams.get('country'),'IT','Himalayas search must request roles open to Italy plus worldwide');
  assert.equal(url.searchParams.get('worldwide'),null,'do not restrict the scheduled feed to worldwide-only roles');
  return new Response(JSON.stringify({
    jobs: [
      { guid:'h-italy', title:'Learning Experience Designer', companyName:'Example Italy', locationRestrictions:['Italy'], description:'Remote role.', applicationLink:'https://example.test/italy', pubDate:1766400000 },
      { guid:'h-global', title:'Instructional Designer', companyName:'Example Global', locationRestrictions:[], description:'Work from anywhere.', applicationLink:'https://example.test/global', pubDate:1766400000 },
      { guid:'h-us', title:'Instructional Designer', companyName:'Example US', locationRestrictions:['United States'], description:'Remote role.', applicationLink:'https://example.test/us', pubDate:1766400000 }
    ]
  }),{status:200,headers:{'content-type':'application/json'}});
};

try {
  const relay = (await import('../worker/relay.mjs')).default;
  const response = await relay.fetch(new Request('https://relay.test/api/relay/himalayas?term=learning%20experience%20designer'));
  assert.equal(response.status,200);
  const payload = await response.json();
  assert.equal(payload.source,'Himalayas');
  assert.equal(payload.jobs.length,3);
  assert.equal(requests.length,1);
  assert.equal(requests[0].searchParams.get('country'),'IT');
  console.log('Himalayas relay: country=IT query includes Italy and worldwide jobs, not worldwide-only results.');
} finally {
  globalThis.fetch = originalFetch;
}
