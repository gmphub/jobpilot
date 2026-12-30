/**
 * Browser smoke tests: run the production bundle under `vite preview` and
 * check the things TypeScript and unit tests cannot see.
 *
 * Covers issue #8 acceptance criteria "where practical":
 * - every route loads without page errors (browser smoke)
 * - PWA: manifest is valid JSON with icons, service worker is served
 * - accessibility basics: html[lang], labelled controls, named buttons, img alt
 * - keyboard: first Tab moves focus into the document
 * - theme toggle flips light/dark
 * - print: built CSS carries an @media print block
 */
import { spawn } from 'node:child_process';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createServer } from 'node:net';

const ROOT = path.resolve(import.meta.dirname, '..');
async function unusedPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address();
      if (!address || typeof address === 'string') {
        probe.close();
        reject(new Error('Could not allocate a local preview port'));
        return;
      }
      const port = address.port;
      probe.close((error) => error ? reject(error) : resolve(port));
    });
  });
}

const PORT = await unusedPort();
const BASE = `http://127.0.0.1:${PORT}/jobpilot/`;

// Serve the already-built dist (run after `pnpm build`). Spawn Vite directly (not through npx)
// and wait for a real HTTP response before launching Chromium. A log line alone is not readiness.
const viteCli = path.resolve(ROOT, 'node_modules/vite/bin/vite.js');
const server = spawn(process.execPath, [
  viteCli, 'preview', '--host', '127.0.0.1', '--port', String(PORT), '--strictPort', '--bypass-lock'
], {
  cwd: ROOT,
  stdio: 'pipe',
  detached: true,
});
let serverOutput = '';
server.stdout.on('data', (chunk: Buffer) => { serverOutput += String(chunk); });
server.stderr.on('data', (chunk: Buffer) => { serverOutput += String(chunk); });

