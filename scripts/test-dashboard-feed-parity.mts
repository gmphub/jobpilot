import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { build } from 'vite';

const entry = `
  import { createElement as h } from 'react';
  import { createRoot } from 'react-dom/client';
  import { MemoryRouter, Routes, Route } from 'react-router-dom';
  import { useStore, defaultProfile, defaultCv } from './src/store/useStore';
  import { useEmployerReceipts } from './src/hooks/useEmployerReceipts';
  function Receipts() { useEmployerReceipts(); return null; }
  import { CVStudio } from './src/pages/CVStudio';
  import { CoverLetter } from './src/pages/CoverLetter';
  import { Dashboard } from './src/pages/Dashboard';
  import { createDesk, filterKey, ready } from './src/lib/agentDesk';
  import { OWNER_UIDS } from './src/lib/access';
  import { applicationInbox } from './src/lib/applicationInbox';
  import { scheduledJobsFromSnapshot } from './src/lib/sources';
  import { availableJobs, scoreJob } from './src/lib/scoring';
  import { Feed } from './src/pages/Feed';

  window.__jobPilotFirebaseStatus = 'connecting';
  window.__jobPilotWorkspaceHydrated = false;

  const state = useStore.getState();
  state.mergeRemoteState({
    settings: { ...state.settings, minScore: 40, settingsUpdatedAt: '2026-12-20T00:00:00.000Z' }
  });

  const jobs = Array.from({ length: 51 }, (_, index) => ({
    id: 'fixture:role-' + index,
    source: 'Fixture',
    externalId: String(index),
    title: index === 4 ? 'Sales Executive' : 'Instructional Designer',
    company: 'Fixture Company ' + index,
    location: 'Worldwide',
    remoteScope: 'worldwide',
    remoteEvidence: 'Worldwide remote',
    url: 'https://jobs.lever.co/example/fixture-' + index,
    description: 'Design instructional learning experiences for a worldwide remote team.',
    tags: ['instructional design'],
    fetchedAt: '2026-12-20T00:00:00.000Z',
    status: 'new',
    notes: '',
    research: '',
    timeline: [],
    contacts: [],
    score: { total: index < 5 ? 60 : 20, components: [] }
  }));

  jobs.push(
    { ...jobs[5], id:'proposal', opportunityChannel:'freelance', status:'applied', followUpAt:'2020-01-01T10:00:00Z' },
    { ...jobs[5], id:'due', company:'Due Company', status:'applied', followUpAt:'2020-01-01T10:00:00Z' },
    { ...jobs[6], id:'later', company:'Future Company', status:'applied', followUpAt:'2100-01-01T10:00:00Z' },
    { ...jobs[0], id: 'expired', url: 'https://board.test/pricing' },
    { ...jobs[0], id: 'premium', source: 'Remote OK', url: 'https://remoteok.com/remote-jobs/123' },
    { ...jobs[0], id: 'unrelated', title: 'Senior Data Scientist (Applied ML) - Canada' }
  );
  useStore.setState({
    profile: defaultProfile,
    cvs: [{ ...defaultCv, id:'test-master', isMaster:true }],
    jobs,
    irrelevantFeedback: [],
    lastScan: {
      finishedAt: new Date().toISOString(),
      sources: [{name:'Fixture', status:'ok', count:51, visibleCount:9}],
      scheduledFeed: { sources: [
        {name:'Aquent', status:'error', message:'HTTP 502'},
        {name:'LinkedIn alert', status:'error', message:'Gmail API HTTP 503'}
      ] }
    },
    settings: { ...useStore.getState().settings, includeUnknownRemote: true, scanOnOpen: false }
  });

  if (window.parityCase) {
    // The old counter treated all 95 cached rows as visible. The restored
    // profile excludes every one. Do not flash 95 while the cloud loads.
    const stale = Array.from({length:95}, (_,i) => ({
      ...jobs[0], id:'old:'+i, company:'Company '+i, url:'https://jobs.lever.co/fixture/r'+i
    }));
    useStore.setState({jobs:stale});
    window.restoreParity = () => {
      const current = stale.map((j,i) => i%2 ? {...j,score:{total:39}} :
        {...j,location:'Canada only',remoteScope:'country'});
      if (window.parityCase === 'duplicates') {
        current[0] = {...stale[0],score:{total:40}};
        current[1] = {...stale[0],id:'copy',source:'Another board',url:'https://example.test/other/61',
          applyUrl:stale[0].url+'/apply',score:{total:85}};
        current[2] = {...stale[2],status:'applied',applicationUrl:stale[2].url};
        current[3] = {...stale[2],id:'applied-copy',url:stale[2].url+'?utm_source=alert'};
      }
      useStore.setState({jobs:current});
      window.__jobPilotWorkspaceHydrated = true;
      window.__jobPilotFirebaseStatus = 'synced';
      window.dispatchEvent(new Event('jobpilot:workspace-hydrated'));
      return current.length;
    };
    window.repeatDiscovery = async () => {
      const uid=OWNER_UIDS[0];
      const firstSeenAt = new Date(Date.now()-10000).toISOString();
      const employer = {...stale[0],company:'Fixture',firstSeenAt};
      const board = {...employer,id:'copy',source:'Another board',url:'https://example.test/other/61',applyUrl:employer.url+'/apply'};
      useStore.setState({jobs:[],profile:{...defaultProfile,name:'Example Candidate',email:'candidate@example.test',
        experiences:[],education:[],languages:[],certifications:[],summary:'',skills:['instructional design']}});
      const policy = {enabled:true,uid,started:Date.now()-60000,generation:'fixture',filterKey:await filterKey(useStore.getState())};
      if (!ready(uid)) throw Error('The isolated desktop fixture did not hydrate.');
      const rows = [];
      let scans = 0;
      const queue = {
        watch(cb) { cb(policy,rows.slice()); return () => {}; },
        async enqueue(input) { rows.push({...input,uid,started:policy.started,state:'queued'}); },
        async claim() { return null; }
      };
      for (let i=0;i<2;i++) {
        const desk = createDesk(uid,async () => {
          scans++;
          useStore.getState().upsertJobs(i ? [board,employer] : [employer,board]);
        },queue);
        try {
          if (await desk.next() || await desk.next()) throw Error('Discovery must never dispatch a task.');
        } finally { desk.stop(); }
      }
      return {scans,keys:rows.map(r=>r.key),tasks:rows.map(r=>r.jobId)};
    };
  }
  if (window.snapshotInput) {
    const {snapshot,includeUnknownRemote}=window.snapshotInput;
    const fresh=scheduledJobsFromSnapshot(snapshot).map(job=>({
      ...job,score:scoreJob(job, defaultProfile, {remoteOnly:defaultProfile.remoteOnly})
    }));
    const settings={...useStore.getState().settings,includeUnknownRemote,minScore:40};
    useStore.setState({jobs:fresh,settings,lastScan:undefined});
    window.expectedIds=applicationInbox(fresh).select(availableJobs(fresh,defaultProfile,[],{includeUnknownRemote,minScore:40})).map(j=>j.id).sort();
    window.expectedCount=window.expectedIds.length;
    window.__jobPilotWorkspaceHydrated=true;
  }
  if (window.location.pathname === '/cv') {
    useStore.setState({cvs:[{...defaultCv, id:'example-upload',isMaster:false,
      label:'Example original', source:'upload', fileName:'Fixture.pdf', localDataUrl:undefined,
      storageStatus:'cloud-available', storageUrl:'https://jobpilot-cvs.cyclicgmp.workers.dev/cv/cvs/demo/fixture.pdf'}]});
    window.cvDigest = () => useStore.getState().cvs[0].storageSha256;
  }
  const root = document.createElement('div');
  document.body.appendChild(root);
  createRoot(root).render(h(MemoryRouter, { initialEntries: [window.location.pathname === '/cv' ? '/cv' : window.location.hash ? '/cover-letter?document=cv' + window.location.hash : '/'] },
    h(Receipts), h(Routes, null,
      h(Route, { path: '/cv', element: h(CVStudio) }),
      h(Route, { path: '/cover-letter', element: h(CoverLetter) }),
      h(Route, { path: '/', element: h(Dashboard) }),
      h(Route, { path: '/feed', element: h(Feed) })
    )
  ));
`;

