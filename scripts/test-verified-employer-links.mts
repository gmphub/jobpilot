import assert from 'node:assert/strict';
import {
  isWorkdayContactLink,
  discoverEmployerApplicationUrl,
  discoveredEmployerApplicationUrl,
  employerApplicationTargetUrl,
  verifiedEmployerApplicationUrl
} from '../src/lib/verifiedEmployerLinks';
import { applicationTargetUrl } from '../src/lib/selectedSubmission';
import { detectATS } from '../src/lib/applicationAssistant';
import { posting } from '../src/lib/posting';

const job = {
  id: 'jobicy:168822',
  source: 'Jobicy',
  externalId: '168822',
  title: 'Senior Director of Product Marketing',
  company: 'Veriff',
  url: 'https://jobicy.com/jobs/168822-senior-director-of-product-marketing-2',
  description: 'Veriff Senior Director of Product Marketing',
  location: 'UK, USA, Spain',
  remoteScope: 'region',
  remoteEvidence: 'Jobicy listing',
  tags: [],
  fetchedAt: '2026-12-17T00:00:00.000Z',
  status: 'saved',
  notes: '',
  research: ''
} as const;

const employerUrl = 'https://www.veriff.com/careers/position/8626079002?gh_jid=8626079002#apply-now';
assert.equal(verifiedEmployerApplicationUrl(job), employerUrl);
assert.equal(applicationTargetUrl(job), employerUrl, 'Apply must use the verified employer URL while preserving job.url');
assert.equal(posting(employerUrl)?.site, 'greenhouse');
assert.equal(detectATS(employerUrl), 'greenhouse', 'branded Veriff URL must prepare a Greenhouse draft');

assert.equal(verifiedEmployerApplicationUrl({ ...job, company: 'Different company' }), undefined);
assert.equal(verifiedEmployerApplicationUrl({ ...job, title: 'Different title' }), undefined);
assert.equal(verifiedEmployerApplicationUrl({ ...job, url: 'https://jobicy.com/jobs/other' }), undefined);
assert.equal(verifiedEmployerApplicationUrl({ ...job, source: 'Other board' }), undefined);
assert.equal(
  applicationTargetUrl({ ...job, applyUrl: 'https://job-boards.greenhouse.io/veriff/jobs/8626079002' }),
  'https://job-boards.greenhouse.io/veriff/jobs/8626079002',
  'an owner-supplied URL takes precedence over the verified registry'
);

const codePathJob = {
  id: 'jobicy:168550',
  source: 'Jobicy',
  externalId: '168550',
  title: 'Learning Architect',
  company: 'CodePath',
  url: 'https://jobicy.com/jobs/168550-learning-architect',
  description: 'CodePath Learning Architect',
  location: 'Remote, United States',
  remoteScope: 'country',
  remoteEvidence: 'Remote, United States only',
  tags: [],
  fetchedAt: '2026-12-12T05:33:29.000Z',
  status: 'saved',
  notes: '',
  research: ''
} as const;
const codePathUrl = 'https://job-boards.greenhouse.io/codepath/jobs/5322306007';
assert.equal(verifiedEmployerApplicationUrl(codePathJob), codePathUrl);
assert.equal(applicationTargetUrl(codePathJob), codePathUrl, 'one-click Apply must bypass the Jobicy source page');
assert.equal(posting(codePathUrl)?.site, 'greenhouse');
assert.equal(detectATS(codePathUrl), 'greenhouse');
assert.equal(verifiedEmployerApplicationUrl({ ...codePathJob, company: 'Other employer' }), undefined);
assert.equal(verifiedEmployerApplicationUrl({ ...codePathJob, url: 'https://jobicy.com/jobs/other' }), undefined);