async function waitForHttpReady(): Promise<void> {
  const deadline = Date.now() + 30_000;
  let lastError = 'No HTTP response yet';
  while (Date.now() < deadline) {
    if (server.exitCode !== null) {
      throw new Error(`vite preview exited early (${server.exitCode})\n${serverOutput}`);
    }
    try {
      const response = await fetch(BASE, { signal: AbortSignal.timeout(1500) });
      if (response.status === 200) return;
      lastError = `HTTP ${response.status}`;
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`vite preview did not become HTTP-ready: ${lastError}\n${serverOutput}`);
}

const routes = ['/', '/feed', '/freelance', '/batch', '/pipeline', '/applications', '/applications/settings', '/cv', '/cover-letter', '/interview', '/automation', '/settings'];
const pageErrors: string[] = [];

let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
try {
  await waitForHttpReady();
  browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  page.on('console', message => {
    if (message.type() === 'error' && /Content Security Policy/i.test(message.text())) pageErrors.push(message.text());
  });
  page.on('pageerror', (err) => pageErrors.push(err.message));

  // 1. Every route loads and renders the app shell.
  for (const route of routes) {
    // Job-source requests can continue after first paint; route smoke tests
    // should verify app readiness, not wait for third-party network quiescence.
    const res = await page.goto(BASE + route.replace(/^\//, ''), { waitUntil: 'domcontentloaded', timeout: 15_000 });
    assert.equal(res?.status(), 200, `route ${route} returns 200`);
    const app = page.locator('#root button:visible, #root a[href]:visible').first();
    await app.waitFor({ state: 'visible', timeout: 10_000 });
    assert.equal(new URL(page.url()).pathname, '/jobpilot' + route, `route ${route} stays on its own path`);
  }

  // 2. PWA: manifest JSON + icons + service worker served.
  const manifestRes = await page.request.get(BASE + 'manifest.webmanifest');
  assert.equal(manifestRes.status(), 200, 'manifest served');
  const manifest = (await manifestRes.json()) as { name?: string; icons?: unknown[] };
  assert.ok(manifest.name, 'manifest has a name');
  assert.ok((manifest.icons ?? []).length >= 1, 'manifest declares icons');
  for (const icon of manifest.icons ?? []) {
    const src = (icon as { src: string }).src;
    const iconRes = await page.request.get(BASE + src.replace(/^\//, ''));
    assert.equal(iconRes.status(), 200, `manifest icon ${src} served`);
  }
  const swRes = await page.request.get(BASE + 'sw.js');
  assert.equal(swRes.status(), 200, 'service worker script served');

  // 3. Accessibility basics on the feed page.
  await page.goto(BASE + 'feed', { waitUntil: 'domcontentloaded', timeout: 15_000 });
  await page.locator('#root button:visible, #root a[href]:visible').first().waitFor({ state: 'visible', timeout: 10_000 });
  assert.ok(await page.locator('html[lang]').count(), 'html has a lang attribute');
  const imgs = await page.locator('img:not([alt])').count();
  assert.equal(imgs, 0, 'every <img> has an alt attribute');
  const unnamedButtons = await page.evaluate(() =>
    [...document.querySelectorAll('button')].filter((b) => !(b.textContent ?? '').trim() && !b.getAttribute('aria-label') && !b.title).length,
  );
  assert.equal(unnamedButtons, 0, 'every button has text, aria-label, or title');
  const unlabeledControls = await page.evaluate(() =>
    [...document.querySelectorAll('input:not([type=hidden]), textarea, select')].filter((el) => {
      if (el.getAttribute('aria-label') || el.getAttribute('aria-labelledby')) return false;
      if (el.labels && el.labels.length > 0) return false;
      const wrap = el.closest('label');
      return !wrap;
    }).length,
  );
  assert.equal(unlabeledControls, 0, 'every form control has a label association');

  // 4. Exercise the built app after session bootstrap, including the signed-out gate.
  await page.keyboard.press('Tab');
  assert.ok(await page.locator('#root :focus').isVisible(), 'Tab reaches a visible application control');

  // 5. Theme toggle flips the theme attribute/class on <html> or <body>.
  const themeBefore = await page.evaluate(() => document.documentElement.className + ' ' + document.body.className);
  const toggle = page.locator('button[title*="theme" i], button[aria-label*="theme" i]').first();
  if (await toggle.count()) {
    await toggle.click();
    const themeAfter = await page.evaluate(() => document.documentElement.className + ' ' + document.body.className);
    assert.notEqual(themeAfter, themeBefore, 'theme toggle changes theme classes');
  }

  // 6. Print stylesheet exists in the built CSS.
  const assetsDir = path.join(ROOT, 'dist', 'assets');
  const cssFiles = (await readdir(assetsDir)).filter((f) => f.endsWith('.css'));
  assert.ok(cssFiles.length >= 1, 'bundle has a CSS file');
  const css = (await Promise.all(cssFiles.map(file => readFile(path.join(assetsDir, file), 'utf8')))).join('\n');
  assert.ok(css.includes('@media print'), 'built CSS contains an @media print block');

  // 7. The not-relevant dropdown must outrank the fixed sidebar, or it renders behind the left nav.
  const zIndexFor = (selector: string): number | undefined => {
    const block = css.match(new RegExp(`${selector.replace(/[.]/g, '\\.')}\\{([^}]*)\\}`))?.[1] ?? '';
    const value = block.match(/z-index:(\d+)/)?.[1];
    return value ? Number(value) : undefined;
  };
  const panelZ = zIndexFor('.not-relevant-panel');
  const sidebarZ = zIndexFor('.sidebar');
  assert.ok(panelZ !== undefined && sidebarZ !== undefined, 'panel and sidebar declare a z-index in the built CSS');
  assert.ok(panelZ! > sidebarZ!, `not-relevant panel (${panelZ}) must paint above the fixed sidebar (${sidebarZ})`);


  const framed = await browser.newPage();
  await framed.setContent('<iframe src="' + BASE + '"></iframe>');
  const root = framed.frameLocator('iframe').locator('#root');
  await root.getByText('Open JobPilot in its own tab.', {exact:true}).waitFor({timeout:10000});
  assert.equal(await root.locator('a,button,input').count(),0);
  await framed.close();

  // 8. No page errors on any visited route.
  assert.deepEqual(pageErrors, [], `no uncaught page errors (got: ${pageErrors.join(' | ')})`);

  console.log('Browser smoke checks passed: route shells, PWA, a11y basics, keyboard, print CSS, dropdown layering.');
} finally {
  if (server.pid) {
    try { process.kill(-server.pid, 'SIGTERM'); } catch { /* already gone */ }
  }
  server.kill('SIGTERM');
  await browser?.close();
}
