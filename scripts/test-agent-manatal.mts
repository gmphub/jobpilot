import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { chromium, type Page, type Route, type APIResponse } from 'playwright';
import { runManatalForm } from '../runner/manatal.mts';
import { resolveAgentField } from '../runner/agentAnswers.mts';
import type { AgentMaterials } from '../src/lib/agentMaterials';

// All browser requests are intercepted. No external API or user profile.
const browser=await chromium.launch({channel:'chromium',headless:true,args:['--host-resolver-rules=MAP * ~NOTFOUND']});
const origin='https://www.careers-page.com';
const url=origin+'/demo-studio/job/AB123456/apply';
const company='Demo Studio', title='Course Designer';
const endpoint=origin+'/api/v1.0/jobs/12345/application-form/';
const upload='https://manatal-backend-fixture.s3.amazonaws.com/';
const bytes=Buffer.from('%PDF-1.4 fixture only');
const cv={name:'fixture.pdf',base64:bytes.toString('base64'),sha256:createHash('sha256').update(bytes).digest('hex')};
const applicant={email:'fixture@example.test',cvSha256:cv.sha256};
const materials={profile:{name:'Example Candidate',email:applicant.email,phone:'+39000000000'},cv} as AgentMaterials;
const md5=createHash('md5').update(bytes).digest('base64');
const fields=[['Full Name','full_name'],['Email','email'],['Phone','phone_number'],['Resume',''],['Desired Position','description']].map(([label,client_field_slug],i)=>({
  label,client_field_slug,id:i+100,is_required:i<4,response_type:i===4?'longtext':'char',field_type:i===3?'resume':'candidate_field'
}));
const html=`<title>Course Designer - Demo Studio | Career Page</title>
<a href="/demo-studio/job/AB123456">Course Designer</a>
<script>
const baseUrl = "https://www.careers-page.com";
const selectedJobId = "12345";
const clientSlug = "demo-studio";
const isTCPPRequired = "True";
</script>
<div id=app><form>
${fields.map((f,i)=>`<div class=form-group><label>${f.label}: ${i<4?'*':''}</label><div>`+
  (i===4?`<textarea placeholder="${f.label}" id=field${f.id} name="${f.id}"></textarea>`:
  `<input type=${i===3?'file':'text'} placeholder="${f.label}" id=field${f.id} name="${f.id}">`)+
  (i===3?'<label>Choose file</label>':'')+'</div></div>').join('')}
<div><input type=checkbox name=terms_and_condition value=checked>
<span>I agree to the <a target=_blank href="/demo-studio/terms-and-conditions">terms and conditions</a> &amp; <a target=_blank href="/demo-studio/privacy-policy">privacy policy</a></span></div>
<button type=submit name=submit id=submit-id-submit>Apply</button>
</form></div>
<script>
fetch('${endpoint}');
const f=document.querySelector('form');
const pdf=document.querySelector('#field103');
pdf.onchange=()=>pdf.nextElementSibling.textContent=pdf.files[0].name;
const post=async(path,data)=>fetch(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
f.onsubmit=async e=>{
  e.preventDefault();
  if (!f.terms_and_condition.checked || document.getElementById('field104').value) return;
  const file=pdf.files[0];
  const signed=await post('/api/v1.0/jobs/apply-by-career-page-resume-get-presigned-url/',{filename:file.name,content_type:file.type,content_md5:'${md5}'});
  const data=await signed.json();
  const body=new FormData();
  for(const [k,v] of Object.entries(data.fields)) {
    if (!['Content-MD5','Content-Type'].includes(k)) body.append(k,v);
  }
  body.append('Content-Type',file.type);
  body.append('Content-MD5','${md5}');
  body.append('file',file);
  await fetch(data.url,{method:'POST',body});
  const result=await post('${endpoint}',{application_data:{100:field100.value,101:field101.value,102:field102.value,103:data.fields.key,104:''},upload_checksums:{[data.fields.key]:'${md5}'}});
  if (result.ok) app.innerHTML='<p>Thank you for your application!</p><p>Your application was successfully submitted.</p>';
};
</script>`;
let approved='', reservations=0;
const posted:string[]=[];
async function run(body=html, setup:{url?:string;decision?:string;bucket?:string;invalid?:boolean;rotate?:boolean;signed?:Record<string,string>}={}) {
  posted.length=reservations=0;
  const page=await browser.newPage({serviceWorkers:'block'});
  await page.context().route('**/*',r=>{
    if (r.request().method()!=='GET') return r.abort();
    if (r.request().url()===url) return r.fulfill({contentType:'text/html',body});
    if (r.request().url()===endpoint) return r.fulfill({json:fields});
    return r.abort();
  });
  const register=page.route.bind(page);
  page.route=(async (pattern:string,handler:(route:Route)=>Promise<void>)=>register(pattern,async r=>{
    const fulfill=r.fulfill.bind(r);
    const json=r.request().url().includes('presigned') ?
      {url:setup.bucket??upload,fields:{key:'fixture/key',policy:'demo',signature:'fixture',AWSAccessKeyId:'fixture',acl:'private',...setup.signed}} :
      setup.invalid && r.request().url()===endpoint ? {error:'failed'} : {success:true};
    r.fetch=async opts=>{
      assert.equal(opts?.maxRedirects,0);
      assert.equal(r.request().method(),'POST');
      assert.equal(reservations,1);
      posted.push(r.request().url());
      return {status:()=>200,json:async()=>json,text:async()=>JSON.stringify(json),headers:()=>({'content-type':'application/json'})} as unknown as APIResponse;
    };
    r.fulfill=async()=>fulfill({json,headers:{'Access-Control-Allow-Origin':origin}});
    await handler(r);
  })) as Page['route'];
  try {
    let calls=0;
    const outcome=await runManatalForm(page,{url:setup.url??url,applicant,title,company,
      resolve:field=>resolveAgentField(field,materials,approved?{[approved]:setup.decision??'Yes'}:{},async()=>{throw Error('no letter')},null),
      guard:async()=>{
        if (setup.rotate && ++calls===3) await page.locator('form').evaluate(f=>f.insertAdjacentHTML('beforeend','<input required>'));
      },
      reserve:async()=>{reservations++;}
    });
    if (outcome.state==='review') {
      assert.equal(await page.locator('#field100').inputValue(),'');
      assert.equal(await page.locator('[name=terms_and_condition]').isChecked(),false);
    }
    return outcome;
  } finally {await page.close();}
}
try {
  const review=await run();
  assert.equal(review.state,'review',JSON.stringify(review));
  const q=review.questions![0];
  assert.match(q.label,/I agree to the terms and conditions & privacy policy/);
  assert.ok(q.label.includes(url) && q.label.includes(origin+'/demo-studio/terms-and-conditions') && q.label.includes(origin+'/demo-studio/privacy-policy'));
  assert.equal(posted.length+reservations,0);
  approved=q.id;
  for (const body of [html.replace('Full Name:','References:'),html.replace('<form>','<form method=get>'),
      html.replace('Course Designer - Demo','Other Designer - Demo'),html.replace('demo-studio/privacy','other/privacy'),
      html.replace('policy</a>','policy</a> and future opportunities'),html.replace('<form>','<form><input type=hidden>'),
      html.replace('<form>','<p>I also consent to other uses.</p><form>'),
      html.replace('value=checked','value=checked checked'),html.replace('const selectedJobId = "12345"','const selectedJobId = "99"')]) {
    assert.equal((await run(body)).state,'blocked');
    assert.equal(reservations+posted.length,0);
  }
  for(const setup of [{url:url+'?job=other'},{url:url.replace('demo-studio','different')},{decision:'No'},{rotate:true}]) {
    assert.equal((await run(html,setup)).state,'blocked');
    assert.equal(reservations+posted.length,0);
  }
  for (const setup of [{bucket:'https://other.invalid/'},{invalid:true}]) {
    assert.equal((await run(html,setup)).state,'uncertain');
    assert.equal(reservations,1);
    assert.equal(posted.length,setup.invalid?3:1);
  }
  const mismatches:Record<string,string>[]=[{'Content-MD5':'mismatch'},{'Content-Type':'text/plain'},{extra:'unknown'}];
  for (const signed of mismatches) {
    const result=await run(html,{signed});
    assert.equal(result.state,'uncertain');
    assert.match(result.reason,/Last step was CV upload preparation/);
    assert.equal(posted.length,1);
  }
  const tracked=html.replace('const file=pdf.files[0];',
    'const img=new Image(); img.src="https://tracker.invalid/event"; await new Promise(r=>setTimeout(r,45));const file=pdf.files[0];');
  const trackedResult=await run(tracked,{bucket:upload.slice(0,-1),signed:{'Content-MD5':md5,'Content-Type':'application/pdf'}});
  assert.equal(trackedResult.state,'confirmed');
  assert.equal(reservations,1);
  assert.deepEqual(posted,[origin+'/api/v1.0/jobs/apply-by-career-page-resume-get-presigned-url/',upload,endpoint]);
  const success=await run();
  assert.equal(success.state,'confirmed',JSON.stringify([success,posted]));
  assert.equal(reservations,1);
  assert.deepEqual(posted,[origin+'/api/v1.0/jobs/apply-by-career-page-resume-get-presigned-url/',upload,endpoint]);
  console.log('Manatal synthetic Chromium form passed consent, binding, upload, POST and receipt checks.');
} finally { await browser.close(); }
