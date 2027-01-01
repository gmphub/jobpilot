import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium, type APIResponse, type Page, type Route } from 'playwright';
import { runAgentForm } from '../runner/agentForms.mts';
import { resolveAgentField } from '../runner/agentAnswers.mts';
import type { AgentMaterials } from '../src/lib/agentMaterials';

// Synthetic forms only. No DNS, no network fallback, no saved sessions.
const dir = await mkdtemp(join(tmpdir(), 'jobpilot-portals-'));
const extension = resolve('edge-autofill/runner-bridge');
const browser = await chromium.launchPersistentContext(dir, {
  channel:'chromium', headless:true, serviceWorkers:'block',
  args:['--disable-extensions-except='+extension, '--load-extension='+extension,'--host-resolver-rules=MAP * ~NOTFOUND']
});
const company = 'Fixture Academy', title = 'Course Designer - Remote';
const pdf = Buffer.from('%PDF-1.4 fixture only');
const cv = {name:'fixture.pdf',base64:pdf.toString('base64'),sha256:createHash('sha256').update(pdf).digest('hex')};
const applicant = {email:'test@example.test',cvSha256:cv.sha256};
const materials:AgentMaterials = {
  jobId:'demo:1',cvAssetId:'demo',company,title,cv,availableImmediately:true,evidence:[],
  profile:{name:'Fixture Example',firstName:'Fixture',lastName:'Example',email:applicant.email,
    phone:'+390123456789',city:'Milan',country:'Italy',province:'MI',location:'Milan (MI), Italy',
    street:'',addressLine2:'',postalCode:'',linkedin:'https://test.example/profile',portfolio:'',timezone:'',
    skills:[],tools:[],languages:[],summary:'',countryAnswers:{}}
};
const facts={version:1,email:applicant.email,confirmedAt:new Date().toISOString(),
  answers:{workCountry:'Italy',availableImmediately:true,compensation:0}};
