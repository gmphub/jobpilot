import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { build } from 'vite';

// Build only the local Settings component. No auth, sync, or production app entrypoint.
const result = await build({
  configFile: false, logLevel: 'error',
  plugins: [{
    name: 'settings-fixture',
    resolveId(id) { if (id === 'settings-fixture') return id; },
    load(id) {
      if (id === 'settings-fixture') return `
        import {createElement as h} from 'react';
        import {createRoot} from 'react-dom/client';
        import {Settings} from './src/pages/Settings';
        import {Toaster} from './src/components/Toast';
        createRoot(document.body).render(h('main', null, h(Settings), h(Toaster)));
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
  page.on('pageerror', error => console.error(error));
  await page.route('**/*', route => {
    const url = route.request().url();
    if (url === 'http://localhost/') return route.fulfill({ contentType: 'text/html', body: '<body><script type="module" src="/test.js"></script></body>' });
    if (url === 'http://localhost/test.js') return route.fulfill({ contentType: 'application/javascript', body: bundle.code });
    return route.abort();
  });
  await page.goto('http://localhost/');
  // Exercise backup recovery only in this isolated, signed-out context.
  const nameInput = page.locator('.field').filter({ has: page.getByText('Name', { exact: true }) }).locator('input');
  await nameInput.fill('Recovery fixture');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export backup' }).click();
  const backupPath = await (await download).path();
  assert.ok(backupPath);
  await nameInput.fill('Keep until confirmed');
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
  await page.reload({ waitUntil: 'networkidle' });
  assert.equal(await nameInput.inputValue(), 'Recovery fixture', 'restored profile survives reload');
  console.log('Backup export, cancellation, retry and profile recovery passed.');

} finally { await browser.close(); }
