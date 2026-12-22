import assert from 'node:assert/strict';
import { fetchJobicy } from '../src/lib/sources.ts';
import { isRelevantTitle } from '../src/lib/sources.ts';

const originalFetch = globalThis.fetch;
const requests = [];
const fixtures = {
  'industry=education': [
    { id:1, url:'https://jobicy.com/jobs/1', jobTitle:'Learning Experience Designer', companyName:'Example Italy', jobGeo:'Italy', jobDescription:'Remote role for an Italian team.', jobType:['Full-Time'], jobIndustry:['Education'], pubDate:'2026-12-22T10:00:00Z', expiryDate:'2027-01-22T10:00:00Z' },
    { id:2, url:'https://jobicy.com/jobs/2', jobTitle:'Instructional Designer', companyName:'Example US', jobGeo:'USA', jobDescription:'Remote role. US work authorization required.', jobType:['Contract'], pubDate:'2026-12-22T10:00:00Z' },
    { id:3, url:'https://jobicy.com/jobs/3', jobTitle:'Senior Learning Designer', companyName:'Example Central Europe', jobGeo:'Czechia, Hungary, Poland, Romania, Slovakia', jobDescription:'Remote role for approved countries.', jobType:['Full-Time'], pubDate:'2026-12-22T10:00:00Z' }
  ],
  'tag=instructional design': [
    { id:1, url:'https://jobicy.com/jobs/1', jobTitle:'Learning Experience Designer', companyName:'Example Italy', jobGeo:'Italy', jobDescription:'Remote role for an Italian team.', jobType:['Full-Time'], jobIndustry:['Education'], pubDate:'2026-12-22T10:00:00Z' },
    { id:4, url:'https://jobicy.com/jobs/4', jobTitle:'Instructional Designer', companyName:'Example Global', jobGeo:'Worldwide', jobDescription:'Remote work from anywhere.', pubDate:'2026-12-22T10:00:00Z' }
  ],
  'tag=learning design': [
    { id:5, url:'https://jobicy.com/jobs/5', jobTitle:'Instructional Designer Intern', companyName:'Example Intern', jobGeo:'Worldwide', jobDescription:'Remote internship.', pubDate:'2026-12-22T10:00:00Z' },
    { id:6, url:'https://jobicy.com/jobs/6', jobTitle:'Learning Designer', companyName:'Example Expired', jobGeo:'Italy', jobDescription:'Remote role.', expiryDate:'2020-01-01T00:00:00Z' },
    { id:7, url:'javascript:alert(1)', jobTitle:'Instructional Designer', companyName:'Unsafe URL', jobGeo:'Italy', jobDescription:'Remote role.' }
  ]
};

globalThis.fetch = async (input) => {
  const url = new URL(String(input));
  requests.push(url.toString());
  if (url.hostname !== 'jobicy.com' || url.pathname !== '/api/jobs') {
    return new Response('unexpected URL ' + url.toString(), { status:404 });
  }
  const key = [...url.searchParams.entries()].find(([k]) => k === 'industry' || k === 'tag');
  const data = { jobCount: (fixtures[key?.[0] + '=' + key?.[1]] ?? []).length, jobs: fixtures[key?.[0] + '=' + key?.[1]] ?? [] };
  return new Response(JSON.stringify(data), { status:200, headers:{'content-type':'application/json'} });
};

try {
  const jobs = await fetchJobicy();
  assert.equal(requests.length,3);
  assert.ok(requests.every((url) => new URL(url).pathname === '/api/jobs'), 'the adapter uses the current unified API, not the legacy v2 endpoint');
  assert.equal(jobs.length,6);
  const byId = new Map(jobs.map((job) => [job.externalId,job]));
  assert.equal(byId.get('1').remoteScope,'region','Italy is explicitly eligible');
  assert.equal(byId.get('2').remoteScope,'country','USA remains country locked');
  assert.equal(byId.get('3').remoteScope,'country','a restricted list of EU countries that omits Italy is not Europe-wide');
  assert.equal(byId.get('4').remoteScope,'worldwide');
  assert.equal(byId.get('5').remoteScope,'worldwide');
  assert.equal(byId.get('1').sourceUrl,'https://jobicy.com','Jobicy attribution must be retained');
  assert.equal(byId.get('1').active,true);
  assert.equal(byId.get('6').active,false,'expired vacancies must be marked inactive');
  assert.equal(byId.has('7'),false,'non-HTTPS original posting URLs must be rejected');
  assert.equal(isRelevantTitle('Instructional Designer Intern'),false,'internships must be excluded by the app role gate');
  assert.equal(byId.get('2').url,'https://jobicy.com/jobs/2','application/discovery link must remain the original Jobicy URL');
  console.log('Jobicy unified API: fresh endpoint, country eligibility, attribution, original URLs and expiry passed.');
} finally {
  globalThis.fetch = originalFetch;
}
