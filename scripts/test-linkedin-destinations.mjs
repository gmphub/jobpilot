import assert from 'node:assert/strict';
import { toFeedJob } from '../public/automation/linkedin-alerts.mjs';
import { validateFeed } from './validate-feed.mjs';
import { dedupe, linkedInFeedJobs, detectScope, isItalyEligibleRemote } from '../public/automation/scan.mjs';
import { enrichBoardMatches, enrichLinkedInMatches } from './linkedin-destinations.mjs';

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
function check(jobs, pages, options = {}, enrich = enrichLinkedInMatches) {
  calls.length = 0;
  return enrich(jobs, {
    detectScope, now: Date.parse('2026-12-29T08:00:00Z'), ...options,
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
  { ...a, expiresAt: '2026-12-28T00:00:00Z' }, { ...a, state: 'uncertain' }, { ...a, status: 'applied' },
  { ...a, applicationUrl: link }, { ...a, applyUrl: link }, { ...a, manualImportAt: a.postedAt },
  { ...a, remoteScope: 'country' }, { ...a, submittedAt: a.postedAt },
  { ...a, url: a.url + '?currentJobId=23456789' }, { ...a, url: 'https://example.com/?target=' + a.url },
  { ...a, externalId: '0123456789' }, { ...a, id: b.id }, { ...a, title: 'Instructional Designer' },
  job('4474100010','https://foo.invalid/'), job('4474100011','Unknown company')];
assert.deepEqual(await check(invalid, ashby(role)), invalid);
assert.equal(calls.length, 0);
for (const patch of [
  { title: 'Senior ' + title }, { companyName: 'Another Company' }, { isListed: false },
  { status:'closed' }, { isExpired:true }, { isOpen:false }, { expiresAt:'2026-12-29T08:00:00Z' },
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
for (const patch of [{status:'applied'}, {state:'uncertain'}, {applicationUrl:leverRole.hostedUrl},
  {applyUrl:'https://example.invalid/apply'}, {appliedAt:other.postedAt}]) {
  assert.equal((await check([other],all,{existingJobs:[{...existingJobs[0],...patch}]}))[0],other);
  assert.equal(calls.length,0);
}
const easy = {...other, tags:['LinkedIn job alert','LinkedIn Easy Apply']};
const [direct] = await check([easy],leverJobs);
assert.deepEqual(direct,{...easy,applyUrl:lv.applyUrl,location:lv.location,description:lv.description,
  remoteScope:lv.remoteScope,remoteEvidence:lv.remoteEvidence});
assert.ok(calls.every(({url})=>!new URL(url).hostname.includes('linkedin')));
assert.deepEqual(dedupe([direct,existingJobs[0]]),[direct]);
assert.equal((await check([easy],{}))[0],easy);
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

const clock = Date.parse('2026-12-29T08:00:00Z');
const boardsCheck = (input, pages, options) => check(input, pages, { now: clock, ...options }, enrichBoardMatches);
const paragraph = 'Build immersive incident response simulations for investigative teams, then translate their field observations into branching scenarios, guided practice and assessments for our new academy.';
const listing = Object.freeze({
  id:'partner:1842', externalId:'1842', source:'Partner board', sourceUrl:'https://partner.example/jobs/',
  url:'https://partner.example/jobs/1842', title:other.title, company:other.company,
  active:true, expiresAt:'2026-12-30T00:00:00Z', remoteScope:'region', remoteEvidence:'Remote in Italy',
  location:'Italy', score:75, description:'<p>About this role</p><p>'+paragraph+'</p>'
});
const matchingRole = { ...greenRole, content:'&lt;p&gt;'+paragraph.replace(',', ' –')+'&lt;/p&gt;' };
const matchingBoard = { [green]: { jobs:[matchingRole] } };
const [resolved] = await boardsCheck([listing], matchingBoard);
assert.deepEqual(resolved, { ...listing, applyUrl:greenRole.absolute_url });
assert.equal(calls.length,8);
assert.ok(calls.every(({url,opts}) => !url.includes('partner.example') &&
  opts.credentials === 'omit' && opts.redirect === 'error' && opts.signal instanceof AbortSignal));
const boardById = { ...listing, id:'UXJobs:example-labs:321', externalId:'example-labs:321', description:'' };
assert.deepEqual((await boardsCheck([boardById],greenhouse))[0],{...boardById, applyUrl:greenRole.absolute_url});
const byUuid = { ...listing, externalId:trm, description:'short', remoteScope:'unknown' };
const withLeverForm = { ...leverRole, applyUrl:leverRole.hostedUrl+'/apply' };
const byAgency = { ...byUuid, company:'TRM Labs', title, id:'partner:trm-role' };
const byIdResult = await boardsCheck([byUuid,byAgency],{[lever]:[withLeverForm],...ashby(role)});
assert.deepEqual(byIdResult,[{...byUuid,applyUrl:withLeverForm.applyUrl},{...byAgency,applyUrl:role.applyUrl}]);
assert.equal(byIdResult[0].remoteScope,'unknown');

const excluded = [null, a, { ...listing, source:'LinkedIn alert' }, { ...listing, id:'scheduled:linkedin:1111' },
  { ...listing, url:a.url+'?trk=1' }, { ...listing, applyUrl:'https://already.example/1' },
  { ...listing, url:link+'/application' }, { ...listing, url:greenRole.absolute_url+'?ref=job' },
  { ...listing, url:'https://agency.bamboohr.com/careers/198' }, { ...listing, url:'http://example.org/vacancy' },
  { ...listing, id:'' }, { ...listing, company:'Unknown company' }, { ...listing, company:'//agency.invalid/' },
  { ...listing, description:'A short match', externalId:'321' }, { ...listing, description:'Remote. '.repeat(24) },
  { ...listing, description:'Equal opportunity employer. '+paragraph }, { ...listing, active:false },
  { ...listing, status:'closed' }, { ...listing, expired:true }, { ...listing, expiresAt:new Date(clock).toISOString() },
  { ...listing, expiryDate:clock/1000-1 }, { ...listing, curatedExpiresAt:'bad' },
  { ...boardById, externalId:'example-labs:999' }];
assert.deepEqual(await boardsCheck(excluded,matchingBoard),excluded);
assert.equal(calls.length,0);
for (const patch of [
  {title:'Senior '+other.title}, {company_name:'Another Agency'}, {content:paragraph.replace('immersive','specialized')},
  {location:{name:'Hybrid'}}, {location:{name:'Remote - United States'}}, {active:false}, {status:'closed'},
  {expiresAt:'2026-12-29T07:59:59Z'}, {application_deadline:'2026-12-28T07:59:59Z'}, {id:1234},
  {absolute_url:greenRole.absolute_url+'?next=https://other.example'}, {applyUrl:link+'/application'}
]) assert.equal((await boardsCheck([listing],{[green]:{jobs:[{...matchingRole,...patch}]}}))[0],listing);
const conflicting = { ...listing, externalId:'example-labs:888' };
assert.equal((await boardsCheck([conflicting],matchingBoard))[0],conflicting);
assert.equal((await boardsCheck([listing],matchingBoard,{existingJobs}))[0],listing);
const expiredExisting = existingJobs.map(j=>({...j,expiresAt:'2026-01-01'}));
assert.deepEqual((await boardsCheck([listing],matchingBoard,{existingJobs:expiredExisting}))[0],resolved);
const sharedText = { ...matchingRole, title:'Account manager', id:999, absolute_url:greenRole.absolute_url.replace('321','999') };
assert.equal((await boardsCheck([listing],{[green]:{jobs:[matchingRole,sharedText]}}))[0],listing);
const twoParagraphs = { ...listing, description:paragraph+'\n'+paragraph.replace('immersive','specialized') };
const combinedText = { ...matchingRole, content:twoParagraphs.description };
assert.equal((await boardsCheck([twoParagraphs],{[green]:{jobs:[combinedText,sharedText]}}))[0].applyUrl,greenRole.absolute_url);
assert.equal((await boardsCheck([listing],{...matchingBoard,...leverJobs},{existingJobs}))[0],listing);
assert.equal((await boardsCheck([listing],{[green]:{jobs:[matchingRole,matchingRole]}}))[0],listing);
assert.equal((await boardsCheck([listing],url=>url===green ? Response.json(matchingBoard[green]) :
  url===lever ? new Response(null,{status:429}) : missing()))[0],listing);
const backlog = many.map(({company})=>({...listing,company:'Design '+company}));
const rotated = new Set();
for(let hour=0;hour<backlog.length;hour++) {
  assert.deepEqual(await boardsCheck([...backlog,backlog[0]],{}, {now:hour*3_600_000}),[...backlog,backlog[0]]);
  assert.equal(calls.length,32);
  assert.equal(new Set(calls.map(c=>c.url)).size,calls.length);
  rotated.add(calls[0].url);
}
assert.equal(rotated.size,backlog.length);
console.log('Verified board evidence, original attribution, application URLs, exclusions, ambiguity and request limits.');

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
