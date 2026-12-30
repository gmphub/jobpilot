import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { chromium } from 'playwright';
import { agentBridgeReady, runAgentForm } from '../runner/agentForms.mts';
import type { AgentField, AgentValue } from '../src/lib/agentTypes';

const dir = await mkdtemp(join(tmpdir(), 'jobpilot-forms-'));
const extension = resolve('edge-autofill/runner-bridge');
const browser = await chromium.launchPersistentContext(dir, {
  channel:'chromium', headless:true, serviceWorkers:'block',
  args:['--disable-extensions-except=' + extension, '--load-extension=' + extension, '--host-resolver-rules=MAP * ~NOTFOUND']
});
const url = 'https://careers.fixture.test/jobs/123';
const title = 'Course Designer';
const company = 'Test Academy';
const pdf = Buffer.from('%PDF-1.4 fixture only');
const cv = {name:'fixture.pdf',base64:pdf.toString('base64'),sha256:createHash('sha256').update(pdf).digest('hex')};
const applicant = {email:'test@example.test',cvSha256:cv.sha256};
const heading = '<h1>Course Designer</h1><p>Test Academy</p>';
const email = '<label>E-mail <input type=email name=email required></label>';
const submit = '<button>Submit application</button>';
let secondQuestion = '';
let city = 'Sennori (SS)';
let html = '';
let sends = 0;
let reservations = 0;
let receivedCv = false;
const resolveField = async (q: AgentField): Promise<AgentValue | undefined> => ({
  'E-mail':'test@example.test', 'CV': cv, 'City and province':city, 'Country':'Italy',
  'Can you travel?':'No', 'Phone prefix':'+39', 'Reference email':applicant.email,
  'Resume headline':'Designer', 'Applicant email':'wrong@example.test'
})[q.label];
try {
  assert.equal(await agentBridgeReady(browser),true);
  await browser.route('https://**/*',async route=>{
    const req = route.request();
    if (req.url() === url) return route.fulfill({ contentType:'text/html', body: heading+html });
    if (req.url() === url+'/2') return route.fulfill({ contentType:'text/html', body: heading+
      '<form method=post enctype="multipart/form-data" action="/finish"><label>CV<input type=file name=cv required></label>'+secondQuestion+submit+'</form>'});
    if (req.url() === 'https://careers.fixture.test/finish' && req.method() === 'POST') {
      sends++;
      const body = req.postDataBuffer();
      receivedCv = !!body?.includes(pdf) && body.includes('filename="fixture.pdf"');
      return route.fulfill({ contentType:'text/html',body:'<h1>Thank you for applying!</h1>' });
    }
    if (req.url() === 'https://careers.fixture.test/jobs/456') return route.fulfill({
      contentType:'text/html', body: heading+'<form method=post>'+email+submit+'</form>'
    });
    return route.abort();
  });
  const page = await browser.newPage();
  const run = async (form: string, guard = async () => {}, identity = applicant) => {
    html = form;
    await page.goto('about:blank');
    return runAgentForm(page,{url,title,company,applicant:identity,guard,resolve:resolveField,reserve:async()=>{reservations++;}});
  };
  const success = await run(`
    <form method=post>
      ${email}
      <label>City and province<input name=city required pattern="[a-zA-Z ]+"></label>
      <label>Country<select required name=country>
        <option value="">Select</option><option value="IT">Italy</option>
      </select></label>
      <fieldset><legend>Can you travel?</legend>
        <label><input type=radio name=travel value=yes required>Yes</label>
        <label><input type=radio name=travel value=no>No</label>
      </fieldset>
      <label>Extra details<textarea name=optional></textarea></label>
      <button type="button" onclick="if(this.form.email.value==='test@example.test' &&
        this.form.city.value==='Sennori SS' && this.form.travel.value==='no' && this.form.country.value==='IT' &&
        !this.form.optional.value) location.href='/jobs/123/2'">Continue</button>
    </form>`);
  assert.equal(success.state,'confirmed',JSON.stringify(success));
  assert.ok(receivedCv,'Expected the exact verified PDF in the intercepted request');
  assert.equal(sends,1);
  assert.equal(reservations,1);
  for (const [attrs, override] of [
    ['', ''], ['method=get', ''], ['method=invalid', ''], ['method=post', 'formmethod=get'],
    ['method=post', 'formmethod=invalid'], ['method=get', 'formmethod=post']
  ]) {
    const unsafe = await run('<form '+attrs+' action="/finish">'+email+'<button '+override+'>Submit application</button></form>');
    assert.equal(unsafe.state,'blocked',attrs+' '+override);
    assert.equal(await page.locator('[name=email]').inputValue(),'');
    assert.equal(reservations,1);
  }
  for (const [selector,attribute] of [['form','method'],['button','formmethod']]) {
    let checks = 0;
    const lateMethod = await run('<form method=post action="/finish">'+email+submit+'</form>', async () => {
      if (++checks === 3) await page.locator(selector).evaluate((el,key)=>el.setAttribute(key,'get'),attribute);
    });
    assert.equal(lateMethod.state,'blocked',attribute);
    assert.equal(await page.locator('[name=email]').inputValue(),'');
    assert.equal(reservations,1);
  }
  assert.equal((await run(`<form method=post>${email}<label>I agree to the terms<input type=checkbox required></label>${submit}</form>`)).state,'blocked');
  assert.equal(await page.locator('[name=email]').inputValue(),'');
  assert.equal((await run(`<form method=post action="https://elsewhere.test/submit">${email}${submit}</form>`)).state,'blocked');
  assert.equal(await page.locator('[name=email]').inputValue(),'');
  assert.equal((await run(`<form method=post>${email}
    <label>Country of residence<select required><option>USA</option><option>Canada</option></select></label>
    ${submit}</form>`)).state,'excluded');
  const review = await run(`<form method=post>${email}
    <label>Phone prefix<select required><option>+1</option><option>+39</option></select></label>
    <label>Years in design<input required></label>
    <label>Shift<select required><option>Early</option><option>Late</option></select></label>
    ${submit}</form>`);
  assert.equal(review.state,'review');
  assert.deepEqual(review.questions?.map(q=>q.step),[1,1]);
  assert.deepEqual(review.questions?.map(q=>q.label),['Years in design','Shift']);
  assert.deepEqual(review.questions?.[1].options,['Early','Late']);
  assert.equal(await page.locator('[name=email]').inputValue(),'');
  const shift = review.questions![1].id;
  const secondStep = '<form method=post>'+email+'<button type="button" onclick="location.href=&quot;/jobs/123/2&quot;">Next</button></form>';
  secondQuestion = '<label>Shift<select required><option>Early</option><option>Late</option></select></label>';
  const late = await run(secondStep);
  assert.equal(late.state,'review');
  assert.equal(late.questions?.[0].step,2);
  assert.notEqual(late.questions![0].id,shift);
  assert.equal((await run(secondStep)).questions![0].id,late.questions![0].id);
  secondQuestion = secondQuestion.replace('Early','Midday');
  assert.notEqual((await run(secondStep)).questions![0].id,late.questions![0].id);
  secondQuestion = '';
  for (const extra of [
    '<label>Opt in<input type=checkbox checked></label>',
    '<label>Personal declaration<input type=checkbox required hidden></label>',
    '<label>One time code<input autocomplete=one-time-code></label>',
    '<p>By submitting, I agree to the terms</p>',
    '<p>I hereby certify that my answers are true.</p>',
    '<p>Submitting this application constitutes consent to processing.</p>',
    '<p>Dichiaro di aver letto le condizioni.</p>',
    '<input aria-label="Existing content" value="Previous application">'
  ]) {
    assert.equal((await run('<form method=post>'+email+extra+submit+'</form>')).state,'blocked');
    assert.equal(await page.locator('[name=email]').inputValue(),'');
  }
  assert.equal((await run('<form method=post action="/jobs/456">'+email+submit+'</form>')).state,'blocked');
  assert.equal(await page.locator('[name=email]').inputValue(),'');
  assert.equal((await run('<form method=post><button type="button" onclick="location.href=&quot;/jobs/456&quot;">Next</button></form>')).state,'blocked');
  assert.equal(await page.locator('[name=email]').inputValue(),'');
  for (const action of ['<button>Continue</button>', '<button type=submit>Review application</button>',
    '<input type=submit value="Next">','<button type=button formaction="/finish">Continue</button>',
    '<a href="/finish">Next</a>']) {
    const result = await run('<form method=post action="/finish">'+email+action+'</form>');
    assert.equal(result.state,'blocked',action);
    assert.equal(await page.locator('[name=email]').inputValue(),'');
  }
  const changedButton = await run('<form method=post action="/finish">'+email+'<button type=button>Continue</button></form>', async () => {
    if (page.url() === url && await page.locator('[name=email]').inputValue())
      await page.locator('button').evaluate(el=>el.removeAttribute('type'));
  });
  assert.equal(changedButton.state,'blocked');
  assert.match(changedButton.reason,/changed before navigating/);
  for (const restriction of ['Interested? We cannot hire candidates from Italy.',
    'Applicants must live in the United States. Can you relocate?']) {
    const result = await run('<p>'+restriction+'</p><form method=post>'+email+submit+'</form>');
    assert.equal(result.state,'excluded',restriction);
    assert.equal(await page.locator('[name=email]').inputValue(),'');
  }
  const eligibilityQuestion = await run('<form method=post>'+email+'<label>Are you legally authorized to work in the US?<input required></label>'+submit+'</form>');
  assert.equal(eligibilityQuestion.state,'review');
  for (const input of ['<label>Reference email<input type=email required></label>',
    '<label>Resume headline<input required></label>', '<label>Applicant email<input type=email required></label>']) {
    const result = await run('<form method=post action="/finish">'+input+submit+'</form>');
    assert.equal(result.state,'blocked',input);
    assert.match(result.reason,/applicant email or CV/);
  }
  const cvOnly = '<form method=post enctype="multipart/form-data" action="/finish"><label>CV<input type=file name=cv required></label>'+submit+'</form>';
  const wrongCv = await run(cvOnly,undefined,{...applicant,cvSha256:'0'.repeat(64)});
  assert.equal(wrongCv.state,'blocked');
  assert.equal(await page.locator('[name=cv]').inputValue(),'');
  city = 'Milano (MI)';
  const cityForm = await run('<form method=post>'+email+'<label>City and province<input name=city required pattern="[a-zA-Z ]+"></label>'+submit+'</form>',
    async () => { if (await page.locator('[name=city]').count() && await page.locator('[name=city]').inputValue() === 'Milano MI') throw Error('Paused'); });
  assert.equal(cityForm.state,'blocked');
  assert.equal(await page.locator('[name=city]').inputValue(),'Milano MI');
  let checks = 0;
  const changed = await run(`<form method=post>${email}${submit}</form>`,async () => {
    if (++checks === 3) await page.locator('form').evaluate(f=>f.setAttribute('action','https://elsewhere.test/'));
  });
  assert.equal(changed.state,'blocked');
  assert.equal(await page.locator('[name=email]').inputValue(),'');
  assert.equal((await run(`<form method=post>${email}<input type=file aria-label=CV required onchange="this.value=''">${submit}</form>`)).state,'blocked');
  assert.equal((await run(`<form method=post>Verify you are human ${email}${submit}</form>`)).state,'blocked');
  assert.equal(sends,1);
  assert.equal(reservations,1);
  const expired = await run('<form method=post action="/finish">'+email+submit+'</form>', async () => {
    if (page.url() === url && await page.locator('[name=email]').inputValue()) await page.locator('form').evaluate(f=>f.setAttribute('action','https://elsewhere.test/'));
  });
  assert.equal(expired.state,'uncertain');
  assert.equal(sends,1);
  assert.equal(reservations,2);
  receivedCv = false;
  assert.equal((await run(cvOnly)).state,'confirmed');
  assert.ok(receivedCv);
  assert.equal(sends,2);
  assert.equal(reservations,3);
  console.log('Dedicated extension verified with simulated forms, exact CV, location retry, review and submission guards.');
} finally {
  await browser.close();
  await rm(dir,{recursive:true,force:true});
}
