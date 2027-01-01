import {test} from 'node:test';
import assert from 'node:assert/strict';
import {employerOpenings} from './direct-employers.mjs';

const cycloid = 'https://cycloid.jobs.personio.com/job/900001';
const aikido = 'https://aikidosecurity.recruitee.com/o/product-designer-2';
const prism = 'https://prismstudio.bamboohr.com/careers/400';
const agency = 'https://j-recruit.careers-page.com/jobs/12345678-1000-4000-abcd-000000000001';
const axiom = 'https://www.careers-page.com/axiom-recruit/job/QX00000R';
const title = 'Product Designer';
const description = '<p>Remote (Europe) &amp; UK. Build software for an international audience with colleagues around the world.</p>';
const metadata = post => '<script type="application/ld+json">'+JSON.stringify({'@type':'JobPosting',title,...post})+'</script>';
const action = path => '<a href="'+path+'"><button>Apply now</button></a>';
const html = body => new Response(body,{headers:{'Content-Type':'text/html; charset=UTF-8'}});
const id = agency.split('/').pop();
const offer = {company_name:'Aikido Security',title,description,requirements:'Prototyping',
  status:'published',remote:true,on_site:false,hybrid:true,city:'Ghent',country:'Belgium',
  slug:'product-designer-2',careers_url:aikido,careers_apply_url:aikido+'/c/new'};
const xml = '<workzag-jobs><position><id>900001</id><office>Remote in Europe</office>'+
  '<additionalOffices><office>UK</office></additionalOffices><name>'+title+'</name>'+
  '<jobDescriptions><name>About us</name></jobDescriptions><jobDescriptionCombined><![CDATA['+
  description+']]></jobDescriptionCombined><applyUrl>'+cycloid+'</applyUrl></position></workzag-jobs>';
const xmlUrl = 'https://cycloid.jobs.personio.com/xml';
const offersUrl = 'https://aikidosecurity.recruitee.com/api/offers';
const listUrl = 'https://prismstudio.bamboohr.com/careers/list';
const detailUrl = prism+'/detail';
const agencyIndex = 'https://j-recruit.careers-page.com/';
const axiomIndex = 'https://www.careers-page.com/api/v1.0/c/axiom-recruit/jobs/?page_size=50&page=1&search=designer&ordering=-is_pinned_in_career_page,-last_published_at';
const listing = {jobOpeningName:title,jobOpeningStatus:'Open',jobOpeningShareUrl:prism,description};
const details = {jobOpening:listing,formFields:{email:{isRequired:true},resumeFileId:{isRequired:true}}};
const axiomPost = '<title>Product Designer - Axiom Recruit | Career Page</title><h1>Product Designer</h1>'+
  action('/axiom-recruit/job/QX00000R/apply');
const jPost = (overrides={}) => metadata({hiringOrganization:{name:'Agensi Pekerjaan J-Recruit Sdn Bhd',
  sameAs:'https://www.j-recruit.com/'},description,jobLocationType:'TELECOMMUTE',
  applicantLocationRequirements:{'@type':'Country',name:'Poland'},validThrough:'2099-12-01',...overrides})+
  action('../jobs/'+id+'/apply');

const fixtures = () => ({
  [xmlUrl]:new Response(xml,{headers:{'Content-Type':'text/xml'}}),
  [cycloid]:html(metadata({hiringOrganization:{name:'Cycloid'},identifier:{value:'900001-123'}})+action('/job/900001/apply')),
  [offersUrl]:Response.json({offers:[offer]}),
  [listUrl]:Response.json({result:[{id:'400',jobOpeningName:title}]}),
  [detailUrl]:Response.json({result:details}),
  [agencyIndex]:html('<a href="/jobs/'+id+'" data-job-title="'+title+'" data-job-id="'+id+'">View</a>'),
  [agency]:html(jPost()),
  [axiomIndex]:Response.json({results:[{hash:'QX00000R',position_name:title,description,location_display:'London, UK'}]}),
  [axiom]:html(axiomPost+'<footer>private-marker@example.invalid</footer>'),
});
async function run(changes={}) {
  const pages = {...fixtures(),...changes}, calls = [];
  const jobs = await employerOpenings(async (url,options)=>{
    calls.push({url,options});
    const response = pages[url];
    if (!response || response instanceof Error) throw Error('Unavailable');
    return response;
  });
  assert.equal(new Set(calls.map(c=>c.url)).size,calls.length);
  for (const {url,options} of calls) {
    assert.ok(Object.hasOwn(pages,url), 'unexpected URL '+url);
    assert.equal(options.method,'GET');
    assert.equal(options.redirect,'error');
    assert.equal(options.credentials,'omit');
    assert.equal(options.referrerPolicy,'no-referrer');
    assert.equal(options.body,undefined);
    assert.ok(options.signal instanceof AbortSignal);
    assert.deepEqual([...new Headers(options.headers).keys()],['accept']);
  }
  return jobs;
}

