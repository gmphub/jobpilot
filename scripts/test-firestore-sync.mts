import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { build } from 'vite';

const host = process.env.FIRESTORE_EMULATOR_HOST;
assert.ok(host && /^127\.0\.0\.1:\d+$/.test(host), 'Only use the local demo Firestore emulator');
const origin = 'http://' + host;
const port = Number(host.split(':')[1]);
// Use the real store, sync subscription and Firestore SDK. Only the identity
// and app configuration are fixtures. No production sign-in or job site.
const bundle = await build({
  configFile: false, logLevel: 'error',
  plugins: [{
    name: 'sync-emulator', enforce: 'pre',
    resolveId(id, importer) {
      if (id === 'sync-test') return id;
      if (importer?.endsWith('/firebaseSync.ts') && ['./firebase', 'firebase/auth'].includes(id)) return 'demo-account';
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
      if (id === 'sync-test') return `
        import { useStore } from './src/store/useStore';
        import { startFirebaseSync } from './src/lib/firebaseSync';
        window.state = useStore.getState;
        window.addEventListener('jobpilot:firebase-status', e => window.syncStatus = e.detail.status);
        startFirebaseSync();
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
      if (url.href === origin + '/') return route.fulfill({ contentType:'text/html', body:'<script type="module" src="/test.js"></script>' });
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
  // Only a synthetic local pipeline record. No application page is opened.
  await pages[0].evaluate(() => window.state().importState({ jobs: [{
    id: 'fixture:sync', source: 'Test board', title: 'Learning designer',
    company: 'Test employer', status: 'new', timeline: [], contacts: [], tags: [],
    description: 'Local description', fetchedAt: new Date().toISOString()
  }] }));
  await pages[1].waitForFunction(() => window.state().jobs.some(job => job.id === 'fixture:sync'));
  const fresh = await pages[1].evaluate(() => window.state().jobs.find(job => job.id === 'fixture:sync'));
  assert.deepEqual(fresh.tags, []);
  assert.deepEqual(fresh.contacts, []);
  assert.deepEqual(fresh.timeline, []);
  assert.equal(fresh.description, '');
  await pages[1].evaluate(() => window.state().updateJob('fixture:sync', {status:'applied'}));
  await Promise.all(pages.map(page => page.waitForFunction(() =>
    window.state().jobs.some(job => job.id === 'fixture:sync' && job.status === 'applied') && window.syncStatus === 'synced')));
  await pages[0].reload();
  await pages[0].waitForFunction(() => window.state().jobs[0]?.status === 'applied' && window.syncStatus === 'synced');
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
