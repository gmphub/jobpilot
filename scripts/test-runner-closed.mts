/**
 * Closed/removed postings and bot-check interstitials never advance and never send.
 *
 * A real Chromium serves fixture pages through submitSelected: an HTTP 404 posting,
 * a 200 page that says the posting is closed, and a challenge interstitial that must
 * give a bounded human window and then report explicitly.
 *
 * Run: ./node_modules/.bin/tsx scripts/test-runner-closed.mts
 */
import { chromium } from 'playwright';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { submitSelected } from '../runner/selected.mts';
import type { Selection } from '../src/lib/selectedSubmission';

const pdf = Buffer.from('%PDF-1.4 closed fixture');
const base = 'https://jobs.lever.co/fixture';
const notFound = `${base}/gone/apply`;
const closedText = `${base}/closed/apply`;
const challenge = `${base}/challenge/apply`;
const dir = mkdtempSync(join(tmpdir(), 'runner-closed-'));
const browser = await chromium.launch();
try {
  const ctx = await browser.newContext();
  ctx.setDefaultTimeout(7500);
  await ctx.route('**/*', (route) => {
    const dest = route.request().url();
    if (dest === notFound) return route.fulfill({ status: 404, contentType: 'text/html', body: '<title>Not found</title><p>Not found</p>' });
    if (dest === closedText)
      return route.fulfill({
        contentType: 'text/html',
        body: '<title>Learning Designer | Fixture Labs</title><h1>Learning Designer</h1><p>Fixture Labs</p><p>This job posting is no longer available.</p>'
      });
    if (dest === challenge)
      return route.fulfill({
        contentType: 'text/html',
        body: '<title>Just a moment…</title><p>Checking your browser before accessing jobs.lever.co</p><p>Verify you are human.</p>'
      });
    return route.abort();
  });
  const page = await ctx.newPage();
  const req = (url: string): Selection => ({
    id: randomUUID(),
    jobId: 'test',
    draftId: 'application:test',
    url,
    title: 'Learning Designer',
    company: 'Fixture Labs',
    file: 'Gian_Mario_Pintus_LearningExperience_Fixture_Labs.pdf',
    name: 'Test Person',
    email: 'person@fixture.invalid',
    phone: '',
    location: 'Sennori, Italy'
  });
  const limits = { preparation: 6000, confirmation: 800, autoSubmit: true, challengeWait: 400 };

  const gone = await submitSelected(page, req(notFound), dir, async () => true, limits, async () => pdf.toString('base64'));
  assert.equal(gone.result, 'blocked', gone.message);
  assert.match(gone.message, /closed or removed \(404\)/i);

  const closed = await submitSelected(page, req(closedText), dir, async () => true, limits, async () => pdf.toString('base64'));
  assert.equal(closed.result, 'blocked', closed.message);
  assert.match(closed.message, /closed or no longer accepting/i);

  const started = Date.now();
  const bot = await submitSelected(page, req(challenge), dir, async () => true, limits, async () => pdf.toString('base64'));
  assert.equal(bot.result, 'blocked', bot.message);
  assert.match(bot.message, /bot-check|security interstitial/i);
  assert.ok(Date.now() - started < 5900, 'the challenge window is bounded, not the whole preparation deadline');
  console.log('Closed/CAPTCHA: 404, closed text and a challenge interstitial each block explicitly with nothing sent.');
} finally {
  await browser.close();
  rmSync(dir, { recursive: true, force: true });
}
