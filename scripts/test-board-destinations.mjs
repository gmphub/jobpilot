import assert from 'node:assert/strict';
import { dedupe, inspectBoardPage, inspectPublicListing, linkedInFeedJobs, reconcileScan, resolveBoardDestinations, scheduledEmployerUrl } from '../public/automation/scan.mjs';
import { toFeedJob } from '../public/automation/linkedin-alerts.mjs';

// Synthetic records only. Even a regression that omits fetchImpl cannot call live services.
const realFetch = globalThis.fetch;
let escaped = 0;
globalThis.fetch = async () => { escaped++; throw Error('Unexpected network request'); };
process.on('exit', () => {
  globalThis.fetch = realFetch;
  assert.equal(escaped, 0);
});

const marker = 'private-fixture-marker';
const html = body => new Response(body, { headers:{'Content-Type':'text/html; charset=UTF-8'} });
const run = async (jobs, pages = {}, options = {}) => {
  const calls = [];
  let active = 0, peak = 0;
  const fetchImpl = async (url, opts) => {
    calls.push({url, opts});
    peak = Math.max(peak, ++active);
    try {
      await Promise.resolve();
      const page = pages[url];
      if (typeof page === 'function') return await page(url, opts);
      if (typeof page === 'string') return html(page);
      return page ? Response.json(page) : new Response(null, {status:404});
    } finally { active--; }
  };
  const original = structuredClone(jobs);
  const output = await resolveBoardDestinations(jobs, { ...options, fetchImpl });
  assert.deepEqual(jobs, original, 'The resolver must not mutate the source records');
  assert.equal(output.length, jobs.length);
  assert.ok(calls.length <= 72 && peak <= 4, 'Public listing and catalogue requests are bounded');
  const urls = calls.map(c => c.url);
  assert.equal(new Set(urls).size, urls.length, 'Duplicate reads must be coalesced');
  // Run assertions after the reads, because enrichment catches provider failures.
  for (const {url,opts} of calls) {
    const target = new URL(url);
    assert.doesNotMatch(target.hostname,/(^|\.)(linkedin\.com|lnkd\.in)$/,'No LinkedIn page requests');
    assert.equal(target.protocol,'https:');
    assert.equal(target.username + target.password + target.port + target.hash, '');
    assert.equal(opts.method ?? 'GET', 'GET');
    assert.equal(opts.body, undefined);
    assert.equal(opts.redirect,'error');
    assert.equal(opts.credentials,'omit');
    assert.ok(opts.signal instanceof AbortSignal);
    assert.ok(!JSON.stringify([url,opts]).includes(marker));
    for (const key of new Headers(opts.headers).keys()) assert.equal(key,'accept');
    if (!Object.hasOwn(pages,url)) {
      // Only fixed catalogue endpoints may be tried after a failed public read.
      assert.match(url, /^https:\/\/(?:[a-z0-9-]+\.teamtailor\.com\/jobs|api\.ashbyhq\.com\/posting-api\/job-board\/[\w-]+|api\.(?:eu\.)?lever\.co\/v0\/postings\/[\w-]+\?mode=json|boards-api\.greenhouse\.io\/v1\/boards\/[\w-]+\/jobs\?content=true)$/);
    } else {
      assert.equal(opts.referrerPolicy,'no-referrer');
    }
  }
  for (const [i, job] of output.entries()) {
    if (!job?.applyUrl || original[i].applyUrl) continue;
    const details = job.source === 'LinkedIn alert' ? {description:job.description} : {};
    assert.deepEqual(job,{...original[i],...details,applyUrl:job.applyUrl});
    assert.equal(scheduledEmployerUrl(job),job.applyUrl,'A resolved link must survive feed validation');
  }
  return {output,urls};
};

