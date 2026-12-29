import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { build } from 'vite';
import { titleChoices, levelChoices, typeChoices } from '../src/lib/jobSearch.ts';

// Render the actual layout, pages, CSS and persistent store in an empty browser
// context. No account, external traffic, source scans or submission runner.
const entry = `
  import { createElement as h } from 'react';
  import { createRoot } from 'react-dom/client';
  import { BrowserRouter, Routes, Route } from 'react-router-dom';
  import './src/styles/global.css';
  import { Layout } from './src/components/Layout';
  import { Toaster } from './src/components/Toast';
  import { Applications } from './src/pages/Applications';
  import { Pipeline } from './src/pages/Pipeline';
  import { useStore } from './src/store/useStore';

  const state = useStore.getState();
  if (!state.jobs.some(job => job.id === 'example-1')) {
    function opening(id, company, title, status) {
      const url = 'https://jobs.lever.co/example/role-' + id;
      const date = '2026-03-0' + id + 'T09:00:00Z';
      const sent = ['applied', 'interview', 'rejected'].includes(status);
      return {
        id: 'example-' + id, company, title, status, url,
        location: 'Worldwide', remoteScope: 'worldwide', remoteEvidence: 'Worldwide',
        score: {total:90, components:[]}, employmentType:'Full-time',
        description: '', tags: [], contacts: [], notes: '', research: '',
        source: 'Example board', externalId: String(id), fetchedAt: date,
        applicationUrl: sent ? url : undefined, applicationUpdatedAt: sent ? date : undefined,
        timeline: sent ? [{ id: id+'-applied', date, label: 'Application sent' }] : []
      };
    }
    const applied = opening(1, 'Orchard Studios', 'Senior Product Designer', 'applied');
    const assisted = opening(2, 'Rowan Learning', 'Instructional Designer', 'interview');
    assisted.timeline.push({ id: '2-confirmation', date: assisted.applicationUpdatedAt,
      label: 'Assisted application. Employer confirmed receipt.' });
    useStore.setState({
      settings: { ...state.settings, scanOnOpen: false },
      jobs: [
        applied,
        { ...applied, id: 'example-alias', url: 'https://www.linkedin.com/jobs/view/1234567/' },
        assisted,
        opening(3, 'Fern Academy', 'Curriculum Designer', 'rejected'),
        opening(4, 'Saved only', 'UX Designer', 'saved'),
        { ...opening(5, 'Project only', 'UI Designer', 'applied'), opportunityChannel: 'freelance' },
        opening(6, 'Design Office', 'Senior Product Designer', 'new'),
        opening(7, 'Studio Nine', 'Junior Product Designer', 'new'),
        opening(8, 'Learning Club', 'Instructional Designer', 'new')
      ]
    });
  }
  window.__jobPilotWorkspaceHydrated = true;
  createRoot(document.getElementById('root')).render(
    h(BrowserRouter, { basename: '/jobpilot' },
      h(Routes, null, h(Route, { element: h(Layout) },
        h(Route, { path: '/pipeline', element: h(Pipeline) }),
        h(Route, { path: '/applications', element: h(Applications) }),
        h(Route, { path: '/applications/settings', element: h(Applications) }))),
      h(Toaster)));
`;

const fixture = 'applications-ui-fixture';
const result = await build({
  configFile: false,
  logLevel: 'error',
  base: '/jobpilot/',
  plugins: [{
    name: fixture,
    resolveId(id, importer) {
      if (id === fixture) return id;
      if (importer?.endsWith('/Layout.tsx') && id === '../lib/firebaseSync') return 'fixture-sync';
    },
    load(id) {
      if (id === fixture) return entry;
      if (id === 'fixture-sync') return `
        export function observeFirebaseUser() { return () => {}; }
        export function startFirebaseSync() {}
        export function stopFirebaseSync() {}
        export function signInToFirebase() {}
        export function signOutOfFirebase() {}
      `;
    }
  }],
  build: {
    write: false, assetsInlineLimit: 200000, cssCodeSplit: false,
    rollupOptions: { input: fixture, output: { codeSplitting: false } }
  }
});
const output = (Array.isArray(result) ? result[0] : result).output;
const js = output.find(asset => asset.type === 'chunk' && asset.isEntry);
const css = output.find(asset => asset.type === 'asset' && asset.fileName.endsWith('.css'));
assert.ok(js?.type === 'chunk' && css?.type === 'asset');
const html = '<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1">' +
  '<link rel="stylesheet" href="/fixture.css"><div id="root"></div><script type="module" src="/fixture.js"></script>';
