import { createHash } from 'node:crypto';
import type { Page, Route } from 'playwright';
import type { runAgentForm } from './agentForms.mts';
import { conflictingText, declaresConsent, priorApplication } from './formSafeguards.mts';
import type { AgentFile } from '../src/lib/agentTypes';

type Options = Parameters<typeof runAgentForm>[1];
type Result = Awaited<ReturnType<typeof runAgentForm>>;
type Schema = {id:number;label:string;is_required:boolean;field_type:string;client_field_slug:string;response_type:string};
const origin = 'https://www.careers-page.com';
const declaration = 'I agree to the terms and conditions & privacy policy';
const receipt = 'Your application was successfully submitted.';
const blocked:Result = {state:'blocked',reason:'Review the employer, job, form or terms before applying.'};
const uncertain:Result = {state:'uncertain',reason:'Attempt reserved. Verify employer receipt before any further action.'};
const clean = (s:string) => s.replace(/\s+/g,' ').trim();
const digest = (s:string|Uint8Array) => createHash('sha256').update(s).digest('hex');
const exactKeys = (value:unknown,keys:string[]) => !!value && typeof value==='object' &&
  !Array.isArray(value) && Object.keys(value).length===keys.length && keys.every(k=>Object.hasOwn(value,k));
const expected = [
  ['Full Name','full_name'], ['Email','email'], ['Phone','phone_number'], ['Resume',''], ['Desired Position','description']
];
function supported(fields:Schema[]) {
  return Array.isArray(fields) && [4,5].includes(fields.length) && new Set(fields.map(f=>f.id)).size===fields.length &&
    fields.every((f,i)=>Number.isSafeInteger(f.id) && f.id>0 && f.label===expected[i][0] &&
      f.client_field_slug===expected[i][1] && f.is_required===(i<4) &&
      f.response_type===(i===4?'longtext':'char') && f.field_type===(i===3?'resume':'candidate_field'));
}

// Bind the public requisition to the same numeric job the page actually
// requested. Never execute page-supplied code or use an inferred job ID.
function setting(html:string,name:string) {
  const values = [...html.matchAll(new RegExp('const\\s+'+name+'\\s*=\\s*"([^"]+)"\\s*;', 'g'))];
  return values.length===1 ? values[0][1] : '';
}

type Upload = {url:string;fields:Record<string,string>};
function validUpload(upload:Upload, md5:string) {
  const {url,fields}=upload;
  return /^https:\/\/(?:manatal-backend-[a-z0-9-]+\.s3(?:[.-][a-z0-9-]+)?\.amazonaws\.com\/?|s3(?:[.-][a-z0-9-]+)?\.amazonaws\.com\/manatal-backend-[a-z0-9-]+\/?)$/.test(url) &&
    !/public|static/i.test(url) && fields && (!fields.acl || fields.acl==='private') &&
    ['key','policy','signature','AWSAccessKeyId'].every(k=>typeof fields[k]==='string' && fields[k]) &&
    // Some presign responses echo the fields the client independently
    // appends. Only permit exact matches to the already verified file.
    (!Object.hasOwn(fields,'Content-MD5') || fields['Content-MD5']===md5) &&
    (!Object.hasOwn(fields,'Content-Type') || fields['Content-Type']==='application/pdf') &&
    Object.keys(fields).every(k=>['key','policy','signature','AWSAccessKeyId','acl','tagging','Content-MD5','Content-Type'].includes(k)) &&
    !fields.key.includes('..') && !/[\\\x00-\x1f]/.test(fields.key);
}

