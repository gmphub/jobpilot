import assert from 'node:assert/strict';

const originalFetch = globalThis.fetch;
const requests = [];
const listings = [
  'https://www.teamedforlearning.com/job-v2/remote-learning-experience-designer-europe/',
  'https://www.teamedforlearning.com/job-v2/instructional-designer-us-only/'
];
const postings = new Map([
  [listings[0], {
    '@context':'https://schema.org',
    '@type':'JobPosting',
    title:'Senior Learning Experience Designer',
    description:'Design digital learning experiences and instructional content for a distributed European team.',
    datePosted:'2026-12-20',
    validThrough:'2027-01-31',
    employmentType:['CONTRACTOR','FULL_TIME'],
    hiringOrganization:{'@type':'Organization',name:'Example Europe'},
    jobLocation:{'@type':'Place',name:'Remote · Europe'},
    baseSalary:{currency:'EUR',value:{minValue:65000,maxValue:78000}},
    skills:['Instructional Design','Storyline']
  }],
  [listings[1], {
    '@context':'https://schema.org',
    '@type':'JobPosting',
    title:'Instructional Designer',
    description:'Remote instructional design role based in the United States.',
    datePosted:'2026-12-21',
    validThrough:'2027-02-01',
    employmentType:'FULL_TIME',
    hiringOrganization:{'@type':'Organization',name:'Example US'},
    jobLocation:{'@type':'Place',name:'Remote · United States'}
  }]
]);

globalThis.fetch = async (input) => {
  const url = new URL(String(input));
  requests.push(url.toString());
  if (url.hostname !== 'www.teamedforlearning.com') return new Response('unexpected host',{status:404});
  if (url.pathname === '/job-board/') {
    const body = listings.map(href => `<a href="${href}">Open role</a>`).join('');
    return new Response(body,{status:200,headers:{'content-type':'text/html'}});
  }
  const posting = postings.get(url.toString());
  if (!posting) return new Response('not found',{status:404});
  const apply = posting.hiringOrganization.name === 'Example Europe'
    ? '<a href="https://boards.greenhouse.io/example/jobs/123">Apply now</a>'
    : '<a href="/job-board/">Back to jobs</a>';
  const html = `<!doctype html><html><head><title>${posting.title}</title></head><body>
    <script type="application/ld+json">${JSON.stringify(posting)}</script>
    <main>${posting.description}</main>${apply}</body></html>`;
  return new Response(html,{status:200,headers:{'content-type':'text/html'}});
};

try {
  const relay = (await import('../worker/relay.mjs')).default;
  const response = await relay.fetch(new Request(
    'https://relay.test/api/relay/teamed?term=instructional%20designer&term=learning%20experience%20designer'
  ));
  assert.equal(response.status,200);
  const payload = await response.json();
  assert.equal(payload.source,'Teamed for Learning');
  assert.equal(payload.jobs.length,2);
  const europe = payload.jobs.find(job => job.company === 'Example Europe');
  const us = payload.jobs.find(job => job.company === 'Example US');
  assert.ok(europe);
  assert.equal(europe.title,'Senior Learning Experience Designer');
  assert.equal(europe.remoteScope,'region');
  assert.equal(europe.salary,'EUR 65000–78000');
  assert.equal(europe.employmentType,'CONTRACTOR, FULL_TIME');
  assert.equal(europe.url,'https://boards.greenhouse.io/example/jobs/123');
  assert.ok(europe.tags.includes('Storyline'));
  assert.ok(us);
  assert.equal(us.remoteScope,'country','US-only remote roles must remain country-restricted for Italy eligibility filtering');
  assert.match(us.remoteEvidence,/United States/);
  assert.ok(requests.length <= 8,'the relay bounds upstream requests');
  console.log('Teamed relay: public listing discovery, JobPosting extraction, employer apply link, salary, employment type and US-only geography passed.');
} finally {
  globalThis.fetch = originalFetch;
}