const base = {
  source:'UX Jobs', sourceUrl:'https://jobs.uxjobs.io/remote/', title:'Illustration Designer',
  remoteScope:'region', remoteEvidence:'Remote in Italy', score:75, description:marker
};
const ux = (company, externalId, slug) => ({
  ...base, company, externalId, id:'UXJobs:'+externalId, url:'https://jobs.uxjobs.io/jobs/'+slug+'-zz99zz/'
});
const dou = ux('Sketch Fern','dou:701023','sketch-fern');
const douLink = 'https://jobs.dou.ua/companies/sketch-fern/vacancies/701023/';
const bamboo = ux('Inkverb','inkverb:912','inkverb');
const bambooLink = 'https://inkverb.bamboohr.com/careers/912';
const anchor = (job,href,label = 'Apply now',attrs = '') =>
  '<a href="'+href+'" data-company="'+job.company+'" '+attrs+'>'+label+'</a>';
const page = (job, content) => '<h1>'+job.title+'</h1>'+content;
const sticky = (job,href,provider) => page(job,
  anchor(job,href,'Read the full description') +
  anchor(job,href+'?utm_source=uxjobs&amp;utm_medium=job_board','Apply on '+provider+' →','class="apply"') +
  '<a class="apply-secondary" href="/?source=other">More jobs</a>' +
  anchor(job,href,'<span>Apply now</span>','class="apply apply-bar-btn"'));
const listings = {[dou.url]:sticky(dou,douLink,'DOU'),[bamboo.url]:sticky(bamboo,bambooLink,'BambooHR')};
for (const [job, target] of [[dou,douLink],[bamboo,bambooLink]]) {
  assert.equal(inspectBoardPage(job,listings[job.url]).url,target);
  assert.equal(scheduledEmployerUrl({...job,applyUrl:target}),target);
  assert.equal(scheduledEmployerUrl({...job,applyUrl:target+'?utm_source=referral'}),undefined);
}
const uxBatch = await run([dou,bamboo,{...dou,id:'scheduled:'+dou.id}],listings);
assert.deepEqual(uxBatch.output.map(j=>j.applyUrl),[douLink,bambooLink,douLink]);
assert.deepEqual(uxBatch.urls.sort(),[bamboo.url,dou.url].sort());

for (const href of [
  douLink.replace('701023','701024'),douLink.replace('sketch-fern','someone-else'),
  douLink.replace('dou.ua','dou.ua.invalid'),douLink.replace('https:','http:'),
  douLink+'?next=https://example.invalid/',douLink+'#other',douLink.replace('jobs.', 'guest@jobs.'),
  'https://example.invalid/?url='+douLink,'/signup','javascript:void(0)'
]) {
  assert.equal(inspectBoardPage(dou,page(dou,anchor(dou,href))).url,undefined);
  assert.equal(inspectBoardPage(dou,listings[dou.url]+anchor(dou,href)).conflict,true);
  assert.equal(scheduledEmployerUrl({...dou,applyUrl:href}),undefined);
}
for (const href of [bambooLink.replace('912','913'),bambooLink.replace('inkverb','inkverbx')]) {
  assert.equal(inspectBoardPage(bamboo,page(bamboo,anchor(bamboo,href))).url,undefined);
  assert.equal(scheduledEmployerUrl({...bamboo,applyUrl:href}),undefined);
}
for (const part of [
  anchor(dou,douLink,'About the employer'), anchor(bamboo,douLink),
  '<!--'+anchor(dou,douLink)+'-->', '<template>'+anchor(dou,douLink)+'</template>',
  '<script>'+anchor(dou,douLink)+'</script>', anchor(dou,douLink,'Apply','href="https://example.invalid/"')
]) assert.equal(inspectBoardPage(dou,page(dou,part)).url,undefined);
assert.equal(inspectBoardPage(dou,page({title:'Different role'},anchor(dou,douLink))).url,undefined);