// ---- Safe discovery from the job's own description (no guessing) ----
const discoveredUrl = 'https://job-boards.greenhouse.io/fixturelabs/jobs/555';
const discoveryJob = {
  ...codePathJob,
  id: 'jobicy:900001',
  externalId: '900001',
  source: 'Jobicy',
  title: 'Learning Designer',
  company: 'Fixture Labs',
  url: 'https://jobicy.com/jobs/900001-learning-designer',
  description: `<p>Join us. <a href="${discoveredUrl}">Apply for Learning Designer at Fixture Labs</a></p>`
};
assert.equal(discoveredEmployerApplicationUrl(discoveryJob), discoveredUrl);
assert.equal(applicationTargetUrl(discoveryJob), discoveredUrl,
  'Apply may use a safely discovered canonical ATS link while job.url stays the source listing');
assert.equal(employerApplicationTargetUrl(discoveryJob), discoveredUrl);
assert.equal(detectATS(discoveredUrl), 'greenhouse');
assert.equal(discoveryJob.url, 'https://jobicy.com/jobs/900001-learning-designer');

// The anchor's own label attributes the title even when the previous sentence also mentions it:
// segments are judged separately, so "directly:" cannot poison the neighbour of the label's title.
const titleBeforeAndInLabel = {
  ...discoveryJob,
  description: `<p>Fixture Labs is hiring a Learning Designer for adult learning programmes. Apply for this Learning Designer role directly: <a href="${discoveredUrl}">Learning Designer at Fixture Labs</a>.</p>`
};
assert.equal(discoveredEmployerApplicationUrl(titleBeforeAndInLabel), discoveredUrl);

// A title only in an earlier sentence (never in the link's own sentence or label) is still rejected.
const titleOnlyEarlier = {
  ...discoveryJob,
  description: `<p>We are hiring a Learning Designer. Apply now: <a href="${discoveredUrl}">Open the form</a></p>`
};
assert.equal(discoveredEmployerApplicationUrl(titleOnlyEarlier), undefined);

// Plain-text descriptions work, and Lever/Ashby canonical hosts share the same slug + title gate.
const leverUrl = 'https://jobs.lever.co/fixturelabs/abc-123';
const leverJob = {
  ...discoveryJob,
  description: `Learning Designer at Fixture Labs — apply here ${leverUrl} before Friday.`
};
assert.equal(discoveredEmployerApplicationUrl(leverJob), leverUrl);
assert.equal(discoverEmployerApplicationUrl(leverJob).reason, 'Canonical ATS link matches employer slug and job title.');
const ashbyJob = {
  ...discoveryJob,
  description: `<a href="https://jobs.ashbyhq.com/fixturelabs/role-1/application">Learning Designer application</a>`
};
assert.equal(discoveredEmployerApplicationUrl(ashbyJob), 'https://jobs.ashbyhq.com/fixturelabs/role-1/application');

// Reject wrong slug, wrong title, insecure/credentialed URLs and aggregator redirects.
const wrongSlug = {
  ...discoveryJob,
  description: `<a href="https://job-boards.greenhouse.io/otherco/jobs/555">Apply for Learning Designer</a>`
};
assert.equal(discoveredEmployerApplicationUrl(wrongSlug), undefined);
assert.match(discoverEmployerApplicationUrl(wrongSlug).reason, /ATS slug does not match employer/);
const wrongTitle = {
  ...discoveryJob,
  description: `<a href="${discoveredUrl}">Apply now</a>`
};
assert.equal(discoveredEmployerApplicationUrl(wrongTitle), undefined);
assert.match(discoverEmployerApplicationUrl(wrongTitle).reason, /does not name this job title/);
for (const unsafe of [
  'http://job-boards.greenhouse.io/fixturelabs/jobs/555',
  'https://user:pass@job-boards.greenhouse.io/fixturelabs/jobs/555',
  'https://job-boards.greenhouse.io.evil.test/fixturelabs/jobs/555',
  'https://jobicy.com/redirect?to=https://job-boards.greenhouse.io/fixturelabs/jobs/555',
  'https://www.linkedin.com/jobs/view/555/',
  'https://job-boards.greenhouse.io/boards/jobs/555'
]) {
  assert.equal(
    discoveredEmployerApplicationUrl({
      ...discoveryJob,
      description: `Learning Designer at Fixture Labs <a href="${unsafe}">Apply for Learning Designer</a>`
    }),
    undefined,
    unsafe + ' must never be accepted by discovery'
  );
}

