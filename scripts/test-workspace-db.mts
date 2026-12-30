/** Exercise the real browser storage and Zustand boot path without Firebase or a user profile. */
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { chromium, type Page } from 'playwright';
import { build } from 'vite';

const origin = 'http://localhost';
const key = 'gmp-jobpilot-v1';
const legacy = JSON.stringify({ version: 8, state: {
  jobs: [{ id: 'one', title: 'Designer', company: 'Fixture', source: 'Test',
    url: 'https://example.test/one', status: 'saved', notes: 'Keep this' }],
  settings: { theme: 'dark' },
  cvs: [{ id: 'user-cv', label: 'Local', localDataUrl: 'data:application/pdf;base64,JVBERg==' }],
  applicationDrafts: { one: { id: 'one', notes: 'a'.repeat(40_000) } }
} });
const earlier = JSON.stringify({ ...JSON.parse(legacy), version: 7 });
const compressed = 'jp-gzip-1:' + gzipSync(legacy).toString('base64');

const entry = `
  import { prepareBrowserWorkspace, waitForLocalSave, localSaveFailed, localSaveStatus } from './src/lib/localWorkspace';
  async function boot() {
    try { await prepareBrowserWorkspace(); }
    catch { document.body.textContent = 'blocked'; return; }
    const { useStore } = await import('./src/store/useStore');
    const { buildBackupPayload } = await import('./src/lib/backup');
    const { applicationView } = await import('./src/lib/applicationHistory');
    await waitForLocalSave();
    if (!useStore.persist.hasHydrated()) throw Error('Store was not hydrated before first render');
    window.fixture = { useStore, localSaveFailed, localSaveStatus, buildBackupPayload, applicationView };
    document.body.textContent = 'ready';
  }
  boot();
`;
// Keep module boundaries so the store is evaluated only after the local snapshot has loaded.
const result = await build({
  configFile: false, logLevel: 'error',
  plugins: [{
    name: 'workspace-db-fixture',
    resolveId(id) { if (id === 'fixture') return id; },
    load(id) { if (id === 'fixture') return entry; }
  }],
  build: { write: false, rollupOptions: { input: 'fixture' } }
});
const chunks = (Array.isArray(result) ? result[0] : result).output.filter(item => item.type === 'chunk');
const main = chunks.find(chunk => chunk.isEntry);
assert.ok(main);
const scripts = new Map(chunks.map(chunk => [origin + '/' + chunk.fileName, chunk.code]));

async function check(page: Page, initial: string, digest?: string, notes = 'Keep this') {
  await page.getByText('ready', { exact: true }).waitFor();
  const actual = await page.evaluate(async key => {
    const { buildBackupPayload, applicationView, localSaveFailed } = Reflect.get(window, 'fixture');
    const { jobs, settings, cvs, applicationDrafts } = buildBackupPayload();
    const view = applicationView(jobs);
    const bytes = new TextEncoder().encode(jobs[0].description);
    return {
      prior: localStorage.getItem(key), unrelated: localStorage.getItem('unrelated'),
      saved: !localSaveFailed(), theme: settings.theme, notes: jobs[0].notes,
      pipeline: view.pipeline.map((job: { status: string }) => job.status), applied: view.appliedCount,
      cv: cvs[0].localDataUrl, draft: applicationDrafts.one.notes.length,
      hash: bytes.length ? Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))) : null
    };
  }, key);
  assert.deepEqual(actual, {
    prior: initial, unrelated: 'retained', saved: true, theme: digest ? 'light' : 'dark', notes,
    pipeline: [digest ? 'applied' : 'saved'], applied: digest ? 1 : 0,
    cv: 'data:application/pdf;base64,JVBERg==', draft: 40_000,
    hash: digest ? Array.from(Buffer.from(digest, 'hex')) : null
  });
}

