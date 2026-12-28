import assert from 'node:assert/strict';
import { toFeedJob } from '../public/automation/linkedin-alerts.mjs';
import { validateFeed } from './validate-feed.mjs';
import { dedupe, linkedInFeedJobs, detectScope, isItalyEligibleRemote } from '../public/automation/scan.mjs';
import { enrichLinkedInMatches } from './linkedin-destinations.mjs';

const title = 'Instructional Designer, OSINT Training – TRM Academy';
const trm = '7299a0d3-527f-4119-8d6a-7b64a020b169';
const link = 'https://jobs.ashbyhq.com/trm-labs/' + trm;
const board = 'https://api.ashbyhq.com/posting-api/job-board/';
const job = (id, company = 'TRM Labs', role = title) => toFeedJob({
  id, url: 'https://www.linkedin.com/jobs/view/' + id, title: role, company,
  postedAt: '2026-12-24T11:00:00Z', location: id === '4474110967' ? 'Spain (Remote)' : 'Germany (Remote)'
});
const a = job('4474110967'), b = job('4474117585');
const role = {
  title, id: trm, jobUrl: link, applyUrl: link + '/application', location: 'United States',
  secondaryLocations: [{location: 'Madrid, Spain'}, {location: 'EMEA'}],
  descriptionPlain: 'TRM Labs\nHOURS, TRAVEL, AND ONSITE\n - Onsite. This is a distributed role with no onsite requirement.\nInternational travel may be required.',
  isListed: true, isRemote: true, workplaceType: 'Remote'
};
const calls = [];
const missing = () => new Response(null, {status: 404});
function check(jobs, pages, options = {}) {
  calls.length = 0;
  return enrichLinkedInMatches(jobs, {
    detectScope, now: 0, ...options,
    fetchImpl: async (url, opts) => {
      calls.push({url, opts});
      if (typeof pages === 'function') return pages(url, opts);
      return Object.hasOwn(pages, url) ? Response.json(pages[url]) : missing();
    }
  });
}
const ashby = (...jobs) => ({[board + 'trm-labs']: {jobs}});
const pair = await check([a,b], ashby(role));
assert.deepEqual(calls.map(c => c.url), [board + 'trm-labs']);
assert.equal(calls[0].opts.credentials, 'omit');
assert.equal(calls[0].opts.redirect, 'error');
assert.ok(calls[0].opts.signal instanceof AbortSignal);
for (const [i, enriched] of pair.entries()) {
  const original = [a,b][i];
  for (const k of ['id','source','url','postedAt','title']) assert.equal(enriched[k],original[k]);
  assert.equal(enriched.applyUrl, link);
  assert.match(enriched.location, /EMEA/);
  assert.equal(enriched.remoteScope, 'region');
  assert.match(enriched.description, /International travel may be required/);
  assert.ok(isItalyEligibleRemote(enriched));
}
assert.equal(a.applyUrl, undefined);
const invalid = [null, { ...a, active: false }, { ...a, company: 'Other' }, { ...a, source: 'Jobicy' },
  { ...a, url: a.url + '?currentJobId=23456789' }, { ...a, url: 'https://example.com/?target=' + a.url },
  { ...a, externalId: '0123456789' }, { ...a, id: b.id }, { ...a, title: 'Instructional Designer' },
  job('4474100010','https://foo.invalid/'), job('4474100011','Unknown company')];
assert.deepEqual(await check(invalid, ashby(role)), invalid);
assert.equal(calls.length, 0);
for (const patch of [
  { title: 'Senior ' + title }, { companyName: 'Another Company' }, { isListed: false },
  { id: trm.replace('7299','7300') }, { jobUrl: link + '?redirect=attacker.invalid' },
  { jobUrl: link.replace('trm-labs','trm-labs-us') }, { applyUrl: 'https://jobs.ashbyhq.com.evil.example/' },
  { jobUrl: link.replace('jobs.', 'user:pass@jobs.') }, { descriptionPlain: '' }, { location: '' }
]) assert.equal((await check([a], ashby({ ...role, ...patch })))[0],a);
assert.equal((await check([a], ashby(role,role)))[0],a);
for (const fail of [() => { throw Error('timeout'); }, () => new Response('<html>login</html>'),
  () => Response.redirect('https://example.invalid'), () => Response.json({jobs:{}}), missing]) {
  assert.equal((await check([a],fail))[0],a);
}
for (const [patch,scope] of [
  [{ workplaceType:'Hybrid' },'onsite'], [{ secondaryLocations:[] },'country'],
  [{ descriptionPlain: role.descriptionPlain + '\nThis role requires onsite meetings.' },'onsite'],
  [{ descriptionPlain: 'Open to EMEA except Italy.' },'country']
]) assert.equal((await check([a], ashby({...role,...patch})))[0].remoteScope,scope);

