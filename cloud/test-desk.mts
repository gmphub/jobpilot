// Run from the repository root with only a fresh loopback Firestore emulator:
// firebase emulators:exec --only firestore --project demo-jobpilot "pnpm exec tsx cloud/test-desk.mts"
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { OWNER_UIDS } from '../src/lib/access.ts';
import { processNext } from '../runner/agent.mts';
import type {} from './desk.ts';

const address = process.env.FIRESTORE_EMULATOR_HOST;
assert.ok(address && /^127\.0\.0\.1:\d+$/.test(address), 'Use a fresh loopback emulator');
const project = 'demo-jobpilot';
const uid = OWNER_UIDS[0];
const home = 'https://gmphub.github.io/jobpilot/';
const port = Number(address.split(':')[1]);
const bundle = await build({
  bundle:true, write:false, platform:'browser', format:'iife', target:'es2022',
  define:{
    'process.env.NODE_ENV':'"production"',
    'import.meta.env':JSON.stringify({BASE_URL:'/jobpilot/', VITE_FIREBASE_API_KEY:'synthetic',
      VITE_FIREBASE_PROJECT_ID:project, VITE_FIREBASE_AUTH_DOMAIN:'fixture.invalid'})
  },
  stdin:{resolveDir:process.cwd(),contents:`
    import './cloud/desk.ts';
    import {connectFirestoreEmulator,doc,setDoc} from 'firebase/firestore';
    import {firebaseDb} from './src/lib/firebase.ts';
    import {agentQueue} from './src/lib/agentQueue.ts';
    import {filterKey} from './src/lib/agentDesk.ts';
    import {useStore} from './src/store/useStore.ts';
    import {buildBackupPayload} from './src/lib/backup.ts';
    import {OWNER_UIDS} from './src/lib/access.ts';
    const owner=OWNER_UIDS[0];
    connectFirestoreEmulator(firebaseDb,'127.0.0.1',${port},{mockUserToken:{sub:owner}});
    const queue=agentQueue(firebaseDb,owner);
    window.testGrant=async()=>{
      const initial=useStore.getState();
      initial.mergeRemoteState({jobs:[],cvs:[],profile:{...initial.profile,name:'Desk fixture',
        email:'user@desk.invalid',targetTitles:['Instructional Designer'],excludeKeywords:[]},
        settings:{...initial.settings,scanOnOpen:false,minScore:0}});
      await setDoc(doc(firebaseDb,'users',owner,'workspace','main'),
        {version:2,state:buildBackupPayload({sync:true})});
      await queue.enable(await filterKey(useStore.getState()));
      return (await queue.policy()).started;
    };
    window.testPause=()=>queue.pause();
    window.testFilter=title=>useStore.getState().updateProfile({jobSearch:{
      titles:[title], levels:['unspecified'], types:['unspecified'], confirmedRemoteOnly:false
    }});
  `}
});
declare global {
  interface Window {
    testGrant: () => Promise<number>;
    testPause: () => Promise<void>;
    testFilter: (title: string) => void;
  }
}
const browser = await chromium.launch({channel:'chromium',headless:true,
  args:['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']});
