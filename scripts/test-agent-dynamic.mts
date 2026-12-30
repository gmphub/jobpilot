import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { chromium } from 'playwright';
import { canReviewProcessing, resolveAgentField } from '../runner/agentAnswers.mts';
import { agentBridgeReady, runAgentForm } from '../runner/agentForms.mts';
import type { AgentMaterials } from '../src/lib/agentMaterials';
import type { AgentField, AgentValue } from '../src/lib/agentTypes';

const profile = await mkdtemp(join(tmpdir(), 'jobpilot-dynamic-'));
const extension = resolve('edge-autofill/runner-bridge');
const browser = await chromium.launchPersistentContext(profile, {
  channel:'chromium', headless:true, serviceWorkers:'block',
  args:['--disable-extensions-except=' + extension, '--load-extension=' + extension, '--host-resolver-rules=MAP * ~NOTFOUND']
});
const url = 'https://jobs.ashbyhq.com/example-academy/fixture-123/application';
const title = 'Course Designer';
const company = 'Example Academy';
const pdf = Buffer.from('%PDF-1.4 fixture only');
const cv = {name:'fixture.pdf',base64:pdf.toString('base64'),sha256:createHash('sha256').update(pdf).digest('hex')};
const applicant = {email:'test@example.test',cvSha256:cv.sha256};
const receipt = 'Your application was successfully submitted. We’ll contact you if there are next steps.';
const prompt = (question:string, input:string) => '<div class="ashby-application-form-field-entry"><label class="ashby-application-form-question-title">'+question+'*</label>'+input+'</div>';
const combo = (name:string, label:string, items:string[]) => prompt(label,
  '<div><input id="'+name+'" role=combobox autocomplete=off placeholder="Start typing..." aria-controls="'+name+'-choices" aria-expanded=false></div>'+
  '<script>setup("'+name+'",'+JSON.stringify(items)+')</script>');
const binary = prompt('Can you work remotely?',`
  <div role=group class=ashby-application-form-input-yesno>
    <button type=button data-option=yes aria-pressed=false onclick="this.setAttribute('aria-pressed','true')">Yes</button>
    <button type=button data-option=no aria-pressed=false onclick="this.setAttribute('aria-pressed','true')">No</button>
    <input type=checkbox hidden>
  </div>`);
const email = '<label>E-mail <input type=email name=email required></label>';
const heading = '<h1>'+title+'</h1><p>'+company+'</p>';
const submit = '<button>Submit Application</button>';
const script = `<script>
function setup(id, items) {
  const box=document.getElementById(id);
  let timer;
  const search=()=>{
    clearTimeout(timer);
    timer=setTimeout(()=>{
      document.getElementById(id+'-choices')?.remove();
      const list=document.createElement('div');
      list.id=id+'-choices'; list.setAttribute('role','listbox');
      box.setAttribute('aria-expanded','true');
      box.form.setAttribute('aria-hidden','true');
      for(const value of items.filter(v=>v.toLowerCase().startsWith(box.value.toLowerCase()))){
        const option=document.createElement('div');
        option.setAttribute('role','option');option.textContent=value;
        option.onclick=()=>{
          box.value=value;box.dataset.selected=value;box.setAttribute('aria-expanded','false');
          box.form.removeAttribute('aria-hidden'); list.remove();
        };
        list.append(option);
      }
      document.body.append(list);
    },125);
  };
  box.onkeydown=e=>{ if(e.key==='ArrowDown') search() };
  box.oninput=search;
}
</script>`;
const location = combo('place','Location',['Parma, California, United States','Parma, Emilia-Romagna, Italy']);
const country = combo('work','Select your country of employment',['Georgia','Italy','Romania'])
  .replace('aria-controls="work-choices"', 'readonly');
const preference = 'Have you previously worked in a remote or hybrid environment?';
const mode = prompt(preference,`<div role=radiogroup>
  <label><input type=radio name=mode value=remote>Yes, fully remote</label>
  <label><input type=radio name=mode value=office>Yes, hybrid</label></div>`);
const pay = prompt('Expected salary','<input type=number min=0 max=500 name=pay oninput="this.setCustomValidity(+this.value===0?\'Positive amount required\':\'\')">');
const attachment = prompt('Resume',`<input type=file name=cv id=_systemfield_resume hidden
  onchange="const submit=this.form.querySelector('button:last-child');submit.disabled=true;
    const label=document.createElement('span');label.textContent=this.files[0].name;this.after(label);
    setTimeout(()=>submit.disabled=false,350)"><button type=button>Upload File</button>`);