const browser = await chromium.launch();
const errors: string[] = [];
try {
  for (const initial of [earlier, legacy, 'jp-gzip-1:broken', compressed]) {
    const context = await browser.newContext({ offline: true, serviceWorkers: 'block',
      storageState: { cookies: [], origins: [{ origin, localStorage: [
        { name: key, value: initial }, { name: 'unrelated', value: 'retained' }
      ] }] }
    });
    context.on('page', page => page.on('pageerror', e => errors.push(e.message)));
    await context.route('**/*', route => {
      const url = route.request().url();
      if (url === origin + '/') return route.fulfill({ contentType: 'text/html',
        body: '<body><script type="module" src="/' + main.fileName + '"></script></body>' });
      if (scripts.has(url)) return route.fulfill({ contentType: 'application/javascript', body: scripts.get(url) });
      errors.push('Unexpected request ' + url);
      return route.abort();
    });
    const page = await context.newPage();
    await page.goto(origin);
    if (initial !== compressed) {
      if (initial === legacy || initial === earlier) {
        await check(page, initial);
        // An intentional clear must not resurrect the preserved legacy key on next startup.
        await page.evaluate(() => Reflect.get(window, 'fixture').useStore.persist.clearStorage());
        await page.waitForFunction(() => Reflect.get(window, 'fixture').localSaveStatus() === 'saved');
        await page.reload();
        await page.getByText('ready', { exact: true }).waitFor();
        assert.equal(await page.evaluate(() => Reflect.get(window, 'fixture').useStore.getState().jobs.length), 0);
        assert.equal(await page.evaluate(key => localStorage.getItem(key), key), initial);
      } else {
        await page.getByText('blocked').waitFor();
        assert.equal(await page.evaluate(key => localStorage.getItem(key), key), initial);
      }
      await context.close();
      continue;
    }
    await check(page, initial);

    // Incompressible text exceeds Chromium's quota even in the old dense gzip + base64 format.
    const description = randomBytes(5 * 1024 * 1024).toString('base64') + ' · 📚';
    assert.ok(gzipSync(description).toString('base64').length > 5 * 1024 * 1024);
    const digest = createHash('sha256').update(description).digest('hex');
    const quotaError = await page.evaluate(async description => {
      let quotaError = '';
      try { localStorage.setItem('oversize', description); }
      catch (error) { quotaError = (error as DOMException).name; }
      sessionStorage.setItem('test-session', 'retained');
      const { useStore } = Reflect.get(window, 'fixture');
      const state = useStore.getState();
      state.updateSettings({ theme: 'light' });
      state.setJobStatus('one', 'applied');
      await useStore.setState({ jobs: [{ ...useStore.getState().jobs[0], description }] });
      return quotaError;
    }, description);
    assert.equal(quotaError, 'QuotaExceededError');
    await page.waitForFunction(() => Reflect.get(window, 'fixture').localSaveStatus() === 'saved');
    await page.reload();
    await check(page, initial, digest);
    assert.equal(await page.evaluate(() => sessionStorage.getItem('test-session')), 'retained');

    // A burst during a large scan should commit the first and newest
    // complete snapshots only. All callers wait for the newest transaction.
    const writes = await page.evaluate(async key => {
      const { useStore, localSaveStatus } = Reflect.get(window, 'fixture');
      const original = IDBObjectStore.prototype.put;
      let count = 0;
      IDBObjectStore.prototype.put = function (...args) {
        if (this.name === 'snapshots' && args[1] === key) count++;
        return original.apply(this, args);
      };
      try {
        const first = useStore.setState({});
        for (const notes of ['Intermediate', 'Working', 'Last edit']) {
          useStore.getState().updateJob('one', { notes });
        }
        await first;
        return [count, localSaveStatus()];
      } finally {
        IDBObjectStore.prototype.put = original;
      }
    }, key);
    assert.deepEqual(writes, [2, 'saved']);
    await page.reload();
    await check(page, initial, digest, 'Last edit');
    await page.evaluate(async () => {
      const { useStore } = Reflect.get(window, 'fixture');
      useStore.getState().updateJob('one', { notes: 'Keep this' });
      await useStore.setState({});
    });

    // Abort after request success. Only transaction completion can establish durability.
    await page.evaluate(() => {
      const original = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (...args) {
        const request = original.apply(this, args);
        if (this.name === 'snapshots') {
          request.addEventListener('success', () => this.transaction.abort());
          IDBObjectStore.prototype.put = original;
        }
        return request;
      };
      Reflect.get(window, 'fixture').useStore.getState().updateJob('one', { notes: 'Retry' });
    });
    await page.waitForFunction(() => Reflect.get(window, 'fixture').localSaveFailed());
    const other = await context.newPage();
    await other.goto(origin);
    await check(other, initial, digest);
    await page.evaluate(() => Reflect.get(window, 'fixture').useStore.setState({}));
    await page.waitForFunction(() => Reflect.get(window, 'fixture').localSaveStatus() === 'saved');
    await check(page, initial, digest, 'Retry');
    await other.reload();
    await check(other, initial, digest, 'Retry');

    // A competing background save must preserve files and long answers
    // created in the first tab, even on a second write from the stale tab.
    await page.evaluate(async () => {
      const { useStore } = Reflect.get(window, 'fixture');
      const state = useStore.getState();
      await useStore.setState({
        cvs: [...state.cvs, { id: 'later-cv', label: 'New CV', localDataUrl: 'data:application/pdf;base64,QQ==' }],
        applicationDrafts: { ...state.applicationDrafts, later: { id: 'later', notes: 'b'.repeat(66_000) } }
      });
    });
    await other.evaluate(async () => {
      const { useStore } = Reflect.get(window, 'fixture');
      useStore.getState().updateSettings({ theme: 'dark' });
      await useStore.setState({});
    });
    await other.waitForFunction(() => Reflect.get(window, 'fixture').localSaveStatus() === 'saved');
    await other.reload();
    await other.getByText('ready', { exact: true }).waitFor();
    assert.deepEqual(await other.evaluate(() => {
      const { cvs, applicationDrafts, settings } = Reflect.get(window, 'fixture').buildBackupPayload();
      return [cvs.find((cv: { id: string }) => cv.id === 'later-cv')?.localDataUrl, applicationDrafts.later?.notes.length, settings.theme];
    }), ['data:application/pdf;base64,QQ==', 66_000, 'dark']);

    // An unreadable database must not silently fall back to a stale legacy copy.
    await page.evaluate(key => new Promise<void>((resolve, reject) => {
      const open = indexedDB.open('jobpilot-workspace');
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const tx = open.result.transaction('snapshots', 'readwrite');
        tx.oncomplete = () => { open.result.close(); resolve(); };
        tx.onabort = () => reject(tx.error);
        tx.objectStore('snapshots').put(new Blob(['{truncated']), key);
      };
    }), key);
    await other.reload();
    await other.getByText('blocked').waitFor();
    assert.equal(await other.evaluate(key => localStorage.getItem(key), key), initial);
    await context.close();
  }
  assert.deepEqual(errors, []);
  console.log('Offline workspace migration, large saves, backup, reload, abort, retry and corrupt snapshots passed.');
} finally {
  await browser.close();
}