const skipped = [
  {...dou,active:false},{...dou,status:'closed'},{...dou,status:'applied'},{...dou,expiresAt:'2000-01-01'},
  {...dou,applyUrl:douLink},{...dou,applicationUrl:douLink},{...bamboo,url:bambooLink},
  {...dou,source:'LinkedIn alert'},{...dou,id:'UXJobs:dou:701024'},{...dou,externalId:'dou:701024'},
  {...dou,url:dou.url+'?token='+marker},{...dou,url:'https://example.invalid/jobs/123'},
];
const skippedBatch = await run(skipped);
assert.deepEqual(skippedBatch.output,skipped);
assert.equal(skippedBatch.urls.length,0);
for (const job of skipped.slice(8)) assert.equal(scheduledEmployerUrl({...job,applyUrl:douLink}),undefined);

// A source may be gated while the same role has a public employer catalogue.
const copy = 'Create interactive diagnostics for bicycle repair apprentices using animated cutaways of different mechanical assemblies. ' +
  'Collaborate with workshop mentors to design practice sessions where trainees identify and correct the most frequent errors. ' +
  'Measure outcomes by comparing inspection results across independent repair teams.';
const boardUrl = 'https://himalayas.app/companies/brushyard/jobs/illustration-designer';
const him = {...base,company:'Brushyard',source:'Himalayas',sourceUrl:'https://himalayas.app',description:copy,
  id:'himalayas:'+boardUrl,url:boardUrl+'?utm_source=api'};
const catalogue = 'https://brushyard.recruitee.com/api/offers';
const careers = 'https://brushyard.recruitee.com/o/illustration-designer';
const offer = {
  title:him.title, company_name:him.company, id:900091, status:'published', close_at:null, remote:true, hybrid:false,
  on_site:false, slug:'illustration-designer', careers_url:careers, careers_apply_url:careers+'/c/new',
  description:'<p>'+copy.replace('sessions','<strong>sessions</strong>')+'</p>'
};
const offers = (...rows) => ({
  [boardUrl]:'<a href="/signup?next=ignored">Apply now</a>', [catalogue]:{offers:rows}
});
const viaApi = await run([him],offers(offer));
assert.deepEqual(viaApi.urls,[boardUrl,catalogue]);
assert.equal(viaApi.output[0].applyUrl,offer.careers_apply_url);
const alias = ux('Brushyard','brushyard:900091','brushyard');
assert.equal(inspectBoardPage(alias,sticky(alias,careers,'Recruitee')).url,offer.careers_apply_url);
for (const patch of [
  {company_name:'Brushyard East'}, {title:'Assistant Illustrator'}, {slug:'assistant-illustrator'},
  {status:'closed'}, {close_at:'2000-01-01'}, {description:'Same title, unrelated responsibilities.'},
  {description:copy.split(' ').slice(0,20).join(' ')}, {remote:false}, {hybrid:true}, {on_site:true},
  {careers_url:'https://example.invalid/'}, {careers_apply_url:careers+'/c/new?next=elsewhere'}
]) assert.deepEqual((await run([him],offers({...offer,...patch}))).output,[him]);
assert.deepEqual((await run([him],offers(offer,{...offer,id:900092}))).output,[him]);
assert.equal(scheduledEmployerUrl({...him,id:him.id+'-other',applyUrl:offer.careers_apply_url}),undefined);
for (const unavailable of [
  () => Response.redirect('https://example.invalid/',302),
  () => html(JSON.stringify({offers:[offer]})),
  () => new Response('{bad-json',{headers:{'Content-Type':'application/json'}}),
  () => { throw new DOMException('Timed out','TimeoutError'); }
]) {
  const unavailableApi = await run([him],{...offers(offer),[catalogue]:unavailable});
  assert.deepEqual(unavailableApi.output,[him]);
}
const mismatchedCompany = {...him,company:'Brushyard East'};
const mismatchedBoard = await run([mismatchedCompany],{[boardUrl]:'<h1>Sign in</h1>'});
assert.ok(!mismatchedBoard.urls.includes(catalogue));
assert.deepEqual(mismatchedBoard.output,[mismatchedCompany]);

