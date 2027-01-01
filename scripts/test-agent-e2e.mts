import assert from 'node:assert/strict';
import { mkdtemp, rm, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { chromium } from 'playwright';
import { build } from 'vite';
import { processNext, agentArgs } from '../runner/agent.mts';
import { agentBridgeReady } from '../runner/agentForms.mts';
import { JOBPILOT_HOME } from '../runner/launcher.mts';
import { resolveBoardDestinations } from '../public/automation/scan.mjs';
import { verifyFirst, deliverFirst } from '../cloud/notice/first.mjs';
import { buildHistory } from './agent-history.mjs';

const host = process.env.FIRESTORE_EMULATOR_HOST;
assert.ok(host && /^127\.0\.0\.1:\d+$/.test(host),'Only use the loopback Firestore emulator');
const port = Number(host.split(':')[1]);
const buildResult = await build({
  configFile:false, base:'/jobpilot/', logLevel:'error', plugins:[{
    name:'isolated-workspace',enforce:'pre',
    resolveId(id,importer) {
      if (id === 'agent-fixture' || id === 'demo-account') return id;
      if (importer && (id==='./firebase' || id==='../lib/firebase')) return 'demo-account';
    },
    load(id) {
      if (id==='demo-account') return `
        import {initializeApp} from 'firebase/app';
        import {connectFirestoreEmulator,initializeFirestore} from 'firebase/firestore';
        import {OWNER_UIDS} from './src/lib/access';
        export const firebaseAuth = {currentUser:{uid:OWNER_UIDS[0],email:'owner@sample.invalidmail'}};
        export const firebaseDb = initializeFirestore(initializeApp({projectId:'demo-jobpilot'}),
          {ignoreUndefinedProperties:true,experimentalForceLongPolling:true});
        connectFirestoreEmulator(firebaseDb,'127.0.0.1',${port},{mockUserToken:{sub:OWNER_UIDS[0]}});
      `;
      if (id==='agent-fixture') return `
        import {createElement as h} from 'react';
        import {createRoot} from 'react-dom/client';
        import {useStore} from './src/store/useStore';
        import {AgentPanel} from './src/components/AgentPanel';
        import {createDesk} from './src/lib/agentDesk';
        import {agentQueue} from './src/lib/agentQueue';
        import {applicationView} from './src/lib/applicationHistory';
        import {firebaseDb} from 'demo-account';
        import {vacancyKey} from './src/lib/vacancy';
        import {OWNER_UIDS} from './src/lib/access';
        import './src/styles/global.css';
        const profile={...useStore.getState().profile,name:'Sandy Blake',email:'sandy@sample.invalidmail',
          firstName:'Sandy',lastName:'Blake',location:'Sennori, Italy',phone:'+39 333 000 1234',
          headline:'Learning designer',summary:'I design interactive online learning materials.',
          targetTitles:['Instructional Designer'], excludeKeywords:[],experiences:[{id:'one',role:'Designer',
          organisation:'Learning unit',location:'Italy',period:'2021-2024',bullets:['Designed interactive courses for new employees.']}]};
        const cv={id:'master',fileName:'Sample.pdf',source:'folder',label:'Learning CV',profile,category:'lxd',active:true,defaultForCategories:['lxd'],isMaster:true};
        useStore.setState({jobs:[],cvs:[cv],profile,settings:{...useStore.getState().settings,minScore:0,attachTailoredCv:true}});
        window.__jobPilotFirebaseStatus='synced';
        window.__jobPilotWorkspaceHydrated=true;
        window.jobPilotAgent=createDesk(OWNER_UIDS[0],async()=>{});
        window.state=useStore.getState;
        window.automaticResult=async urls=>{
          const uid=OWNER_UIDS[0], queue=agentQueue(firebaseDb,uid);
          const policy=await queue.policy();
          const rows=await Promise.all(urls.map(async url=>queue.get(await vacancyKey(url))));
          const jobs=window.state().jobs;
          const {history,pipeline}=applicationView(jobs,rows);
          return {uid,policy,started:policy.started,rows,jobs,history:history.map(h=>h.evidence),
            pipeline:pipeline.map(j=>j.applicationUrl)};
        };
        window.boardReceipt=async url=>{
          const row=await agentQueue(firebaseDb,OWNER_UIDS[0]).get(await vacancyKey(url));
          const view=applicationView(window.state().jobs,[row]);
          return {state:row.state,method:view.byId.get(row.jobId)?.evidence,
            pipeline:view.pipeline.filter(j=>j.applicationUrl===url).map(j=>[j.id,j.status,j.url])};
        };
        createRoot(document.querySelector('main')).render(h(AgentPanel));
      `;
    }
  }],build:{write:false,rollupOptions:{input:'agent-fixture',output:{codeSplitting:false}}}
});
const files = (Array.isArray(buildResult)?buildResult[0]:buildResult).output;
const entry = files.find(item=>item.type==='chunk' && item.isEntry);
const css = files.find(item=>item.type==='asset' && item.fileName.endsWith('.css'));
assert.ok(entry && css);
const dir = await mkdtemp(join(tmpdir(),'jobpilot-agent-test-'));
const context = await chromium.launchPersistentContext(dir,{channel:'chromium',headless:true,
  args:[...agentArgs,'--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],serviceWorkers:'block'});
const sends:string[]=[];
const errors:string[]=[];
const stamp = Date.now();
const paths = ['https://jobs.ashbyhq.com/classroom/93251e59-459e-4e06-9cbf-708efc8b504b/application',
  'https://jobs.ashbyhq.com/classroom/93251e59-459e-4e06-9cbf-708efc8b504a/application'];
const board = {source:'UX Jobs',id:'UXJobs:inkverb:912',company:'Inkverb',title:'Instructional Designer',
  url:'https://jobs.uxjobs.io/jobs/instructional-designer-inkverb-zz99zz/',score:80,remoteScope:'worldwide',
  location:'Remote',description:'Worldwide remote. Design interactive learning experiences and instructional design courses.'};
const form = 'https://inkverb.bamboohr.com/careers/912';
let publication: ReturnType<typeof buildHistory> = [];
let first='';
try {
  assert.ok(await agentBridgeReady(context));
  await context.route(/^https?:/, async route=>{
    const req=route.request(), url=req.url();
    if (new URL(url).origin==='http://'+host) return route.continue();
    if (url===JOBPILOT_HOME) return route.fulfill({contentType:'text/html',body:
      '<style>'+css.source+'</style><main style="max-width:760px;margin:12px auto"></main><script type=module src="app.js"></script>'});
    if (url===JOBPILOT_HOME+'app.js') return route.fulfill({contentType:'application/javascript',body:entry.code});
    if (url===JOBPILOT_HOME+'automation/history.json') return route.fulfill({json:[...publication,...[...paths,paths[1]].map((url,i)=>({
      first, job:{title:'Instructional Designer',company:'Classroom',id:'case'+i,source:'Fixture',url,
        ...(i ? {id:'linkedin:'+(stamp+i),source:'LinkedIn alert',url:'https://www.linkedin.com/jobs/view/'+(stamp+i),applyUrl:url} : {}),
        remoteScope:'worldwide',location:'Remote',description:'Worldwide remote. Design interactive learning experiences and instructional design courses. Apply by 2099-12-01.'}
    }))]});
    if (paths.includes(url) || url===form) {
      if (req.method()==='POST') {
        sends.push(url);
        const body = req.postDataBuffer()?.toString('latin1') ?? '';
        assert.ok(body.includes('%PDF-') && body.includes('sandy@sample.invalidmail'));
        if (url===paths[0]) assert.ok(body.includes('Forty'));
        return route.fulfill({contentType:'text/html',body:'<h1>Thank you for applying!</h1>'});
      }
      return route.fulfill({contentType:'text/html',body:'<h1>Instructional Designer</h1><p>'+(url===form?board.company:'Classroom')+'</p>'+
        '<form method="post" enctype="multipart/form-data"><label>Email<input type="email" name="email" required></label>'+
        (url===paths[0]?'<label>Preferred hours per week<input name="hours" required></label>':'')+
        '<label>CV<input type=file name=cv required></label><button>Submit application</button></form>'});
    }
    const asset = files.find(item => item.type==='asset' && JOBPILOT_HOME+item.fileName===url);
    if (asset && asset.type==='asset') return route.fulfill({body:Buffer.from(asset.source)});
    errors.push('Unexpected request '+new URL(url).origin);
    return route.abort();
  });
  await context.grantPermissions(['local-network-access'], {origin:JOBPILOT_HOME}); const desk = await context.newPage();
  desk.setDefaultTimeout(12000);
  desk.on('pageerror', e=>errors.push(e.message));

  await desk.goto(JOBPILOT_HOME);
  const visible = (text:string)=>desk.getByText(text,{exact:true}).waitFor();
  await visible('Off');
  assert.equal(await processNext(desk),false);
  assert.equal(sends.length,0);
  await desk.locator('summary').first().click();
  await desk.getByRole('checkbox').check();
  await desk.getByRole('button',{name:'Enable automatic submission'}).click();
  await visible('Enabled');
  first = new Date().toISOString();
  await processNext(desk); // wake and discover
  const poll = async (target:string) => {
    for(let i=0;i<12;i++){
      await processNext(desk);
      if(await desk.getByText(target,{exact:true}).isVisible()) return;
      await desk.waitForTimeout(150);
    }
    throw Error('Missing '+target+': '+(await desk.locator('main').innerText()).slice(0,600));
  };
  await poll('Preferred hours per week');
  await visible('On hold · 1');
  await desk.getByText(/Apply by 2099-12-01 · Step 1/).waitFor();
  await mkdir('artifacts',{recursive:true});
  await desk.locator('main').screenshot({path:'artifacts/agent-review.png'});
  await desk.setViewportSize({width:375,height:812});
  assert.ok(await desk.evaluate(()=>document.documentElement.scrollWidth <= innerWidth));
  await desk.locator('main').screenshot({path:'artifacts/agent-mobile.png'});
  for(let i=0;i<6 && !sends.length;i++) await processNext(desk);
  // No answers or owner clicks before this receipt. Two alert aliases
  // must yield one application while the unrelated question stays on hold.
  for(let i=0;i<12;i++){
    await processNext(desk);
    if(await desk.evaluate(()=>window.state().jobs.some(j=>j.status==='applied'))) break;
    await desk.waitForTimeout(150);
  }
  await visible('On hold · 1');
  const snapshot = await desk.evaluate(urls=>window.automaticResult(urls),paths);
  assert.deepEqual(snapshot.rows.map(row=>row.state),['review','confirmed']);
  assert.deepEqual(snapshot.history,['automated']);
  assert.deepEqual(snapshot.pipeline,[paths[1]]);
  const verified=verifyFirst(snapshot);
  assert.ok(verified?.verified && verified.inPipeline);
  const notices:string[]=[];
  let status='open';
  const delivery={
    topic:'fixture',
    ledger:{
      status:()=>status,claim:()=>{status='pending';return true;},accept:()=>{status='accepted';}
    },
    request:async (url:string,options:RequestInit)=>{
      const req=new Request(url,options);
      if(req.method==='GET') return new Response('');
      const message=await req.text();
      const click=JOBPILOT_HOME+'jobs/'+encodeURIComponent(snapshot.rows[1].jobId);
      assert.equal(req.headers.get('Click'),click);
      assert.equal(message,['Classroom','Instructional Designer',click].join('\n'));
      notices.push(message);
      return Response.json({event:'message',topic:'fixture',title:req.headers.get('Title'),message,click,id:'one'});
    }
  };
  assert.equal(await deliverFirst({...delivery,first:verifyFirst({...snapshot,jobs:[]})}),'waiting');
  assert.equal(notices.length,0);
  for(let i=0;i<2;i++) assert.equal(await deliverFirst({...delivery,first:verified}),'accepted');
  assert.equal(notices.length,1);
  assert.deepEqual(sends,[paths[1]]);
  await desk.getByRole('button',{name:'Pause automatic applications'}).click();
  await visible('Paused');
  assert.equal(await processNext(desk),false);
  assert.equal(await desk.getByRole('button',{name:'Save answers and resume'}).isDisabled(),true);
  await desk.locator('summary').first().click();
  await desk.getByRole('checkbox').check();
  await desk.getByRole('button',{name:'Enable automatic submission'}).click();
  await visible('Enabled');
  await desk.getByLabel('Preferred hours per week').fill('Forty');
  await desk.getByRole('button',{name:'Save answers and resume'}).click();
  await visible('Daily Review · 0');
  await visible('On hold · 0');
  for(let i=0;i<7;i++){
    await processNext(desk);
    if(await desk.evaluate(()=>window.state().jobs.filter(j=>j.status==='applied').length===2)) break;
    await desk.waitForTimeout(150);
  }
  assert.deepEqual(sends,[paths[1],paths[0]]);
  assert.equal(await desk.evaluate(()=>window.state().jobs.filter(j=>j.source==='LinkedIn alert').length),2);
  assert.equal(await desk.evaluate(()=>window.state().jobs.filter(j=>j.source==='LinkedIn alert' && j.status==='applied').length),1);
  assert.equal(await desk.evaluate(()=>window.state().jobs.filter(j=>j.status==='applied').length),2);
  assert.equal(await processNext(desk),false);
  await desk.getByRole('button',{name:'Pause automatic applications'}).click();
  await visible('Paused');
  // A new public listing arrives while paused. Only the scheduled scanner sees
  // the board HTML; the agent must discover the verified URL through history.
  assert.equal(await desk.evaluate(()=>window.state().jobs.some(j=>j.source==='UX Jobs')),false);
  const reads:string[]=[];
  const jobs=await resolveBoardDestinations([board],{fetchImpl:async(url:string)=>{
    reads.push(url);
    return new Response('<h1>Instructional Designer</h1><a data-company="Inkverb" href="'+form+'?utm_source=uxjobs">Apply on BambooHR</a>',
      {headers:{'Content-Type':'text/html'}});
  }});
  assert.deepEqual(reads,[board.url]);
  assert.deepEqual(jobs,[{...board,applyUrl:form}]);
  const feed={generatedAt:new Date().toISOString(),minScore:40,fetched:1,eligible:1,count:1,jobs,
    sources:[{name:board.source,status:'ok',count:1}],sourceErrors:[],sourceErrorCount:0,
    unknownRemoteCandidates:0,unknownRemoteCount:0,unknownRemoteJobs:[]};
  publication=buildHistory([feed,feed]);
  assert.equal(publication.length,1);
  await desk.locator('summary').first().click();
  await desk.getByRole('checkbox').check();
  await desk.getByRole('button',{name:'Enable automatic submission'}).click();
  await visible('Enabled');
  for(let i=0;i<12;i++){
    await processNext(desk);
    if(await desk.evaluate(url=>window.state().jobs.some(j=>j.applicationUrl===url && j.status==='applied'),form)) break;
    await desk.waitForTimeout(150);
  }
  assert.equal(await processNext(desk),false);
  assert.deepEqual(sends,[paths[1],paths[0],form]);
  assert.deepEqual(await desk.evaluate(url=>window.boardReceipt(url),form),{
    state:'confirmed',method:'automated',pipeline:[['scheduled:'+board.id,'applied',board.url]]
  });
  await desk.getByRole('button',{name:'Pause automatic applications'}).click();
  await visible('Paused');
  await desk.reload();
  await visible('Paused');
  assert.deepEqual(errors,[]);
  // The runner uses Node fetch for mail, outside Chromium's network interception.
  // Never fall through to the real network or use the owner's mailbox credentials.
  const originalFetch = globalThis.fetch;
  const previousMailFile = process.env.JOBPILOT_MAIL_FILE;
  const previousAnswers = process.env.JOBPILOT_ANSWER_FILE;
  const mailDir = join(dir,'mail-fixture');
  await mkdir(mailDir,{mode:0o700});
  const mailFile = join(mailDir,'gmail.json');
  const email = 'sandy@sample.invalidmail';
  await writeFile(mailFile,JSON.stringify({version:1,email,clientId:'fixture.apps.googleusercontent.com',
    clientSecret:'fixture-secret',refreshToken:'fixture-refresh'}),{mode:0o600,flag:'wx'});
  const mailJob = {...board,id:'fixture:mail:'+stamp,source:'Fixture',company:'Lumenleaf',
    url:'https://careers.lumenleaf.example/jobs/designer-'+stamp,
    description:board.description+' Email your CV to careers@lumenleaf.example with "Course designer" as the subject.'};
  const messages:string[]=[];
  const denied:string[]=[];
  try {
    process.env.JOBPILOT_MAIL_FILE = mailFile;
    delete process.env.JOBPILOT_ANSWER_FILE;
    globalThis.fetch = async (input,init) => {
      const request = new Request(input,init);
      if (request.url==='https://oauth2.googleapis.com/token' && request.method==='POST') {
        return Response.json({access_token:'test-mail',token_type:'Bearer',expires_in:3600,
          scope:'openid https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/gmail.send'});
      }
      if (request.headers.get('authorization')==='Bearer test-mail') {
        if (request.url==='https://openidconnect.googleapis.com/v1/userinfo' && request.method==='GET') {
          return Response.json({email,email_verified:true,sub:'fixture'});
        }
        if (request.url==='https://gmail.googleapis.com/gmail/v1/users/me/messages/send' && request.method==='POST') {
          const {raw} = await request.json() as {raw:string};
          messages.push(Buffer.from(raw,'base64url').toString('utf8'));
          return Response.json({id:'123a',labelIds:['SENT']});
        }
      }
      denied.push(request.method+' '+new URL(request.url).origin);
      throw new Error('Unexpected request in the isolated mail test.');
    };
    const mailFeed = {...feed,generatedAt:new Date().toISOString(),jobs:[mailJob],
      sources:[{name:mailJob.source,status:'ok',count:1}]};
    publication = buildHistory([feed,mailFeed,mailFeed]);
    assert.equal(publication.length,2);
    await desk.locator('summary').first().click();
    await desk.getByRole('checkbox').check();
    await desk.getByRole('button',{name:'Enable automatic submission'}).click();
    await visible('Enabled');
    for(let i=0;i<12;i++){
      await processNext(desk);
      if(await desk.evaluate(url=>window.state().jobs.some(j=>j.applicationUrl===url && j.status==='applied'),mailJob.url)) break;
      await desk.waitForTimeout(150);
    }
    assert.equal(await processNext(desk),false);
    assert.deepEqual(denied,[]);
    assert.equal(messages.length,1);
    const [mime] = messages;
    assert.deepEqual(mime.match(/^(?:to|cc|bcc):[^\r\n]*/gim),['To: careers@lumenleaf.example']);
    assert.match(mime,/^Content-Type: application\/pdf\b/im);
    assert.match(mime,/^Content-Disposition: attachment\b/im);
    assert.match(mime,/^JVBERi0/m);
    assert.deepEqual(await desk.evaluate(url=>window.boardReceipt(url),mailJob.url),{
      state:'confirmed',method:'automated',pipeline:[['scheduled:'+mailJob.id,'applied',mailJob.url]]
    });
    assert.deepEqual(sends,[paths[1],paths[0],form]);
    await desk.getByRole('button',{name:'Pause automatic applications'}).click();
    await visible('Paused');
    assert.deepEqual(errors,[]);
  } finally {
    globalThis.fetch = originalFetch;
    if (previousMailFile===undefined) delete process.env.JOBPILOT_MAIL_FILE;
    else process.env.JOBPILOT_MAIL_FILE = previousMailFile;
    if (previousAnswers===undefined) delete process.env.JOBPILOT_ANSWER_FILE;
    else process.env.JOBPILOT_ANSWER_FILE = previousAnswers;
  }
  console.log('Isolated Chromium + Firestore + MV3: off, wake, two regional LinkedIn aliases, required question, pause and resume, scheduled UX Jobs → BambooHR with one automatic send and confirmed Pipeline entry, paused after reload, and one mocked email submission with a PDF and automated Pipeline receipt.');
} finally {
  await context.close();
  await rm(dir,{recursive:true,force:true});
}