// Two distinct verified postings are ambiguous: never pick the first one.
// Both slugs must be attributable to the employer, so the second one uses its exact slug.
const ambiguousJob = {
  ...discoveryJob,
  description:
    `<a href="${discoveredUrl}">Learning Designer at Fixture Labs</a>` +
    '<a href="https://jobs.lever.co/fixturelabs/jobs-2">Learning Designer at Fixture Labs</a>'
};
assert.equal(discoveredEmployerApplicationUrl(ambiguousJob), undefined);
assert.match(discoverEmployerApplicationUrl(ambiguousJob).reason, /Several employer application links matched/);

// Explicit precedence stays: owner URL, then exact registry, then discovery, then source listing.
assert.equal(
  employerApplicationTargetUrl({ ...discoveryJob, applyUrl: 'https://jobs.lever.co/fixturelabs/owner-choice' }),
  'https://jobs.lever.co/fixturelabs/owner-choice'
);
assert.equal(
  employerApplicationTargetUrl({
    ...codePathJob,
    description: `<a href="${discoveredUrl}">Apply for Learning Architect at CodePath</a>`
  }),
  codePathUrl,
  'exact verified registry wins over a discovered link'
);
assert.equal(
  discoveredEmployerApplicationUrl({ ...discoveryJob, description: 'No link here, just Learning Designer at Fixture Labs.' }),
  undefined
);

console.log('Verified employer link registry passed: exact source identity, mismatch rejection, safe description discovery, ambiguity block, Apply target and Greenhouse draft detection.');


const psu = {
  ...job, source:'HigherEdJobs',
  id:'HigherEdJobs:https://www.higheredjobs.com/details.cfm?JobCode=179639281',
  url:'https://www.higheredjobs.com/details.cfm?JobCode=179639281',
  title:'Assistant Professor of Learning, Design, and Technology (AI and Learning Technologies)',
  company:'Penn State (University Park, PA)'
};
const workday='https://psu.wd1.myworkdayjobs.com/en-US/PSU_Academic/job/Penn-State-University-Park/Assistant-Professor-of-Learning--Design--and-Technology--AI-and-Learning-Technologies-_REQ_0000084684/apply/autofillWithResume?source=HigherEdJobs';
assert.equal(applicationTargetUrl(psu),workday);
assert.equal(verifiedEmployerApplicationUrl({...psu,company:'Other'}),undefined);
assert.equal(isWorkdayContactLink(workday),true);
assert.equal(isWorkdayContactLink(workday.replace('.com/', '.com.example.org/')),false);
assert.equal(isWorkdayContactLink(workday+'&token=test'),false);
assert.ok(!posting(workday),'Workday contact matching must not enable the runner');

// Replaying a compact queue row and scanning it afresh must produce the
// same destination. Only the private reader may return the employer copy.
const { employerEvidence } = await import('./board-destinations.mjs');
const { resolveBoardDestinations } = await import('../public/automation/scan.mjs');
const jazz = {
  source:'UX Jobs', id:'scheduled:UXJobs:inkverb:A1b2c3D4', company:'Inkverb',
  title:'Illustration Designer', url:'https://jobs.uxjobs.io/jobs/illustration-designer-inkverb-zz99zz/',
  description:'Metadata-only listing. Sourced by UX Jobs.'
};
const jazzUrl = 'https://inkverb.applytojob.com/apply/A1b2c3D4/Illustration-Designer';
const copy = 'Design interactive exercises with cutaway drawings of mechanical assemblies. Work with instructors to teach inspection and maintenance.';
const country = (name:string) => ({'@type':'Country',name});
const jazzPage = (requirements:unknown, patch={}) =>
  '<link rel="canonical" href="'+jazzUrl+'"><script type="application/ld+json">'+JSON.stringify({
    '@type':'JobPosting',title:jazz.title,url:jazzUrl,hiringOrganization:{name:jazz.company},
    jobLocationType:'TELECOMMUTE',applicantLocationRequirements:requirements,description:'<p>'+copy+'</p>',...patch
  })+'</script><form id="form_submit_new_resume" action="'+jazzUrl+'"></form>';
