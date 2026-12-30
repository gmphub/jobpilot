import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { build } from 'vite';

const host = process.env.FIRESTORE_EMULATOR_HOST;
assert.ok(host && /^127\.0\.0\.1:\d+$/.test(host), 'Only use the local demo Firestore emulator');
const origin = 'http://' + host;
const port = Number(host.split(':')[1]);
// Real pages, store, sync subscription and Firestore SDK. Only identity,
// app configuration and vacancy sources are fixtures. No sign-in or job site.
const bundle = await build({
  configFile: false, logLevel: 'error',
  plugins: [{
    name: 'sync-emulator', enforce: 'pre',
    resolveId(id, importer) {
      if (id === 'sync-test') return id;
      if (importer?.endsWith('/useScan.ts') && id === '../lib/sources') return 'fixture-source';
      if (['./firebase', '../lib/firebase'].includes(id) ||
          (importer?.endsWith('/firebaseSync.ts') && id === 'firebase/auth')) return 'demo-account';
    },
    load(id) {
      if (id === 'demo-account') return `
        import { initializeApp } from 'firebase/app';
        import { initializeFirestore, connectFirestoreEmulator } from 'firebase/firestore';
        import { OWNER_UIDS } from './src/lib/access';
        const OWNER_UID = OWNER_UIDS[0];
        export const firebaseAuth = { currentUser: { uid: OWNER_UID } };
        export const browserPopupRedirectResolver = {};
        export class GoogleAuthProvider { setCustomParameters() {} }
        export function onAuthStateChanged(auth, fn) { fn(auth.currentUser); return () => {}; }
        export function signInWithPopup() { throw Error('Sign-in disabled'); }
        export function signOut() {}
        export const firebaseDb = initializeFirestore(initializeApp({projectId:'demo-jobpilot'}),
          { ignoreUndefinedProperties: true, experimentalForceLongPolling: true });
        connectFirestoreEmulator(firebaseDb, '127.0.0.1', ${port}, {mockUserToken:{sub:OWNER_UID}});
      `;
      if (id === 'fixture-source') return `
        export { dedupeJobs, expiredHimalayas, getScheduledFeedHealth } from './src/lib/sources';
        import { makeJob } from './src/lib/sourceJob';
        export async function scanSources() {
          const job = makeJob({
            id:'fixture:sync', externalId:'sync', source:'Test board', title:'Learning Designer',
            company:'Test employer', location:'Remote worldwide', url:'https://employer.example/jobs/sync',
            description:'Work from anywhere. Design learning experiences with instructional design and e-learning.'
          });
          return [{ name:job.source, status:'ok', jobs:[job] }];
        }
      `;
      if (id === 'sync-test') return `
        import { createElement as h } from 'react';
        import { createRoot } from 'react-dom/client';
        import { MemoryRouter } from 'react-router-dom';
        import { Applications } from './src/pages/Applications';
        import { Dashboard } from './src/pages/Dashboard';
        import { Feed } from './src/pages/Feed';
        import { Pipeline } from './src/pages/Pipeline';
        import { useStore } from './src/store/useStore';
        import { startFirebaseSync } from './src/lib/firebaseSync';
        window.state = useStore.getState;
        window.addEventListener('jobpilot:firebase-status', e => window.syncStatus = e.detail.status);
        startFirebaseSync();
        const pages = { dashboard:Dashboard, feed:Feed, pipeline:Pipeline, applications:Applications };
        createRoot(document.querySelector('main')).render(h(MemoryRouter, null,
          Object.entries(pages).map(([id, Page]) => h('section', { id, key:id }, h(Page)))));
      `;
    }
  }],
  build: {write:false, rollupOptions:{input:'sync-test',output:{codeSplitting:false}}}
});
const entry = (Array.isArray(bundle) ? bundle[0] : bundle).output.find(item => item.type === 'chunk' && item.isEntry);
assert.ok(entry);
const browser = await chromium.launch();
const errors: string[] = [];
try {
  const pages = [];
  for (let n = 0; n < 3; n++) {
    const page = await browser.newPage();
    pages.push(page);
    page.setDefaultTimeout(15000);
    page.on('pageerror', err => errors.push(err.message));
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (url.href === origin + '/') return route.fulfill({ contentType:'text/html', body:'<main></main><script type="module" src="/test.js"></script>' });
      if (url.href === origin + '/test.js') return route.fulfill({contentType:'application/javascript',body:entry.code});
      return route.continue();
    });
    await page.goto(origin + '/');
    await page.waitForFunction(() => window.syncStatus === 'synced');
  }
  await Promise.all([
    pages[0].evaluate(() => window.state().updateProfile({name:'Recovery check'})),
    pages[1].evaluate(() => window.state().updateSettings({theme:'dark'}))
  ]);
  const check = () => Promise.all(pages.map(page => page.waitForFunction(() =>
    window.state().profile.name === 'Recovery check' && window.state().settings.theme === 'dark' && window.syncStatus === 'synced')));
  await check();
  await pages[2].reload();
  await check();
  await pages[2].evaluate(() => window.state().updateSettings({theme:'light'}));
  await Promise.all(pages.map(page => page.waitForFunction(() =>
    window.state().profile.name === 'Recovery check' && window.state().settings.theme === 'light' && window.syncStatus === 'synced')));
  // The actual Feed action only records the owner's manual submission.
  const scan = (page: typeof pages[number]) => page.locator('#feed header').getByRole('button', { name:'Scan sources' }).click();
  await scan(pages[0]);
  await pages[1].waitForFunction(() => window.state().jobs.some(job => job.id === 'fixture:sync'));
  const fresh = await pages[1].evaluate(() => window.state().jobs.find(job => job.id === 'fixture:sync'));
  assert.deepEqual(fresh.tags, []);
  assert.deepEqual(fresh.contacts, []);
  assert.deepEqual(fresh.timeline, []);
  assert.equal(fresh.description, '');
  assert.ok(fresh.score?.total >= 40, 'Rebuild missing feed scores on devices receiving a compact record');
  await Promise.all(pages.map(async page => {
    await page.locator('#feed').getByText(/^1 matching role \(/).waitFor();
    assert.equal(await page.locator('#dashboard .stat-value').first().textContent(), '1');
  }));
  await pages[1].locator('#feed').getByRole('button', {name:'Mark Learning Designer as applied and move it to the pipeline'}).click();
  const checkApplied = () => Promise.all(pages.map(async page => {
    await page.waitForFunction(() => window.state().jobs[0]?.status === 'applied' && window.syncStatus === 'synced');
    await page.locator('#feed').getByText(/^0 matching roles \(/).waitFor();
    assert.equal(await page.locator('#dashboard .stat-value').first().textContent(), '0');
    assert.equal(await page.locator('#feed .job-row').count(), 0);
    assert.deepEqual(await page.locator('[aria-label="Applied total"]').allTextContents(), ['1 Applied','1 Applied']);
    assert.equal(await page.locator('#pipeline .kanban-card').count(), 1);
    assert.equal(await page.locator('#applications tbody tr').count(), 1);
    assert.equal(await page.locator('#applications [data-label="Method"]').innerText(), 'Recorded');
    assert.deepEqual(await page.evaluate(() => window.state().jobs.map(job => [
      job.id, job.status, job.timeline.filter(event => event.id.endsWith('-applied')).length
    ])), [['fixture:sync','applied',1]]);
  }));
  await checkApplied();
  await Promise.all([pages[1].reload(), pages[0].reload()]);
  await checkApplied();
  await scan(pages[2]);
  await pages[2].waitForFunction(() => window.state().lastScan?.updated === 1 && window.state().lastScan.added === 0);
  await checkApplied();
  console.log('Manual Applied survived reload, cross-browser sync and rescan with one record and zero feed matches.');
  // Put a full local draft over the sync cap. A second client saves an
  // unrelated edit, forcing the summary back through the transaction and store.
  await pages[0].evaluate(() => {
    window.state().createApplicationDraft({
      id: 'draft:large', jobId: 'fixture:sync', updatedAt: new Date().toISOString(),
      answers: [{ id: 'long', value: 'x'.repeat(40000) }], formAnswers: []
    });
    window.state().updateProfile({ name: 'Large draft saved' });
  });
  await pages[1].waitForFunction(() => window.state().profile.name === 'Large draft saved' && window.syncStatus === 'synced');
  assert.equal(await pages[1].evaluate(() => window.state().applicationDrafts['draft:large']), undefined);
  await pages[1].evaluate(() => window.state().updateProfile({ name: 'Reverse edit' }));
  await pages[0].waitForFunction(() => window.state().profile.name === 'Reverse edit' && window.syncStatus === 'synced');
  await pages[0].reload();
  await pages[0].waitForFunction(() => window.syncStatus === 'synced' && window.state().profile.name === 'Reverse edit');
  assert.equal(await pages[0].evaluate(() => window.state().applicationDrafts['draft:large']?.answers[0].value), 'x'.repeat(40000));
  console.log('Oversized draft survived another client writing and the original client reloading.');
  assert.deepEqual(errors, []);
  console.log('Three isolated browser sessions converged after concurrent edits, reload and a reverse update.');
} finally { await browser.close(); }
