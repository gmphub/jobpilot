import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { build } from 'vite';

const entry = `
  import { createElement as h } from 'react';
  import { createRoot } from 'react-dom/client';
  import { MemoryRouter, Routes, Route } from 'react-router-dom';
  import { useStore, defaultProfile } from './src/store/useStore';
  import { useEmployerReceipts } from './src/hooks/useEmployerReceipts';
  function Receipts() { useEmployerReceipts(); return null; }
  import { Dashboard } from './src/pages/Dashboard';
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
    { ...jobs[0], id: 'expired', url: 'https://board.test/pricing' },
    { ...jobs[0], id: 'premium', source: 'Remote OK', url: 'https://remoteok.com/remote-jobs/123' },
    { ...jobs[0], id: 'unrelated', title: 'Senior Data Scientist (Applied ML) - Canada' }
  );
  useStore.setState({
    profile: defaultProfile,
    jobs,
    irrelevantFeedback: [],
    settings: { ...useStore.getState().settings, includeUnknownRemote: true, scanOnOpen: false }
  });

  const root = document.createElement('div');
  document.body.appendChild(root);
  createRoot(root).render(h(MemoryRouter, { initialEntries: ['/'] },
    h(Receipts), h(Routes, null,
      h(Route, { path: '/', element: h(Dashboard) }),
      h(Route, { path: '/feed', element: h(Feed) })
    )
  ));
`;

const result = await build({
  configFile: false,
  logLevel: 'error',
  plugins: [{
    name: 'dashboard-feed-parity-fixture',
    resolveId(id) { if (id === 'dashboard-feed-parity-fixture') return id; },
    load(id) { if (id === 'dashboard-feed-parity-fixture') return entry; }
  }],
  build: { write: false, rollupOptions: { input: 'dashboard-feed-parity-fixture', output: { codeSplitting: false } } }
});
const bundle = (Array.isArray(result) ? result[0] : result).output.find(item => item.type === 'chunk' && item.isEntry);
assert.ok(bundle, 'the real Dashboard and Feed components must bundle');

const browser = await chromium.launch();
try {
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

  const openRoles = page.locator('.stat').filter({ hasText: 'Matching roles' }).locator('.stat-value');
  await openRoles.waitFor();
  assert.equal(await openRoles.textContent(), '—', 'Dashboard must not flash the stale local count while cloud hydration is pending');
  await page.getByText('Restoring your synced workspace…', { exact: true }).waitFor();

  await page.evaluate(() => {
    window.__jobPilotWorkspaceHydrated = true;
    window.dispatchEvent(new Event('jobpilot:workspace-hydrated'));
  });
  await page.waitForFunction(() => {
    const stat = Array.from(document.querySelectorAll('.stat')).find(el => el.textContent?.includes('Matching roles'));
    return stat?.querySelector('.stat-value')?.textContent === '4';
  });
  assert.equal(await openRoles.textContent(), '4', 'Dashboard shows only the four preference-matching roles after workspace hydration');

  const startSave = () => page.evaluate(async () => {
    window.dispatchEvent(new CustomEvent('jobpilot:firebase-status', { detail: { status: 'saving' } }));
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  await startSave();
  assert.equal(await openRoles.textContent(), '4', 'background saves keep the hydrated dashboard visible');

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
  assert.deepEqual(errors, [], 'Dashboard and Feed render without browser errors');

  console.log('Dashboard/Feed preference parity passed: 4 roles meet profile + 40% relevance threshold; sales excluded; hydration does not flash stale counts.');
} finally {
  await browser.close();
}
