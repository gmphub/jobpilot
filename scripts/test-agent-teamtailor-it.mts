import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { chromium } from 'playwright';
import { runAgentForm } from '../runner/agentForms.mts';
import { resolveAgentField } from '../runner/agentAnswers.mts';
import { receiptMethod } from '../src/lib/applicationHistory';
import type { AgentMaterials } from '../src/lib/agentMaterials';

// No real profiles, answers or form requests. The fixture emulates the
// provider showing its consent block and returning an uploaded CV reference.
const dir = await mkdtemp(join(tmpdir(),'jobpilot-team-it-'));
const extension = resolve('edge-autofill/runner-bridge');
const browser = await chromium.launchPersistentContext(dir,{
  channel:'chromium',headless:true,serviceWorkers:'block',offline:true,
  args:['--disable-extensions-except='+extension,'--load-extension='+extension,
    '--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND']
});
const company = 'Belka', title = 'UX/UI Designer';
const origin = 'https://careers.belkadigital.com';
const url = origin+'/jobs/1234567-ux-ui-designer/applications/new';
const bytes = Buffer.from('%PDF-1.4 mock CV only');
const cv = {name:'fixture.pdf',base64:bytes.toString('base64'),sha256:createHash('sha256').update(bytes).digest('hex')};
const applicant = {email:'fixture@example.test',cvSha256:cv.sha256};
const materials = {title,company,cv,evidence:[],profile:{firstName:'Test',lastName:'Candidate',
  email:applicant.email,portfolio:'https://portfolio.example.test/'}} as unknown as AgentMaterials;
const star = '<sup data-asterisk="true">*</sup><span>Obbligatorio</span>';
const radio = (label:string,name:string,choices:string[],description='') =>
  '<fieldset data-question-mandatory=true><legend><span>'+label+star+'</span>'+description+'</legend>'+
  choices.map((v,i)=>'<input type=radio name="'+name+'" id="'+name+i+'" value="'+i+'"><label for="'+name+i+'">'+v+'</label>').join('')+
  '</fieldset>';
const declaration = 'Inviando questa candidatura, dichiaro di aver letto la Informativa sulla Privacy e accetto che '+
  company+' memorizzi i miei dati personali per poter elaborare la mia candidatura.';
const policy = origin+'/privacy-policy';
const markup = [
  '<html lang="it"><title>UX/UI Designer - Belka</title><h1>UX/UI Designer</h1>',
  '<form id="job-application-form" method=post action="/applications">',
  '<input type=hidden name="candidate[job_applications_attributes][0][job_id]" value="1234567">',
  '<label>Link al portfolio'+star+'<input name=portfolio></label>',
  radio('Qual è il tuo livello generale di inglese?','level',['A1','A2','B1','B2','C1','C2'],'<p>Indica il livello QCER.</p>'),
  radio('Come hai saputo di questa offerta di lavoro?','source',['Job post su Linkedin','Job post su altre piattaforme','Altro']),
  '<label>Nome'+star+'<input name=first></label><label>Cognome'+star+'<input name=last></label>',
  '<label>E-mail'+star+'<input name=email type=email></label><label>Telefono<input name=phone type=tel></label>',
  '<div id=upload_resume_field data-controller="forms--inputs--upload" data-forms--inputs--upload-max-files-value=1 data-forms--inputs--upload-required-value=true>',
  '<label for=candidate_resume_remote_url>Carica il CV'+star+'</label><div id=drop data-forms--inputs--upload-target=trigger>Carica</div>',
  '<template data-forms--inputs--upload-target=templatePreview></template></div>',
  '<div data-controller="common--modal" id="modal" style="display:none">',
  '<input type=hidden name="candidate[consent_given]" value=0>',
  '<input type=checkbox name="candidate[consent_given]" id=candidate_consent_given value=1>',
  '<label for=candidate_consent_given><span>Obbligatorio.</span>'+
    declaration.replace('Informativa sulla Privacy','<a href="'+policy+'">Informativa sulla Privacy</a>')+
    '<sup data-asterisk=true>*</sup></label>',
  '<input type=hidden name="candidate[consent_given_future_jobs]" value=0>',
  '<label><input type=checkbox name="candidate[consent_given_future_jobs]" value=1>Contattami per opportunità future</label>',
  '<input type=submit name=commit value="Invia la candidatura"></div></form>',
  '<script>setTimeout(()=>{document.querySelector("#modal").style.display=""},175);',
  // Dropzone adds an unnamed picker after the privacy controls appear.
  'setTimeout(()=>document.querySelector("#drop").insertAdjacentHTML("beforeend",',
  '"<input type=file class=dz-hidden-input id=candidate_resume_remote_url required style=opacity:0>"),350);',
  'document.querySelector("#drop").addEventListener("drop",e=>{ e.preventDefault();',
  'const file=e.dataTransfer.files[0]; const cell=e.currentTarget; cell.classList.add("dz-success");',
  'cell.querySelector(".dz-hidden-input").disabled=true;',
  'cell.insertAdjacentHTML("beforeend","<span data-dz-name></span><input type=text style=display:none name=candidate[resume_remote_url] value=https://files.example.test/mock>");',
  'cell.querySelector("span").textContent=file.name; });</script></html>'
].join('\n');