const dou = {...jazz, id:'UXJobs:dou:701023',company:'Sketch Fern',url:'https://jobs.uxjobs.io/jobs/sketch-fern-zz99zz/'};
const douUrl = 'https://jobs.dou.ua/companies/sketch-fern/vacancies/701023/';
const douPage = '<link rel="canonical" href="'+douUrl+'"><a href="https://jobs.dou.ua/companies/sketch-fern/">Sketch Fern</a>'+
  '<h1>'+dou.title+'</h1><div class="b-typo vacancy-section"><p>'+copy+'</p></div><a id="relogin-link" href="#apply">Apply</a>';
const readPosting = async (item:typeof jazz, url:string, html:string, expected: {applyUrl?:string,description?:string,restriction?:string}) => {
  const calls:string[] = [];
  const options:RequestInit[] = [];
  const fetchImpl = async (target:string, opts:RequestInit) => {
    calls.push(target);
    options.push(opts);
    const anchor = '<a data-company="'+item.company+'" href="'+url+'?utm_source=uxjobs&amp;utm_medium=job_board">Apply on partner →</a>';
    return new Response(target === item.url ? '<h1>'+item.title+'</h1>'+anchor+anchor : html, {headers:{'content-type':'text/html'}});
  };
  assert.deepEqual(await employerEvidence(item,fetchImpl),expected);
  const [published] = await resolveBoardDestinations([item],{fetchImpl});
  assert.deepEqual(published,expected.restriction ? {...item,remoteScope:'country',remoteEvidence:expected.restriction} :
    expected.applyUrl ? {...item,applyUrl:expected.applyUrl} : item);
  assert.deepEqual(calls,[item.url,url,item.url,url]);
  for (const opts of options) {
    assert.equal(opts.redirect,'error');
    assert.equal(opts.credentials,'omit');
    assert.equal(opts.referrerPolicy,'no-referrer');
    assert.deepEqual(opts.headers,{Accept:'text/html'});
  }
};
for (const [code,name] of [['ID','Indonesia'],['AR','Argentina']]) {
  await readPosting(jazz,jazzUrl,jazzPage(country(code)),{restriction:'The employer limits applicant locations to '+name+'.'});
}
await readPosting(jazz,jazzUrl,jazzPage([country('ID'),country('IT')]),{applyUrl:jazzUrl,description:copy});
await readPosting({...dou,description:''},douUrl,douPage,{applyUrl:douUrl,description:copy});
await readPosting(dou,douUrl,douPage.replace('Sketch Fern','Another employer'),{});
await readPosting(dou,douUrl,douPage.replace('701023','701024'),{});
await readPosting(jazz,jazzUrl,jazzPage([country('AR'),country('Unknown')]),{});
for (const patch of [
  {title:'Graphic Artist'}, {hiringOrganization:{name:'Maple'}}, {validThrough:'2000-01-01'},
  {url:jazzUrl.replace('A1b2c3D4','B1b2c3D4')}, {jobLocationType:'ONSITE'}
]) await readPosting(jazz,jazzUrl,jazzPage(country('ID'),patch),{});
let unsafeReads = 0;
for (const patch of [
  {status:'applied'}, {active:false}, {manualImportAt:'2026-01-01'}, {expiresAt:'2000-01-01'}, {externalId:'wrong:123'},
  {url:'https://jobs.uxjobs.io.evil.invalid/jobs/sketch-fern-zz99zz/'},
  {url:'https://jobs.uxjobs.io@localhost/jobs/sketch-fern-zz99zz/'}
]) assert.deepEqual(await employerEvidence({...jazz,...patch}, async () => { unsafeReads++; }),{});
assert.equal(unsafeReads,0);
const redirects:string[] = [];
assert.deepEqual(await employerEvidence(jazz,async (url:string) => {
  redirects.push(url);
  return Response.redirect('https://unrelated.example/test',302);
}),{});
assert.deepEqual(redirects,[jazz.url]);
const boardPage = '<h1>'+jazz.title+'</h1><a data-company="'+jazz.company+'" href="'+jazzUrl+'">Apply</a>';
const pageReads:string[] = [];
const retry = async (target:string) => {
  pageReads.push(target);
  return target === jazz.url ? new Response(boardPage,{headers:{'content-type':'text/html'}}) :
    new Response(null,{status:429});
};
assert.deepEqual(await employerEvidence({...jazz,applyUrl:jazzUrl},retry),{});
assert.deepEqual(await employerEvidence({...jazz,applyUrl:'https://unrelated.example/test'},retry),{});
assert.deepEqual(pageReads,[jazz.url,jazzUrl,jazz.url]);
console.log('Employer evidence passed for queued and newly scanned listings, country limits and private employer copy.');