// Only the site's own UI initiates requests. The reservation authorizes
// one upload and one application, with the original CV and no redirects.
function submissionGuard(endpoint:string, fields:Schema[], values:string[], cv:AgentFile) {
  const bytes=Buffer.from(cv.base64,'base64');
  // Manatal requires Content-MD5. SHA-256 independently binds the approved file.
  const md5=createHash('md5').update(bytes).digest('base64');
  const presign=origin+'/api/v1.0/jobs/apply-by-career-page-resume-get-presigned-url/';
  let phase:'sealed'|'ready'|'upload'|'application'|'busy'|'confirmed'='sealed';
  let failed=false;
  // No response text, addresses, authorization data, names or file values.
  let lastStep='form verification';
  let upload:Upload;
  async function handle(route:Route) {
    const req=route.request();
    const reject=()=>{failed=true;return route.abort().catch(()=>{});};
    // An unrelated tracking image is still blocked, but cannot spoil the
    // state of the verified upload. All navigations and XHRs stay guarded.
    if (phase==='confirmed' || (req.method()==='GET' && req.resourceType()==='image' &&
        !req.isNavigationRequest() && !req.redirectedFrom() && new URL(req.url()).origin!==origin))
      return route.abort().catch(()=>{});
    if (phase==='sealed' || failed || phase==='busy' || req.method()!=='POST' ||
        req.isNavigationRequest() || req.redirectedFrom()) return reject();
    const stage=phase;
    lastStep=stage==='ready' ? 'CV upload preparation' : stage==='upload' ? 'CV upload' : 'application request';
    phase='busy';
    try {
      if (req.frame().parentFrame() || (stage!=='upload' && !req.headers()['content-type']?.startsWith('application/json'))) return reject();
      if (stage==='ready') {
        if (req.url()!==presign) return reject();
        const body=req.postDataJSON();
        if (!exactKeys(body,['filename','content_md5','content_type']) || body.filename!==cv.name ||
            body.content_type!=='application/pdf' || body.content_md5!==md5) return reject();
      } else if (stage==='upload') {
        if (req.url()!==new URL(upload.url).href || req.headers()['authorization'] || req.headers()['cookie']) return reject();
        const content=req.headers()['content-type'];
        const raw=req.postDataBuffer();
        if (!raw || !content?.startsWith('multipart/form-data;')) return reject();
        const data=await new Response(new Uint8Array(raw),{headers:{'Content-Type':content}}).formData();
        const expected={...upload.fields,'Content-MD5':md5,'Content-Type':'application/pdf'};
        const file=data.get('file');
        if ([...data.keys()].length!==Object.keys(expected).length+1 ||
            Object.entries(expected).some(([k,v])=>data.get(k)!==v) ||
            !file || typeof file==='string' || file.name!==cv.name || file.type!=='application/pdf' ||
            digest(new Uint8Array(await file.arrayBuffer()))!==cv.sha256) return reject();
      } else {
        if (req.url()!==endpoint) return reject();
        const body=req.postDataJSON(), key=upload.fields.key;
        const data=body.application_data;
        if (!exactKeys(body,['application_data','upload_checksums']) || !exactKeys(body.upload_checksums,[key]) ||
            body.upload_checksums[key]!==md5 || !data || Object.keys(data).some(k=>!fields.some(f=>String(f.id)===k)) ||
            fields.some((f,i)=>i===4 ? (data[f.id]??'')!=='' : data[f.id]!== (i===3 ? key : values[i]))) return reject();
      }
      const response=await route.fetch({maxRedirects:0,maxRetries:0,timeout:15000});
      if (![200,201,204].includes(response.status()) || failed) return reject();
      if (stage==='ready') {
        upload=await response.json();
        if (!validUpload(upload,md5)) return reject();
        phase='upload';
      } else if (stage==='upload') phase='application';
      else {
        const text=(await response.text()).trim();
        if (text && (!response.headers()['content-type']?.includes('application/json') ||
            /error|fail|already|duplicate|reject|invalid|pending|draft|captcha|challenge|false/i.test(text))) return reject();
        if (text) JSON.parse(text);
        phase='confirmed';
        lastStep='receipt verification';
      }
      await route.fulfill({response});
    } catch { await reject(); }
  }
  const status=():Result=>({...uncertain,reason:'Attempt reserved. Last step was '+lastStep+'. Verify employer receipt before any further action.'});
  return {handle,status,ready:()=>{if (!failed && phase==='sealed') phase='ready';},failed:()=>failed,confirmed:()=>!failed && phase==='confirmed'};
}

