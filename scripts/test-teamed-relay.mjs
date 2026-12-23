import assert from 'node:assert/strict';

const originalFetch = globalThis.fetch;
const requests = [];
const listings = [
  'https://www.teamedforlearning.com/job-v2/remote-learning-experience-designer-europe/',
  'https://www.teamedforlearning.com/job-v2/instructional-designer-us-only/',
  'https://www.teamedforlearning.com/job-v2/instructional-designer-poland-only/'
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
    description:'Remote role at a global company, but this position is restricted to the United States.',
    datePosted:'2026-12-21',
    validThrough:'2027-02-01',
    employmentType:'FULL_TIME',
    hiringOrganization:{'@type':'Organization',name:'Example US'},
    jobLocation:{'@type':'Place',name:'Remote · United States'}
  }],
  [listings[2], {
    '@context':'https://schema.org',
    '@type':'JobPosting',
    title:'Instructional Designer',
    description:'Remote role creating learning products for users worldwide; the position is restricted to candidates located in Poland.',
    datePosted:'2026-12-22',
    validThrough:'2027-02-01',
    employmentType:'FULL_TIME',
    hiringOrganization:{'@type':'Organization',name:'Example Poland'},
    jobLocation:{'@type':'Place',name:'Remote · Poland'}
  }]
]);