// Tenant and requisition come from the partner export. The live posting must
// independently agree with both and the board's Apply action.
for (const provider of ['ashby','lever','leverEU']) {
  const ashby=provider==='ashby';
  const id='aa6e5359-ea47-4a2d-b07d-79edf1a413e1';
  const opening={...jazz,id:'UXJobs:inkverb:'+id,externalId:'inkverb:'+id};
  const region=provider==='leverEU'?'eu.':'';
  const base='https://jobs.'+(ashby?'ashbyhq.com':region+'lever.co')+'/inkverb/'+id;
  const applyUrl=base+(ashby?'/application':'/apply');
  const endpoint=ashby?'https://api.ashbyhq.com/posting-api/job-board/inkverb':
    'https://api.'+region+'lever.co/v0/postings/inkverb/'+id+'?mode=json';
  const record={id,applyUrl,workplaceType:'Remote',descriptionPlain:copy,
    ...(ashby?{jobUrl:base,title:jazz.title,isRemote:true,isListed:true,publishedAt:'2026-01-01',location:'EMEA'}:
      {hostedUrl:base,text:jazz.title,categories:{location:'Worldwide'}})};
  const read = async (patch:object={},duplicate=false) => {
    const calls:string[]=[];
    const result=await employerEvidence(opening,async (url:string,opts:RequestInit)=>{
      calls.push(url);
      assert.equal(opts.credentials,'omit');
      assert.equal(opts.redirect,'error');
      if (url===opening.url) return new Response(boardPage.replace(jazzUrl,applyUrl),{headers:{'content-type':'text/html'}});
      const data={...record,...patch};
      return Response.json(ashby ? {jobs:duplicate?[data,data]:[data]} : data);
    });
    assert.deepEqual(calls,[opening.url,endpoint]);
    return result;
  };
  assert.deepEqual(await read(),{applyUrl,description:copy});
  for (const change of [{id:'other'},{companyName:'Someone else'},{title:'Other',text:'Other'},
    {applyUrl:'https://unrelated.example/apply'},{workplaceType:'Hybrid'},{isRemote:false},
    {location:'Canada',categories:{location:'Canada'}},{isListed:false},{closed:true},{application_deadline:'2020-01-01'}])
    assert.deepEqual(await read(change),{});
  if (ashby) assert.deepEqual(await read({},true),{});
}

