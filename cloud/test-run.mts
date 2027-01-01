import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium, type BrowserContextOptions } from 'playwright';
import { processDesk } from './run.mts';

const source = await readFile(new URL('../edge-autofill/runner-bridge/bridge.js',import.meta.url),'utf8');
const inspect = source.slice(source.indexOf('async function inspect(cmd) {')).trim();
const home = 'https://gmphub.github.io/jobpilot/';
const employer = 'https://job-boards.greenhouse.io/testacademy/jobs/';
const company = 'Test Academy', title = 'Course Designer';
const email = 'fixture@example.invalid';
const envelope = {version:1,email,confirmedAt:new Date().toISOString(),answers:{preferredName:'Example'}};
const healthy = {ready:true,synced:true,hydrated:true,scope:true,enabled:true,warning:'',pending:0};
const form = '<form method=post><label>E-mail<input type=email name=email required></label>';
const submit = '<button>Submit application</button>';
const fields = '<label>Preferred name<input name=nickname required></label>' +
  '<label>Cover letter<textarea name=letter required></textarea></label>' +
  '<label>Describe your experience designing courses<textarea name=evidence required></textarea></label>';
const evidence = 'I led a team designing courses for learners.';
const browser = await chromium.launch({headless:true,args:['--host-resolver-rules=MAP * ~NOTFOUND']});
const deskPage = await browser.newPage({serviceWorkers:'block'});
const posts: URLSearchParams[] = [];
const calls: string[] = [];
const labels: string[] = [];
const consent = 'Do you consent to processing your personal data for this application?';
const answers: Record<string,string> = {};
let mode = '', unsynced = 0, pending = 0, reconciled = false;
let tasks: string[] = [];
const keyUrl = (key:string) => employer + key;
const host = {async newContext(options?: BrowserContextOptions) {
  assert.deepEqual(options,{serviceWorkers:'block',acceptDownloads:false});
  const c = await browser.newContext(options);
  await c.route('**/*',async route => {
    const req = route.request();
    const key = req.url().slice(employer.length);
    if (!req.url().startsWith(employer) || !/^\d+$/.test(key)) return route.abort();
    if (req.method() === 'POST') {
      calls.push('post'+key);
      posts.push(new URLSearchParams(req.postData()!));
      const body = key === '1004' ? '<script>location.replace("https://elsewhere.invalid/")</script>' :
        '<h1>Thank you for applying!</h1>';
      return route.fulfill({contentType:'text/html',body});
    }
    if (key === '1003') return route.fulfill({status:410});
    const extra = key === '1008' ? '<div><label>'+consent+'</label><br><select required aria-label="'+consent+'"><option value=""></option><option>Yes</option><option>No</option></select></div>' :
      key === '1009' ? '<p>Start your voice interview</p>' :
      key === '1007' ? '<p>You have already applied</p>' : key === '1001' ? fields : key === '1002' ?
      '<label>Unanswered question<input name=q required></label>' : key === '1005' ? submit : '';
    return route.fulfill({contentType:'text/html',
      body:'<h1>'+title+'</h1><p>'+company+'</p>'+form+extra+submit+'</form>'});
  });
  return c;
}};