// A public Teamtailor catalogue can independently confirm a gated board.
const site = 'https://brushyard.teamtailor.com';
const url = site + '/jobs/3456789-illustration-designer';
const form = url + '/applications/new';
const role = {'@type':'JobPosting',title:him.title,directApply:true,description:copy,
  hiringOrganization:{name:him.company,sameAs:site},identifier:{value:'3456789'},jobLocationType:'TELECOMMUTE'};
const actionLink = '<a href="'+url+'"><span></span>'+him.title+'</a>';
const detail = (patch={})=>'<script type="application/ld+json">'+JSON.stringify({...role,...patch})+'</script>'+
  '<main data-careersite--jobs--form-overlay-job-id-value="3456789" data-careersite--jobs--form-overlay-job-application-url-value="'+form+'">'+
  '<turbo-frame id="application_form" src="'+form+'"></turbo-frame></main>';
const sitePages = {[boardUrl]:'<h1>Sign in</h1>',[catalogue]:{offers:[]},[site+'/jobs']:actionLink,[url]:detail()};
const resolvedTeam = await run([him],sitePages);
assert.equal(resolvedTeam.output[0].applyUrl,form);
assert.deepEqual(resolvedTeam.urls,[boardUrl,catalogue,site+'/jobs',url]);
for (const patch of [
  {title:'Junior Illustrator'}, {identifier:{value:'9876543'}}, {directApply:false}, {description:'Other work'},
  {hiringOrganization:{name:'Someone Else',sameAs:site}}, {hiringOrganization:{name:him.company,sameAs:site+'.invalid'}},
  {validThrough:'2000-01-01'}, {jobLocationType:'ON_SITE'}, {description:copy+' Applicants must reside in the United States.'}
]) assert.deepEqual((await run([him],{...sitePages,[url]:detail(patch)})).output,[him]);
for (const content of [detail()+detail(), detail().replace('src="'+form,'src="'+url),
  detail().replace('value="3456789"','value="3456780"'),detail().replace(form,form+'?next=offsite')])
  assert.deepEqual((await run([him],{...sitePages,[url]:content})).output,[him]);
for (const link of [actionLink+actionLink.replace('3456789','9999999'), actionLink.replace(site,'https://example.invalid'),
  actionLink.replace('3456789','../elsewhere'), actionLink.replace(him.title,'Other opening')]) {
  const miss = await run([him],{...sitePages,[site+'/jobs']:link});
  assert.deepEqual(miss.output,[him]);
  assert(!miss.urls.includes(url));
}
for (const bad of [form+'?next=elsewhere',form.replace('brushyard','brushyards'),url,
  form.replace('illustration-designer','product-designer'),form.replace('.teamtailor.com','.teamtailor.com.invalid')])
  assert.equal(scheduledEmployerUrl({...him,applyUrl:bad}),undefined);

// Generic JobPosting data must identify one role, employer and application action.
const generic = {...base,source:'Jobicy',sourceUrl:'https://jobicy.com',company:'Maple Dots',
  id:'jobicy:5012',url:'https://jobicy.com/jobs/5012-illustration-designer'};
const green = 'https://job-boards.greenhouse.io/mapledots/jobs/890101';
// Metadata-only UX Jobs must point to a matching public Greenhouse job.
// The scanner publishes the validated form URL, never the description.
const gh = {...ux('Maple Dots','mapledots:890101','maple-dots'),description:'Metadata-only listing. Read the original posting.'};
const ghApi = 'https://boards-api.greenhouse.io/v1/boards/mapledots/jobs/890101';
const ghData = {id:890101,title:gh.title,company_name:gh.company,absolute_url:green,location:{name:'Remote - Europe'},
  content:'&lt;p&gt;'+copy+'&lt;/p&gt;', application_deadline:'2099-01-01T10:00:00Z'};