// Exercise the browser-free worker with actual filtering and compact synced
// records. No Firebase, queue, browser or external service is contacted.
const { recoverBoards } = await import('../cloud/boardRecovery.mjs');
const { filterKey } = await import('../src/lib/mailEligibility');
const { vacancyKey, destinationProblem } = await import('../src/lib/vacancy');
for (const applyUrl of [
  job.url, 'https://himalayas.app/companies/studio/jobs/role',
  'https://jobs.uxjobs.io/jobs/example-zz99zz/', 'https://weworkremotely.com/remote-jobs/designer',
  'https://www.linkedin.com/jobs/view/123456789','https://it.linkedin.com/jobs/view/123456789',
  'https://lnkd.in/abc','https://access.mercor.com/', 'https://auth.example.org/sign-in',
  'https://auth.example.org/callback?authorization_session_id=example'
]) assert.match(destinationProblem({...job,applyUrl} as any) ?? '', /^Verify and save the exact employer link/);
assert.equal(destinationProblem({...job,applyUrl:employerUrl} as any),undefined);
const now = Date.now();
const first = new Date(now - 60000).toISOString();
const updated = new Date(now).toISOString();
const profile = {
  name:'Fixture Owner',email:'private@example.invalid',targetTitles:[dou.title],excludeKeywords:[],remoteOnly:true,
  headline:'Designer',summary:'I design illustrations.',skills:['Design'],tools:['Figma'],languages:[],experiences:[]
};
const settings = {enabledSources:{'UX Jobs':true},minScore:0,searchTerms:[dou.title],includeUnknownRemote:true};
const policy = {uid:'owner-fixture',enabled:true,started:now-120000,
  filterKey:await filterKey({profile,settings} as Parameters<typeof filterKey>[0])};
const compact = (item:typeof jazz) => ({
  id:'scheduled:'+item.id.replace(/^scheduled:/,''), company:item.company,title:item.title, url:item.url,
  source:item.source, firstSeenAt:first, status:'new',remoteScope:'unknown',location:'Remote',notes:'private-owner-note'
});
const missing = compact(dou);
const limited = compact(jazz);
const douSource = {first,job:{...dou,location:'Remote',remoteScope:'unknown'}};
const jazzSource = {first,job:{...jazz,id:jazz.id.replace(/^scheduled:/,''),applyUrl:jazzUrl,location:'Remote',remoteScope:'unknown'}};
const blocked = {uid:policy.uid,started:policy.started,state:'blocked',reason:'Verify and save the exact employer link',
  jobId:missing.id,url:missing.url,title:missing.title,company:missing.company};
const records = [douSource,jazzSource];
const sourceSnapshot = structuredClone(records);
const pages = new Map([
  [dou.url,'<h1>'+dou.title+'</h1><a data-company="'+dou.company+'" href="'+douUrl+'">Apply</a>'],
  [jazz.url,boardPage],[douUrl,douPage],[jazzUrl,jazzPage(country('ID'))]
]);
type Compact = ReturnType<typeof compact> & Record<string,unknown>;
function recovery(jobs:Compact[],rows:object[]=[],overrides={},grant={}) {
  const snapshot = {state:{jobs,profile,settings,...overrides},rows,policy:{...policy,...grant}};
  const calls:string[] = [];
  let saves = 0;
  const db = {snapshot:async () => snapshot,saveJobs:async (prior:unknown, next:Compact[]) => {
    assert.equal(prior,snapshot);
    saves++;
    snapshot.state.jobs = next;
  }};
  const request = async (target:string, init:RequestInit) => {
    calls.push(target);
    assert.deepEqual(init.headers,{Accept:'text/html'});
    assert.equal(init.credentials,'omit');
    return new Response(pages.get(target),{status:pages.has(target)?200:404,headers:{'content-type':'text/html'}});
  };
  return {run:(feed:object[]=records)=>recoverBoards({db,records:feed,request,now}),
    calls,snapshot,get saves(){return saves;}};
}
const saved = recovery([missing,limited],[blocked]);
assert.deepEqual(await saved.run(),{changed:2,checked:2,next:0});
assert.deepEqual(saved.calls.sort(),[dou.url,douUrl,jazz.url,jazzUrl].sort());
assert.equal(saved.saves,1);
const [restored,dismissed] = saved.snapshot.state.jobs;
assert.deepEqual(restored,{...missing,applyUrl:douUrl,description:copy,capturedDescriptionAt:updated});
assert.equal(dismissed.status,'dismissed');
assert.equal(dismissed.remoteScope,'country');
assert.match(JSON.stringify(dismissed.timeline),/Indonesia/);
assert.deepEqual(records,sourceSnapshot);
assert.deepEqual(saved.snapshot.rows,[blocked]);
assert.deepEqual(await saved.run(),{changed:0,checked:0,next:0});
assert.equal(saved.calls.length,4);
assert.equal(saved.saves,1);

