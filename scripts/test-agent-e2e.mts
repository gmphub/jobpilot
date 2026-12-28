import assert from 'node:assert/strict';
import { mkdtemp, rm, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { chromium } from 'playwright';
import { build } from 'vite';
import { processNext, agentArgs } from '../runner/agent.mts';
import { agentBridgeReady } from '../runner/agentForms.mts';
import { JOBPILOT_HOME } from '../runner/launcher.mts';

const host = process.env.FIRESTORE_EMULATOR_HOST;
assert.ok(host && /^127\.0\.0\.1:\d+$/.test(host),'Only use the loopback Firestore emulator');
const port = Number(host.split(':')[1]);
const buildResult = await build({
  configFile:false, base:'/jobpilot/', logLevel:'error', plugins:[{
    name:'isolated-workspace',enforce:'pre',
    resolveId(id,importer) {
      if (id === 'agent-fixture') return id;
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
let first='';
try {
  assert.ok(await agentBridgeReady(context));
  await context.route(/^https?:/, async route=>{
    const req=route.request(), url=req.url();
    if (new URL(url).origin==='http://'+host) return route.continue();
    if (url===JOBPILOT_HOME) return route.fulfill({contentType:'text/html',body:
      '<style>'+css.source+'</style><main style="max-width:760px;margin:12px auto"></main><script type=module src="app.js"></script>'});
    if (url===JOBPILOT_HOME+'app.js') return route.fulfill({contentType:'application/javascript',body:entry.code});
    if (url===JOBPILOT_HOME+'automation/history.json') return route.fulfill({json:[...paths,paths[1]].map((url,i)=>({
      first, job:{title:'Instructional Designer',company:'Classroom',id:'case'+i,source:'Fixture',url,
        ...(i ? {id:'linkedin:'+(stamp+i),source:'LinkedIn alert',url:'https://www.linkedin.com/jobs/view/'+(stamp+i),applyUrl:url} : {}),
        remoteScope:'worldwide',location:'Remote',description:'Worldwide remote. Design interactive learning experiences and instructional design courses. Apply by 2099-12-01.'}
    }))});
    if (paths.includes(url)) {
      if (req.method()==='POST') {
        sends.push(url);
        const body = req.postDataBuffer()?.toString('latin1') ?? '';
        assert.ok(body.includes('%PDF-') && body.includes('sandy@sample.invalidmail'));
        if (url===paths[0]) assert.ok(body.includes('Forty'));
        return route.fulfill({contentType:'text/html',body:'<h1>Thank you for applying!</h1>'});
      }
      return route.fulfill({contentType:'text/html',body:'<h1>Instructional Designer</h1><p>Classroom</p>'+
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
  await desk.getByText(/Apply by 2099-12-01 · Step 1/).waitFor();
  await mkdir('artifacts',{recursive:true});
  await desk.locator('main').screenshot({path:'artifacts/agent-review.png'});
  await desk.setViewportSize({width:375,height:812});
  assert.ok(await desk.evaluate(()=>document.documentElement.scrollWidth <= innerWidth));
  await desk.locator('main').screenshot({path:'artifacts/agent-mobile.png'});
  for(let i=0;i<6 && !sends.length;i++) await processNext(desk);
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
  await desk.reload();
  await visible('Paused');
  assert.deepEqual(errors,[]);
  console.log('Isolated Chromium + Firestore + MV3: off, wake, two jobs including two regional LinkedIn aliases, required question, pause, resume, two exact sends and receipts, paused after reload.');
} finally {
  await context.close();
  await rm(dir,{recursive:true,force:true});
}