let html = '';
let sends = 0;
let reservations = 0;
const fields: AgentField[] = [];
const reviewed: Record<string,string> = {};
let evidence = receipt;
const resolveField = async (q: AgentField): Promise<AgentValue | undefined> => {
  fields.push(q);
  if (/^(?:City|Città|Comune)/.test(q.label)) {
    const sample = {profile:{city:'Sennori',province:'SS',country:'Italy',email:applicant.email}} as AgentMaterials;
    return resolveAgentField(q, sample, reviewed, async()=>{ throw Error('Unexpected request') }, null);
  }
  if (canReviewProcessing(q)) return resolveAgentField(q, {} as never, reviewed, async()=>{ throw Error('Unexpected request') });
  return ({
    'E-mail': applicant.email, 'Resume': cv, 'Select your country of employment':'Italy',
    'Location':q.options.length ? 'Parma, Emilia-Romagna, Italy' : 'Parma, Italy',
    'Will you need sponsorship?':q.employmentCountry==='Italy' ? 'No' : undefined,
    [preference]:'Yes, fully remote', 'Can you work remotely?':'Yes',
    'Expected salary':q.min===1 ? '1' : '0'
  })[q.label];
};
try {
  assert.equal(await agentBridgeReady(browser),true);
  await browser.route('https://**/*',async route=>{
    const req = route.request();
    if (req.url() === url && req.method() === 'GET') return route.fulfill({ contentType:'text/html; charset=utf-8', body: heading+script+html });
    if (req.url() === 'https://jobs.ashbyhq.com/fixture-submit' && req.method() === 'POST') {
      sends++;
      const body = req.postDataBuffer();
      assert.ok(body?.includes(pdf) && body.includes('filename="fixture.pdf"'));
      assert.ok(body?.includes('name="pay"\r\n\r\n1'));
      return route.fulfill({contentType:'text/html; charset=utf-8',body:'<h1>Success</h1><p>'+evidence+'</p>'});
    }
    return route.abort();
  });
  const page = await browser.newPage();
  const run = async (form: string, guard = async () => {}) => {
    fields.length=0;
    html = form;
    await page.goto('about:blank');
    return runAgentForm(page,{url,title,company,applicant,guard,resolve:resolveField,reserve:async()=>{reservations++;}});
  };
  const sponsor = binary.replace('Can you work remotely?', 'Will you need sponsorship?');
  const full = `<div role=tabpanel><label>Autofill from resume<input name=autofill type=file></label><form method=post action="/fixture-submit" enctype="multipart/form-data"
    onsubmit="if(place.dataset.selected!=='Parma, Emilia-Romagna, Italy' || work.dataset.selected!=='Italy' ||
      !this.querySelector('[data-option=yes][aria-pressed=true]') || !this.querySelector('[data-option=no][aria-pressed=true]') ||
      this.mode.value!=='remote' || !this.email.value ||
      document.querySelector('[name=autofill]').files.length || this.cv.files.length!==1) event.preventDefault()">
    ${email}${location}${country}${binary}${sponsor}${mode}${pay}${attachment}${submit}</form></div>`;
  const result=await run(full);
  assert.equal(result.state,'confirmed',JSON.stringify(result));
  assert.equal(result.reason,receipt);
  assert.ok(fields.some(f=>f.label==='Location' && f.options.includes('Parma, Emilia-Romagna, Italy')));
  assert.ok(fields.some(f=>f.label==='Expected salary' && f.min===0 && f.max===500));
  assert.equal(sends,1);
  assert.equal(reservations,1);
  assert.ok(fields.some(f=>f.label==='Will you need sponsorship?' && f.employmentCountry==='Italy'));
  const consent = binary.replace('Can you work remotely?', 'Do you consent to processing your personal data for this application?');
  const hold = await run('<form method=post>'+email+consent+submit+'</form>');
  assert.equal(hold.state,'review',JSON.stringify(hold));
  assert.equal(hold.questions?.length,1);
  assert.deepEqual(hold.questions?.[0].options,['Yes','No']);
  assert.equal(await page.locator('[name=email]').inputValue(),'');
  assert.equal(await page.locator('[aria-pressed=true]').count(),0);
  reviewed[hold.questions![0].id]='Yes';
  const narrow = await run('<form method=post>'+email+consent+'<button disabled>Submit Application</button></form>', async()=>{
    if (page.url()===url && await page.locator('[aria-pressed=true]').count()) throw Error('stop before submitting');
  });
  assert.equal(narrow.state,'blocked');
  assert.equal(await page.locator('[aria-pressed=true]').textContent(),'Yes');
  for (const unsafe of [
    consent.replace('this application','this application and future roles'),
    consent+'<p>By applying you agree to share your details.</p>',
    binary.replace('type=button','type=submit'),
    binary.replace('data-option=yes','data-option=no'),
    consent.replace('<div role=group','<p>Cross-company talent pool and future opportunities.</p><div role=group'),
    binary.replaceAll('aria-pressed=false','aria-pressed=true'),
    '<iframe src="https://captcha.fixture.test/" title="CAPTCHA"></iframe>',
    '<p>'+receipt+'</p>'
  ]) {
    const stopped=await run('<form method=post>'+email+unsafe+submit+'</form>');
    assert.equal(stopped.state,'blocked',JSON.stringify(stopped));
    assert.equal(await page.locator('[name=email]').inputValue(),'');
  }
  assert.equal((await run('<form method=post>'+email+sponsor+submit+'</form>')).state,'review');
  const restricted=await run('<form method=post>'+email+mode+'<p>New role is hybrid in Berlin.</p>'+submit+'</form>');
  assert.equal(restricted.state,'excluded');
  // Exercise the real resolver in the isolated bridge. Stop at the final guard.
  const town = combo('place','Città e provincia',['Sennori CA','Sennori SS']);
  const city = '<label>City<select name=city required><option value="">Select</option><option>Sennori (SS)</option></select></label>';
  const optional = '<label>Comune<input name=opt></label>';
  let checked = false;
  const beforeSubmit = async () => {
    if (page.url()===url && await page.locator('[name=email]').inputValue()) {
      checked=true;
      throw Error('stop before submitting');
    }
  };
  const townText='<label>Città e provincia<input name=town required pattern="[a-zA-Z ]+"></label>';
  const places=await run('<form method=post>'+town+city+townText+optional+email+submit+'</form>',beforeSubmit);
  assert.equal(checked,true,JSON.stringify(places));
  assert.equal(await page.locator('#place').getAttribute('data-selected'),'Sennori SS');
  assert.equal(await page.locator('[name=city]').inputValue(),'Sennori (SS)');
  assert.equal(await page.locator('[name=town]').inputValue(),'Sennori SS');
  assert.equal(await page.locator('[name=opt]').inputValue(),'');
  checked=false;
  const changedCity=email.replace('type=email', 'type=email oninput="place.value=&quot;Sennori CA&quot;"');
  const altered=await run('<form method=post>'+town+changedCity+submit+'</form>',beforeSubmit);
  assert.equal(altered.state,'blocked',JSON.stringify(altered));
  assert.equal(await page.locator('#place').inputValue(),'Sennori CA');
  assert.equal(checked,false);
  const ambiguous=combo('place','City/Province',['Sennori (SS)','Sennori SS']);
  const held=await run('<form method=post>'+ambiguous+email+submit+'</form>',beforeSubmit);
  assert.equal(held.state,'review',JSON.stringify(held));
  assert.equal(await page.locator('#place').getAttribute('data-selected'),null);
  assert.equal(checked,false);
  assert.equal(reservations,1);
  const ambiguousCity=combo('place','Location',['Parma, Emilia-Romagna, Italy','Parma, Emilia-Romagna, Italy']);
  const duplicate = await run('<form method=post>'+email+ambiguousCity+submit+'</form>');
  assert.equal(duplicate.state,'review',JSON.stringify(duplicate));
  assert.equal(await page.locator('#place').getAttribute('data-selected'),null);
  const stale = await run('<form method=post>'+email+location+submit+'</form>',async()=>{
    if (page.url()===url && await page.locator('[role=option]').count()) {
      await page.locator('[role=option]').last().evaluate(el=>el.textContent='Other city');
    }
  });
  assert.equal(stale.state,'blocked');
  assert.equal(await page.locator('#place').getAttribute('data-selected'),null);
  const changed = await run('<form method=post>'+email+binary.replaceAll('this.setAttribute','void 0;this.removeAttribute')+submit+'</form>');
  assert.equal(changed.state,'blocked');
  assert.equal(sends,1);
  assert.equal(reservations,1);
  evidence='Your application was successfully submitted. This is only an example.';
  assert.equal((await run(full)).state,'uncertain');
  assert.equal(sends,2);
  assert.equal(reservations,2);
  console.log('Isolated dynamic forms passed field, exact document, consent, ambiguity, retry and receipt guards.');
} finally {
  await browser.close();
  await rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:200});
}
