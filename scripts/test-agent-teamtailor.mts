import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { chromium } from 'playwright';
import { agentBridgeReady, runAgentForm } from '../runner/agentForms.mts';
import { resolveAgentField } from '../runner/agentAnswers.mts';
import type { AgentMaterials } from '../src/lib/agentMaterials';
import type { AgentField } from '../src/lib/agentTypes';

const dir = await mkdtemp(join(tmpdir(), 'jobpilot-team-'));
const extension = resolve('edge-autofill/runner-bridge');
const browser = await chromium.launchPersistentContext(dir, {
  channel:'chromium', headless:true, serviceWorkers:'block',
  args:['--disable-extensions-except=' + extension, '--load-extension=' + extension, '--host-resolver-rules=MAP * ~NOTFOUND']
});
const company = 'Fixture';
const title = 'Product Design Lead';
const origin = 'https://fixture.teamtailor.com';
const url = origin + '/jobs/9999999-product-design-lead/applications/new';
const pdf = Buffer.from('%PDF-1.4 fixture only');
const cv = {name:'fixture.pdf',base64:pdf.toString('base64'),sha256:createHash('sha256').update(pdf).digest('hex')};
const applicant = {email:'test@example.test',cvSha256:cv.sha256};
const materials = {title, company, cv, evidence:[], profile:{
  email:applicant.email, firstName:'Example', lastName:'Candidate', phone:'+39000000000',
  country:'Italy', portfolio:'https://portfolio.example.test/'
}} as unknown as AgentMaterials;
const facts = {version:1,email:applicant.email,confirmedAt:new Date().toISOString(),
  answers:{compensation:0, positiveCompensation:1, workCountry:'Italy', requiresSponsorship:false}};
const letter = async (): Promise<never> => {throw Error('Optional letters must remain blank');};
const salary = 'What are your annual salary expectations in GBP (gross, per year)?';
const portfolio = 'Please provide your portfolio link or upload your portfolio as an additional file';
const sponsorship = 'Do you require visa sponsorship to work in the UK, or in the European country where you are based?';
const star = '<sup data-asterisk="true">*</sup><span>Required</span>';
const declaration = 'By submitting this application, I agree that I have read the Privacy Policy and confirm that Fixture stores my personal details to be able to process my job application.';
const markup = `
<title>Product Design Lead - Fixture</title><h1>Product Design Lead</h1>
<input type=checkbox id=strictly_necessary disabled checked><input type=checkbox id=analytics>
<form id=job-application-form method=post action="/applications">
<input type=hidden name="candidate[job_applications_attributes][0][job_id]" value="9999999">
<label>${salary}${star}<input type=number name=pay></label>
<label>${portfolio}${star}<textarea name=portfolio></textarea></label>
<fieldset><legend>${sponsorship}${star}</legend>
<label><input type=radio name=visa value=yes>Yes</label><label><input type=radio name=visa value=no>No</label></fieldset>
<fieldset><legend>Locations${star}</legend>
<label><input type=checkbox name="candidate[location_ids][]" value=111>London</label>
<label><input type=checkbox name="candidate[location_ids][]" value=222>Europe</label></fieldset>
<label>First name${star}<input name=first></label><label>Last name${star}<input name=last></label>
<label>Email${star}<input type=email name=email></label>
<div class=iti>
<button type=button class=iti__selected-country role=combobox aria-expanded=false title="UK: +44">UK</button>
<label>Phone${star}<input type=tel name="candidate[phone]" data-controller=phone-input aria-label="Phone number with country code"></label>
</div>
<div id=upload_resume_field data-controller="forms--inputs--upload" data-forms--inputs--upload-max-files-value=1 data-forms--inputs--upload-required-value=true>
<label for=candidate_resume_remote_url>Upload CV${star}</label>
<div id=drop data-forms--inputs--upload-target=trigger>Upload file</div>
</div>
<label>Cover letter<textarea name=letter></textarea></label>
<input type=hidden name="candidate[consent_given]" value=0>
<input type=checkbox id=candidate_consent_given name="candidate[consent_given]" value=1>
<label for=candidate_consent_given><span>Required.</span>
<p>${declaration.replace('Privacy Policy','<a class=privacy-policy href="/privacy-policy">Privacy Policy</a>')}</p><sup data-asterisk=true>*</sup></label>
<input type=submit value="Submit application"></form>
<script>
document.querySelector('input[type=tel]').addEventListener('input', () => {
  document.querySelector('.iti__selected-country').title = 'Italy: +39';
});
document.getElementById('drop').addEventListener('drop', async event => {
  event.preventDefault();
  const file = event.dataTransfer.files[0];
  if (file.type !== 'application/pdf' || await file.text() !== '%PDF-1.4 fixture only') return;
  document.getElementById('drop').innerHTML = '<div class=dz-success><span data-dz-name></span>'+
    '<input type=text style="display:none" name="candidate[resume_remote_url]" value="https://files.example.test/sample"></div>';
  document.querySelector('[data-dz-name]').textContent = file.name;
});
</script>`;