let pageBody = markup, reservations = 0;
const successUrl = url.replace(/new$/,'thank-you');
let resultHtml = '<h1>Candidatura ricevuta!</h1>', status = 200, redirect = '';
const posts:URLSearchParams[]=[];
try {
  await browser.route(/^https?:/,route=>{
    const req=route.request();
    if (req.url()===url && req.method()==='GET') return route.fulfill({contentType:'text/html; charset=utf-8',body:pageBody});
    if (req.url()===origin+'/applications' && req.method()==='POST') {
      posts.push(new URLSearchParams(req.postData() ?? ''));
      const navigate = redirect ? '<script>history.replaceState(null,"",'+JSON.stringify(redirect)+')</script>' : '';
      return route.fulfill({status,contentType:'text/html; charset=utf-8',body:navigate+resultHtml});
    }
    return route.abort();
  });
  const page=await browser.newPage();
  async function run(body=markup, answers:Record<string,string>={}) {
    pageBody=body;
    await page.goto('about:blank');
    return runAgentForm(page,{url,title,company,applicant,guard:async()=>{},
      resolve:field=>resolveAgentField(field,materials,answers,async()=>{throw Error('Unexpected letter');},null),
      reserve:async()=>{reservations++;}});
  }
  const first=await run();
  assert.equal(first.state,'review',JSON.stringify(first));
  assert.equal(first.questions?.length,3);
  assert.equal(await page.locator('input.dz-hidden-input').count(),1,'Wait for the real picker before review');
  const [level,source,consent]=first.questions!;
  assert.deepEqual(level.options,['A1','A2','B1','B2','C1','C2']);
  assert.equal(source.label,'Come hai saputo di questa offerta di lavoro?');
  assert.equal(consent.label,declaration+'\nPrivacy Policy: '+policy);
  assert.deepEqual(consent.options,['Yes','No']);
  assert.equal(await page.locator('#candidate_consent_given').isChecked(),false);
  assert.equal(await page.locator('input[name=email]').inputValue(),'');
  const mockResponses={[level.id]:'A1',[source.id]:'Altro',[consent.id]:'Yes'};
  assert.equal((await run(markup,{...mockResponses,[consent.id]:'No'})).state,'blocked');
  for (const bad of [
    markup.replace('mia candidatura.','mia candidatura e per altre offerte.'),
    markup.replace(policy,'https://other.example.test/privacy-policy'),
    markup.replace('value="1234567"','value="7654321"'),
    markup.replace('Carica il CV','Carica il passaporto'),
    markup.replace('class=dz-hidden-input','class=dz-hidden-input name=unrelated'),
    markup.replace('class=dz-hidden-input','class=dz-hidden-input multiple'),
    markup.replace('id=candidate_resume_remote_url','id=another_upload'),
    markup.replace('style=opacity:0','style=opacity:1'),
    markup.replace('.disabled=true','.disabled=false'),
    markup.replace('future_jobs]" value=1','future_jobs]" checked value=1'),
    markup.replace('future_jobs]" value=0','future_jobs]" value=1'),
    markup.replace('id=candidate_consent_given','checked id=candidate_consent_given')
  ]) {
    assert.notEqual(bad,markup);
    assert.equal((await run(bad,mockResponses)).state,'blocked');
  }
  assert.equal(posts.length+reservations,0);
  for (const prior of ['Hai già inviato la tua candidatura.', 'Abbiamo ricevuto la tua candidatura.']) {
    assert.equal((await run(markup.replace('<h1>','<p>'+prior+'</p><h1>'),mockResponses)).state,'blocked');
  }
  assert.equal(posts.length+reservations,0);
  const verified=await run(markup,mockResponses);
  assert.equal(verified.state,'confirmed',JSON.stringify(verified));
  assert.equal(posts.length,1);
  assert.equal(reservations,1);
  const [post]=posts;
  assert.equal(post.get('portfolio'),materials.profile.portfolio);
  assert.equal(post.get('first'),'Test');
  assert.equal(post.get('last'),'Candidate');
  assert.equal(post.get('email'),applicant.email);
  assert.equal(post.get('phone'),'');
  assert.equal(post.get('level'),'0');
  assert.equal(post.get('source'),'2');
  assert.equal(post.get('candidate[resume_remote_url]'),'https://files.example.test/mock');
  assert.deepEqual(post.getAll('candidate[consent_given]'),['0','1']);
  assert.deepEqual(post.getAll('candidate[consent_given_future_jobs]'),['0']);
  // The form may move to a receipt for the same requisition, or render
  // one late in a Turbo frame. A POST or a thank-you URL is never proof.
  redirect = successUrl;
  resultHtml = '<h2 style="display:inline">Abbiamo ricevuto la tua candidatura!</h2><span> Torna al sito</span>';
  const redirected = await run(markup,mockResponses);
  assert.equal(redirected.state,'confirmed',JSON.stringify(redirected));
  assert.equal(receiptMethod(redirected.reason),'employer');
  redirect = '';
  resultHtml = '<p>Grazie per la tua candidatura!</p><p style="opacity:0">Candidatura ricevuta!</p><script>setTimeout(()=>{ document.body.innerHTML="<h1>La tua candidatura è stata inviata con successo!</h1>" },6800)</script>';
  const delayed = await run(markup,mockResponses);
  assert.equal(delayed.state,'confirmed',JSON.stringify(delayed));
  assert.equal(delayed.reason,'Candidatura inviata!');
  assert.equal(receiptMethod(delayed.reason),'employer');
  const receipt = '<h1>Candidatura ricevuta!</h1>';
  for (const result of [
    {html:receipt,code:422}, {html:receipt,code:202},
    {html:receipt,location:successUrl.replace('1234567','7654321')},
    {html:receipt+'<p>Verifica la tua email per completare la candidatura.</p>'},
    {html:receipt+'<p>La candidatura non è stata inviata. Riprova.</p>'},
    {html:receipt+'<p>Hai già inviato la candidatura.</p>'}
  ]) {
    const before = posts.length;
    status = result.code ?? 200;
    redirect = result.location ?? '';
    resultHtml = result.html;
    assert.equal((await run(markup,mockResponses)).state,'uncertain');
    assert.equal(posts.length,before+1);
    assert.equal(reservations,posts.length);
  }
  console.log('Italian Teamtailor review, optional consent isolation and simulated confirmation passed.');
} finally {
  await browser.close();
  await rm(dir,{recursive:true,force:true});
}
