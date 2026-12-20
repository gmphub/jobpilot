/**
 * The app-driven bridge is always supervised: an ambient JOBPILOT_AUTO_SUBMIT in the
 * runner's environment must not be able to skip the owner's final review.
 *
 * A real Chromium renders a fixture employer form; submitSelected runs with the exact
 * BRIDGE_SUBMIT_LIMITS the desk bridge passes, while the env var says auto-submit.
 *
 * Run: ./node_modules/.bin/tsx scripts/test-bridge-supervision.mts
 */
import { chromium } from 'playwright';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { bridgeSubmitLimits, submitSelected } from '../runner/selected.mts';
import type { Selection } from '../src/lib/selectedSubmission';

const baseSelection = {
  id: 'supervised-fixture',
  jobId: 'test',
  draftId: 'application:test',
  url: 'https://jobs.lever.co/fixture/supervised/apply',
  title: 'Learning Designer',
  company: 'Fixture Labs',
  file: 'Gian_Mario_Pintus_LearningExperience_Fixture_Labs.pdf',
  name: 'Test Person',
  email: 'person@fixture.invalid',
  phone: '',
  location: 'Sennori, Italy'
} as Selection;
assert.equal(bridgeSubmitLimits(baseSelection).autoSubmit, undefined, 'the legacy flow keeps its documented opt-in');
assert.equal(bridgeSubmitLimits({ ...baseSelection, fileSha256: 'a'.repeat(64) }).autoSubmit, false, 'an approved tailored CV is always supervised');

const previousAutoSubmit = process.env.JOBPILOT_AUTO_SUBMIT;
process.env.JOBPILOT_AUTO_SUBMIT = '1';

const pdf = Buffer.from('%PDF-1.4 supervised fixture');
const pdfSha = createHash('sha256').update(pdf).digest('hex');
const pageUrl = 'https://jobs.lever.co/fixture/supervised/apply';
const dir = mkdtempSync(join(tmpdir(), 'bridge-supervision-'));
const browser = await chromium.launch();
try {
  const ctx = await browser.newContext();
  ctx.setDefaultTimeout(7500);
  let sends = 0;
  await ctx.route('**/*', (route) => {
    const dest = route.request().url();
    if (dest === pageUrl)
      return route.fulfill({
        contentType: 'text/html',
        body: `<title>Learning Designer | Fixture Labs</title><h1>Learning Designer</h1><p>Fixture Labs</p>
        <form><label>Full name<input name="name" required></label>
        <label>Email<input type="email" name="email" required></label>
        <label>Resume<input type="file" name="resume" required></label>
        <button type="submit">Submit application</button></form>
        <script>document.querySelector('form').onsubmit=e=>{e.preventDefault();fetch('/supervised-send',{method:'POST'})}</script>`
      });
    if (new URL(dest).pathname === '/supervised-send' && route.request().method() === 'POST') {
      sends++;
      return route.fulfill({ body: 'ok' });
    }
    return route.abort();
  });
  const page = await ctx.newPage();
  const selection: Selection = { ...baseSelection, id: randomUUID(), fileSha256: pdfSha };
  const receipt = await submitSelected(
    page,
    selection,
    dir,
    async () => true,
    { ...bridgeSubmitLimits(selection), humanWait: 0 },
    async () => pdf.toString('base64')
  );
  assert.equal(receipt.result, 'blocked', `the bridge stops at final review: ${receipt.message}`);
  assert.match(receipt.message, /not submitted within|Submit yourself/i);
  assert.match(receipt.message, /Nothing was sent/i);
  assert.equal(sends, 0, 'an env override never submits from the bridge path');
  console.log('Bridge supervision: JOBPILOT_AUTO_SUBMIT=1 still stops at final review, nothing sent.');
} finally {
  if (previousAutoSubmit === undefined) delete process.env.JOBPILOT_AUTO_SUBMIT;
  else process.env.JOBPILOT_AUTO_SUBMIT = previousAutoSubmit;
  await browser.close();
  rmSync(dir, { recursive: true, force: true });
}