let html = markup;
let sends = 0;
let reservations = 0;
let body = new URLSearchParams();
try {
  assert.equal(await agentBridgeReady(browser),true);
  await browser.route('https://**/*',async route=>{
    const req = route.request();
    if ((req.url() === url || req.url() === url.replace('9999999','9999998')) && req.method() === 'GET')
      return route.fulfill({ contentType:'text/html', body:html });
    if (req.url() === origin + '/applications' && req.method() === 'POST') {
      sends++;
      body = new URLSearchParams(req.postData() || '');
      return route.fulfill({ contentType:'text/html',body:'<h1>Thank you for applying!</h1>' });
    }
    return route.abort();
  });
  const page = await browser.newPage();
  const run = async (form=markup, answers:Record<string,string>={}, target=url, employer=company) => {
    html = form;
    await page.goto('about:blank');
    return runAgentForm(page,{url:target,title,company:employer,applicant,guard:async()=>{},
      resolve:field=>resolveAgentField(field, materials, answers, letter, facts),reserve:async()=>{reservations++;}});
  };
  const review = await run();
  assert.equal(review.state,'review',JSON.stringify(review));
  assert.equal(review.questions?.length,1,JSON.stringify(review));
  const consent = review.questions![0];
  assert.equal(consent.label,declaration + '\nPrivacy Policy: ' + origin + '/privacy-policy');
  assert.deepEqual(consent.options,['Yes','No']);
  assert.equal(await page.locator('#candidate_consent_given').isChecked(),false);
  assert.equal(await page.locator('input[name=email]').inputValue(),'');
  const yes = {[consent.id]:'Yes'};
  const no = {[consent.id]:'No'};
  assert.equal((await run(markup,no)).state,'blocked');
  assert.equal((await run(markup,{},url,'Other')).state,'blocked');
  const different = await run(markup.replace('9999999','9999998'),yes,url.replace('9999999','9999998'));
  assert.equal(different.state,'review');
  assert.notEqual(different.questions?.[0]?.id,consent.id);
  for (const invalid of [
    markup.replace('9999999','9999998'), markup.replace('/privacy-policy','/privacy-policy?future=true'),
    markup.replace('/privacy-policy','https://outside.example.test/privacy-policy'),
    markup.replace('my job application.', 'my job application and future roles.'),
    markup.replace('id=candidate_consent_given','checked id=candidate_consent_given'),
    markup.replace('</form>','<label><input type=checkbox required>Contact me later</label></form>'),
    markup.replace('</form>','<p>I agree to marketing emails</p></form>'),
    markup.replace('value=111','value=111 checked'), markup.replace('>Europe<','>Other<'),
    markup.replace('id=upload_resume_field','id=unknown_upload')
  ]) assert.equal((await run(invalid,yes)).state,'blocked');
  assert.equal(reservations,0);
  assert.equal(sends,0);
  const completed = await run(markup,yes);
  assert.equal(completed.state,'confirmed',JSON.stringify(completed));
  assert.equal(reservations,1);
  assert.equal(sends,1);
  assert.deepEqual(body.getAll('candidate[location_ids][]'),['222']);
  assert.deepEqual(body.getAll('candidate[consent_given]'),['0','1']);
  assert.equal(body.get('candidate[resume_remote_url]'),'https://files.example.test/sample');
  assert.equal(body.get('pay'),'000000');
  assert.equal(body.get('visa'),'no');
  assert.equal(body.get('portfolio'),materials.profile.portfolio);
  assert.equal(body.get('candidate[phone]'),materials.profile.phone);
  assert.equal(body.get('letter'),'');
  const field = {id:'fixture',kind:'number',label:salary,required:true,options:[]};
  const resolve = (f:AgentField & {applicationRegion?:string}, envelope:unknown=facts) =>
    resolveAgentField(f,materials,{},letter,envelope);
  assert.equal(await resolve({...field,min:1}),'1');
  assert.equal(await resolve(field,null),undefined);
  assert.equal(await resolve({...field,kind:'radio',label:'Locations',options:['Europe','London']}),undefined);
  assert.equal(await resolve({...field,label:'How many days a week can you work for £1,000 per month?'},
    {...facts,answers:{gbp1000Days:'2'}}),'2');
  const visa = {...field,kind:'radio',label:sponsorship,options:['Yes','No']};
  assert.equal(await resolve(visa),undefined);
  assert.equal(await resolve({...visa,applicationRegion:'London'}),undefined);
  assert.equal(await resolve({...visa,applicationRegion:'Europe'},null),undefined);
  assert.equal(await resolve({...visa,applicationRegion:'Europe',employmentCountry:'UK'}),undefined);
  console.log('Teamtailor review, scope changes, CV upload, regional eligibility and guarded mock submission passed.');
} finally {
  await browser.close();
  await rm(dir,{recursive:true,force:true});
}