export async function runManatalForm(page:Page, options:Options):Promise<Result> {
  const {url,company,title,applicant}=options;
  const match=/^https:\/\/www\.careers-page\.com\/([a-z0-9]+(?:-[a-z0-9]+)*)\/job\/([A-Z0-9]{8})\/apply$/.exec(url);
  if (!match || match[1]!==company.toLowerCase().replace(/ +/g,'-') || !title.trim() || page.url()!=='about:blank') return blocked;
  let reserved=false;
  let status=()=>uncertain;
  try {
    await options.guard();
    const tenant=match[1], home='/'+tenant, posting=home+'/job/'+match[2];
    const terms=origin+home+'/terms-and-conditions', privacy=origin+home+'/privacy-policy';
    const schema=page.waitForResponse(r=>/^https:\/\/www\.careers-page\.com\/api\/v1\.0\/jobs\/[1-9]\d*\/application-form\/$/.test(r.url()) &&
      r.request().method()==='GET' && r.frame()===page.mainFrame(),{timeout:15000}).catch(()=>undefined);
    const response=await page.goto(url,{waitUntil:'domcontentloaded',timeout:15000});
    if (response?.status()===410 || response?.status()===404) return {state:'excluded',reason:'Posting no longer available.'};
    if (response?.status()!==200 || response.url()!==url || response.request().redirectedFrom()) return blocked;
    const html=await response.text(), job=setting(html,'selectedJobId');
    if (!/^[1-9]\d{0,14}$/.test(job) || setting(html,'baseUrl')!==origin || setting(html,'clientSlug')!==tenant ||
        setting(html,'isTCPPRequired')!=='True') return blocked;
    const endpoint=origin+'/api/v1.0/jobs/'+job+'/application-form/';
    const model=await schema;
    if (model?.status()!==200 || model.url()!==endpoint || model.request().redirectedFrom()) return blocked;
    const fields:Schema[]=await model.json();
    if (!supported(fields)) return blocked;
    const form=page.locator('#app form');
    const groups=form.locator('.form-group');
    const checkbox=form.locator('input[type=checkbox][name=terms_and_condition][value=checked]');
    const button=form.locator('button#submit-id-submit[type=submit][name=submit]');
    const input=(i:number)=>groups.nth(i).locator('[name="'+fields[i].id+'"][id="field'+fields[i].id+'"]');
    const heading=title+' - '+company+' | Career Page';
    const text=async (selector:string)=>clean(await page.locator(selector).innerText({timeout:1500}));
    const identity=async()=>page.url()===url && clean(await page.title())===heading &&
      await text('a[href="'+posting+'"]')===title &&
      !await page.locator('iframe,base,[contenteditable=true],.submit-form-overlay,.is-invalid,#waf-challenge-frame').count();
    await button.waitFor({state:'visible',timeout:6000});
    const values=['','','',''];
    let agreed=false;
    const verify=async()=>{
      if (!await identity() || await page.locator('form').count()!==1 || await groups.count()!==fields.length ||
          await page.locator('input,textarea,select,button[form]').count()!==fields.length+1 ||
          await form.locator('button').count()!==1 || !await button.isEnabled() || !await button.isVisible() ||
          !await checkbox.isVisible() || !await checkbox.isEnabled() || await checkbox.isChecked()!==agreed ||
          await page.locator('form[action],form[method],form[target],[formaction],[formmethod],[formtarget],[formnovalidate],input[form],textarea[form]').count()) return false;
      const body=await text('body');
      const remainder=body.replace(declaration,'');
      if (priorApplication.test(body) || conflictingText(body) || declaresConsent(remainder) ||
          /\b(?:terms and conditions|privacy policy|consent|agree to|future (?:roles|opportunities))\b/i.test(remainder) ||
          /\b(?:expired|closed|captcha|sign in|already applied|verify you|successfully submitted)\b/i.test(body)) return false;
      const links=form.locator('a');
      if (await links.count()!==2 || await links.nth(0).getAttribute('href')!==home+'/terms-and-conditions' ||
          await links.nth(1).getAttribute('href')!==home+'/privacy-policy' ||
          (await links.allInnerTexts()).map(clean).join('|')!=='terms and conditions|privacy policy') return false;
      let expectedText='';
      for (const [i,f] of fields.entries()) {
        const el=input(i), group=groups.nth(i);
        const label=f.label+':'+(f.is_required?' *':'');
        const type=i===4 ? 'textarea' : i===3 ? 'input[type=file]:not([multiple])' : 'input[type=text]';
        if (await group.locator(type).count()!==1 || !await el.isVisible() || !await el.isEditable() ||
            await el.getAttribute('placeholder')!==f.label || clean(await group.locator(':scope > label').innerText({timeout:500}))!==label ||
            (i===3 ? (await el.inputValue()).split('\\').at(-1) : await el.inputValue())!==(values[i]??'')) return false;
        expectedText+=label+' '+(i===3?(values[3]||'Choose file')+' ':'');
      }
      return await text('#app')===clean(expectedText+declaration+' Apply') &&
        clean(await form.innerText())===await text('#app') && clean(await button.innerText())==='Apply';
    };
    if (!await verify()) return blocked;
    const label=declaration+'\n'+company+' — '+title+'\n'+url+'\n'+terms+'\n'+privacy;
    const id=digest(JSON.stringify([url,job,label,applicant.email,applicant.cvSha256,fields.map(f=>[f.id,f.label])]));
    const question={id,label,options:['Yes','No'],step:1};
    const decision=await options.resolve({...question,kind:'application-consent',required:true});
    if (decision==='No') return {state:'blocked',reason:'Application terms were declined.'};
    if (decision!=='Yes') return {state:'review',reason:'Review the terms and privacy policy for this application.',questions:[question]};
    const answers=await Promise.all(fields.slice(0,4).map((f,i)=>options.resolve({
      id:digest(id+':'+f.id),label:f.label,kind:i===3?'file':'text',required:true,options:[]
    })));
    const cv=answers[3];
    if (answers[1]!==applicant.email || answers.slice(0,3).some((v,i)=>typeof v!=='string' || !v.trim() || v.length>(i===2?20:255)) ||
        !cv || typeof cv==='string' || !cv.base64.startsWith('JVBERi0') || !/^[^/\\\0]+\.pdf$/i.test(cv.name) ||
        cv.sha256!==applicant.cvSha256 || digest(Buffer.from(cv.base64,'base64'))!==cv.sha256) return blocked;
    const gate=submissionGuard(endpoint,fields,values,cv);
    status=gate.status;
    await page.route('**/*',gate.handle);
    await page.routeWebSocket('**/*',ws=>ws.close());
    for (let i=0;i<4;i++) {
      await options.guard();
      if (gate.failed() || !await verify()) return blocked;
      if (i===3) await input(i).setInputFiles({name:cv.name,mimeType:'application/pdf',buffer:Buffer.from(cv.base64,'base64')},{timeout:2000});
      else await input(i).fill(answers[i] as string,{timeout:2000});
      values[i]=i===3 ? cv.name : answers[i] as string;
    }
    await options.guard();
    if (gate.failed() || !await verify()) return blocked;
    await checkbox.check({timeout:2000});
    agreed=true;
    await options.guard();
    if (gate.failed() || !await verify()) return blocked;
    await options.reserve();
    reserved=true;
    if (gate.failed() || !await verify()) return status();
    gate.ready();
    await button.click({timeout:3000});
    for (let i=0;i<160;i++) {
      await page.waitForTimeout(200);
      if (gate.failed() || page.url()!==url) return status();
      if (gate.confirmed() && await form.count()===0 && await identity() &&
          await text('#app')==='Thank you for your application! '+receipt && !conflictingText(await text('body')))
        return {state:'confirmed',reason:receipt};
    }
    return status();
  } catch { return reserved ? status() : blocked; }
}