const checkGreen = data => run([gh],{[gh.url]:sticky(gh,green,'Greenhouse'),[ghApi]:data});
const ghVerified = await checkGreen(ghData);
assert.deepEqual(ghVerified.urls,[gh.url,ghApi]);
assert.deepEqual(ghVerified.output,[{...gh,applyUrl:green}]);
assert.equal((await checkGreen({...ghData,location:{name:'Italy (Remote)'},application_deadline:null})).output[0].applyUrl,green);
for (const patch of [
  {id:890102},{title:'Product Designer'},{company_name:'Maple'},{absolute_url:green+'1'},
  {absolute_url:'https://example.invalid/'+green},{active:false},{application_deadline:'2020-01-01'},
  {application_deadline:'invalid'},{location:{name:'Remote'}},{location:{name:'Remote - United States'}},
  {location:{name:'Hybrid - Italy'}},{location:{name:'Italy'}},{content:'too short'},{content:'<script>'+copy+'</script>'},
  {content:'&lt;script&gt;'+copy+'&lt;/script&gt;'},{isRemote:false},
  {content:copy+' Applicants must reside in Canada.'}
]) assert.deepEqual((await checkGreen({...ghData,...patch})).output,[gh]);
assert.equal((await checkGreen({...ghData,content:copy+' Applicants must reside in the United States.'})).output[0].remoteScope,'country');
for (const bad of [()=>Response.redirect('https://example.invalid/'),()=>html(JSON.stringify(ghData)),
  ()=>new Response(null,{status:429}),()=>Response.json({...ghData,content:'x'.repeat(1_500_001)})])
  assert.deepEqual((await checkGreen(bad)).output,[gh]);
for (const patch of [{externalId:'other:890101'},{id:'UXJobs:unrelated:890101',externalId:'unrelated:890101'}]) {
  const changed = {...gh,...patch};
  const batch = await run([changed],{[gh.url]:sticky(gh,green,'Greenhouse')});
  assert.deepEqual(batch.urls,patch.id ? [gh.url] : []);
  assert.deepEqual(batch.output,[changed]);
}
const action = {'@type':'ApplyAction',target:{'@type':'EntryPoint',urlTemplate:green}};
const structured = patch => ({
  '@type':'JobPosting',title:generic.title,hiringOrganization:{name:generic.company},...patch
});
const graph = (...entries) => '<script type="application/ld+json">'+
  JSON.stringify({'@context':'https://schema.org','@graph':entries})+'</script>';
const ld = graph({'@type':'WebPage'},structured({potentialAction:action}));
assert.equal(inspectBoardPage(generic,ld).url,green);
assert.equal((await run([generic],{[generic.url]:ld})).output[0].applyUrl,green);
// ApplyAction.target may list more than one EntryPoint. Resolve the whole
// set only when all application targets identify one employer requisition.
const entry = url => ({'@type':'EntryPoint',url});
const targets = target => graph(structured({potentialAction:[
  {'@type':'ShareAction',target:'https://example.invalid/share'},
  {'@type':'ApplyAction',target}
]}));
const several = targets([green,entry(green),{...action.target,urlTemplate:green+'?utm_source=board'}]);
assert.equal(inspectBoardPage(generic,several).url,green);
assert.deepEqual((await run([generic],{[generic.url]:several})).urls,[generic.url]);
assert.equal((await run([generic],{[generic.url]:several})).output[0].applyUrl,green);
assert.equal(inspectBoardPage(generic,targets(entry({'@id':green}))).url,green);
assert.equal(inspectBoardPage(generic,graph(structured({
  '@type':['Thing','https://schema.org/JobPosting'],
  potentialAction:{'@type':['Action','ApplyAction'],target:{'@type':'https://schema.org/EntryPoint',url:green}}
}))).url,green);
for (const bad of [
  null, {}, {'@type':'WebPage',urlTemplate:green}, {'@type':'EntryPoint','@id':'#unresolved'},
  entry(green+'1'), entry(green.replace('mapledots','unrelated')), entry(green+'?target=other'),
  entry({'@id':green,url:green+'1'}), {...entry(green),urlTemplate:green+'1'},
  {...entry(green),httpMethod:'POST'}, {...entry(green),urlTemplate:green+'{?token}'}
]) assert.equal(inspectBoardPage(generic,targets([entry(green),bad])).conflict,true);
for (const bad of [
  {target:[]}, {target:[entry(green)],endTime:'2001-01-01'}, {target:[entry(green)],actionStatus:'CompletedActionStatus'},
  {'@type':['ApplyAction','ShareAction'],target:green}
]) assert.equal(inspectBoardPage(generic,graph(structured({potentialAction:[action,{...action,...bad}]}))).conflict,true);
for (const bad of [{validThrough:'2000-01-01'}, {title:'Graphic Artist'}, {hiringOrganization:{name:'Maple'}}])
  assert.equal(inspectBoardPage(generic,graph(structured({...bad,potentialAction:{...action,target:[entry(green)]}}))).conflict,true);