const other = job('4474100001','Example Labs','Instructional Designer');
const green = 'https://boards-api.greenhouse.io/v1/boards/examplelabs/jobs?content=true';
const lever = 'https://api.eu.lever.co/v0/postings/example-labs?mode=json';
const greenRole = { title:other.title, company_name:other.company, id:321,
  absolute_url:'https://job-boards.greenhouse.io/examplelabs/jobs/321',location:{name:'Remote - Europe'},
  content:'&lt;p&gt;Curriculum &amp;amp; training&lt;/p&gt;' };
const leverRole = { text:other.title, id:trm, hostedUrl:'https://jobs.eu.lever.co/example-labs/'+trm,
  categories:{location:'United States',allLocations:['United States','Italy']},workplaceType:'remote',
  descriptionPlain:'Example Labs hires designers.',lists:[{text:'About',content:'<li>Build courses.</li>'}],additionalPlain:'Full time.' };
const greenhouse = { [green]: {jobs:[greenRole]} };
const leverJobs = { [lever]: [leverRole] };
const [gh] = await check([other], greenhouse);
assert.equal(gh.applyUrl,greenRole.absolute_url);
assert.equal(gh.description,'Curriculum & training');
assert.equal(gh.remoteScope,'region');
assert.equal(calls.length,8);
const [lv] = await check([other], leverJobs);
assert.equal(lv.applyUrl,leverRole.hostedUrl);
assert.match(lv.description,/Build courses\.\n\nFull time/);
assert.match(lv.location,/Italy/);
const all = { ...greenhouse, ...leverJobs };
assert.equal((await check([other], all))[0],other);
assert.equal((await check([other], { [lever]: [{...leverRole,descriptionPlain:'Other Labs'}] }))[0],other);
for (const patch of [{company_name:'Example Labs 2'}, {id:123}, {absolute_url:'https://examplelabs.com/jobs/321'},
  { absolute_url:greenRole.absolute_url+'?redirect=x' }, {application_deadline:'1999-02-01'}])
  assert.equal((await check([other],{[green]:{jobs:[{...greenRole,...patch}]}}))[0],other);
const existingJobs = [{...other, url:leverRole.hostedUrl+'/apply'}];
assert.equal((await check([other],all,{existingJobs}))[0].applyUrl,leverRole.hostedUrl);
assert.deepEqual(calls.map(c=>c.url),[lever]);
assert.equal((await check([other], async url => {
  if (url === green) return Response.json(greenhouse[green]);
  if (url === lever) return new Response(null,{status:429});
  return missing();
}))[0],other);

const many = Array.from({length:6},(_,i)=>job(String(4474110000+i),'Agency'+i));
const covered = new Set();
for (let hour=0; hour<many.length; hour++) {
  await check([...many,a], ashby(role), {now:hour*3_600_000});
  assert.equal(calls[0].url,board+'trm-labs');
  assert.equal(calls[1].url,board+'agency'+hour);
  assert.equal(calls.length,17);
  for (const {url} of calls) if (url.startsWith(board+'agency')) covered.add(url);
}
assert.equal(covered.size,6);
console.log('Verified LinkedIn destinations, regional evidence, identity, ambiguity, failures and rotating budget.');

// Exercise the generated public module as deployed, including the publication validator.
const candidates = await linkedInFeedJobs([a,b], [], 40, async url => {
  assert.equal(url,board+'trm-labs');
  return Response.json({jobs:[role]});
});
assert.equal(candidates.length,2);
assert.ok(candidates.every(c => c.applyUrl === role.applyUrl && isItalyEligibleRemote(c)));
const jobs = JSON.parse(JSON.stringify(dedupe(candidates)));
assert.equal(jobs.length,1);
const feed = {generatedAt:new Date().toISOString(), minScore:40, fetched:2, eligible:1, count:1, jobs,
  sources:[{name:'LinkedIn alert',status:'ok',count:2}],sourceErrorCount:0,sourceErrors:[],
  unknownRemoteCandidates:0, unknownRemoteCount:0, unknownRemoteJobs:[]};
validateFeed(feed);
for (const applyUrl of ['https://unrelated.invalid/', role.applyUrl+'?next=offsite',role.applyUrl.replace('trm-labs','another')])
  assert.throws(()=>validateFeed({...feed,jobs:[{...jobs[0],applyUrl}]}),/Unverified/);
console.log('Generated scanner and feed validator passed regional alias and destination integrity checks.');