const result = await build({
  configFile: false,
  logLevel: 'error',
  plugins: [{
    name: 'dashboard-feed-parity-fixture', enforce: 'pre',
    resolveId(id) {
      if (id === 'dashboard-feed-parity-fixture') return id;
      if (id === './firebase' || id === '../lib/firebase') return 'fixture-firebase';
    },
    load(id) {
      if (id === 'dashboard-feed-parity-fixture') return entry;
      if (id === 'fixture-firebase') return `import {OWNER_UIDS} from './src/lib/access';
        export const firebaseAuth={currentUser:{uid:OWNER_UIDS[0],getIdToken:async()=>"fixture"}}, firebaseDb={};`;
    }
  }],
  build: { write: false, rollupOptions: { input: 'dashboard-feed-parity-fixture', output: { codeSplitting: false } } }
});
const bundle = (Array.isArray(result) ? result[0] : result).output.find(item => item.type === 'chunk' && item.isEntry);
assert.ok(bundle, 'the real Dashboard and Feed components must bundle');

const browser = await chromium.launch();
try {
  const cvPage=await browser.newPage();
  const pdf=Buffer.from('%PDF-1.4 example document');
  const requests:string[]=[];
  cvPage.on('pageerror',e=>console.error(e.message));
  await cvPage.route('**/*',route=>{
    const url=route.request().url();
    if(url==='http://localhost/cv') return route.fulfill({contentType:'text/html',body:'<body><script type="module" src="/test.js"></script></body>'});
    if(url==='http://localhost/test.js') return route.fulfill({contentType:'application/javascript',body:bundle.code});
    requests.push(route.request().method());
    if(url.endsWith('/cv/cvs/demo/fixture.pdf') && route.request().method()==='GET') return route.fulfill({
      contentType:'application/pdf',body:pdf,headers:{'access-control-allow-origin':'*'}});
    return route.abort();
  });
  await cvPage.goto('http://localhost/cv');
  const choose=cvPage.getByLabel('Compare original PDF for Example original');
  await choose.waitFor({timeout:5000});
  await choose.setInputFiles({name:'Fixture.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4 changed document')});
  await cvPage.getByRole('button',{name:'Verify cloud',exact:true}).waitFor({timeout:6000});
  assert.equal(await cvPage.evaluate(()=>Reflect.get(window,'cvDigest')()),undefined);
  await choose.setInputFiles({name:'Fixture.pdf',mimeType:'application/pdf',buffer:pdf});
  await cvPage.getByText('Cloud verified',{exact:true}).waitFor({timeout:6000});
  assert.equal(await cvPage.evaluate(()=>Reflect.get(window,'cvDigest')()),(await import('node:crypto')).createHash('sha256').update(pdf).digest('hex'));
  assert.deepEqual(requests,['GET','GET']);
  await cvPage.close();
  console.log('Legacy CV comparison rejected changed bytes and verified the original without upload.');
  const page = await browser.newPage();
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => localStorage.clear());
  await page.route('**/*', route => {
    const url = route.request().url();
    if (url === 'http://localhost/') {
      return route.fulfill({ contentType: 'text/html', body: '<body><script type="module" src="/test.js"></script></body>' });
    }
    if (url === 'http://localhost/test.js') {
      return route.fulfill({ contentType: 'application/javascript', body: bundle.code });
    }
    return route.abort();
  });
  await page.goto('http://localhost/');

  const collectedRoles = page.locator('.stat').filter({ hasText: 'Relevant roles' }).locator('.stat-value');
  await collectedRoles.waitFor();
  assert.equal(await collectedRoles.textContent(), '—', 'Dashboard must not flash the stale local count while cloud hydration is pending');
  await page.getByText('Restoring your synced workspace…', { exact: true }).waitFor();

  assert.equal(await page.getByText('Due Company', {exact:true}).count(), 0);
  assert.equal(await page.getByText('In feed', {exact:true}).count(), 0);
  await page.evaluate(() => {
    window.__jobPilotWorkspaceHydrated = true;
    window.dispatchEvent(new Event('jobpilot:workspace-hydrated'));
  });
  await page.waitForFunction(() => {
    const stat = Array.from(document.querySelectorAll('.stat')).find(el => el.textContent?.includes('Relevant roles'));
    return stat?.querySelector('.stat-value')?.textContent === '4';
  });
  assert.equal(await collectedRoles.textContent(), '4', 'Dashboard count matches the four roles visible in the filtered Job Feed');
  assert.match(await page.locator('.stat').filter({ hasText: 'Relevant roles' }).textContent() || '', /Match your target roles, exclusions, location and 40% relevance threshold/, 'Dashboard explains why collected roles differ from qualified new matches');

  assert.equal(await page.getByText('Due Company', {exact:true}).count(), 1);
  assert.equal(await page.getByText('Future Company', {exact:true}).count(), 0);
  assert.equal(await page.getByText('applied 2', { exact: true }).count(), 1, 'exclude freelance proposals from employment totals');
  const sourceRow = page.getByRole('row').filter({ hasText: 'Fixture' });
  assert.equal(await sourceRow.getByRole('link', {name:'4', exact:true}).count(), 1);
  for (const label of ['Aquent', 'LinkedIn alert']) {
    assert.equal(await page.getByRole('row').filter({hasText:label}).getByText('error', {exact:true}).count(), 1);
  }
  assert.equal(await page.getByText(/Google rejected Gmail access/).count(), 0);
  const startSave = () => page.evaluate(async () => {
    window.dispatchEvent(new CustomEvent('jobpilot:firebase-status', { detail: { status: 'saving' } }));
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  await startSave();
  assert.equal(await collectedRoles.textContent(), '4', 'background saves keep relevant-role totals stable');

  await page.getByRole('link', { name: /Open job feed/ }).click();
  await page.getByText('4 matching roles (minimum relevance 40%)', { exact: true }).waitFor();
  assert.equal(await page.locator('.job-row').count(), 4, 'Feed shows only the four roles meeting the 40% relevance threshold');
  assert.equal(await page.getByLabel('Minimum score').inputValue(), '40', 'the intentional 40% relevance floor is preserved');
  await startSave();
  assert.equal(await page.locator('.job-row').count(), 4, 'background saves keep the hydrated feed visible');
  const pane = page.locator('.feed-aside');
  await pane.getByRole('button', { name: /Not relevant/i }).click();
  await pane.getByRole('menuitem', { name: /Closed \/ not interested/i }).click();
  await page.getByText('3 matching roles (minimum relevance 40%)', { exact: true }).waitFor();
  assert.equal(await page.locator('.job-row').count(), 3);
  const receipt = (url: string) => page.evaluate(url => !window.dispatchEvent(new CustomEvent(
    'jobpilot:employer-confirmed', {cancelable:true, detail:JSON.stringify({url,at:Date.now()})}
  )), url);
  assert.equal(await receipt('https://jobs.lever.co/other/fixture-2/apply'), false);
  assert.equal(await receipt('https://jobs.lever.co/example/thanks'), false);
  const target = await page.locator('.job-row a[href^="https://jobs.lever.co/"]').first().getAttribute('href');
  assert.ok(target);
  assert.equal(await receipt(target + '/apply?utm_source=fixture'), true);
  await page.getByText('2 matching roles (minimum relevance 40%)', {exact:true}).waitFor();
  assert.equal(await receipt(target), true, 'repeat confirmation acknowledged without removing any other role');
  assert.equal(await page.locator('.job-row').count(), 2);
  // Document deep links wait for workspace hydration and match the exact posting.
  await page.goto('http://localhost/#posting=https%3A%2F%2Fjobs.lever.co%2Fexample%2Ffixture-2%2Fapply');
  await page.reload();
  await page.getByText('Checking the signed-in cloud workspace').waitFor({timeout:5000});
  await page.evaluate(() => {
    window.__jobPilotWorkspaceHydrated = true;
    window.dispatchEvent(new Event('jobpilot:workspace-hydrated'));
  });
  const picker = page.getByLabel('Select job');
  await picker.waitFor({timeout:5000});
  assert.equal(await picker.inputValue(),'fixture:role-2');
  await page.waitForFunction(()=>document.querySelector('textarea')?.value.includes('Fixture Company 2'));
  const [download] = await Promise.all([
    page.waitForEvent('download',{timeout:5000}),
    page.getByRole('button',{name:'Download tailored CV'}).click({timeout:5000})
  ]);
  assert.match(download.suggestedFilename(),/Fixture_Company_2.pdf$/);
  const bytes = await (await import('node:fs/promises')).readFile(await download.path());
  assert.equal(bytes.subarray(0,5).toString(),'%PDF-');
  await picker.selectOption('fixture:role-3');
  await page.waitForFunction(()=>document.querySelector('textarea')?.value.includes('Fixture Company 3'));
  await page.goto('http://localhost/#posting=https%3A%2F%2Fjobs.lever.co%2Funknown%2Ffixture-2%2Fapply');
  await page.reload();
  await page.getByText('Checking the signed-in cloud workspace').waitFor({timeout:5000});
  await page.evaluate(() => {
    window.__jobPilotWorkspaceHydrated = true;
    window.dispatchEvent(new Event('jobpilot:workspace-hydrated'));
  });
  await picker.waitFor({timeout:5000});
  assert.equal(await picker.inputValue(),'','unmatched posting must not select the first job');
  assert.equal(await page.getByRole('button',{name:'Download tailored CV'}).count(),0);
  assert.deepEqual(errors, [], 'Dashboard and Feed render without browser errors');

  const feedIds = async (target: typeof page) => target.locator('[data-job-id]').evaluateAll(nodes =>
    nodes.map(node => node.getAttribute('data-job-id')).sort());
  for (const parityCase of ['zero','duplicates']) {
    const fixture = await browser.newPage();
    const unexpected: string[] = [];
    fixture.on('pageerror',error => errors.push(error.message));
    await fixture.addInitScript(mode => Object.assign(window,{parityCase:mode}),parityCase);
    await fixture.route('**/*',route => {
      const url = route.request().url();
      if (url === 'http://localhost/') return route.fulfill({ contentType:'text/html', body:'<body><script type="module" src="/test.js"></script></body>' });
      if (url === 'http://localhost/test.js') return route.fulfill({ contentType:'application/javascript', body:bundle.code });
      if (url === 'http://localhost/automation/history.json' && route.request().method()==='GET') return route.fulfill({json:[]});
      unexpected.push(route.request().method()+' '+new URL(url).origin);
      return route.abort();
    });
    await fixture.goto('http://localhost/');
    const count = fixture.locator('.stat').filter({ hasText:'Relevant roles' }).locator('.stat-value');
    await count.waitFor({timeout:5000});
    assert.equal(await count.textContent(),'—','no stale totals');
    assert.equal(await fixture.evaluate(() => Reflect.get(window,'restoreParity')()),95);
    const expected = parityCase==='zero' ? [] : ['old:0'];
    await fixture.waitForFunction(value=>Array.from(document.querySelectorAll('.stat')).some(el=>
      el.textContent?.includes('Relevant roles') && el.querySelector('.stat-value')?.textContent===value),
      String(expected.length),{timeout:5000});
    const dashboardIds = await fixture.locator('.job-row a[href^="/jobs/"]').evaluateAll(links =>
      links.map(link=>decodeURIComponent(link.getAttribute('href')!.slice(6))).sort());
    assert.deepEqual(dashboardIds,expected);
    assert.equal(await fixture.getByRole('row').filter({hasText:'Aquent'}).getByText('error',{exact:true}).count(),1);
    await fixture.getByRole('link',{name:/Open job feed/}).click();
    await fixture.getByLabel('Minimum score').waitFor();
    assert.deepEqual(await feedIds(fixture),dashboardIds,'Feed IDs must match the Dashboard before any local filter');
    if (expected.length) {
      await fixture.getByLabel('Source',{exact:true}).selectOption('Another board');
      assert.deepEqual(await feedIds(fixture),[],'a source filter cannot resurrect a duplicate');
      await fixture.getByLabel('Source',{exact:true}).selectOption('all');
      await fixture.getByLabel('Minimum score').selectOption('80');
      assert.deepEqual(await feedIds(fixture),['copy'],'an explicit higher floor excludes the 40% row');
      await fixture.getByLabel('Minimum score').selectOption('40');
      assert.deepEqual(await feedIds(fixture),dashboardIds);
      const result = await fixture.evaluate(() => Reflect.get(window,'repeatDiscovery')());
      assert.equal(result.scans,2);
      assert.equal(result.keys.length,1);
      assert.deepEqual(result.tasks,['old:0']);
      assert.deepEqual(await feedIds(fixture),['old:0']);
    } else await fixture.getByText('No roles match these filters',{exact:true}).waitFor();
    assert.deepEqual(unexpected,[]);
    assert.deepEqual(errors,[]);
    console.log('95 cached rows, Dashboard and Feed IDs:',dashboardIds,'case',parityCase);
    await fixture.close();
  }

  // Exercise the same rendered components with the actual scheduled feed, independently of the synthetic cases above.
  const snapshot=JSON.parse(await readFile('public/automation/jobs.json','utf8'));
  assert.equal(snapshot.jobs.length,snapshot.count);
  assert.equal(snapshot.unknownRemoteJobs.length,snapshot.unknownRemoteCount);
  for(const includeUnknownRemote of [false,true]){
    const live=await browser.newPage();
    live.on('pageerror',error=>errors.push(error.message));
    await live.addInitScript(input=>{Object.assign(window,{snapshotInput:input});},{snapshot,includeUnknownRemote});
    await live.route('**/*',route=>{
      const url=route.request().url();
      if(url==='http://localhost/')return route.fulfill({contentType:'text/html',body:'<body><script type="module" src="/test.js"></script></body>'});
      if(url==='http://localhost/test.js')return route.fulfill({contentType:'application/javascript',body:bundle.code});
      return route.abort();
    });
    await live.goto('http://localhost/');
    const count=await live.evaluate(()=>Reflect.get(window,'expectedCount'));
    assert.equal(typeof count,'number');
    const stat=live.locator('.stat').filter({hasText:'Relevant roles'}).locator('.stat-value');
    await stat.waitFor({timeout:10000});
    assert.equal(await stat.textContent(),String(count));
    await live.getByRole('link',{name:/Open job feed/}).click();
    await live.getByText(count+' matching role'+(count===1?'':'s')+' (minimum relevance 40%)',{exact:true}).waitFor({timeout:10000});
    const rows=await live.locator('.job-row').count();
    assert.equal(rows,count);
    assert.deepEqual(await feedIds(live),await live.evaluate(()=>Reflect.get(window,'expectedIds')));
    assert.deepEqual(errors,[]);
    console.log('Scheduled snapshot parity',snapshot.generatedAt,'includeUnknownRemote',includeUnknownRemote,'dashboard',count,'feed',rows);
    await live.close();
  }

  console.log('Dashboard/Feed parity passed: 4 profile-matching roles are shown without inflating the count with unrelated collected listings; sales excluded; hydration does not flash stale counts.');
} finally {
  await browser.close();
}