assert.equal(inspectBoardPage(generic,graph(structured({applicationUrl:green}))).url,green);
for (const patch of [
  {title:'Graphic Artist'}, {hiringOrganization:{name:'Maple'}}, {validThrough:'2000-01-01'},
  {applicationUrl:'https://example.invalid/'}, {applicationUrl:green+'?target=other'}
]) assert.equal(inspectBoardPage(generic,graph(structured({applicationUrl:green,...patch}))).url,undefined);
assert.equal(inspectBoardPage(generic,ld+page(generic,anchor(generic,green+'1'))).conflict,true);
assert.equal(inspectBoardPage(generic,ld+graph(structured({applicationUrl:green+'1'}))).conflict,true);
assert.equal(inspectBoardPage(generic,graph(structured({applicationUrl:green+'1',potentialAction:action}))).conflict,true);
assert.equal(inspectBoardPage(generic,graph(structured({potentialAction:{...action,'@type':'ShareAction'}}))).url,undefined);
assert.equal(scheduledEmployerUrl({...generic,id:'jobicy:5013',applyUrl:green}),undefined);
assert.deepEqual((await run([generic],{[generic.url]:ld+page(generic,anchor(generic,green+'1'))})).output,[generic]);

// Never interpret failed reads, a stale feed fragment or redirect bodies as current page evidence.
const stale = {...generic,description:ld};
const unknownBoard = {...stale,source:'Unaffiliated board',sourceUrl:'https://example.invalid/',
  id:'partner:123',url:'https://example.invalid/jobs/123'};
assert.deepEqual((await run([unknownBoard])).output,[unknownBoard]);
const alteredResponse = attributes => {
  const response = html(ld);
  for (const [k,v] of Object.entries(attributes)) Object.defineProperty(response,k,{value:v});
  return response;
};
for (const invalid of [
  () => { throw new DOMException('Timed out','TimeoutError'); },
  () => Response.redirect('https://example.invalid/',302),
  () => alteredResponse({redirected:true}),
  () => alteredResponse({url:'https://example.invalid/'}),
  () => new Response(ld,{status:429,headers:{'Content-Type':'text/html'}}),
  () => new Response(ld,{headers:{'Content-Type':'text/plain'}}),
  () => html(ld+' '.repeat(1_500_001))
]) {
  const failed = await run([stale],{[stale.url]:invalid},{timeoutMs:10});
  assert.deepEqual(failed.output,[stale]);
  assert.equal(failed.urls[0],stale.url);
}

