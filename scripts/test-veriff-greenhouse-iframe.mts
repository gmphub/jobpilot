import { fillVeriff } from '../runner/veriff.mts';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { chromium } from 'playwright';
import { submitSelected } from '../runner/selected.mts';
import { posting } from '../src/lib/posting';

const veriffUrl = 'https://www.veriff.com/careers/position/8626079002?gh_jid=8626079002#apply-now';
const greenhouseUrl = 'https://job-boards.greenhouse.io/embed/job_app?for=veriff&token=8626079002';
const canonical = 'https://job-boards.greenhouse.io/veriff/jobs/8626079002';

assert.equal(posting(veriffUrl)?.key, posting(canonical)?.key, 'Veriff redirect must retain Greenhouse job identity');

const browser = await chromium.launch();
const context = await browser.newContext({ serviceWorkers: 'block' });
context.setDefaultTimeout(5000);
const dir = mkdtempSync(join(tmpdir(), 'veriff-greenhouse-iframe-'));
let submitRequests = 0;

try {
  const page = await context.newPage();
  await page.route('**/*', async (route) => {
    const url = route.request().url();
    if (url === veriffUrl || url === veriffUrl.replace('#apply-now', '')) {
      return route.fulfill({
        contentType: 'text/html',
        body: `<title>Veriff Careers</title>
          <h1>Senior Director of Product Marketing</h1><p>Veriff</p>
          <div class="content-form" id="apply-now">
            <h3>Apply for this job</h3>
            <div class="iframe-content">
              <iframe title="Greenhouse application" src="${greenhouseUrl}" width="100%" height="900"></iframe>
            </div>
          </div>`
      });
    }
    if (url === greenhouseUrl) {
      return route.fulfill({
        contentType: 'text/html',
        body: `<title>Job Application for Senior Director of Product Marketing at Veriff</title>
          <h2>Apply for this job</h2>
          <form id="application">
            <label for="first_name">First Name</label><input id="first_name" name="first_name" required>
            <label for="last_name">Last Name</label><input id="last_name" name="last_name" required>
            <label for="email">Email</label><input id="email" name="email" type="email" required>
            <label for="phone">Phone</label><input id="phone" name="phone" type="tel">
            <label for="location">Current location</label><input id="location" name="location">
            <label for="where">Where are you currently located?</label><input id="where">
            <label for="visa">Do you require visa sponsorship?</label><input id="visa">
            <label for="salary">Salary expectation (local currency/gross)</label><input id="salary">
            <label for="linkedin">LinkedIn Profile</label><input id="linkedin" name="linkedin">
            <label for="website">Website</label><input id="website" name="website">
            <label for="cover">Cover letter</label><input id="cover" type="file">
            <label for="resume">Resume/CV</label><input id="resume" name="resume" type="file" accept=".pdf" required>
            <button type="submit">Submit application</button>
          </form>
          <script>
            document.querySelector('form').addEventListener('submit', e => {
              e.preventDefault();
              fetch('/veriff-submit', {method:'POST'});
            });
          </script>`
      });
    }
    if (url.includes('/veriff-submit') && route.request().method() === 'POST') {
      submitRequests += 1;
      return route.fulfill({ body: 'ok' });
    }
    return route.abort();
  });

  const request = {
    id: randomUUID(),
    jobId: 'jobicy:168822',
    draftId: 'application:jobicy:168822',
    url: veriffUrl,
    title: 'Senior Director of Product Marketing',
    company: 'Veriff',
    file: 'Veriff-CV.pdf',
    name: 'Verified Candidate',
    email: 'verified.person@fixturelabs.org',
    phone: '+39 333 123 4567',
    location: 'Sample City, Country',
    linkedin: 'https://www.linkedin.com/in/test-candidate',
    portfolio: 'https://fixturelabs.org/portfolio',
    formAnswers: [{ question: 'Will you now or in the future require visa sponsorship?', answer: 'Yes' }]
  };

  const pdf = async () => Buffer.from('%PDF-1.4 fixture').toString('base64');
  const run = await submitSelected(
    page,
    request,
    dir,
    async () => true,
    { preparation: 12000, confirmation: 1000, humanWait: 1200 },
    pdf
  );

  const frame = page.frames().find((item) => item.url() === greenhouseUrl);
  assert.ok(frame, 'the real Greenhouse form iframe was loaded');
  assert.equal(await frame.locator('#first_name').inputValue(), 'Verified', 'first name filled in iframe');
  assert.equal(await frame.locator('#last_name').inputValue(), 'Candidate', 'last name filled in iframe');
  assert.equal(await frame.locator('#email').inputValue(), 'verified.person@fixturelabs.org', 'email filled in iframe');
  assert.equal(await frame.locator('#phone').inputValue(), '+39 333 123 4567', 'phone filled in iframe');
  assert.equal(await frame.locator('#location').inputValue(), 'Sample City, Country', 'location filled in iframe');
  assert.equal(await frame.locator('#visa').inputValue(), 'Yes');
  assert.equal(await frame.locator('#where').inputValue(), request.location);
  assert.equal(await frame.locator('#salary').inputValue(), '', 'no invented salary');
  await fillVeriff(frame, { ...request, formAnswers: [
    { question: 'Salary expectation (local currency/gross)', answer: 'Negotiable' },
    { question: 'Do you require visa sponsorship?', answer: 'No' }
  ] });
  assert.equal(await frame.locator('#salary').inputValue(), 'Negotiable');
  assert.equal(await frame.locator('#visa').inputValue(), 'Yes', 'preserve existing input');
  assert.equal(await frame.locator('#linkedin').inputValue(), 'https://www.linkedin.com/in/test-candidate', 'LinkedIn filled in iframe');
  assert.equal(await frame.locator('#website').inputValue(), 'https://fixturelabs.org/portfolio', 'portfolio filled in iframe');
  assert.equal(await frame.locator('#cover').inputValue(), '', 'cover letter untouched');
  assert.deepEqual(await frame.locator('#resume').evaluate((el) => Array.from((el as HTMLInputElement).files ?? []).map((file) => file.name)), ['Veriff-CV.pdf'], 'CV attached in iframe');
  assert.match(await frame.getByRole('button', { name: 'Submit application' }).evaluate((el) => (el as HTMLElement).style.outline), /solid/, 'Submit is highlighted for owner review');
  assert.equal(submitRequests, 0, 'Runner never submits the application');
  assert.equal(run.result, 'blocked', 'supervised run ends after the review wait');
  assert.match(run.message, /not submitted/i);
  const receipts = JSON.parse(readFileSync(join(dir, request.id + '.json'), 'utf8'));
  assert.equal(receipts.result, 'ready', 'receipt records the form as ready before owner action');

  console.log('Veriff Greenhouse iframe regression passed: branded URL, redirect identity, all profile fields, CV attachment and supervised stop-before-Submit.');
} finally {
  await browser.close();
  rmSync(dir, { recursive: true, force: true });
}