globalThis.fetch = async (input) => {
  const url = new URL(String(input));
  requests.push(url.toString());
  if ((url.hostname === 'aquent.com' || url.hostname === 'www.aquent.com') && url.pathname === '/feeds/jobs.xml') {
    return new Response(`<?xml version="1.0"?>
      <rss><channel>
        <title>Aquent Job Opportunities</title>
        <description>Job opportunities provided by Aquent</description>
        <url>https://aquent.com/</url>
        <item>
          <id><![CDATA[aq-us]]></id><title><![CDATA[Instructional Designer]]></title>
          <city><![CDATA[Remote]]></city><state><![CDATA[ZZZ]]></state><country><![CDATA[US]]></country>
          <company><![CDATA[Aquent]]></company><jobtype><![CDATA[Temporary]]></jobtype><workplace><![CDATA[Remote]]></workplace>
          <date><![CDATA[2026-12-22]]></date><salary><![CDATA[USD 85,000]]></salary>
          <url><![CDATA[https://aquent.com/jobs/aq-us]]></url>
          <description><![CDATA[Remote instructional design for a US-based employer serving millions of users worldwide; the role is restricted to US candidates.]]></description>
        </item>
        <item>
          <id><![CDATA[aq-it]]></id><title><![CDATA[Learning Experience Designer]]></title>
          <city><![CDATA[Remote]]></city><state><![CDATA[ZZZ]]></state><country><![CDATA[IT]]></country>
          <company><![CDATA[Aquent]]></company><jobtype><![CDATA[Contract]]></jobtype><workplace><![CDATA[Remote]]></workplace>
          <date><![CDATA[2026-12-22]]></date><url><![CDATA[https://aquent.com/jobs/aq-it]]></url>
          <description><![CDATA[Remote learning experience design for an Italian team.]]></description>
        </item>
        <item>
          <job_id>aq-pl</job_id><title><![CDATA[UX Designer]]></title>
          <location><city>Remote</city><country>PL</country></location>
          <company>Aquent</company><placement_type>Permanent</placement_type><remotetype>Remote</remotetype>
          <url>https://aquent.com/find-work/aq-pl</url>
          <description><![CDATA[Remote role restricted to Poland.]]></description>
        </item>
        <item>
          <id><![CDATA[aq-uk-onsite]]></id><title><![CDATA[UX Designer]]></title>
          <city><![CDATA[London]]></city><state><![CDATA[ZZZ]]></state><country><![CDATA[GB]]></country>
          <company><![CDATA[Aquent]]></company><jobtype><![CDATA[Permanent]]></jobtype><workplace><![CDATA[Onsite]]></workplace>
          <url><![CDATA[https://aquent.com/jobs/aq-uk-onsite]]></url>
          <description><![CDATA[Office-based role; team also supports remote collaboration.]]></description>
        </item>
        <item>
          <id><![CDATA[aq-unknown]]></id><title><![CDATA[Instructional Designer]]></title>
          <city><![CDATA[Remote]]></city><workplace><![CDATA[Remote]]></workplace>
          <company><![CDATA[Aquent]]></company><jobtype><![CDATA[Temporary]]></jobtype>
          <url><![CDATA[https://aquent.com/jobs/aq-unknown]]></url>
          <description><![CDATA[Remote instructional designer; eligible countries are not stated.]]></description>
        </item>
        <item>
          <job_id>aq-global</job_id>
          <title>&lt;![CDATA[Product Designer [aq-global]]]&gt;</title>
          <location><city><![CDATA[Remote]]></city><state></state><country>US</country></location>
          <company>Aquent</company>
          <placement_type>Contract</placement_type>
          <remotetype>Remote</remotetype>
          <description><![CDATA[Remote worldwide; work from anywhere.]]></description>
          <salary><![CDATA[USD 90,000]]></salary>
          <segment>Product Design</segment>
          <pubdate>Wed, 02 Dec 2026 10:32:37 GMT</pubdate>
          <moddate>Wed, 02 Dec 2026 10:32:37 GMT</moddate>
          <url>https://aquent.com/find-work/aq-global</url>
        </item>
      </channel></rss>`,{status:200,headers:{'content-type':'application/xml'}});
  }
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
  assert.equal(payload.jobs.length,3);
  const europe = payload.jobs.find(job => job.company === 'Example Europe');
  const poland = payload.jobs.find(job => job.company === 'Example Poland');
  const us = payload.jobs.find(job => job.company === 'Example US');
  assert.ok(europe);
  assert.equal(europe.title,'Senior Learning Experience Designer');
  assert.equal(europe.remoteScope,'region');
  assert.equal(europe.salary,'EUR 65000–78000');
  assert.equal(europe.employmentType,'CONTRACTOR, FULL_TIME');
  assert.equal(europe.url,'https://boards.greenhouse.io/example/jobs/123');
  assert.equal(europe.sourceUrl,'https://www.teamedforlearning.com/job-board/','Teamed records must retain their publisher attribution URL');
  assert.ok(europe.tags.includes('Storyline'));
  assert.ok(us && poland);
  assert.equal(poland.remoteScope,'country','a Poland-only role remains country-locked even if its description says users worldwide');
  assert.equal(us.remoteScope,'country','US-only remote roles must remain country-restricted for Italy eligibility filtering');
  assert.match(us.remoteEvidence,/United States/);
  assert.ok(requests.length <= 8,'the relay bounds upstream requests');

  const aquentResponse = await relay.fetch(new Request('https://relay.test/api/relay/aquent'));
  assert.equal(aquentResponse.status,200);
  const aquentPayload = await aquentResponse.json();
  assert.equal(aquentPayload.source,'Aquent');
  assert.equal(aquentPayload.jobs.length,6);
  const aqUs = aquentPayload.jobs.find(job => job.externalId === 'aq-us');
  const aqItaly = aquentPayload.jobs.find(job => job.externalId === 'aq-it');
  const aqOnsite = aquentPayload.jobs.find(job => job.externalId === 'aq-uk-onsite');
  const aqPoland = aquentPayload.jobs.find(job => job.externalId === 'aq-pl');
  const aqUnknown = aquentPayload.jobs.find(job => job.externalId === 'aq-unknown');
  const aqGlobal = aquentPayload.jobs.find(job => job.externalId === 'aq-global');
  assert.ok(aqUs && aqItaly && aqOnsite && aqUnknown && aqGlobal && aqPoland);
  assert.equal(aqUs.remoteScope,'country','remote US roles must remain country-locked');
  assert.match(aqUs.location,/United States/,'ISO country code must be retained as a readable location');
  assert.equal(aqUs.employmentType,'Temporary');
  assert.equal(aqItaly.remoteScope,'region','remote Italy roles are eligible within the Europe search scope');
  assert.match(aqItaly.location,/Italy/);
  assert.equal(aqPoland.remoteScope,'country','Poland-only remote roles must not be treated as Europe-wide');
  assert.equal(aqOnsite.remoteScope,'onsite','workplace=Onsite must override generic remote language');
  assert.equal(aqUnknown.remoteScope,'unknown','remote without country evidence remains unknown');
  assert.equal(aqGlobal.remoteScope,'worldwide','explicit worldwide wording may override a country location');
  assert.equal(aqGlobal.url,'https://aquent.com/find-work/aq-global');
  assert.equal(aqGlobal.title,'Product Designer [aq-global]','escaped CDATA title must be decoded without wrapper text');
  assert.equal(aqGlobal.employmentType,'Contract','Aquent placement_type must map to employment type');
  assert.equal(aqGlobal.salary,'USD 90,000');
  assert.equal(aqItaly.sourceUrl,'https://aquent.com/ai-resources','Aquent feed must carry the official publisher credit URL');

  // A feed response containing RSS channel metadata but no <item> records must
  // be a source error, never a fake vacancy titled "Aquent Job Opportunities".
  const populatedFetch = globalThis.fetch;
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    if ((url.hostname === 'aquent.com' || url.hostname === 'www.aquent.com') && url.pathname === '/feeds/jobs.xml') {
      return new Response('<?xml version="1.0"?><rss><channel><title>Aquent Job Opportunities</title><description>Job opportunities provided by Aquent</description><url>https://aquent.com/</url></channel></rss>', { status: 200, headers: { 'content-type': 'application/xml' } });
    }
    return populatedFetch(input);
  };
  try {
    const emptyRelay = (await import('../worker/relay.mjs?empty-rss-channel')).default;
    const emptyResponse = await emptyRelay.fetch(new Request('https://relay.test/api/relay/aquent'));
    assert.equal(emptyResponse.status,502);
    const emptyPayload = await emptyResponse.json();
    assert.equal(emptyPayload.jobs.length,0);
    assert.match(emptyPayload.message,/no <item> job records/i);
  } finally {
    globalThis.fetch = populatedFetch;
  }

  console.log('Teamed and Aquent relays: specialist L&D ingestion, public apply links, salary/employment metadata and geographic eligibility passed.');
} finally {
  globalThis.fetch = originalFetch;
}
