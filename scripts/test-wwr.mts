import { chromium } from 'playwright';
import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { submitSelected } from '../runner/selected.mts';
import { posting } from '../src/lib/posting';

const url = 'https://weworkremotely.com/remote-jobs/fixture-designer';
const employer = 'https://job-boards.greenhouse.io/fixture/jobs/123';
const s = { url, id: randomUUID(), draftId: 'draft', jobId: 'job', company: 'Fixture',
  title: 'Fixture: Designer', name: 'Test Candidate', email: 'person@fixture.invalid', phone: '', file: 'CV.pdf' };
const dir = mkdtempSync(join(tmpdir(), 'wwr-'));
const browser = await chromium.launch();
try {
  assert.equal(posting(url + '?utm_source=rss')?.key, posting(url)?.key);
  assert.equal(posting(url.replace('.com', '.com.invalid')), undefined);
  const page = await browser.newPage();
  let requests = 0, posts = 0;
  await page.route('**/*', route => {
    if (route.request().method() === 'POST') { posts++; return route.abort(); }
    const dest = route.request().url();
    if (dest === url) return route.fulfill({ contentType: 'text/html', body: '<title>Just a moment...</title>Verify you are human' });
    if (dest === employer) {
      requests++;
      return route.fulfill({ contentType: 'text/html', body: `<title>Designer at Fixture</title><h1>Designer</h1>Fixture
        <form method="post"><label>Full name<input name="name"></label><label>Email<input type="email"></label>
        <input type=file id="resume"><button type=submit>Submit application</button></form>` });
    }
    return route.abort();
  });
  const result = submitSelected(page, s, dir, async () => true,
    { preparation: 12000, confirmation: 500, autoSubmit: true, humanWait: 600 },
    async () => Buffer.from('%PDF-1.4 fixture').toString('base64'));
  await page.waitForURL(url);
  await page.waitForTimeout(1100);
  assert.match(JSON.parse(readFileSync(join(dir,s.id+'.json'),'utf8')).message, /Cloudflare/);
  assert.equal(requests, 0);
  await page.setContent(`<title>Designer</title><h1>Designer</h1>Fixture<a href="${employer}">Apply now</a>`);
  assert.equal((await result).result, 'blocked');
  assert.equal(requests, 1);
  assert.equal(await page.locator('[type=email]').inputValue(), s.email);
  assert.equal(await page.locator('#resume').evaluate(el => (el as HTMLInputElement).files?.[0]?.name), s.file);
  assert.match(await page.locator('button').evaluate(el => el.style.outline), /solid/);
  assert.equal(posts, 0);
  console.log('WWR challenge pause, automatic resume, contact fill, PDF and mandatory stop passed');
} finally { await browser.close(); rmSync(dir, {recursive:true,force:true}); }