const screenshots = process.env.JOBPILOT_SCREENSHOTS;
if (screenshots) await mkdir(screenshots, { recursive: true });
const history = 'http://localhost/jobpilot/applications';
const settings = history + '/settings';
const pipeline = 'http://localhost/jobpilot/pipeline';
const browser = await chromium.launch();
try {
  for (const width of [1440, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 900 }, reducedMotion: 'reduce', serviceWorkers: 'block' });
    page.setDefaultTimeout(5000);
    const errors: string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.route('**/*', route => {
      switch (route.request().url()) {
        case pipeline:
        case history:
        case settings: return route.fulfill({ contentType: 'text/html', body: html });
        case 'http://localhost/fixture.js': return route.fulfill({ contentType: 'text/javascript', body: js.code });
        case 'http://localhost/fixture.css': return route.fulfill({ contentType: 'text/css', body: css.source });
        default: return route.abort();
      }
    });
    async function inspect(view: string) {
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      if (screenshots) {
        await page.evaluate(() => window.scrollTo({top:0, left:0, behavior:'instant'}));
        // Let the sticky save bar sit below the last option in a whole-page capture.
        const viewport = page.viewportSize()!;
        const height = await page.evaluate(() => document.documentElement.scrollHeight);
        await page.setViewportSize({ width, height });
        await page.screenshot({ path:join(screenshots, view + '-' + width + '.png'), fullPage:true, animations:'disabled' });
        await page.setViewportSize(viewport);
      }
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      assert.ok(overflow <= 0,
        view + ' overflowed by ' + overflow + 'px at ' + width + 'px');
    }
    const table = page.getByRole('table', { name: 'Application history' });
    const rows = table.locator('tbody tr');
    const activeCount = page.locator('a[href="/jobpilot/pipeline"] .nav-count');
    const appliedCount = page.getByLabel('Applied total', { exact: true });
    const column = (stage: string) => page.locator('.kanban-col').filter({
      has: page.getByText(stage, { exact: true }).and(page.locator('.kanban-title'))
    });
    async function checkTotals(applied: number) {
      assert.equal(await activeCount.textContent(), '3',
        'active badge includes Saved, Applied and Interview without duplicates, rejected roles or proposals');
      assert.equal((await appliedCount.textContent())?.replace(/\s+/g, ' ').trim(), applied + ' Applied',
        'Applied total counts distinct openings in this stage across the full workspace');
    }
    async function checkPipeline(applied: number) {
      await appliedCount.waitFor();
      assert.equal(page.url(), pipeline);
      const expected = {Saved: 1, Tailoring: 0, Applied: applied, Interview: 2 - applied, Offer: 0, Rejected: 1};
      for (const [stage, count] of Object.entries(expected)) {
        const group = column(stage);
        assert.equal(await group.locator('.kanban-count').textContent(), String(count), stage + ' column total');
        assert.equal(await group.getByRole('article').count(), count, stage + ' distinct cards');
      }
      assert.equal(await page.getByRole('article').filter({ hasText: 'Orchard Studios' }).count(), 1);
      assert.equal(await column(applied ? 'Applied' : 'Interview').getByText('Orchard Studios').count(), 1);
      await checkTotals(applied);
    }
    async function checkHistory(applied = 1) {
      await table.waitFor();
      assert.equal(page.url(), history);
      await checkTotals(applied);
      assert.equal(await rows.count(), 3, 'one row per application, excluding saved jobs and proposals');
      assert.equal(await rows.filter({ hasText:'Orchard Studios' }).locator('td[data-label="Stage"]').textContent(),
        applied ? 'Applied' : 'Interview');
      assert.deepEqual(await rows.locator('th span').allTextContents(),
        ['Fern Academy', 'Rowan Learning', 'Orchard Studios'], 'newest first, regardless of search preferences');
      assert.deepEqual(await rows.locator('td[data-label="Method"]').allTextContents(),
        ['Recorded', 'Assisted', 'Recorded'], 'no automatic credit without verified receipt evidence');
      const interview = rows.filter({ hasText: 'Rowan Learning' });
      assert.equal(await interview.getByRole('link', {name:'Instructional Designer', exact:true}).getAttribute('href'),
        '/jobpilot/jobs/example-2');
      assert.equal(await interview.getByRole('link', {name:/Open posting/}).getAttribute('href'),
        'https://jobs.lever.co/example/role-2');
    }
    await page.goto(history);
    await checkHistory();
    await inspect('history');
    const search = page.getByLabel('Search applications');
    await search.fill('rOwAn');
    assert.equal(await rows.count(), 1);
    assert.match(await rows.innerText(), /Instructional Designer/);
    await checkTotals(1);
    await search.clear();
    await page.getByLabel('Stage', {exact:true}).selectOption({ label: 'Applied' });
    assert.equal(await rows.count(), 1);
    assert.match(await rows.innerText(), /Orchard Studios/);
    await search.fill('Rowan');
    assert.equal(await table.count(), 0, 'search intersects the selected stage');
    await checkTotals(1);
    await page.getByRole('button', {name: 'Clear filters'}).click();
    await checkHistory();

    await page.getByRole('link', { name: 'Apply settings', exact: true }).click();
    const save = page.getByRole('button', { name: 'Save preferences' });
    const discard = page.getByRole('button', { name: 'Discard changes' });
    const confirmed = page.getByRole('checkbox', { name: /Require a confirmed remote location/ });
    await save.waitFor();
    assert.equal(page.url(), settings);
    const groups = [
      ['Job titles', titleChoices, 'Product Designer'],
      ['Seniority', levelChoices, 'Senior'],
      ['Employment type', typeChoices, 'Full-time']
    ] as const;
    const feedCount = page.locator('a[href="/jobpilot/feed"] .nav-count');
    const product = page.getByRole('checkbox', {name:'Product Designer', exact:true});
    const junior = page.getByRole('checkbox', {name:'Junior', exact:true});
    assert.equal(await feedCount.textContent(), '3');
    await product.uncheck();
    await junior.uncheck();
    assert.equal(await feedCount.textContent(), '3', 'edits should not filter the feed before saving');
    await save.click();
    await page.reload();
    await save.waitFor();
    assert.ok(!await product.isChecked() && !await junior.isChecked());
    assert.equal(await feedCount.textContent(), '1', 'only Instructional Designer remains');
    await product.check();
    await junior.check();
    for (const [name, choices, selected] of groups) {
      const group = page.getByRole('group', {name});
      const clear = group.getByRole('button', {name:'Clear', exact:true});
      const all = group.getByRole('button', {name:'All', exact:true});
      assert.equal(await group.getByRole('checkbox',{checked:true}).count(), choices.length);
      await clear.click();
      assert.equal(await group.getByRole('checkbox',{checked:true}).count(), 0);
      assert.ok(await save.isDisabled(), 'empty groups must not silently broaden applications');
      await all.click();
      assert.equal(await group.getByRole('checkbox',{checked:true}).count(), choices.length);
      await clear.click();
      await group.getByRole('checkbox', {name:selected, exact:true}).check();
    }
    await confirmed.check();
    await inspect('apply-settings');
    await save.click();
    await page.reload();
    await save.waitFor();
    assert.equal(page.url(), settings);
    assert.ok(await confirmed.isChecked());
    for (const [name, , selected] of groups) {
      const group = page.getByRole('group', {name});
      assert.equal(await group.getByRole('checkbox',{checked:true}).count(), 1);
      assert.ok(await group.getByRole('checkbox', {name:selected, exact:true}).isChecked());
    }
    assert.equal(await feedCount.textContent(), '1', 'only Senior Product Designer remains');
    await junior.check();
    await discard.click();
    assert.equal(await junior.isChecked(), false);
    await page.getByRole('link', {name:'History', exact:true}).click();
    await checkHistory();
    await page.getByRole('link', {name:'View Pipeline', exact:true}).click();
    await checkPipeline(1);
    await inspect('pipeline');
    await page.getByRole('button', { name: 'Freelance proposals', exact: true }).click();
    await column('Proposal sent').getByText('Freelance project', { exact: true }).waitFor();
    assert.equal(await page.getByRole('article').count(), 1);
    assert.match(await column('Proposal sent').innerText(), /Project only/i);
    assert.equal(await appliedCount.count(), 0, 'proposal counts stay separate from employment');
    assert.equal(await activeCount.textContent(), '3');
    await page.getByRole('button', { name: 'Employment', exact: true }).click();
    await checkPipeline(1);
    await page.reload();
    await checkPipeline(1);
    const original = column('Applied').getByRole('article');
    const destination = column('Interview');
    if (width > 860) {
      await original.dragTo(destination, {sourcePosition:{x:8,y:8}, targetPosition:{x:12,y:12}});
    } else {
      // These columns cannot fit side by side on a phone. Exercise the same
      // React drag handlers without requiring native touch drag support.
      await original.dispatchEvent('dragstart');
      await destination.dispatchEvent('dragover');
      await destination.dispatchEvent('drop');
    }
    await destination.getByText('Orchard Studios').waitFor();
    await checkPipeline(0);
    await page.reload();
    await checkPipeline(0);
    await page.getByRole('link', {name:'Application history', exact:true}).click();
    await checkHistory(0);
    await page.reload();
    await checkHistory(0);
    assert.deepEqual(errors, []);
    await page.close();
    console.log('Application history, Pipeline count parity, stage moves and preferences passed at ' + width + 'px.');
  }
} finally {
  await browser.close();
}
