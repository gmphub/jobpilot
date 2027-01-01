import assert from 'node:assert/strict';

const originalFetch = globalThis.fetch;
const clock = Date.now;
const requests = [];
const jobs = [
  {
    id: 2604733, uid: 'remote-it', title: 'Senior Freelance Instructional Designer',
    slug: 'senior-freelance-instructional-designer', is_remote: true, remote_only: true,
    remote_required_location: 'Italy', is_published: true, is_filled: false, is_draft: false,
    published_at: '2026-12-18T11:13:40.029Z', expires_on: '2027-02-01T11:06:06.000Z',
    apply_url: 'https://apply.example.com/elearning/2604733', apply_by_form: false,
    salary_min: '65.00', salary_max: '85.00', salary_currency: 'USD', salary_timeframe: 'hourly', show_salary: true,
    jobtype: { name: 'Contract' }, category: { name: 'Instructional Designer' }, tags: [{name:'remote'},{name:'freelance'}],
    company: { name: 'Kick Learning', slug: 'kick-learning' },
    description_html: '<p>Remote | Part-Time Contract. Create learner-centered eLearning and Storyline storyboards.</p>'
  },
  {
    id: 2165448, uid: 'remote-europe', title: 'Learning Solution Architect',
    slug: 'learning-solution-architect', is_remote: true, remote_only: true,
    remote_required_location: 'Europe', is_published: true, is_filled: false, is_draft: false,
    published_at: '2026-03-12T13:20:03.540Z', expires_on: '2027-01-30T22:00:00.000Z',
    apply_url: null, jobtype: {name:'Full time'}, category:{name:'Learning Program Manager'},
    company: {name:'SweetRush',slug:'sweetrush'},
    description_html: '<p>Learning Solution Architect. Location: Europe. Remote role.</p>'
  },
  {
    id: 2389102, uid: 'remote-na', title: 'eLearning Developer',
    slug: 'elearning-developer', is_remote: true, remote_only: true,
    remote_required_location: 'North America', is_published: true, is_filled: false, is_draft: false,
    expires_on: '2027-01-01T00:00:00.000Z', apply_url: 'javascript:alert(1)',
    jobtype: {name:'Freelance'}, category:{name:'eLearning Developer'},
    company:{name:'Academy of Care',slug:'academy-of-care'},
    description_html: '<p>Remote eLearning developer for a team with customers worldwide.</p>'
  },
  {
    id: 2500004, uid: 'europe-excludes-it', title: 'Senior Learning Designer',
    slug: 'senior-learning-designer', is_remote: true, remote_only: true,
    remote_required_location: 'Europe excluding Italy', is_published: true, is_filled: false, is_draft: false,
    expires_on: '2027-01-01T00:00:00.000Z', apply_url: null,
    jobtype:{name:'Contract'}, category:{name:'Learning Designer'},
    company:{name:'Europe Only',slug:'europe-only'},
    description_html:'<p>Remote learning design role.</p>'
  },
  {
    id: 2500005, uid: 'remote-generic', title: 'Learning Designer',
    slug: 'learning-designer', is_remote: true, remote_only: true,
    remote_required_location: 'Remote', is_published: true, is_filled: false, is_draft: false,
    expires_on: '2027-01-01T00:00:00.000Z', apply_url: null,
    jobtype:{name:'Contract'}, category:{name:'Learning Designer'},
    company:{name:'Remote Generic',slug:'remote-generic'},
    description_html:'<p>Remote role; eligible countries are not stated.</p>'
  },
  {
    id: 2500001, uid: 'remote-unknown', title: 'Learning Experience Designer',
    slug: 'learning-experience-designer', is_remote: true, remote_only: true,
    remote_required_location: null, is_published: true, is_filled: false, is_draft: false,
    expires_on: '2027-01-01T00:00:00.000Z', apply_url: null,
    jobtype:{name:'Contract'}, category:{name:'Learning Designer'},
    company:{name:'Unknown Geo',slug:'unknown-geo'},
    description_html: '<p>Remote role for a company serving customers worldwide. Eligible work locations are not stated.</p>'
  },
  {
    id: 2500002, uid: 'expired', title: 'Instructional Designer',
    slug: 'expired-role', is_remote: true, remote_only: true, remote_required_location:'Italy',
    is_published:true, is_filled:false, is_draft:false, expires_on:'2020-01-01T00:00:00.000Z',
    company:{name:'Expired',slug:'expired'}, description_html:'<p>Remote role.</p>'
  },
  {
    id: 2500003, uid: 'unpublished', title: 'Instructional Designer',
    slug: 'unpublished-role', is_remote: true, remote_only: true, remote_required_location:'Italy',
    is_published:false, is_filled:false, is_draft:false, expires_on:'2027-01-01T00:00:00.000Z',
    company:{name:'Unpublished',slug:'unpublished'}, description_html:'<p>Remote role.</p>'
  }
];

// Freeze only the synthetic catalogue clock between its closed and active dates.
Date.now = () => Date.parse('2026-12-20T12:00:00Z');
globalThis.fetch = async (input) => {
  const url = new URL(String(input));
  requests.push(url);
  assert.equal(url.hostname, 'jobs.elearningindustry.com');
  assert.equal(url.pathname, '/api/jobs');
  assert.equal(url.searchParams.get('remote_only'), 'true');
  return new Response(JSON.stringify({ jobs }), {
    status: 200,
    headers: { 'content-type': 'application/json' }
  });
};

try {
  const relay = (await import('../worker/relay.mjs')).default;
  const response = await relay.fetch(new Request(
    'https://relay.test/api/relay/elearning-industry?terms=instructional%20designer,learning%20experience%20designer'
  ));
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(payload.source, 'eLearning Industry');
  assert.equal(requests.length, 2);
  assert.equal(payload.jobs.length, 6, 'expired and unpublished roles must be excluded');

  const byId = new Map(payload.jobs.map(job => [job.externalId, job]));
  const italy = byId.get('2604733');
  assert.equal(italy.remoteScope, 'region');
  assert.equal(italy.company, 'Kick Learning');
  assert.equal(italy.url, 'https://apply.example.com/elearning/2604733');
  assert.equal(italy.sourceUrl, 'https://jobs.elearningindustry.com/');
  assert.equal(italy.employmentType, 'Contract');
  assert.equal(italy.salary, 'USD 65.00–85.00 hourly');
  assert.ok(italy.tags.includes('Instructional Designer'));

  const europe = byId.get('2165448');
  assert.equal(europe.remoteScope, 'region');
  assert.equal(europe.url, 'https://jobs.elearningindustry.com/job/2165448-learning-solution-architect-sweetrush');

  const northAmerica = byId.get('2389102');
  assert.equal(northAmerica.remoteScope, 'country');
  assert.equal(northAmerica.url, 'https://jobs.elearningindustry.com/job/2389102-elearning-developer-academy-of-care');
  assert.ok(northAmerica.url.startsWith('https://'), 'unsafe apply_url must fall back to the verified publisher job page');

  assert.equal(byId.get('2500004').remoteScope, 'country', 'Europe excluding Italy must not be treated as Italy-eligible');
  assert.equal(byId.get('2500005').remoteScope, 'unknown', 'generic Remote location does not establish eligible countries');

  const unknown = byId.get('2500001');
  assert.equal(unknown.remoteScope, 'unknown', 'generic customers worldwide wording must not imply worldwide applicant eligibility');
  console.log('eLearning Industry relay normalization and Italy eligibility tests passed.');
} finally {
  Date.now = clock;
  globalThis.fetch = originalFetch;
}