// Rotate through a larger batch without following any supplied application link.
const backlog = Array.from({length:48},(_,i)=>ux('Inkverb','inkverb:'+(100+i),'sample-'+i));
const responses = Object.fromEntries(backlog.map((job,i)=>[
  job.url,sticky(job,'https://inkverb.bamboohr.com/careers/'+(100+i),'BambooHR')
]));
const first = await run(backlog,responses,{now:0});
const second = await run(backlog,responses,{now:3_600_000});
for (const batch of [first,second]) {
  assert.equal(batch.urls.length,32);
  assert.equal(batch.output.filter(j=>j.applyUrl).length,32);
}
assert.equal(new Set([...first.urls,...second.urls]).size,backlog.length);
console.log('Verified public board routing, catalogue evidence, conflicts, source identity, anonymous reads and request caps.');

// The scanner never opens a LinkedIn posting, even for an ungated link.
const alerts = Array.from({length:8},(_,i) => ({
  ...generic, id:'linkedin:42770000'+i, url:'https://www.linkedin.com/jobs/view/42770000'+i,
  source:'LinkedIn alert', company:'Maple Dots', sourceUrl:'https://www.linkedin.com/'
}));
const alert = alerts[0];
const linked = '<title>'+alert.title+' at '+alert.company+' | Jobs</title><h1>'+alert.title+'</h1>';
const offsite = id => linked+'<a href="https://www.linkedin.com/jobs/view/externalApply/'+id+
  '?url='+encodeURIComponent(green)+'">Apply on company website</a>';
assert.deepEqual(await run(alerts,{[alert.url]:offsite('427700000')}),{output:alerts,urls:[]});
// Parser-only tests for already supplied, offline HTML.
const readAlert = html => inspectPublicListing(alert,html);
assert.equal(readAlert(offsite('427700000')).url,green);
assert.equal(readAlert(offsite('427700001')).url,undefined);
assert.equal(readAlert(linked+'<button>Sign in to apply</button>').url,undefined);
for (const statement of [
  'This position is remote and may be located anywhere in the United States.',
  'The candidate must have permanent authorization to work in the U.S.',
  'Applicants must reside in the United States and be authorized to work in the U.S.',
  'U.S. Person Required: Yes'
]) {
  const restricted = readAlert(offsite('427700000')+'<div class="show-more-less-html__markup">'+statement+'</div>');
  assert.deepEqual(restricted,{restricted:true});
}
const ordinary = readAlert(linked+'<div class="show-more-less-html__markup">Our team has colleagues in the United States.</div>');
assert.ok(!ordinary.url && !ordinary.restricted);

const now = Date.parse('2026-12-29T18:00:00Z');
const current = {...him, postedAt:'2026-12-24T11:00:00Z',location:'Italy'};
const easy = {...alert,company:him.company,location:'Italy (Remote)',postedAt:'2026-12-27T09:00:00Z',
  tags:['LinkedIn job alert','LinkedIn Easy Apply'],description:'LinkedIn job alert match: '+him.title+' at '+him.company};
const local = {...offer,country:'Italy',country_code:'IT',requirements:'Professional illustration experience.'};
const verified = await run([easy,current],offers(local),{now,existingJobs:[easy,current]});
assert.deepEqual(verified.urls,[boardUrl,catalogue]);
const upgraded = {...easy,applyUrl:local.careers_apply_url,description:copy+' '+local.requirements};
assert.deepEqual(verified.output[0],upgraded);
assert.deepEqual(dedupe(verified.output,now),[upgraded]);
const companion = verified.output[1];
assert.deepEqual(dedupe([companion,upgraded],now),[upgraded]);
for (const patch of [{title:'Illustration-Designer'}, {company:'Brush Yard'}, {description:easy.description.repeat(5)}, {description:'Preview'}])
  assert.deepEqual(dedupe([companion,{...upgraded,...patch}],now),[companion]);
