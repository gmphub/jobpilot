import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
// @ts-expect-error — legacy PDF.js build ships without types
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { readPdfLayout } from '../src/lib/atsAudit.ts';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { build } from 'vite';

// Use the real store, matching, queue projection and React review panel. Only
// account and queue I/O are fixtures. All browser requests stay in Playwright.
const fixture = 'linkedin-review-ui';
const testApp = `
  import { createElement as h } from 'react';
  import { createRoot } from 'react-dom/client';
  import './src/styles/global.css';
  import { AgentPanel } from './src/components/AgentPanel';
  import { Toaster } from './src/components/Toast';
  import { useStore } from './src/store/useStore';
  import { applicationView } from './src/lib/applicationHistory';
  import { scheduledJobsFromSnapshot } from './src/lib/scheduledFeed';
  import { destinationProblem, vacancyKey } from './src/lib/vacancy';
  import { filterKey } from './src/lib/mailEligibility';
  import { waitForLocalSave } from './src/lib/localWorkspace';

  const now = Date.now();
  function alert(id, company, tagged) {
    return { id:'linkedin:'+id, source:'LinkedIn alert', title:'Senior Instructional Designer', company,
      url:'https://www.linkedin.com/jobs/view/'+id, location:'Remote worldwide', remoteScope:'worldwide',
      employmentType:'full-time', description:'LinkedIn job alert match. The alert email carries no job description.',
      tags:tagged ? ['LinkedIn Easy Apply'] : [] };
  }
  const jobs = scheduledJobsFromSnapshot({ generatedAt:new Date(now-3000).toISOString(), jobs:[
    alert('987654321','Other Studio',false), alert('123456789','Test Studio',true),
    alert('123456780','Test Studio',false)
  ] });
  if (!useStore.getState().jobs.some(j => j.id === jobs[1].id)) {
    const {settings,profile} = useStore.getState();
    const candidate = {
      ...profile, name:'Lucia Testa', firstName:'Lucia', lastName:'Testa', verifiedName:true,
      email:'lucia@studio.invalidmail', phone:'+39 012 345 6789', location:'Pisa, Italy',
      city:'Pisa', country:'Italy', timezone:'Europe/Rome', portfolio:'https://studio.invalidmail/work',
      linkedin:'https://www.linkedin.com/in/lucia-testa', countryAnswers:{IT:{authorisation:'Yes',sponsorship:'No'}},
      headline:'Learning designer', summary:'I make training for distributed teams.',
      skills:['Curriculum design','Instructional design'], tools:['Figma','Moodle'],
      languages:[{name:'Italian',level:'Native'},{name:'English',level:'Fluent'}],
      experiences:[{id:'one',role:'Learning designer',organisation:'Learning Lab',period:'2020–2025',location:'Italy',
        bullets:['Organised travel for colleagues.', 'Designed interactive courses in Moodle for adult learners.']}],
      education:[{id:'degree',degree:'BA Education',institution:'Teaching Academy',period:'2017–2020'}],
      certifications:['Course design'], updatedAt:new Date(now-4000).toISOString(),
      jobSearch:{titles:['instructional'],levels:['senior'],types:['full-time'],confirmedRemoteOnly:true}
    };
    const cv = {id:'training', label:'Learning CV', fileName:'Lucia_Testa.pdf', profile:candidate,
      category:'lxd', active:true, isMaster:true, defaultForCategories:['lxd'],
      createdAt:candidate.updatedAt, updatedAt:candidate.updatedAt};
    useStore.setState({jobs, settings:{ ...settings, minScore:0, scanOnOpen:false },profile:candidate,cvs:[cv]});
  }
  if (sessionStorage.getItem('board')) {
    const url='https://himalayas.app/companies/coastal/jobs/instructional-designer';
    const [opening]=scheduledJobsFromSnapshot({generatedAt:new Date(now-3000).toISOString(),jobs:[{
      id:'himalayas:'+url, url:url+'?utm_source=api', source:'Himalayas', title:'Senior Instructional Designer',
      company:'Coastal', description:'Create accessible learning programs for global remote teams using Moodle.',
      tags:[], remoteScope:'worldwide', location:'Remote worldwide', employmentType:'full-time'
    }]});
    jobs.push(opening);
    useStore.setState({jobs:[...useStore.getState().jobs,opening]});
    window.inspectBoard=()=>useStore.getState().jobs.find(j=>j.id===opening.id).applyUrl;
  }
  const policy={enabled:true,uid:'fixture',generation:'test',started:Date.parse(useStore.getState().jobs[0].firstSeenAt)-1000,
    filterKey:await filterKey(useStore.getState())};
  const rows=await Promise.all(jobs.map(async job=>({
    uid:policy.uid,generation:policy.generation,started:policy.started,key:await vacancyKey(job.url),
    jobId:job.id,company:job.company,title:job.title,url:job.url,discovered:now-3000,updated:now-1000,
    state:'blocked',reason:destinationProblem(job),answers:{},questions:[],token:'',leaseUntil:0
  })));
  window.__jobPilotFirebaseStatus='synced';
  window.__jobPilotWorkspaceHydrated=true;
  rows.push({...rows[0],key:'locked',jobId:'locked',url:'https://fixture.example/locked',
    state:'uncertain',company:'Other',reason:'Missing receipt'});
  window.reviewFixture={policy,rows,writes:[]};
  window.inspectReview=async()=>{
    await waitForLocalSave();
    const {jobs}=useStore.getState();
    const {history,pipeline}=applicationView(jobs,rows);
    const job=jobs.find(j=>j.id==='scheduled:linkedin:123456789');
    return {history:history.map(h=>h.evidence),pipeline:pipeline.map(j=>[j.id,j.status]),
      applied:job.timeline.filter(event=>event.id.endsWith('-applied')).length,
      writes:window.reviewFixture.writes, saved:!!job.capturedDescriptionAt, link:job.applicationUrl || '', target:job.applyUrl || ''};
  };
  createRoot(document.querySelector('main')).render(h('div',{className:'page'},h(AgentPanel),h(Toaster)));
`;
const result = await build({
  configFile:false, base:'/jobpilot/', logLevel:'error',
  plugins:[{
    name:fixture, enforce:'pre',
    resolveId(id) {
      if (id===fixture || id==='review-app') return id;
      const name=id.split('/').at(-1);
      if (id.startsWith('.') && ['firebase','firebaseSync','access','agentQueue'].includes(name ?? '')) return 'review-mock';
    },
    load(id) {
      if (id===fixture) return `
        import {prepareBrowserWorkspace} from './src/lib/localWorkspace';
        await prepareBrowserWorkspace();
        await import('review-app');
      `;
      if (id==='review-app') return testApp;
      if (id==='review-mock') return `
        export const firebaseAuth={currentUser:{uid:'fixture',email:'owner@example.test'}}, firebaseDb={};
        export const isOwner=uid=>uid==='fixture', isWorkspaceHydrated=()=>true, claimOrder=()=>[];
        export function agentQueue() {
          const {policy,rows,writes}=window.reviewFixture;
          return new Proxy({watch(callback){callback(policy,rows);return ()=>{};}},{
            get:(target,key)=>target[key] ?? (()=>{writes.push(key);throw Error('Unexpected queue operation: '+key);})
          });
        }
      `;
    }
  }],
  build:{write:false,assetsInlineLimit:200000,cssCodeSplit:false,rollupOptions:{input:fixture,output:{codeSplitting:false}}}
});
const bundle=Array.isArray(result)?result[0]:result;
assert.ok('output' in bundle);
const {output}=bundle;
const js=output.find(asset=>asset.type==='chunk' && asset.isEntry);
const css=output.find(asset=>asset.type==='asset' && asset.fileName.endsWith('.css'));
assert.ok(js?.type==='chunk' && css?.type==='asset');
const site='http://localhost/jobpilot/automation?linkedin=123456789';
const html='<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1">'+
  '<link rel="stylesheet" href="/fixture.css"><main></main><script type="module" src="/fixture.js"></script>';
