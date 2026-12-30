/**
 * Runner file-integrity check: when the owner approved a tailored PDF, the Selection carries its
 * SHA-256 and the runner must verify the bytes the browser serves before uploading anything.
 *
 * A real Chromium renders a fixture employer form; submitSelected runs against it with different
 * getFile payloads. Only the matching payload may reach the form, a mismatch or a missing file
 * blocks with nothing sent, and a Selection without a hash keeps the old behavior.
 *
 * Run: ./node_modules/.bin/tsx scripts/test-runner-file-hash.mts
 */
import { chromium } from 'playwright';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { submitSelected } from '../runner/selected.mts';
import type { Selection } from '../src/lib/selectedSubmission';

const approved = Buffer.from('%PDF-1.4 approved tailored fixture');
const approvedSha = createHash('sha256').update(approved).digest('hex');
const other = Buffer.from('%PDF-1.4 different bytes');
const base = 'https://jobs.lever.co/fixture/hash';
const pages = ['match', 'mismatch', 'missing', 'no-hash'].map((name) => `${base}-${name}/apply`);
const dir = mkdtempSync(join(tmpdir(), 'runner-file-hash-'));
const browser = await chromium.launch();
try {
  const ctx = await browser.newContext();
  ctx.setDefaultTimeout(7500);
  let sends = 0;
  await ctx.route('**/*', (route) => {
    const dest = route.request().url();
    if (pages.includes(dest))
      return route.fulfill({
        contentType: 'text/html',
        body: `<title>Learning Designer | Fixture Labs</title><h1>Learning Designer</h1><p>Fixture Labs</p>
        <form method="post"><label>Full name<input name="name" required></label>
        <label>Email<input type="email" name="email" required></label>
        <label>Resume<input type="file" name="resume" required></label>
        <button type="submit">Submit application</button></form>
        <script>document.querySelector('form').onsubmit=e=>{e.preventDefault();
          if(e.target.elements.resume.files.length!==1)return;
          fetch('/hash-send',{method:'POST'}).then(()=>document.body.innerHTML='<h2>Thank you for applying!</h2>')}</script>`
      });
    if (new URL(dest).pathname === '/hash-send' && route.request().method() === 'POST') {
      sends++;
      return route.fulfill({ body: 'ok' });
    }
    return route.abort();
  });
  const page = await ctx.newPage();
  const req = (url: string, fileSha256?: string): Selection => ({
    id: randomUUID(),
    jobId: 'test',
    draftId: 'application:test',
    url,
    title: 'Learning Designer',
    company: 'Fixture Labs',
    file: 'Gian_Mario_Pintus_LearningExperience_Fixture_Labs.pdf',
    fileSha256,
    name: 'Test Person',
    email: 'person@fixturelabs.org',
    phone: '',
    location: 'Sennori, Italy'
  });
  const timing = { preparation: 8000, confirmation: 1800, humanWait: 3000 };
  // The runner always hands the final click over: wait for its ready receipt, then make the
  // owner's click from the test.
  const ownerRun = async (selection: Selection, getFile: () => Promise<string | undefined>) => {
    const running = submitSelected(page, selection, dir, async () => true, timing, getFile);
    const receiptPath = join(dir, selection.id + '.json');
    const end = Date.now() + 8000;
    while (Date.now() < end) {
      try {
        if (JSON.parse(readFileSync(receiptPath, 'utf8')).result === 'ready') break;
      } catch {
        /* not written yet */
      }
      await new Promise((done) => setTimeout(done, 100));
    }
    await page.getByRole('button', { name: 'Submit application' }).filter({ visible: true }).click();
    return running;
  };

  // 1) Matching approved hash: the exact bytes are uploaded and the application completes.
  const match = await ownerRun(req(pages[0], approvedSha), async () => approved.toString('base64'));
  assert.equal(match.result, 'confirmed', match.message);
  assert.equal(sends, 1, 'the verified file was sent');

  // 2) A different file under the approved hash: blocked before any upload, nothing sent.
  const mismatch = await submitSelected(page, req(pages[1], approvedSha), dir, async () => true, timing, async () =>
    other.toString('base64')
  );
  assert.equal(mismatch.result, 'blocked', mismatch.message);
  assert.match(mismatch.message, /do(?:es)? not match the owner-approved SHA-256/i);
  assert.match(mismatch.message, /nothing sent/i);
  assert.equal(sends, 1, 'a byte mismatch never reaches the employer');

  // 3) The approved file cannot be loaded: blocked, nothing sent.
  const missing = await submitSelected(page, req(pages[2], approvedSha), dir, async () => true, timing, async () => undefined);
  assert.equal(missing.result, 'blocked', missing.message);
  assert.match(missing.message, /could not be loaded/i);
  assert.equal(sends, 1);

  // 4) No approved hash (stored CV path): unchanged behavior, the runner does not invent a check.
  const legacy = await ownerRun(req(pages[3]), async () => other.toString('base64'));
  assert.equal(legacy.result, 'confirmed', legacy.message);
  assert.equal(sends, 2, 'the non-tailored path still sends its stored PDF');
  console.log('Runner file integrity: matching hash sends, mismatch/missing block with nothing sent, no-hash path unchanged.');
} finally {
  await browser.close();
  rmSync(dir, { recursive: true, force: true });
}