const personioUrl = 'https://fixtureacademy.jobs.personio.de/job/2345678/apply';
const recruiteeUrl = 'https://fixtureacademy.recruitee.com/o/course-designer-1/c/new';
const personio = '<title>'+title+' | Jobs at '+company+'</title><h1>'+title+'</h1>'+String.raw`
<h2>Your application</h2><form class="DynamicForm_formContainer__fixture"><fieldset>
  <div role=group aria-labelledby=name-group-label class=name-group-container>
    <span id=name-group-label>Name<span>*</span><span>(required)</span></span>
    <label for=first>First</label><input id=first name=first_name><label for=last>Last</label><input id=last name=last_name>
  </div>
  <label>Email* (required)<input name=email type=email></label>
  <label>Phone* (required)<input name=phone></label>
  <label>Available from* (required)<input name=available_from></label>
  <label>Expected salary* (required)<input name=salary_expectations></label>
  <label>Location* (required)<input name=location></label>
  <label>Where are you located?* (required)<select name=region>
    <option value="">Please select</option><option value=eea>European Economic Area</option><option value=uk>United Kingdom</option>
  </select></label>
  <label>LinkedIn* (required)<input name=linkedin></label>
  <div role=group aria-labelledby=doc-label-cv>
    <div id=doc-label-cv>CV* (required)</div><button type=button>Add file</button>
    <input id=doc-input-cv type=file name=documents.cv multiple hidden accept=".pdf,.doc" aria-label="Upload CV">
  </div>
  <div role=group aria-labelledby=doc-label-other><div id=doc-label-other>Other (Optional)</div>
    <input id=doc-input-other type=file name=documents.other multiple hidden aria-label="Upload Other">
  </div>
  <button type=submit>Submit Application</button>
</fieldset></form>
<script>
const f=document.querySelector('form');
let file;
f.elements['documents.cv'].onchange=function(){
  file=this.files[0];
  this.insertAdjacentHTML('beforebegin','<div role="list" aria-label="Selected files for CV"><div role="listitem"><span>'+file.name+'</span><button type="button" aria-label="Remove '+file.name+'">x</button></div></div>');
  const next=this.cloneNode(); next.value=''; this.replaceWith(next);
};
f.onsubmit=async e=>{
  e.preventDefault();
  if(!file || !f.first_name.value || !f.last_name.value || !f.phone.value || !f.linkedin.value || f.region.value!=='eea') return;
  const data=new FormData(); data.append('file',file);
  const upload=await fetch('/api/v1/documents?jobId=2345678',{method:'POST',body:data});
  const result=await fetch('/api/v1/jobs/2345678/application',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({email:f.email.value,files:[{...await upload.json(),category:'cv'}]})});
  if(result.ok) f.outerHTML='<p>We have received your application and will contact you shortly!</p>';
};
</script>`;
const recruitee = '<title>'+company+' - '+title+' - Application</title><h1>'+title+'</h1>'+String.raw`
<div data-component="PublicApp" data-props='{"appConfig":{"offer":{"id":1234,"slug":"course-designer-1","status":"published"}}}'>
<form id=offer-application-form novalidate>
  <fieldset><legend>Personal information</legend>
    <label>Full name*<input required name=candidate.name></label>
    <label>Email address*<input type=email name=candidate.email required></label>
    <label for=number>Phone number*</label><div class=PhoneInput>
      <button id=country-select-number role=combobox type=button aria-expanded=false aria-haspopup=listbox aria-label="Select country calling code: Belgium">Belgium</button>
      <input id=number name=candidate.phone type=tel value="+32" required oninput="
        this.value='+39 012 345 6789'; this.previousElementSibling.innerText='Italy';
        this.previousElementSibling.setAttribute('aria-label','Select country calling code: Italy')">
    </div>
  </fieldset>
  <section><label for=cv>CV or resume*</label><input required name=candidate.cv type=file id=cv data-cy=fileInputField
    onchange="this.required=false"></section>
  <fieldset><legend>Are you based in Europe?*</legend>
    <label><input type=radio name=location value=true required>Yes</label>
    <label><input type=radio name=location value=false required>No</label>
  </fieldset>
  <button type=submit data-testid=submit-application-form-button>Send</button>
</form></div>
<script>
const f=document.querySelector('form');
f.onsubmit=async e=>{
  e.preventDefault();
  if(!f.elements['candidate.name'].value || f.location.value!=='true') return;
  const d=new FormData(); d.append('offerId','1234');
  d.append('candidate[email]',f.elements['candidate.email'].value); d.append('candidate[cv]',f.elements['candidate.cv'].files[0]);
  const r=await fetch('/candidates',{method:'POST',body:d});
  if (r.ok) f.outerHTML='<p>Your application has been successfully submitted!</p>';
};
</script>`;
let html = '';
const posts:string[]=[];
let reservations=0;
const run = async (url:string, body:string) => {
  const page = await browser.newPage();
  html=body;
  posts.length=reservations=0;
  // Satisfy the runner's redirect-free transport locally, without external fetch.
  const route=page.route.bind(page);
  page.route = (async (pattern:string,handler:(route:Route)=>Promise<void>)=>route(pattern, async r=>{
    const fulfill = r.fulfill.bind(r);
    const doc = {uuid:'fixture',original_filename:cv.name};
    r.fulfill = async ()=>fulfill({json:doc});
    r.fetch = async options=>{
      assert.equal(options?.maxRedirects,0);
      assert.equal(r.request().method(),'POST');
      assert.equal(reservations,1);
      posts.push(r.request().url());
      return {ok:()=>true,json:async()=>doc} as APIResponse;
    };
    await handler(r);
  })) as Page['route'];
  try {
    return await runAgentForm(page,{url,title,company,applicant,guard:async()=>{},
      resolve:f=>resolveAgentField(f,materials,{},async()=>{throw Error('Unexpected letter');},facts),
      reserve:async()=>{ reservations++; }});
  } finally { await page.close(); }
};
try {
  await browser.route('https://**/*',route=>{
    const req=route.request();
    return req.method()==='GET' && [personioUrl,recruiteeUrl].includes(req.url()) ?
      route.fulfill({contentType:'text/html; charset=utf-8',body:html}) : route.abort();
  });
  for (const [url,form,count] of [[personioUrl,personio,2],[recruiteeUrl,recruitee,1]] as const) {
    const success=await run(url,form);
    assert.equal(success.state,'confirmed',JSON.stringify(success));
    assert.equal(posts.length,count);
    assert.equal(reservations,1);
    const review = await run(url,form.replace('</form>','<label>Unique prompt<input name=unique required></label></form>'));
    assert.equal(review.state,'review');
    assert.deepEqual(review.questions?.map(x=>x.label),['Unique prompt']);
    assert.equal(reservations+posts.length,0);
    for (const invalid of [form.replace('<form ','<form method=get '),form.replace('type=submit','type=submit formmethod=get'),
      form.replace('<form ','<form action=/other '),form.replace('type=submit','type=submit formaction=/other'),
      form.replace('</form>','<label>I consent<input type=checkbox required></label></form>')]) {
      assert.equal((await run(url,invalid)).state,'blocked');
      assert.equal(reservations+posts.length,0);
    }
  }
  for (const invalid of [recruitee.replace('value="+32"', 'value="+32456789012"'),
    recruitee.replace('value="+32"', 'value="+39"'),
    recruitee.replace("innerText='Italy'","innerText='Belgium'"),
    recruitee.replace('course-designer-1','different-role')]) {
    assert.equal((await run(recruiteeUrl,invalid)).state,'blocked');
    assert.equal(reservations+posts.length,0);
  }
  const swapped=personio.replace("'+file.name+'","different.pdf");
  assert.equal((await run(personioUrl,swapped)).state,'blocked');
  assert.equal(reservations+posts.length,0);
  for (const [url,invalid] of [
    [recruiteeUrl,recruitee.replace("'offerId','1234'","'offerId','5678'")],
    [recruiteeUrl,recruitee.replace("const r=await fetch('/candidates',{method:'POST',body:d});","const r={ok:true};")],
    [personioUrl,personio.replace("data.append('file',file)","data.append('file',new File(['other'],'fixture.pdf'))")]
  ]) {
    assert.equal((await run(url,invalid)).state,'uncertain');
    assert.equal(reservations,1);
    assert.equal(posts.length,0);
  }
  console.log('Synthetic employer portals passed');
} finally {
  await browser.close();
  await rm(dir,{recursive:true,force:true});
}