const screenshots=process.env.LINKEDIN_SCREENSHOT_DIR;
if (screenshots) await mkdir(screenshots,{recursive:true});
const browser=await chromium.launch();
try {
  for (const width of [1440,390]) {
    const context=await browser.newContext({viewport:{width,height:900},reducedMotion:'reduce',serviceWorkers:'block'});
    const errors:string[]=[];
    await context.route('**/*',route=>{
      switch(route.request().url()){
        case site:return route.fulfill({contentType:'text/html',body:html});
        case 'http://localhost/fixture.js':return route.fulfill({contentType:'text/javascript',body:js.code});
        case 'http://localhost/fixture.css':return route.fulfill({contentType:'text/css',body:Buffer.from(css.source)});
        default: errors.push('Unexpected request: '+route.request().url());return route.abort();
      }
    });
    // Exercise the real copy action without reading or changing the system clipboard.
    await context.addInitScript({content:`
      window.copiedAnswers=[];
      Object.defineProperty(navigator,'clipboard',{value:{async writeText(value){window.copiedAnswers.push(value);}}});
    `});
    const page=await context.newPage();
    page.setDefaultTimeout(5000);
    page.on('pageerror',err=>errors.push(err.message));
    page.on('console',message=>{if(message.type()==='error') errors.push(message.text());});
    page.on('popup',()=>errors.push('Unexpected popup'));
    const inspect=()=>page.evaluate(()=>(window as any).inspectReview());
    async function layout(stage:string){
      await page.evaluate(()=>document.fonts.ready.then(()=>undefined));
      const overflow=await page.evaluate(()=>Math.max(document.documentElement.scrollWidth-innerWidth,
        ...[...document.querySelectorAll('.agent-panel,.agent-review')].map(el=>el.scrollWidth-el.clientWidth)));
      assert.ok(overflow<=1,stage+' overflowed by '+overflow+'px at '+width+'px');
      if (screenshots) await page.screenshot({path:join(screenshots,'linkedin-'+stage+'-'+width+'.png'),fullPage:true,animations:'disabled'});
    }
    await page.goto(site);
    const count=(n:number)=>page.getByText('LinkedIn Easy Apply · '+n,{exact:true});
    const card=page.getByRole('article',{name:'Senior Instructional Designer at Test Studio'});
    const open=card.getByRole('link',{name:'Open LinkedIn job'});
    const prepared=card.getByText(/^Prepared answers\b/);
    const email='lucia@studio.invalidmail';
    async function download(label:string) {
      const [file]=await Promise.all([
        page.waitForEvent('download'),
        card.getByRole('button',{name:label,exact:true}).click()
      ]);
      assert.match(file.suggestedFilename(),/\.pdf$/i);
      const bytes=await readFile(await file.path());
      assert.equal(bytes.subarray(0,5).toString(),'%PDF-');
      const pages=await readPdfLayout(new Uint8Array(bytes),pdfjs);
      const content=pages.flatMap(p=>p.items.map(item=>item.str)).join(' ').replace(/\s+/g,' ');
      assert.match(content,/Lucia Testa/i);
      assert.ok(content.includes(email));
      assert.match(content,/Designed interactive courses in Moodle for adult learners/i);
      assert.doesNotMatch(content,/LinkedIn job alert match|alert email carries no job description/i);
      return content;
    }
    const documents=card.getByRole('link',{name:'Tailor CV and letter'});
    const url='https://www.linkedin.com/jobs/view/123456789';
    const id='scheduled:linkedin:123456789';
    const untouched={history:[],pipeline:[],applied:0,writes:[],saved:false,link:'',target:''};
    await open.waitFor();
    await count(1).waitFor();
    assert.equal(await card.getAttribute('id'),'linkedin-123456789');
    await page.waitForFunction(()=>document.activeElement?.id==='linkedin-123456789');
    await prepared.waitFor();
    assert.match(await prepared.innerText(),/CV selected/);
    assert.deepEqual(await page.evaluate(()=>Reflect.get(window,'copiedAnswers')),[],'arrival never copies private data');
    assert.equal(await page.getByText(/^Prepared answers\b/).count(),1,'only the tagged match offers preparation');
    assert.doesNotMatch(await card.innerText(),/Lucia Testa|lucia@studio|012 345 6789/);
    assert.equal(await card.getByRole('button',{name:'Copy Email',exact:true}).count(),0);
    await page.getByRole('heading',{name:'Daily Review · 2'}).waitFor();
    await page.getByRole('heading',{name:'On hold · 3'}).waitFor();
    await page.getByText('2 in Daily Review · 1 awaiting confirmation').waitFor();
    assert.equal(await page.getByRole('link',{name:'View application details'}).getAttribute('href'),'/jobpilot/jobs/locked');
    assert.equal(await open.getAttribute('href'),url);
    assert.equal(await open.getAttribute('target'),'_blank');
    assert.equal(await page.getByRole('article').count(),2,'one card per role, including an unmarked alert');
    assert.match(await page.getByRole('article').first().innerText(),/Easy Apply · from alert/i);
    assert.match(await page.getByRole('article').last().innerText(),/check apply method/i);
    assert.equal(await page.getByText(/I verified this employer|Recheck after resolving/).count(),0);
    assert.equal(await documents.count(),0);
    assert.deepEqual(await inspect(),untouched);
    await layout('matches');

    await prepared.click();
    await card.getByText(email,{exact:true}).waitFor();
    assert.equal(await card.getByText('Relevant CV example',{exact:true}).count(),0);
    await layout('prepared');
    await card.getByRole('button',{name:'Copy Email',exact:true}).click();
    assert.deepEqual(await page.evaluate(()=>Reflect.get(window,'copiedAnswers')),[email]);
    assert.equal(await card.getByRole('button',{name:'Download tailored CV'}).count(),0);
    const original=await download('Download profile CV');
    assert.deepEqual(await inspect(),untouched,'copy and profile download must leave queue and Pipeline untouched');
    if (screenshots) await page.getByText('Email copied.',{exact:true}).waitFor({state:'hidden'});
    await prepared.click();

    await card.getByText('Paste the description to tailor your documents').click();
    const text=card.getByRole('textbox');
    const save=card.getByRole('button',{name:'Check fit and save description'});
    const body=' Design independent learning courses in Moodle, interactive practice activities and feedback for adult learners. Work with subject matter experts to create a curriculum, run usability tests and improve course completion.';
    await text.fill('Applicants must reside in the United States.'+body);
    await save.click();
    await card.getByRole('alert').filter({hasText:'Nothing saved'}).waitFor();
    assert.deepEqual(await inspect(),untouched);
    await text.fill('Remote worldwide. Applicants based in Italy are welcome.'+body);
    await layout('paste');
    await save.click();
    await documents.waitFor();
    assert.equal(await documents.getAttribute('href'),'/jobpilot/cover-letter?document=letter&job='+encodeURIComponent(id));
    const saved={...untouched,saved:true};
    assert.deepEqual(await inspect(),saved);
    await prepared.click();
    assert.equal(await card.getByRole('button',{name:'Download profile CV'}).count(),0);
    await card.getByText('Relevant CV example',{exact:true}).waitFor();
    await card.getByText('Designed interactive courses in Moodle for adult learners.',{exact:true}).waitFor();
    const tailored=await download('Download tailored CV');
    assert.notEqual(tailored,original,'tailoring must change the CV contents, not just its filename');
    assert.deepEqual(await inspect(),saved,'tailored download must not submit or record an application');
    await layout('tailored');
    await page.reload();
    await documents.waitFor();
    await open.waitFor();
    assert.deepEqual(await inspect(),saved);
    const record=card.getByRole('button',{name:'I submitted on LinkedIn'});
    await record.click();
    const confirm=card.getByRole('button',{name:'Yes, record in Pipeline'});
    await confirm.waitFor();
    assert.deepEqual(await inspect(),saved,'first click only asks for confirmation');
    await layout('confirm');
    await card.getByRole('button',{name:'Cancel'}).click();
    assert.deepEqual(await inspect(),saved);
    await record.click();
    await confirm.click();
    await count(0).waitFor();
    await page.getByRole('heading',{name:'Daily Review · 1'}).waitFor();
    await page.getByRole('heading',{name:'On hold · 2'}).waitFor();
    await card.waitFor({state:'detached'});
    const stale=page.getByText('This Easy Apply match is unavailable',{exact:false});
    await stale.waitFor();
    const recorded={...saved,history:['recorded'],pipeline:[[id,'applied']],applied:1,link:url};
    assert.deepEqual(await inspect(),recorded,'manual record only, no automated receipt');
    await page.reload();
    await page.getByRole('link',{name:'Open LinkedIn job'}).waitFor();
    await stale.waitFor();
    assert.equal(await card.count(),0);
    assert.equal(await page.getByText(/^Prepared answers\b/).count(),0);
    assert.doesNotMatch(await page.getByRole('article').innerText(),/Lucia Testa|lucia@studio|012 345 6789/);
    assert.deepEqual(await inspect(),recorded,'reloading must not re-offer a duplicate or add a second application');
    await page.evaluate(()=>sessionStorage.setItem('board','true'));
    await page.reload();
    const listing=page.getByRole('link',{name:'Open on Himalayas'});
    await listing.waitFor();
    assert.equal(await listing.getAttribute('href'),'https://himalayas.app/companies/coastal/jobs/instructional-designer?utm_source=api');
    assert.equal(await page.getByText(/I verified this employer|Recheck after resolving/).count(),0);
    await page.getByText('Have the employer link?').click();
    const input=page.getByLabel('Direct employer form');
    const grant=page.getByLabel('I checked the company',{exact:false});
    const saveForm=page.getByRole('button',{name:'Save link and resume'});
    const target='https://job-boards.greenhouse.io/coastal/jobs/5432109';
    for (const bad of [await listing.getAttribute('href'),'https://access.mercor.com/',target.replace('coastal','other')]) {
      await input.fill(bad!);
      await grant.check();
      await saveForm.click();
      await page.getByText(/Couldn’t verify a new application/).waitFor();
      assert.equal(await page.evaluate(()=>(window as any).inspectBoard()),undefined);
    }
    await input.fill(target+'?utm_source=referral');
    assert.equal(await grant.isChecked(),false,'each new destination requires its own approval');
    await layout('board');
    await grant.check();
    await saveForm.click();
    await page.getByText(/Employer link saved/).waitFor();
    assert.equal(await page.evaluate(()=>(window as any).inspectBoard()),target);
    assert.deepEqual(await inspect(),recorded,'saving a form must not reopen the board row or create a receipt');
    assert.deepEqual(errors,[]);
    await context.close();
  }
} finally { await browser.close(); }
console.log('LinkedIn Daily Review UI passed at desktop and mobile widths, including deep links, private copy, both CVs, fit rechecks and manual-only Pipeline history.');
