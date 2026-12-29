import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { build } from 'vite';

// Exercise real Settings, store and sync code against an in-memory Firebase
// boundary. The browser route allowlist below also blocks outbound traffic.
const result = await build({
  configFile: false, logLevel: 'error',
  plugins: [{
    name: 'settings-fixture', enforce: 'pre',
    resolveId(id, importer) {
      if (id === 'settings-fixture') return id;
      if (importer?.endsWith('/firebaseSync.ts') && ['firebase/auth', 'firebase/firestore', './firebase'].includes(id)) return 'fixture-db';
    },
    load(id) {
      if (id === 'fixture-db') return `
        export const firebaseAuth = { currentUser: { uid: 'fixture' } }, firebaseDb = {};
        export class GoogleAuthProvider { setCustomParameters() {} }
        export const browserPopupRedirectResolver = {};
        export function onAuthStateChanged(auth, fn) { fn(auth.currentUser); return () => {}; }
        export function signInWithPopup() { throw Error('No external sign-in'); }
        export function signOut() {}
        export function doc() { return 'fixture'; }
        let listener, remote;
        const snapshot = (data, pending) => ({
          exists: () => !!data, data: () => structuredClone(data),
          metadata: { hasPendingWrites: pending }
        });
        export async function getDocFromServer(){ return snapshot(remote,false); }
        export function onSnapshot(ref, fn) { listener = fn; return () => {}; }
        window.deliver = (data, pending = false) => {
          if (!pending) remote = data;
          listener(snapshot(data, pending));
        };
        window.commits = [];
        export async function runTransaction(db, fn) {
          if (window.failOnce) {
            window.failOnce = false;
            throw Object.assign(new Error('Simulated contention'), { code: 'aborted' });
          }
          await fn({
            get: async () => snapshot(remote, false),
            set: (ref, data) => {
              remote = structuredClone(data);
              window.commits.push(remote);
            }
          });
        }
      `;
      if (id === 'settings-fixture') return `
        import {createElement as h} from 'react';
        import {createRoot} from 'react-dom/client';
        import {MemoryRouter} from 'react-router-dom';
        import {Settings} from './src/pages/Settings';
        import {Toaster} from './src/components/Toast';
        import {startFirebaseSync,readExtensionProfile} from './src/lib/firebaseSync';
        window.connect = startFirebaseSync;
        window.readProfile = ()=>readExtensionProfile({uid:'fixture'});
        window.syncStates = [];
        window.addEventListener('jobpilot:firebase-status', e => window.syncStates.push(e.detail.status));
        createRoot(document.body).render(h('main', null, h(MemoryRouter, null, h(Settings)), h(Toaster)));
      `;
    }
  }],
  build: { write: false, rollupOptions: { input: 'settings-fixture', output: { codeSplitting: false } } }
});
const bundle = (Array.isArray(result) ? result[0] : result).output.find(item => item.type === 'chunk' && item.isEntry);
assert.ok(bundle);
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const serve = (route: import('playwright').Route) => {
    const url = route.request().url();
    if (url === 'http://localhost/') return route.fulfill({ contentType: 'text/html', body: '<body><script type="module" src="/test.js"></script></body>' });
    if (url === 'http://localhost/test.js') return route.fulfill({ contentType: 'application/javascript', body: bundle.code });
    return route.abort();
  };
  await page.route('**/*', serve);
  await page.goto('http://localhost/');
  // Exercise backup recovery only in this isolated, signed-out context.
  const nameField = (page: import('playwright').Page) => page.locator('.field').filter({ has: page.getByText('Name', { exact: true }) }).locator('input');
  const nameInput = nameField(page);
  assert.equal(await page.getByRole('link', {name:'Apply settings'}).getAttribute('href'), '/applications/settings');
  const portfolio = 'https://folio.invalid/work · https://second.invalid';
  await page.getByLabel(/Portfolio URLs in order/).fill(portfolio);
  await nameInput.fill('Recovery fixture');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export backup' }).click();
  const backupPath = await (await download).path();
  assert.ok(backupPath);
  await nameInput.fill('Keep until confirmed');
  await page.evaluate(() => window.connect());
  const cloud = { version: 2, state: {
    profile: { name: 'Before restore', updatedAt: '2025-01-01T00:00:00.000Z' },
    jobs: [{ id: 'deleted', source: 'Test' }], deletedJobIds: ['deleted']
  }};
  await page.evaluate(data => window.deliver(data), cloud);
  assert.equal(await page.evaluate(async ()=>(await window.readProfile()).name),'Before restore');
  console.log('Read-only extension profile decoded the database fixture');
  const restoreInput = page.locator('input[type=file][accept="application/json"]');
  for (const accept of [false, true]) {
    const handled = page.waitForEvent('dialog', { timeout: 5000 }).then(async dialog => {
      const warning = dialog.message();
      if (accept) await dialog.accept();
      else await dialog.dismiss();
      return warning;
    });
    await restoreInput.setInputFiles(backupPath);
    assert.match(await handled, /replaces your current jobs/);
    if (accept) await page.getByText('Backup restored', { exact: true }).waitFor({ timeout: 5000 });
    assert.equal(await nameInput.inputValue(), accept ? 'Recovery fixture' : 'Keep until confirmed');
  }
  await page.waitForFunction(() => window.commits.at(-1)?.state.profile.name === 'Recovery fixture');
  const committed = await page.evaluate(() => window.commits.at(-1));
  assert.equal(committed.state.profile.name, 'Recovery fixture');
  assert.equal(committed.state.jobs.length, 0, 'a tombstoned job cannot re-enter the cloud snapshot');
  const second = await browser.newPage();
  second.on('pageerror', error => errors.push(error.message));
  await second.route('**/*', serve);
  await second.goto('http://localhost/');
  await second.evaluate(data => { window.connect(); window.deliver(data); }, committed);
  await second.waitForFunction(() => document.querySelector('input')?.value === 'Recovery fixture');
  assert.equal(await nameField(second).inputValue(), 'Recovery fixture');
  assert.equal(await second.getByLabel(/Portfolio URLs in order/).inputValue(), portfolio, 'sync must preserve edited links and order');
  await second.evaluate(data => {
    data.state.profile.name = 'Pending write';
    data.state.profile.updatedAt = '2099-01-01T00:00:00.000Z';
    window.deliver(data, true);
  }, committed);
  await second.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(await nameField(second).inputValue(), 'Recovery fixture', 'pending snapshots must not replace the UI');
  // Simulate an edit followed by closing the page before the debounce timer.
  await nameField(second).fill('Local edit awaiting sync');
  await second.reload({ waitUntil: 'domcontentloaded' });
  await second.waitForFunction(() => document.querySelector('input')?.value === 'Local edit awaiting sync');
  await second.evaluate(data => { window.connect(); window.deliver(data); }, committed);
  assert.equal(await second.evaluate(() => window.syncStates.at(-1)), 'saving', 'stale server snapshot must not report synced');
  await second.waitForFunction(() => window.commits.at(-1)?.state.profile.name === 'Local edit awaiting sync');
  const recovered = await second.evaluate(() => window.commits.at(-1));
  await second.evaluate(data => window.deliver(data), recovered);
  assert.equal(await second.evaluate(() => window.syncStates.at(-1)), 'synced');
  await second.waitForTimeout(1000);
  assert.equal(await second.evaluate(() => window.commits.length), 1, 'server acknowledgement must not cause another write');
  // Check a separate preference-only change, including one failed transaction.
  const theme = recovered.state.settings.theme === 'dark' ? 'light' : 'dark';
  await second.getByRole('button', { name: theme, exact: true }).click();
  await second.reload({ waitUntil: 'domcontentloaded' });
  await second.evaluate(data => { window.failOnce = true; window.connect(); window.deliver(data); }, recovered);
  assert.equal(await second.evaluate(() => window.syncStates.at(-1)), 'saving');
  await second.waitForFunction(() => window.commits.length === 1);
  assert.equal(await second.evaluate(() => window.commits[0].state.settings.theme), theme);
  assert.equal(await second.evaluate(() => window.failOnce), false);
  assert.equal(await second.evaluate(() => window.syncStates.at(-1)), 'synced');
  await second.close();
  await page.reload({ waitUntil: 'networkidle' });
  assert.equal(await nameInput.inputValue(), 'Recovery fixture', 'restored profile survives reload');
  assert.deepEqual(errors, []);
  console.log('Backup retry, cross-context recovery, deletion and pending snapshot checks passed.');

} finally { await browser.close(); }