// The destination may be present in both synced copies even when the
// application is still blocked on a missing full description.
const linked = recovery([{...missing,applyUrl:douUrl}],[{...blocked,key:await vacancyKey(douUrl),
  url:douUrl,reason:'The posting needs a full description.'}]);
assert.deepEqual(await linked.run([{first,job:{...douSource.job,applyUrl:douUrl}}]),{changed:1,checked:1,next:0});
assert.deepEqual(linked.snapshot.state.jobs,[restored]);

// A restriction already published by the scan is sufficient on its own.
// An eligible new opening can be restored once even before a desktop sync.
const flagged = recovery([limited]);
const marker = {first,restricted:true,job:{id:jazzSource.job.id,url:jazz.url,title:jazz.title,
  company:jazz.company,active:false,remoteScope:'country'}};
assert.deepEqual(await flagged.run([marker]),{changed:1,checked:0,next:0});
assert.equal(flagged.snapshot.state.jobs[0].status,'dismissed');
assert.equal(flagged.calls.length,0);
const arriving = recovery([]);
assert.deepEqual(await arriving.run([douSource]),{changed:1,checked:1,next:0});
assert.deepEqual(await arriving.run([douSource]),{changed:0,checked:0,next:0});
assert.equal(arriving.snapshot.state.jobs.length,1);
assert.equal(arriving.snapshot.state.jobs[0].id,missing.id);
assert.equal(arriving.snapshot.state.jobs[0].description,copy);
assert.equal(arriving.saves,1);

for (const held of [
  recovery([missing],[],{},{enabled:false}),
  recovery([missing],[],{},{filterKey:'stale'}),
  recovery([missing],[],{},{started:now}),
  recovery([missing],[],{deletedJobIds:[missing.id]}),
  recovery([missing],[],{applicationDrafts:{['application:'+missing.id]:{}}}),
  recovery([missing],[],{applicationBatches:{batch:{manifest:{items:[{jobId:missing.id,eligible:true}]}}}}),
  ...[{status:'applied'}, {applicationUrl:douUrl}, {manualImportAt:first}, {description:'My saved description'},
    {capturedDescriptionAt:first}, {company:'Different company'}, {title:'Different role'}]
    .map(patch=>recovery([{...missing,...patch}])),
  ...[{uid:'another-owner'}, {state:'confirmed'}, {state:'preparing'}, {started:now},
    {questions:['Unanswered']}, {answers:{one:'Private answer'}}, {reason:'Other blocker'}]
    .map(patch=>recovery([missing],[{...blocked,...patch}]))
]) {
  const before = structuredClone(held.snapshot);
  assert.deepEqual(await held.run([douSource]),{changed:0,checked:0,next:0});
  assert.equal(held.calls.length,0);
  assert.equal(held.saves,0);
  assert.deepEqual(held.snapshot,before);
}
const other = 'https://jobs.dou.ua/companies/sketch-fern/vacancies/701024/';
for (const held of [
  recovery([{...missing,applyUrl:other}]),
  recovery([missing],[{...blocked,key:await vacancyKey(douUrl),url:other,jobId:'another-job'}]),
  recovery([missing,{...missing,id:'previous',url:other,applicationUrl:douUrl,status:'applied'}])
]) {
  const before = structuredClone(held.snapshot);
  assert.equal((await held.run([douSource])).changed,0);
  assert.equal(held.saves,0);
  assert.deepEqual(held.snapshot,before);
}
console.log('Cloud board recovery passed for private copy, exact exclusions, replay, owner changes, duplicate and queue guards.');

