// node --import tsx scripts/test-ux-teamtailor.mjs
import assert from 'node:assert/strict';
import { employerEvidence, resolveBoardDestinations } from './board-destinations.mjs';
import { scheduledEmployerUrl } from '../src/lib/verifiedEmployerLinks.ts';
import { applicationPortalKey } from '../src/lib/posting.ts';

const guid = 'a82b8470-0ca1-401a-a8e3-d357625bcb71';
const externalId = 'careers.belkadigital.com:'+guid;
const job = {
  id:'UXJobs:'+externalId, externalId, source:'UX Jobs', title:'UX/UI Designer', company:'Belka',
  url:'https://jobs.uxjobs.io/jobs/ux-ui-designer-belka-zzzzzz/', postedAt:'2026-12-28T08:30:47.000Z',
  location:'Trento, IT · Italy', remoteScope:'region', remoteEvidence:'Remote in Italy',
  description:'Metadata-only listing. Read the original posting.'
};
const root = 'https://careers.belkadigital.com';
const rss = root+'/jobs.rss';
const vacancy = root+'/jobs/1234567-ux-ui-designer';
const form = vacancy+'/applications/new';
const description = 'Join a distributed team of designers, engineers and product managers. Design new tools and test them with customers. This role is remote in Italy.';
const posting = {
  '@type':'JobPosting', title:job.title, datePosted:'2026-12-28T09:30:47+01:00',
  hiringOrganization:{name:job.company}, identifier:{name:job.company,value:externalId},
  jobLocationType:'TELECOMMUTE', applicantLocationRequirements:{'@type':'Country',name:'IT'},
  validThrough:'2099-01-01', url:job.url
};
const ld = data => '<script type="application/ld+json">'+JSON.stringify(data)+'</script>';
const link = '<a class="apply" data-company="Belka" data-source="teamtailor" href="'+vacancy+'">Apply on Teamtailor →</a>';
const item = '<item><title>UX/UI Designer</title><link>'+vacancy+'</link><guid>'+guid+'</guid>'+
  '<pubDate>Mon, 28 Dec 2026 09:30:47 +0100</pubDate><remoteStatus>fully</remoteStatus></item>';
const pages = {
  [job.url]:ld(posting)+'<h1>UX/UI Designer</h1>'+link+link,
  [rss]:'<rss><channel><title>Belka</title><link>'+root+'/jobs</link>'+item+'</channel></rss>',
  [vacancy]:ld({...posting,url:vacancy,description,directApply:true,identifier:{name:job.company,value:'1234567'},
    hiringOrganization:{name:job.company,sameAs:root},applicantLocationRequirements:{'@type':'Country',name:'Italy'}})+
    '<main data-careersite--jobs--form-overlay-job-id-value="1234567" data-careersite--jobs--form-overlay-job-application-url-value="'+form+'">'+
    '<turbo-frame id="application_form" src="'+form+'"></turbo-frame></main>',
  [form]:'<meta property="og:url" content="'+form+'"><form id="job-application-form" action="'+root+'/applications" method="post" data-turbo-frame="application_form">'+
    '<input type="hidden" name="candidate[job_applications_attributes][0][job_id]" value="1234567"><input name="candidate[email]"></form>'
};

let escaped = 0;
const original = globalThis.fetch;
globalThis.fetch = async () => { escaped++; throw Error('Unexpected network request'); };
process.on('exit',()=>{ globalThis.fetch = original; assert.equal(escaped,0); });
async function check(patch={},overrides={},expected=false) {
  const record = {...job,...patch};
  const calls = [];
  const request = async (url,opts)=>{
    calls.push({url,opts});
    const body = overrides[url] ?? pages[url];
    if (typeof body === 'function') return body();
    return new Response(body,{headers:{'Content-Type':url===rss?'application/rss+xml; charset=utf-8':'text/html'}});
  };
  const result = await employerEvidence(record,request);
  assert.deepEqual(result, expected ? {applyUrl:form,description} : {});
  const checkRequests = () => {
    assert.deepEqual(calls.map(c=>c.url),Object.keys(pages).slice(0,expected?4:calls.length));
    for (const {opts} of calls) {
      assert.equal(opts.method ?? 'GET','GET');
      assert.equal(opts.body,undefined);
      assert.equal(opts.credentials,'omit');
      assert.equal(opts.referrerPolicy,'no-referrer');
      assert.equal(opts.redirect,'error');
    }
  };
  checkRequests();
  if (!Object.keys(patch).length) {
    calls.length=0;
    const result = await resolveBoardDestinations([record],{fetchImpl:request});
    assert.deepEqual(result,expected ? [{...job,applyUrl:form}] : [job]);
    checkRequests();
  }
}

await check({},{},true);
await check({id:'scheduled:'+job.id,applyUrl:form},{},true);
assert.equal(scheduledEmployerUrl({...job,applyUrl:form}),form);
assert.equal(applicationPortalKey(form),applicationPortalKey(vacancy));
for (const patch of [
  {id:job.id.replace('belka','other')},{externalId:externalId.replace('belka','other')},
  {url:job.url.replace('uxjobs.io','uxjobs.io.example.org')},{company:'Belka Ltd'},{title:'UX Designer'},
  {source:'Himalayas'},{active:false},{applyUrl:form.replace('1234567','9876543')},{status:'applied'}
]) await check(patch);
for (const target of [vacancy+'?redirect=https://localhost', vacancy.replace(root,'https://127.0.0.1'),
  vacancy.replace(root,root+'.invalid'),vacancy.replace('ux-ui','junior-ux-ui'),vacancy.replace('1234567','9876543')]) {
  await check({},{[job.url]:pages[job.url].replace(vacancy,target)});
}
for (const [url,from,to] of [
  [job.url,guid,'another-guid'],[job.url,job.url,job.url+'other'],[job.url,'2099','2000'],
  [job.url,'data-source="teamtailor"','data-source="other"'],[job.url,link+link,''],
  [rss,guid,'another-guid'],[rss,item,item+item],[rss,vacancy,form],[rss,'fully','hybrid'],
  [vacancy,'1234567','9876543'],[vacancy,'Italy"','France"'],[vacancy,'2099','2000'],
  [vacancy,'TELECOMMUTE','ON_SITE'],[vacancy,'sameAs":"'+root,'sameAs":"'+root+'.invalid'],
  [vacancy,'src="'+form,'src="'+form+'?other=job'],[vacancy,'2026-12-28','2026-12-27'],
  [form,'value="1234567"','value="9876543"'],[form,'method="post"','method="get"'],
  [form,'action="'+root,'action="https://localhost'],[form,form,vacancy],
  [form,'candidate[email]','other'],[form,'</form>','<button formaction="https://example.com"></button></form>']
]) {
  const modified = pages[url].replace(from,to);
  assert.notEqual(modified,pages[url]);
  await check({},{[url]:modified});
}
for (const url of Object.keys(pages)) {
  await check({},{[url]:()=>Response.redirect('https://localhost')});
  await check({},{[url]:()=>new Response(null,{status:429})});
  await check({},{[url]:()=>Response.json(pages[url])});
}
console.log('UX Jobs and Teamtailor role, RSS identity, location and application form checks passed offline.');