const errors:string[] = [];
let history=0;
let authRequests=0;
let accepted=true;
const token = (overrides:Record<string,unknown>={}) => {
  const now=Math.floor(Date.now()/1000);
  const encode=(payload:object)=>Buffer.from(JSON.stringify(payload)).toString('base64url');
  return [encode({alg:'none',typ:'JWT'}),encode({iss:'https://securetoken.google.com/'+project,
    aud:project,sub:uid,user_id:uid,iat:now,auth_time:now,exp:now+3600,
    firebase:{sign_in_provider:'custom'},...overrides}),''].join('.');
};
const fresh = async () => {
  const page=await browser.newPage({serviceWorkers:'block'});
  await page.context().grantPermissions(['local-network-access'],{origin:home});
  await page.route(/^https?:/, async route=>{
    const req=route.request(), url = new URL(req.url());
    if (url.origin==='http://'+address) return route.continue();
    if (url.href===home) return route.fulfill({contentType:'text/html; charset=utf-8',body:'<script src="desk.js"></script>'});
    if (url.href===home+'desk.js') return route.fulfill({contentType:'application/javascript; charset=utf-8',body:bundle.outputFiles[0].text});
    if (url.origin==='https://identitytoolkit.googleapis.com' && url.pathname==='/v1/accounts:lookup' &&
        url.searchParams.get('key')==='synthetic') {
      authRequests++;
      if (!accepted) return route.fulfill({status:400,json:{error:{message:'INVALID_ID_TOKEN'}}});
      return route.fulfill({json:{users:[{localId:uid,email:'user@desk.invalid',emailVerified:true,
        providerUserInfo:[{providerId:'google.com',rawId:'synthetic'}]}]}});
    }
    if (url.href===home+'automation/history.json') {
      history++;
      if (history === 2) return route.fulfill({json:[{first:new Date().toISOString(),job:{id:'email-only',source:'Fixture',
        title:'Instructional Designer',company:'Learning Studio',url:'https://careers.learningstudio.example/jobs/4',
        description:'Remote worldwide. Design online learning materials. Email your CV to careers@learningstudio.example.',
        remoteScope:'worldwide',location:'Remote'}}]});
      return route.fulfill({json:[{first:new Date().toISOString(),job:{id:'linkedin:9994001',source:'LinkedIn alert',
        title:'Instructional Designer',company:'Example School',url:'https://www.linkedin.com/jobs/view/9994001',
        description:'Remote worldwide. Design online learning materials.',remoteScope:'worldwide',location:'Remote'}}]});
    }
    errors.push(url.origin+url.pathname);
    return route.abort();
  });
  page.on('pageerror', e=>errors.push(e.message.slice(0,160)));
  await page.goto(home);
  assert.deepEqual(errors,[]);
  return page;
};
try {
  const page = await fresh();
  const started=await page.evaluate(()=>window.testGrant());
  const credentials={idToken:token(),uid,started:new Date(started).toISOString()};
  const ok=await page.evaluate(s=>window.cloudDesk.start(s),credentials);
  assert.ok(ok.ready && ok.synced && ok.hydrated && ok.scope && ok.enabled);
  assert.equal(ok.pending,0);
  assert.ok(authRequests>0);
  assert.equal(await page.evaluate(()=>sessionStorage.length),0);
  assert.ok(!JSON.stringify(ok).includes(credentials.idToken));
  await assert.rejects(page.evaluate(s=>window.cloudDesk.start(s),credentials), /Invalid desk context/);
  // The Mac keeps discovering work in standby. Only a cloud or quota
  // handoff claim may convert the raw LinkedIn alert to a review hold.
  for(let i=0;i<36;i++){
    assert.equal(await processNext(page,'standby'),false);
    if((await page.evaluate(()=>window.cloudDesk.health())).queued===1)break;
    await page.waitForTimeout(100);
  }
  assert.equal((await page.evaluate(()=>window.cloudDesk.health())).queued,1);
  // A held row must be idle without a lease, then resume the same posting
  // on the next filter change, under the exact same authorization.
  const readHealth = () => page.evaluate(()=>window.cloudDesk.health());
  async function waitForHealth(condition: (h: Awaited<ReturnType<typeof readHealth>>) => boolean) {
    for(let i=0;i<80;i++){
      if (condition(await readHealth())) return;
      await page.waitForTimeout(100);
    }
    assert.fail('Timed out waiting for the cloud workspace state.');
  }
  async function updateFilter(title:string, previous='') {
    await page.evaluate(value=>window.testFilter(value),title);
    for(let i=0;i<50;i++){
      const marker=await fetch('http://'+address+'/v1/projects/'+project+
        '/databases/(default)/documents/users/'+uid+'/workspace/main?mask.fieldPaths=jobSearchUpdatedAt',
        {headers:{authorization:'Bearer owner'}});
      assert.equal(marker.status,200);
      const clock=(await marker.json()).fields?.jobSearchUpdatedAt?.stringValue;
      if (Number.isFinite(Date.parse(clock)) && clock!==previous) return clock;
      await page.waitForTimeout(100);
    }
    assert.fail('The filter edit did not reach the workspace.');
  }
  const firstEdit=await updateFilter('product');
  await waitForHealth(h=>h.ready && h.held===1 && h.pending===0 && h.scope);
  assert.equal(await page.evaluate(()=>window.jobPilotAgent!.next()),null);
  await updateFilter('instructional',firstEdit);
  await waitForHealth(h=>h.ready && h.held===0 && h.pending===1 && h.queued===1 && h.scope);
  assert.equal(await processNext(page,'all',Date.now()-1),false);
  assert.equal((await page.evaluate(()=>window.cloudDesk.health())).queued,1);
  await page.evaluate(async () => {
    const api=window.jobPilotAgent!;
    // Simulate a slow discovery before the claim loop sees the queued row.
    const until=Date.now()+10;
    await new Promise(resolve=>setTimeout(resolve,30));
    if(await api.nextUntil(until))throw Error('Claimed after handoff expiry');
  });
  assert.equal((await page.evaluate(()=>window.cloudDesk.health())).queued,1);
  for(let i=0;i<36;i++){
    const status=await page.evaluate(async()=>{
      if(await window.jobPilotAgent!.next()) throw Error('Unexpected employer task');
      return window.cloudDesk.health();
    });
    if(status.blocked===1)break;
    await page.waitForTimeout(100);
  }
  assert.equal((await page.evaluate(()=>window.cloudDesk.health())).blocked,1);
  assert.equal(history,1);
  const forms = await fresh();
  await forms.evaluate(s=>window.cloudDesk.start(s),{...credentials,cloudMail:true});
  for (let i=0;i<60;i++) {
    assert.equal(await forms.evaluate(()=>window.jobPilotAgent!.next()),null);
    if ((await forms.evaluate(()=>window.cloudDesk.health())).held===1) break;
    await forms.waitForTimeout(100);
  }
  const held=await forms.evaluate(()=>window.cloudDesk.health());
  assert.equal(held.held,1);
  assert.equal(held.pending,0);
  assert.equal(held.preparing,0);
  await forms.close();
  await page.evaluate(()=>window.testPause());
  await waitForHealth(h=>!h.enabled);
  assert.equal((await page.evaluate(()=>window.cloudDesk.health())).ready,false);
  assert.equal(await page.evaluate(()=>window.jobPilotAgent!.next()),null);
  // Even a caller-supplied handoff longer than a day is fenced at the next
  // UTC reset. The caller can still finish its already-owned attempt.
  await page.evaluate(()=>{
    const api=window.jobPilotAgent!;
    api.nextUntil=async expiry=>{ document.title=String(expiry); return null; };
  });
  const before=Date.now();
  assert.equal(await processNext(page,'all',before+2*86400000),false);
  const midnight=Number(await page.title());
  assert.ok(midnight>before && midnight<=Date.now()+86400000 && midnight%86400000===0);
  await page.evaluate(()=>{
    // A cached client has no handoff methods. Falling back to its unbounded
    // next() is unsafe even when the Mac's handoff is currently valid.
    const api=window.jobPilotAgent!;
    Reflect.deleteProperty(api,'nextUntil');
    Reflect.deleteProperty(api,'nextDeferred');
    api.next=async()=>{throw Error('Attempted an unbounded claim');};
  });
  assert.equal(await processNext(page,'standby'),false);
  assert.equal(await processNext(page,'all',Date.now()+60_000),false);
  await assert.rejects(processNext(page),/Attempted an unbounded claim/,'The original runner still calls next()');
  for(const [input,stage] of [
    [{...credentials,uid:'unknown'},'authentication'],
    [{...credentials,idToken:token({aud:'another-project'})},'authentication'],
    [{...credentials,idToken:token({exp:1})},'authentication'],
    [{...credentials,started:0},'authorization'],
    [credentials,'authentication']
  ] as const){
    const test=await fresh();
    if (input===credentials) accepted=false;
    await assert.rejects(test.evaluate(s=>window.cloudDesk.start(s),input),new RegExp('failed at '+stage));
    assert.deepEqual(await test.evaluate(()=>[sessionStorage.length,!!window.jobPilotAgent]),[0,false]);
    await test.close();
  }
  assert.deepEqual(errors,[]);
  console.log('Isolated cloud desk passed temporary sign-in, scope, sync, history, blocked review, pause and rejection tests.');
} finally {
  await browser.close();
}