// A full rotation of unknown-country previews must not starve a confirmed
// eligible role of a lookup, even when it sorts last in the combined queue.
{
  const previews=Array.from({length:36},(_,i)=>({...jazz,id:'UXJobs:inkverb:C'+i+'abcde',
    url:'https://jobs.uxjobs.io/jobs/illustration-designer-inkverb-r' + String(i).padStart(2,'0') + 'xyz/'}));
  const checked=new Set<string>();
  for (const hour of [0,1]) {
    const calls:string[]=[];
    const shortlist=await resolveBoardDestinations([...previews,jazz],{now:hour*3600000,priority:new Set([jazz]),
      fetchImpl:async (url:string) => {
        calls.push(url);
        if (url===jazz.url) return new Response('<h1>'+jazz.title+'</h1><a data-company="Inkverb" href="'+jazzUrl+'">Apply now</a>',{headers:{'content-type':'text/html'}});
        if (url===jazzUrl) return new Response(jazzPage([country('Italy')]),{headers:{'content-type':'text/html'}});
        if (url.startsWith('https://jobs.uxjobs.io/jobs/')) checked.add(url);
        return new Response('',{status:404});
      }});
    assert.equal(shortlist.at(-1)?.applyUrl,jazzUrl);
    assert.ok(calls.filter(u=>u.startsWith('https://jobs.uxjobs.io/jobs/')).length<=32);
  }
  assert.equal(checked.size,previews.length,'keep rotating all uncertain listings');
}

// Two-hop postings share one capped request budget. A full allocation of
// sixteen per group must not restart at the same item every hour.
{
  const mixed=Array.from({length:32},(_,i)=>{
    const code=String(i).padStart(6,'0');
    return {...jazz,id:'UXJobs:inkverb:C'+code,url:'https://jobs.uxjobs.io/jobs/illustration-designer-inkverb-'+code+'/'};
  });
  const seen=new Set<string>();
  for (let hour=0;hour<16;hour++) {
    const checked=new Set<string>();
    const allowed=new Map(mixed.map((job,i)=>[job.url,i]));
    const targets=mixed.map((job,i)=>jazzUrl.replace('A1b2c3D4','C'+String(i).padStart(6,'0')));
    const lookedUp=new Set<string>();
    await resolveBoardDestinations(mixed,{now:hour*3600000,priority:new Set(mixed.slice(0,16)),
      fetchImpl:async(url:string)=>{
        const i=allowed.get(url);
        if (i===undefined && !targets.includes(url)) return new Response('',{status:404});
        lookedUp.add(url);
        if (i===undefined) return new Response('unavailable',{status:404});
        checked.add(url);seen.add(url);
        return new Response('<h1>'+jazz.title+'</h1><a data-company="Inkverb" href="'+targets[i]+'">Apply now</a>',{headers:{'content-type':'text/html'}});
      }});
    assert.ok(lookedUp.size<=40);
    assert.ok([...checked].some(url=>allowed.get(url)!<16));
    assert.ok([...checked].some(url=>allowed.get(url)!>=16));
  }
  assert.equal(seen.size,mixed.length,'Two-hop lookups must not repeatedly exclude the same listings');
}