test('live catalogue shapes produce only first-party job/form pairs and retain location caveats',async ()=>{
  const jobs = await run();
  assert.deepEqual(jobs.map(j=>[j.company,j.url,j.applyUrl,j.location]),[
    ['Cycloid',cycloid,cycloid+'/apply','Remote in Europe, UK'],
    ['Aikido Security',aikido,aikido+'/c/new','Remote / hybrid, Ghent, Belgium'],
    ['Prism Studio',prism,prism,'Remote (Europe)'],
    ['J-Recruit Recruitment Agency',agency,agency+'/apply','Remote, Poland'],
    ['Axiom Recruit',axiom,axiom+'/apply','Remote, London, UK']
  ]);
  assert.match(jobs[1].description,/Prototyping/);
  for(const job of jobs) {
    assert.deepEqual(Object.keys(job).sort(),['applyUrl','company','description','location','title','url']);
    assert.equal(job.title,title);
    assert.match(job.description,/Remote \(Europe\) & UK/);
    assert.doesNotMatch(job.description,/private-marker/);
  }
});

test('rejects closed, expired, malformed and misdirected listings even when their forms remain available',async ()=>{
  const jobs = await run({
    [cycloid]:html(metadata({hiringOrganization:{name:'Cycloid'},identifier:{value:'99999-123'}})+action('/job/900001/apply')),
    [offersUrl]:Response.json({offers:[{...offer,status:'archived'},{...offer,close_at:'bad-date'},
      {...offer,company_name:'Unknown'},{...offer,careers_apply_url:aikido+'/c/new?ref=tracking'}]}),
    [detailUrl]:Response.json({result:{...details,jobOpening:{...listing,jobOpeningStatus:'Closed'}}}),
    [agency]:html(jPost({validThrough:'2000-01-01'})),
    [axiom]:html(axiomPost+action('https://another.example/apply')),
  });
  assert.deepEqual(jobs,[]);
});

test('never follows links from copy, redirects, legacy hashes or malformed IDs',async ()=>{
  const malicious = 'https://another.example/';
  const jobs = await run({
    [xmlUrl]:new Response(xml.replace(cycloid,malicious),{headers:{'Content-Type':'application/xml'}}),
    [offersUrl]:Response.json({offers:[{...offer,slug:'../../other'}]}),
    [listUrl]:Response.json({result:[{id:'4/../500',jobOpeningName:title}]}),
    [agencyIndex]:html(action('/j-recruit/job/QX00000R')+'<!--<a href="/jobs/'+id+'" data-job-title="'+title+'" data-job-id="'+id+'">View</a>-->'),
    [axiomIndex]:Response.json({results:[{hash:'AAA?AAA2',position_name:title,description}],next:malicious}),
  });
  assert.deepEqual(jobs,[]);
});

test('isolates throttling and failed or oversized providers, and coalesces identical records',async ()=>{
  const jobs = await run({
    [xmlUrl]:new Response('x'.repeat(1500001),{headers:{'Content-Type':'application/xml'}}),
    [offersUrl]:Response.json({offers:[offer,offer]}),
    [listUrl]:new Response(null,{status:429}),
    [agencyIndex]:Response.redirect('https://example.invalid/'),
    [axiomIndex]:new Error('Offline'),
  });
  assert.deepEqual(jobs.map(j=>j.url),[aikido]);
});

test('fails closed on conflicting rows, unrelated form fields and non-visible apply controls',async ()=>{
  const jobs = await run({
    [xmlUrl]:html(xml),
    [offersUrl]:Response.json({offers:[offer,{...offer,title:'Another role'}]}),
    [detailUrl]:Response.json({result:{...details,formFields:{}}}),
    [agency]:html(jPost({hiringOrganization:{name:'Other employer'}})),
    [axiom]:html(axiomPost.replace('<a ','<template><a ')+'</template>'),
  });
  assert.deepEqual(jobs,[]);
});

test('email instructions must still be identical immediately before dispatch', async()=>{
  const { currentEmailOpening, employerOpenings }=await import('./direct-employers.mjs');
  const pages=fixtures();
  const offer=(await employerOpenings(async url=>pages[url])).find(o=>o.url===agency);
  const job={...offer,id:'employer:'+agency.slice(8)};
  const verify=(value,patch={})=>{
    const current={...fixtures(),...patch};
    return currentEmailOpening(value,async url=>current[url]);
  };
  assert.equal(await verify(job),true);
  assert.equal(await verify({...job,description:job.description+' altered'}),false);
  assert.equal(await verify({...job,location:'Other'}),false);
  assert.equal(await verify(job,{[agency]:html(jPost({validThrough:'2000-01-01'}))}),false);
  assert.equal(await verify(job,{[agencyIndex]:html('closed')}),false);
});