for (const patch of [{remoteScope:'country'}, {expiresAt:'2026-12-30T12:00:00Z'}]) {
  const limited = {...companion,...patch};
  assert.deepEqual(dedupe([limited,upgraded],now),[limited]);
  assert.deepEqual(dedupe([upgraded,limited],now),[limited]);
}
assert.deepEqual(await run([easy],offers(local),{now}),{output:[easy],urls:[]});
for (const patch of [
  {state:'uncertain'}, {status:'applied'}, {applicationUrl:careers}, {appliedAt:easy.postedAt},
  {url:alerts[1].url}, {externalId:'427700009'}, {title:'Designer'}, {company:'Different company'},
  {location:'Germany (Remote)'}, {postedAt:'2026-12-30T00:00:00Z'}, {tags:[]}, {remoteScope:'country'}
]) {
  const changed = {...easy,...patch};
  assert.deepEqual((await run([changed,current],offers(local),{now})).output[0],changed);
}
for (const patch of [
  {postedAt:'2026-11-27T00:00:00Z'}, {status:'applied'}, {state:'uncertain'},
  {description:'A different job.'}, {remoteScope:'country'}, {expiresAt:'2026-12-18T00:00:00Z'}
]) assert.equal((await run([easy,{...current,...patch}],offers(local),{now})).output[0],easy);
for (const patch of [
  {country:'Spain'}, {country_code:'ES'}, {country:undefined}, {id:0}, {status:'closed'}, {close_at:''},
  {description:'<script>'+copy+'</script>'}, {requirements:{unknown:true}},
  {close_at:'2026-12-29T18:00:00Z'}, {requirements:'Applicants must reside in the United States.'},
  {requirements:'Open to EMEA except Italy.'}, {published_at:'2026-12-30T00:00:00Z'}
]) assert.equal((await run([easy,current],offers({...local,...patch}),{now})).output[0],easy);
for (const prior of [{...easy,state:'uncertain'},{...current,status:'applied'},
  {...easy,applyUrl:green}, {...easy,id:alerts[1].id,url:alerts[1].url}])
  assert.equal((await run([easy,current],offers(local),{now,existingJobs:[prior]})).output[0],easy);
assert.equal((await run([easy,current],offers(local,{...local,id:900092}),{now})).output[0],easy);

// Exercise the real alert importer, scoring, second-pass resolution and
// publication dedupe in their normal order. No LinkedIn origin is requested.
const alertRole = 'Instructional Designer';
const received = toFeedJob({id:'427700000',url:easy.url,title:alertRole,company:easy.company,
  location:easy.location,postedAt:easy.postedAt,applyLabel:'easy'});
const posted = {...current,title:alertRole};
const lookups = [];
const [pending] = await linkedInFeedJobs([received],[posted],40,async url => {
  lookups.push(new URL(url).hostname);
  return new Response(null,{status:404});
});
assert.ok(lookups.length);
for (const host of lookups) assert.doesNotMatch(host,/(^|\.)(linkedin\.com|lnkd\.in)$/);
const employer = {...local,title:alertRole,slug:'instructional-designer',
  careers_url:careers.replace('illustration-','instructional-'),
  careers_apply_url:local.careers_apply_url.replace('illustration-','instructional-')};
const scan = await reconcileScan([posted,pending],{now,minScore:40,
  resolve:async (jobs,options) => (await run(jobs,offers(employer),options)).output});
assert.equal(scan.scored.length,1);
assert.equal(scan.counts.exclusions['same employer requisition'],1);
assert.equal(scan.scored[0].applyUrl,employer.careers_apply_url);
for (const field of ['id','source','url','tags','postedAt']) assert.deepEqual(scan.scored[0][field],received[field]);
console.log('No LinkedIn reads, independently verified application routes, identity retention and deduplication passed.');

const throttled = await run(backlog,Object.fromEntries(backlog.map(job => [job.url,()=>new Response(null,{status:429})])));
assert.ok(throttled.urls.filter(url => new URL(url).hostname === 'jobs.uxjobs.io').length <= 3, 'a throttled origin stops after the in-flight requests');
assert.deepEqual(throttled.output,backlog);
