import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { build } from 'vite';
import config from '../vite.config.ts';
import { validateFeed } from './validate-feed.mjs';

// Run the real PWA service worker, scan hook, persistence and source table
// against a loopback-only publisher. No private workspace or adapters.
const entry = `
  import { createElement as h } from 'react';
  import { createRoot } from 'react-dom/client';
  import { MemoryRouter } from 'react-router-dom';
  import { useScan } from './src/hooks/useScan';
  import { useStore } from './src/store/useStore';
  import { ScheduledFeedHealth } from './src/components/ScheduledFeedHealth';
  const state = useStore.getState();
  useStore.setState({
    settings: { ...state.settings, scanOnOpen: false, minScore: 0, notifyOnNewJobs: false,
      enabledSources: new Proxy({}, { get: () => false }) }
  });
  function Reader() {
    const report = useStore(s => s.lastScan);
    const jobs = useStore(s => s.jobs);
    const { run } = useScan();
    window.scan = async () => {
      await run(true);
      return useStore.getState().lastScan;
    };
    return h('main', {}, h(ScheduledFeedHealth, { report }),
      h('ul', {}, jobs.map(job => h('li', { key:job.id }, job.company))));
  }
  createRoot(document.querySelector('div')).render(h(MemoryRouter, {}, h(Reader)));
`;
const now = Date.now();
function snapshot(index: number, age: number, failure = '') {
  return {
    generatedAt: new Date(now - age).toISOString(),
    fetched:1, eligible:1, minScore:30, count:1, unknownRemoteCount:0, unknownRemoteCandidates:0, unknownRemoteJobs:[],
    sourceErrors: failure ? ['LinkedIn alert'] : [], sourceErrorCount: failure ? 1 : 0,
    sources: [
      { name:'Fixture Board', status:'ok', count:1 },
      failure ? { name:'LinkedIn alert', status:'error', message:failure } : { name:'LinkedIn alert', status:'ok', count:0 }
    ],
    jobs:[{ id:String(index), source:'Fixture Board', url:'https://example.test/jobs/' + index,
      title:'Instructional Designer', company:'Company ' + index, location:'Worldwide', remoteScope:'worldwide',
      description:'Remote instructional designer. Design digital learning for a worldwide team.', score:92 }]
  };
}
const previous = snapshot(1, 4 * 3_600_000);
const newest = snapshot(2, 60_000, 'Gmail token refresh failed: invalid_client');
const recovered = snapshot(3, 0, 'Gmail token refresh failed: invalid_grant');
validateFeed(previous);
validateFeed(newest, previous);
validateFeed(recovered, newest);
let current: unknown = previous;
const requests: string[] = [];
const root = await mkdtemp(join(tmpdir(), 'jobpilot-feed-refresh-'));
const dist = join(root, 'dist');
const mime: Record<string, string> = { '.js':'application/javascript', '.html':'text/html', '.css':'text/css', '.webmanifest':'application/manifest+json' };
const server = createServer(async (req, res) => {
  const url = new URL(req.url!, 'http://127.0.0.1');
  if (url.pathname === '/jobpilot/automation/jobs.json') {
    // Simulate an edge cache still serving the previous unversioned HTTP 200.
    requests.push(url.search);
    res.writeHead(200, { 'Content-Type':'application/json', 'Cache-Control':'public, max-age=3600' });
    return res.end(JSON.stringify(url.search ? current : previous));
  }
  if (url.pathname === '/api/relay/himalayas') return req.socket.destroy();
  const path = url.pathname.replace(/^\/jobpilot\//, '') || 'index.html';
  const file = await readFile(join(dist, path)).catch(() => undefined);
  res.writeHead(file ? 200 : 404, { 'Content-Type':mime[extname(path)] ?? 'application/octet-stream' });
  res.end(file);
});
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
try {
  await mkdir(join(root, 'public/automation'), { recursive:true });
  await writeFile(join(root, 'public/automation/jobs.json'), JSON.stringify(previous));
  await writeFile(join(root, 'index.html'), '<html><head></head><body><div></div><script type="module" src="/entry.ts"></script></body></html>');
  await writeFile(join(root, 'entry.ts'), entry);
  for (const dir of ['src','node_modules']) await symlink(resolve(dir), join(root, dir), 'dir');
  await build({ ...config, root, configFile:false, envDir:false, logLevel:'error', build:{ outDir:dist } });
  await new Promise<void>((ready, reject) => server.once('error', reject).listen(0, '127.0.0.1', ready));
  const address = server.address();
  assert(address && typeof address !== 'string');
  const origin = 'http://127.0.0.1:' + address.port;
  browser = await chromium.launch({ args:['--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] });
  const page = await browser.newPage();
  page.setDefaultTimeout(10_000);
  const external: string[] = [];
  const errors: string[] = [];
  page.on('request', request => { if (!request.url().startsWith(origin + '/')) external.push(new URL(request.url()).origin); });
  page.on('pageerror', err => errors.push(err.message));
  type Report = import('../src/types').ScanReport;
  const scan = async () => {
    await page.waitForFunction(() => 'scan' in window);
    return page.evaluate(() => (window as any).scan()) as Promise<Report>;
  };
  await page.goto(origin + '/jobpilot/');
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  assert.equal((await scan()).scheduledFeed?.generatedAt, previous.generatedAt);
  await page.getByText(/Scheduled feed is stale/).waitFor();
  await page.evaluate(async () => {
    const stale = await fetch('/jobpilot/automation/jobs.json');
    const cache = await caches.open('relay-job-cache');
    await cache.put('/jobpilot/automation/jobs.json', stale.clone());
    await cache.put('/api/relay/himalayas', stale);
  });
  current = newest;
  await page.reload();
  const report = await scan();
  assert.equal(report.scheduledFeed?.generatedAt, newest.generatedAt, 'Stale HTTP 200 masked the updated publication');
  assert.equal(report.scheduledFeed?.snapshotSource, 'pages');
  assert.equal(report.sources.find(s => s.name === 'Fixture Board')?.count, 1);
  assert((report.sources.find(s => s.name === 'Fixture Board')?.visibleCount ?? 0) > 0);
  assert.equal(report.sources.find(s => s.name === 'LinkedIn alert')?.status, 'error');
  await page.getByText('Company 2', { exact:true }).waitFor();
  assert.doesNotMatch(await page.locator('main').innerText(), /Scheduled feed is stale/);
  assert.match(await page.locator('main').innerText(), /1 of 2 sources failed/);
  assert.match(await page.locator('main').innerText(), /Gmail client/i);
  assert.equal(await page.evaluate(async () => fetch('/api/relay/himalayas').then(() => true, () => false)),
    false, 'A cached relay response hid a transport failure');
  const invalidJobs = [
    {company:{name:'Company 3'}}, {company:['Company 3']}, {location:{country:'Italy'}},
    {company:42}, {company:' '}, {location:42}, {id:123}, {title:' '},
    {remoteEvidence:{name:'Employer'}}, {remoteScope:'invalid'}, {active:'false'}, {id:[]},
    {url:'http://example.test/jobs/3'}, {url:'https://example.test/jobs'}, {url:'https://user:pass@example.test/jobs/3'},
    {applyUrl:'https://unverified.test/jobs/3'}
  ].map(patch => ({...recovered, jobs:[{...recovered.jobs[0],...patch}]}));
  for (const invalid of invalidJobs) {
    assert.throws(() => validateFeed(invalid, newest), 'CI must reject a job the PWA cannot load');
    assert.throws(() => validateFeed({ ...invalid, jobs:[], count:0, eligible:0,
      unknownRemoteJobs:invalid.jobs, unknownRemoteCount:1, unknownRemoteCandidates:1 }, newest),
      'The same validation must apply to unresolved remote jobs');
  }
  for (const bad of [previous, ...invalidJobs, { ...recovered, minScore:{} },
    { ...recovered, generatedAt:'broken' }, { ...recovered, generatedAt:new Date(now + 3_600_000).toISOString() },
    { ...recovered, sources:[null] }, { ...recovered, sources:[{...recovered.sources[0],name:' '},recovered.sources[1]] },
    { ...recovered, count:7 }, { ...recovered, jobs:[null] }, previous]) {
    assert.throws(() => validateFeed(bad, newest), 'Publication must fail before an unusable update reaches the PWA');
    current = bad;
    await page.reload();
    const failure = await scan();
    assert.equal(failure.sources.find(s => s.name === 'Scheduled feed')?.status, 'error');
    assert.equal(failure.scheduledFeed?.generatedAt, newest.generatedAt);
    assert.deepEqual(failure.scheduledFeed?.sources, []);
    await page.getByText('Company 2', { exact:true }).waitFor();
    assert.match(await page.locator('main').innerText(), /Scheduled feed update failed/);
  }
  current = recovered;
  const latest = await scan();
  assert.equal(latest.scheduledFeed?.generatedAt, recovered.generatedAt);
  await page.getByText('Company 3', { exact:true }).waitFor();
  assert.match(await page.locator('main').innerText(), /reconnect/i);
  await scan();
  assert.equal(await page.getByText('Company 3', { exact:true }).count(), 1);
  assert(requests.some(search => !search) && requests.some(search => search));
  assert.deepEqual(external, []);
  assert.deepEqual(errors, []);
  console.log('PWA refresh passed: validated publication, stale cache, persisted rollback protection, partial source outage, relay failure, recovery and deduplication.');
} finally {
  await browser?.close();
  server.closeAllConnections();
  server.close();
  await rm(root, { recursive:true, force:true });
}