try {
  await deskPage.route('**/*',route => route.request().url() === home ?
    route.fulfill({contentType:'text/html',body:'<script>window.jobPilotAgent={next,guard,reserve,letter,finish}</script>'}) :
    route.abort());
  await deskPage.exposeFunction('next',() => {
    calls.push('next');
    const key = tasks.shift();
    if (key === 'catchup') { unsynced = 2; return null; }
    if (key === 'reconcile') { reconciled = true; unsynced = 1; return null; }
    if (!key) return null;
    pending++;
    const desktop: Record<string,string>={
      localForm:'https://testacademy.teamtailor.com/jobs/123456-designer/applications/new',
      branded:'https://careers.belkadigital.com/jobs/123456-designer/applications/new',
      personio:'https://testacademy.jobs.personio.com/job/123456/apply',
      recruiter:'https://testacademy.recruitee.com/o/designer/c/new',
      agency:'https://www.careers-page.com/testacademy/job/QX000000/apply'
    };
    return {key,token:'private-token',title,company,url:desktop[key] ?? keyUrl(key),
      ...(key === 'mail' ? {email:{id:'fixture'}} : {}),answers:key === '1008' ? answers : {},materials:{
      jobId:'fixture',cvAssetId:'asset',title,company,cv:{sha256:'test'},
      profile:{email,name:'Example Person',tools:[],skills:[]},evidence:[evidence]
    }};
  });
  await deskPage.exposeFunction('guard',(key:string,token:string) => {
    assert.equal(token,'private-token');
    calls.push('guard'+key);
    if (mode === 'guard') throw Error(email);
  });
  await deskPage.exposeFunction('letter',() => {
    calls.push('letter');
    return {text:'A tailored letter.'};
  });
  await deskPage.exposeFunction('reserve',(key:string) => {
    calls.push('reserve'+key);
    if (mode === 'reserve') throw Error(email);
  });
  await deskPage.exposeFunction('finish',(key:string,_token:string,result:{state:string;questions?:{id:string;label:string}[]}) => {
    calls.push(result.state+key);
    if (mode === 'finish') throw Error(email);
    if (result.questions) labels.push(...result.questions.map(q=>q.label));
    if (key === '1008' && result.questions?.[0]?.label === consent) answers[result.questions[0].id] = 'No';
    if (result.state === 'confirmed') tasks.unshift('reconcile');
    pending--;
  });
  await deskPage.goto(home);
  const desk = {page:deskPage,health:async () => {
    if (mode === 'stall') return new Promise<typeof healthy>(()=>{});
    if (mode === 'warning') return {...healthy,warning:email};
    if (mode === 'paused') return {...healthy,enabled:false};
    if (unsynced > 0) { unsynced--; return {...healthy,ready:false,synced:false,pending}; }
    return {...healthy,pending};
  }};
  const run = async (keys:string[], failure = '', ms = 30_000, facts:unknown = envelope) => {
    calls.length = posts.length = 0;
    unsynced = pending = 0;
    mode = failure;
    tasks = [...keys];
    const summary = await processDesk(desk,host,inspect,facts,Date.now()+ms);
    assert.ok(Object.values(summary).every(value => typeof value === 'boolean' || Number.isSafeInteger(value)));
    assert.equal(browser.contexts().length,1);
    return summary;
  };
  const local = await run(['mail','localForm','branded','personio','recruiter','agency']);
  assert.equal(local.deferred,6);
  assert.equal(local.processed,0);
  assert.ok(calls.every(c => c === 'next') && !posts.length);
  const result = await run(['catchup','1001','1002','1003','1004','1007']);
  assert.deepEqual(result,{complete:true,processed:5,deferred:0,held:0,pending:0,confirmed:1,review:1,excluded:1,uncertain:1,blocked:1});
  assert.equal(reconciled,true);
  assert.deepEqual(labels,['Unanswered question']);
  assert.deepEqual(calls.filter(c=>c !== 'next' && !c.startsWith('guard')),
    ['letter','reserve1001','post1001','confirmed1001','review1002','excluded1003','reserve1004','post1004','uncertain1004','blocked1007']);
  assert.deepEqual(Object.fromEntries(posts[0]),{email,nickname:'Example',letter:'A tailored letter.',evidence});
  assert.equal(posts.length,2);
  assert.equal((await run(['1008'])).review,1);
  assert.equal(Object.keys(answers).length,1);
  const held = await run(['1008','1009']);
  assert.equal(held.blocked,2);
  assert.equal(held.deferred,0);
  assert.equal(posts.length,0);
  assert.ok(!calls.some(call=>call.startsWith('reserve')));
  assert.equal((await run(['1001'],'',30_000,{...envelope,email:'other@fixture.invalid'})).review,1);
  assert.equal(posts.length,0);
  const unsupported = await run(['1005','1006']);
  assert.equal(unsupported.deferred,1);
  assert.equal(unsupported.pending,1);
  assert.equal(unsupported.confirmed,1);
  assert.equal(unsupported.complete,false);
  assert.ok(!calls.includes('blocked1005'));
  assert.equal((await run(['1004','1004'])).complete,false);
  assert.equal(posts.length,1);
  const interrupted = await run(['1005','1006'],'reserve');
  assert.equal(interrupted.complete,false);
  assert.equal(interrupted.deferred,0);
  assert.equal(posts.length,0);
  for (const reason of ['guard','reserve','finish','paused','warning','stall']) {
    const stopped = await run(['1006'],reason,reason === 'stall' ? 100 : 30_000);
    assert.equal(stopped.complete,false);
    assert.equal(stopped.deferred,0);
    assert.equal(posts.length,reason === 'finish' ? 1 : 0);
    assert.ok(calls.filter(c => c === 'reserve1006').length <= 1);
  }
  assert.equal((await run(['1006'],'',-1)).complete,false);
  assert.equal(calls.length,0);
  assert.equal((await run(['1006'],'',500)).complete,false);
  assert.equal(posts.length,0);
  assert.ok(!calls.includes('reserve1006'));
  await deskPage.goto('about:blank');
  assert.equal((await run(['1006'])).complete,false);
  assert.equal(calls.length,0);
  console.log('Offline desk checks passed for queue sync, reconciliation, evidence, holds, leases and one-shot reservations.');
} finally { await browser.close(); }
