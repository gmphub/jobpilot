import assert from 'node:assert/strict';

const originalFetch = globalThis.fetch;
const requests = [];
const fixtures = {
  '/api/export/partner/remote.json': {
    source: 'UX Jobs',
    source_url: 'https://jobs.uxjobs.io/remote/',
    attribution: 'Sourced by UX Jobs',
    generated_at: '2026-12-22T12:00:00.000Z',
    jobs: [
      { id:'ux-it', title:'Senior UX/UI Designer', company:'Example Italy', location:'Remote', country:'IT', country_name:'Italy', workplace:'Remote', remote:true, salary:'EUR 70000-85000', logo:'https://jobs.uxjobs.io/assets/example.png', posted_at:'2026-12-20', url:'https://jobs.uxjobs.io/jobs/ux-it/', on_board:true },
      { id:'ux-us', title:'Product Designer', company:'Example US', location:'Remote', country:'US', country_name:'United States', workplace:'Remote', remote:true, posted_at:'2026-12-21', url:'https://jobs.uxjobs.io/jobs/ux-us/', on_board:true },
      { id:'ux-uk', title:'UX Researcher', company:'Example UK', location:'Remote Europe incl UK', country:'GB', country_name:'United Kingdom', workplace:'Remote', remote:true, posted_at:'2026-12-21', url:'https://jobs.uxjobs.io/jobs/ux-uk/', on_board:true },
      { id:'ux-unknown', title:'Content Designer', company:'Example Unknown', location:'Remote', country:'', country_name:'', workplace:'Remote', remote:true, url:'https://jobs.uxjobs.io/jobs/ux-unknown/', on_board:true },
      { id:'ux-onsite', title:'UI Designer', company:'Example Onsite', location:'London', country:'GB', country_name:'United Kingdom', workplace:'Onsite', remote:false, url:'https://jobs.uxjobs.io/jobs/ux-onsite/', on_board:true }
    ]
  },
  '/api/export/partner/senior-remote.json': {
    source: 'UX Jobs',
    source_url: 'https://jobs.uxjobs.io/remote/senior/',
    attribution: 'Sourced by UX Jobs',
    generated_at: '2026-12-22T12:05:00.000Z',
    jobs: [
      { id:'ux-uk', title:'UX Researcher', company:'Example UK', location:'Remote Europe incl UK', country:'GB', country_name:'United Kingdom', workplace:'Remote', remote:true, url:'https://jobs.uxjobs.io/jobs/ux-uk/', on_board:true },
      { id:'ux-ca', title:'Senior Product Designer', company:'Example Canada', location:'Remote', country:'CA', country_name:'Canada', workplace:'Remote', remote:true, url:'https://jobs.uxjobs.io/jobs/ux-ca/', on_board:true }
    ]
  },
  '/api/export/partner/latest.json': {
    source: 'UX Jobs',
    source_url: 'https://jobs.uxjobs.io/',
    attribution: 'Sourced by UX Jobs',
    generated_at: '2026-12-22T12:10:00.000Z',
    jobs: [
      { id:'ux-it', title:'Senior UX/UI Designer', company:'Example Italy', location:'Remote', country:'IT', country_name:'Italy', workplace:'Remote', remote:true, url:'https://jobs.uxjobs.io/jobs/ux-it/', on_board:true },
      { id:'ux-graphic', title:'Graphic Designer', company:'Example Visual', location:'London', country:'GB', country_name:'United Kingdom', workplace:'Onsite', remote:false, url:'https://jobs.uxjobs.io/jobs/ux-graphic/', on_board:true },
      { id:'ux-removed', title:'Product Designer', company:'Removed Co', location:'Remote', country:'US', country_name:'United States', workplace:'Remote', remote:true, url:'https://jobs.uxjobs.io/jobs/ux-removed/', on_board:false },
      { id:'ux-invalid', title:'UX Designer', company:'Invalid Link Co', location:'Remote', country:'IT', country_name:'Italy', workplace:'Remote', remote:true, url:'https://evil.example/jobs/ux-invalid/', on_board:true },
      { id:'ux-unspecified', title:'Product Designer', company:'Example Unspecified', location:'London', country:'GB', country_name:'United Kingdom', workplace:null, remote:false, url:'https://jobs.uxjobs.io/jobs/ux-unspecified/', on_board:true }
    ]
  }
};

globalThis.fetch = async (input) => {
  const url = new URL(String(input));
  requests.push(url.toString());
  const fixture = fixtures[url.pathname];
  if (url.hostname !== 'jobs.uxjobs.io' || !fixture) {
    return new Response('unexpected upstream request',{status:404});
  }
  return new Response(JSON.stringify(fixture),{status:200,headers:{'content-type':'application/json'}});
};

try {
  const relay = (await import('../worker/relay.mjs')).default;
  const response = await relay.fetch(new Request('https://relay.test/api/relay/uxjobs'));
  assert.equal(response.status,200);
  const payload = await response.json();
  assert.equal(payload.source,'UX Jobs');
  assert.equal(payload.jobs.length,8,'three partner feeds are unioned and duplicate/removed/unsafe records are dropped');
  assert.equal(requests.length,3,'the relay fetches exactly the three documented partner exports');

  const byId = new Map(payload.jobs.map(job => [job.externalId,job]));
  const italy = byId.get('ux-it');
  const us = byId.get('ux-us');
  const uk = byId.get('ux-uk');
  const canada = byId.get('ux-ca');
  const unknown = byId.get('ux-unknown');
  const onsite = byId.get('ux-onsite');
  const graphic = byId.get('ux-graphic');
  const unspecified = byId.get('ux-unspecified');
  assert.ok(italy && us && uk && canada && unknown && onsite && graphic && unspecified);

  assert.equal(italy.remoteScope,'region');
  assert.match(italy.remoteEvidence,/Europe/);
  assert.equal(italy.sourceUrl,'https://jobs.uxjobs.io/remote/','source credit must use the exact source_url from the feed containing the deduplicated record');
  assert.equal(italy.url,'https://jobs.uxjobs.io/jobs/ux-it/');
  assert.equal(italy.salary,'EUR 70000-85000');
  assert.equal(italy.companyLogo,'https://jobs.uxjobs.io/assets/example.png');
  assert.match(italy.description,/Metadata-only/,'do not republish the full job description');

  assert.equal(us.remoteScope,'country','US remote roles remain country-locked for an Italy-based search');
  assert.match(us.remoteEvidence,/United States/);
  assert.equal(uk.remoteScope,'region','UK remote roles are included in the Europe search when no local-only restriction is supplied');
  assert.equal(canada.remoteScope,'country');
  assert.equal(unknown.remoteScope,'unknown','remote without an eligible-country statement stays unknown');
  assert.equal(onsite.remoteScope,'onsite','non-remote roles are not presented as remote');
  assert.equal(graphic.remoteScope,'onsite');
  assert.equal(unspecified.remoteScope,'unknown','a non-remote flag without workplace type is not proof of onsite work');
  assert.ok(!byId.has('ux-removed'),'roles removed from the partner feed must disappear');
  assert.ok(!byId.has('ux-invalid'),'only HTTPS UX Jobs role URLs are accepted');
  assert.equal(payload.generatedAt,'2026-12-22T12:10:00.000Z');

  console.log('UX Jobs partner relay: JSON feed union, deduplication, source attribution, metadata-only handling and geography passed.');
} finally {
  globalThis.fetch = originalFetch;
}
