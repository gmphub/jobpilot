import type { Profile, ATSPlatform } from '../types';
import { identityValueOrEmpty } from './identity';

/**
 * ATS-aware autofill script builder (roadmap items 1+2).
 * Generates a bookmarklet that adapts to Greenhouse / Ashby / Lever / Workable /
 * SmartRecruiters, falls back to generic matching, can attach the CV file, and
 * ALWAYS stops short of submitting — the human reviews and clicks Submit.
 */

export type FieldKind = 'name' | 'firstName' | 'lastName' | 'preferredFirstName' | 'email' | 'phone' | 'location' | 'country' | 'linkedin' | 'portfolio';


function withProtocol(value: string): string {
  if (!value) return '';
  return value.startsWith('http') ? value : `https://${value}`;
}

export function atsFromUrl(url: string): ATSPlatform {
  const u = (url || '').toLowerCase();
  if (u.includes('greenhouse')) return 'greenhouse';
  if (u.includes('ashbyhq')) return 'ashby';
  if (u.includes('lever.co')) return 'lever';
  if (u.includes('workable')) return 'workable';
  if (u.includes('smartrecruiters')) return 'smartrecruiters';
  if (u.includes('linkedin.com/jobs') || u.includes('linkedin.com/jobs/view')) return 'linkedin';
  return 'generic';
}

const ATS_LABELS: Record<string, string> = {
  greenhouse: 'Greenhouse',
  ashby: 'Ashby',
  lever: 'Lever',
  workable: 'Workable',
  smartrecruiters: 'SmartRecruiters',
  generic: 'Custom form'
};

export function atsLabelFromUrl(url: string): string {
  return ATS_LABELS[atsFromUrl(url)] ?? 'Custom form';
}

/** Pure matcher: which kind of field is this element? Score > 0 means match. */
export function scoreField(meta: {
  name?: string;
  id?: string;
  testid?: string;
  placeholder?: string;
  label?: string;
  type?: string;
}, kind: FieldKind): number {
  const hay = [meta.name, meta.id, meta.testid, meta.placeholder, meta.label].filter(Boolean).join(' ').toLowerCase().replace(/[-_]/g, ' ');
  const label = (meta.label || meta.placeholder || '').replace(/[*✱]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
  const identifiers = [meta.name, meta.id, meta.testid].filter(Boolean).map((value) => value!.toLowerCase().replace(/[-_]/g, ' ').trim());
  const patterns: Record<FieldKind, RegExp[]> = {
    name: [/full.?name/, /legal.?name/, /first.?last/, /^name$/, /your.?name/, /candidate.?name/, /applicant.?name/],
    firstName: [/first.?name/, /given.?name/],
    preferredFirstName: [/preferred.?first.?name/],
    lastName: [/last.?name/, /family.?name/, /surname/],
    email: [/\be ?mail\b/, /email address/],
    phone: [/\bphone\b/, /mobile/, /\btel\b/],
    location: [/location/, /\bcity\b/, /where.*based/, /current.*location/],
    country: [/^country$/, /country of residence/, /current country/],
    linkedin: [/linkedin/],
    portfolio: [/portfolio/, /website/, /github/]
  };
  let exactNameField = false;
  if (kind === 'name') {
    const exactLabel = /^(?:full name|legal name|your name|candidate name|applicant name|name)$/.test(label);
    const exactIdentifier = identifiers.some((value) => /^(?:name|full name|applicant name)$/.test(value));
    if ((!exactLabel && !exactIdentifier) || label.length > 90 || /previously worked|worked with|please specify|name and role|colleague|referral|anyone from|someone from/.test(label)) return 0;
    exactNameField = exactLabel || exactIdentifier;
  }
  let score = kind === 'name' && exactNameField ? 1 : 0;
  for (const rx of patterns[kind]) if (rx.test(hay)) score += 1;
  if (meta.type === 'email' && kind === 'email') score += 2;
  if (meta.type === 'tel' && kind === 'phone') score += 2;
  if (kind === 'name' && /company|organization|file ?name|user ?name|recaptcha|first|last|surname|given|family/.test(hay)) score = 0;
  if (kind === 'firstName' && /preferred/.test(hay)) score = 0;
  return score;
}
export interface AutofillCv {
  fileName: string;
  /** base64 of the PDF bytes (no data: prefix) */
  base64: string;
  mime?: string;
}

export interface AutofillOptions {
  cv?: AutofillCv;
  portfolio?: string;
}

interface FillPayload {
  ats: string;
  fields: Partial<Record<FieldKind, string>>;
  cv?: AutofillCv | null;
  showBanner?: boolean;
}

/**
 * Builds the body of the autofill program (no `javascript:` prefix).
 * Fills per-ATS known selectors first, generic fallback second, attaches the CV
 * file when provided, shows a review banner, and never clicks Submit.
 */
export function buildFillScript(payload: FillPayload): string {
  const fields = { ...payload.fields };
  for (const field of ['name', 'email', 'phone', 'location', 'linkedin', 'portfolio'] as const) {
    const safe = identityValueOrEmpty(field, fields[field]);
    if (safe) fields[field] = safe;
    else delete fields[field];
  }
  const dJson = JSON.stringify({ ats: payload.ats, fields, cv: payload.cv ?? null });
  return `(function(d){
var RX={name:[/full.?name/,/legal.?name/,/^name$/,/your.?name/,/candidate.?name/,/applicant.?name/,/(^|\s)name(\s|$)/],firstName:[/first.?name/,/given.?name/],preferredFirstName:[/preferred.?first.?name/],lastName:[/last.?name/,/family.?name/,/surname/],email:[/e ?mail/,/email address/],phone:[/phone/,/mobile/,/tel\\b/],location:[/location/,/city/,/where.*based/,/current.*location/],linkedin:[/linkedin/],portfolio:[/portfolio/,/website/,/github/]};
var KINDS=['name','firstName','lastName','preferredFirstName','email','phone','location','linkedin','portfolio'];
var meta=function(el){return {name:el.name||'',id:el.id||'',testid:el.getAttribute('data-testid')||'',placeholder:el.placeholder||'',label:el.getAttribute('aria-label')||[...(el.labels||[])].map(function(l){return l.textContent;}).join(' '),type:el.type||''};};
var best=function(kind,els){var top=null,topS=0;for(var e of els){var hay=((e.name||'')+' '+(e.id||'')+' '+(e.getAttribute('data-testid')||'')+' '+(e.placeholder||'')+' '+(e.getAttribute('aria-label')||'')+' '+[...(e.labels||[])].map(function(l){return l.textContent;}).join(' ')).toLowerCase().replace(/[-_]/g,' ');var s=0;for(var r of RX[kind]){if(r.test(hay))s++;}if(kind==='portfolio'&&s>0&&/github/.test(hay)&&!/portfolio|website/.test(hay)&&!/github/.test((d.fields.portfolio||'').toLowerCase()))continue;var ty=e.type||'';if(ty==='email'&&kind==='email')s+=2;if(ty==='tel'&&kind==='phone')s+=2;if(kind==='name'){var labelText=([...(e.labels||[])].map(function(l){return l.textContent||'';}).join(' ')||e.getAttribute('aria-label')||e.placeholder||'').replace(/[*✱]/g,'').replace(/\\s+/g,' ').trim().toLowerCase();var idText=(e.name||'').toLowerCase().replace(/[-_]/g,' ').trim();var exactLabel=/^(?:full name|legal name|your name|candidate name|applicant name|name)$/.test(labelText);var exactIdentifier=/^(?:name|full name|applicant name)$/.test(idText);if(labelText.length>90||(!exactLabel&&!exactIdentifier)||/company|organization|file ?name|user ?name|recaptcha|previously worked|worked with|please specify|name and role|colleague|referral|anyone from|someone from/.test(labelText))s=0;else if(exactLabel||exactIdentifier)s=Math.max(s,1);}if(kind==='firstName'&&/preferred/.test(hay))s=0;if(s>topS){topS=s;top=e;}}return topS>0?top:null;};
var urlVal=function(val){var t=String(val).trim().split(/\\s+/)[0]||'';if(!t)return'';if(!/^https?:\\/\\//i.test(t))t='https://'+t;try{var u=new URL(t);return u.hostname.indexOf('.')>0?u.href:'';}catch(e){return'';}};
var set=function(el,val){if(!el||!val)return;if((el.type||'')==='url'){val=urlVal(val);if(!val)return;}var proto=el.tagName==='TEXTAREA'?window.HTMLTextAreaElement.prototype:window.HTMLInputElement.prototype;var s=Object.getOwnPropertyDescriptor(proto,'value');if(s&&s.set)s.set.call(el,val);else el.value=val;el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));el.dispatchEvent(new Event('blur',{bubbles:true}));};
var fillDoc=function(doc){var out={filled:[],missing:[],available:[]};var inputs=[...doc.querySelectorAll('input,textarea')].filter(function(x){return !/file|checkbox|radio|submit|hidden/i.test(x.type||'text');});
for(var k of KINDS){var el=best(k,inputs);if(el){out.available.push(k);if(d.fields[k]){set(el,d.fields[k]);out.filled.push(k);}else{out.missing.push(k);}}}
return out;};
var fillCountrySelects=function(doc,out){
var selects=[...doc.querySelectorAll('select')];
for(var sel of selects){
var label=[sel.getAttribute('aria-label')||'',...(sel.getAttribute('aria-labelledby')||'').split(/\\s+/).map(function(id){return doc.getElementById(id)?.textContent||'';}),...[...(sel.labels||[])].map(function(l){return l.textContent||'';}),sel.name||'',sel.id||''].join(' ').replace(/\\s+/g,' ').trim().toLowerCase();
var phoneCode=/phone country|country code|calling code|dial code/.test(label);
var country=/(?:^|\\s)(?:country of residence|current country|country)(?:\\s|$)/.test(label)&&!/citizenship|nationality|country of birth/.test(label);
if(!phoneCode&&!country)continue;
var kind=phoneCode?'phone country code':'country';
out.available.push(kind);
var wanted=phoneCode?((d.fields.phone||'').match(/^\\s*(\\+\\d{1,4})/)||[])[1]:(d.fields.country||'');
var current=sel.options[sel.selectedIndex];
if((sel.value||'').trim()&&(!phoneCode||!wanted||((current?.textContent||'').indexOf(wanted)>=0||sel.value===wanted)))continue;
if(!wanted){out.missing.push(kind);continue;}
var options=[...sel.options].filter(function(o){return o.value&&!o.disabled;});
var matches=options.filter(function(o){return phoneCode?o.textContent.indexOf(wanted)>=0||o.value===wanted:(o.textContent||'').trim().toLowerCase()===wanted.toLowerCase()||o.value.toLowerCase()===wanted.toLowerCase();});
if(matches.length===1){var setter=Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype,'value')?.set;if(setter)setter.call(sel,matches[0].value);else sel.value=matches[0].value;sel.dispatchEvent(new Event('input',{bubbles:true}));sel.dispatchEvent(new Event('change',{bubbles:true}));out.filled.push(kind);}else out.missing.push(kind);
}
};
var docs=[document];
try{if(window.self===window.top&&window.frames.length){for(var i=0;i<window.frames.length;i++){try{var fd=window.frames[i].document;if(fd&&fd!==document)docs.push(fd);}catch(e){}}}}
catch(e){}
var report={filled:[],missing:[],available:[]};
for(var di=0;di<docs.length;di++){try{var r=fillDoc(docs[di]);fillCountrySelects(docs[di],r);report.filled=report.filled.concat(r.filled);report.missing=report.missing.concat(r.missing);report.available=report.available.concat(r.available);}catch(e){}}
report.filled=report.filled.filter(function(k,i){return report.filled.indexOf(k)===i;});
report.available=report.available.filter(function(k,i){return report.available.indexOf(k)===i;});
report.missing=report.missing.filter(function(k){return report.filled.indexOf(k)===-1;}).filter(function(k,i,a){return a.indexOf(k)===i;});
var cvResult='no-cv';
if(d.cv){var fileInputs=[...document.querySelectorAll('input[type=file]')];var fileInput=fileInputs.find(function(x){return /pdf/.test((x.accept||'').toLowerCase());})||fileInputs.find(function(x){return !(x.accept||'').trim();});
if(fileInput){try{var bin=atob(d.cv.base64);var arr=new Uint8Array(bin.length);for(var j=0;j<bin.length;j++)arr[j]=bin.charCodeAt(j);var file=new File([arr],d.cv.fileName,{type:d.cv.mime||'application/pdf'});var dt=new DataTransfer();dt.items.add(file);fileInput.files=dt.files;fileInput.dispatchEvent(new Event('input',{bubbles:true}));fileInput.dispatchEvent(new Event('change',{bubbles:true}));cvResult='attached';}catch(e){cvResult='error';}}else{cvResult='no-file-input';}}
${payload.showBanner === false ? '' : `var banner=document.createElement('div');
banner.style.cssText='position:fixed;bottom:14px;right:14px;z-index:2147483647;background:#111;color:#fff;padding:12px 16px;border-radius:10px;font:13px/1.4 system-ui,sans-serif;box-shadow:0 4px 16px rgba(0,0,0,.35);max-width:340px';
banner.innerHTML='<strong>JobPilot autofill</strong><br>Filled '+report.filled.length+' field(s)'+(cvResult==='attached'?' + CV attached':cvResult==='no-file-input'?' (no PDF input on page)':(cvResult==='error'?' (CV error)':''))+'.<br>Missing: '+(report.missing.length?report.missing.join(', '):'none')+'.<br><strong>REVIEW AND SUBMIT YOURSELF.</strong>';
document.body.appendChild(banner);
`}
console.log('JobPilot autofill report',JSON.stringify({filled:report.filled,missing:report.missing,cv:cvResult}));
report.cv=cvResult;
window.__jobpilotAutofillReport=report;

})(${dJson});`;
}

export function buildAtsAutofillBookmarklet(jobId: string, profile: Profile, opts?: AutofillOptions): string {
  const payload: FillPayload = {
    ats: 'generic',
    fields: {
      name: profile.name,
      firstName: profile.name.split(/\s+/).slice(0, -1).join(' '),
      preferredFirstName: profile.name.split(/\s+/)[0] ?? '',
      lastName: profile.name.split(/\s+/).slice(-1)[0] ?? '',
      email: profile.email,
      phone: profile.phone,
      location: profile.location,
      country: profile.location?.split(',').pop()?.trim() ?? '',
      linkedin: profile.linkedin ? withProtocol(profile.linkedin) : '',
      portfolio: opts?.portfolio ? withProtocol(opts.portfolio) : ''
    },
    cv: opts?.cv ?? null,
  };
  return `javascript:` + buildFillScript(payload).replace(/\s*\n\s*/g, '');
}

/**
 * Detect ATS platform from a Playwright Page object.
 * This runs in the Node.js context with a Playwright Page object.
 */
export async function detectATSFromPage(page: import('playwright').Page): Promise<{
  platform: string;
  confidence: number;
  signals: string[];
}> {
  // Greenhouse detection
  if (await page.evaluate(() => document.body.innerHTML.includes('greenhouse.io') || document.body.innerHTML.includes('boards.greenhouse.io')) ||
      await page.locator('[data-gh-jid], [data-gh-jid], input[name="gh_jid"], meta[name="greenhouse-job-id"]').count() > 0) {
    return { platform: 'greenhouse', confidence: 0.95, signals: ['greenhouse-dom'] };
  }

  // Lever detection
  if (await page.evaluate(() => document.body.innerHTML.includes('lever.co')) ||
      await page.locator('[data-lever-job-id], [data-qa="job-title"]').count() > 0) {
    return { platform: 'lever', confidence: 0.95, signals: ['lever-dom'] };
  }

  // Ashby detection
  if (await page.locator('[data-ashby-job-id], [data-ashby-application-id]').count() > 0 ||
      await page.evaluate(() => document.body.innerHTML.includes('ashbyhq.com'))) {
    return { platform: 'ashby', confidence: 0.95, signals: ['ashby-dom'] };
  }

  // Workable detection
  if (await page.locator('[data-workable-job-id], [data-ui="job-description"]').count() > 0 ||
      await page.evaluate(() => document.body.innerHTML.includes('workable.com'))) {
    return { platform: 'workable', confidence: 0.9, signals: ['workable-dom'] };
  }

  // SmartRecruiters detection
  if (await page.locator('[data-smartrecruiters-job-id], [data-qa="job-description"]').count() > 0 ||
      await page.evaluate(() => document.body.innerHTML.includes('smartrecruiters.com'))) {
    return { platform: 'smartrecruiters', confidence: 0.9, signals: ['smartrecruiters-dom'] };
  }

  // LinkedIn detection
  if (await page.locator('[data-tracking-control-name="job-details-topcard"], [data-control-name="jobdetails_topcard"]').count() > 0 ||
      await page.evaluate(() => document.body.innerHTML.includes('linkedin.com/jobs'))) {
    return { platform: 'linkedin', confidence: 0.95, signals: ['linkedin-dom'] };
  }

  // Workday detection
  if (await page.locator('[data-automation-id="jobPosting"]').count() > 0 ||
      await page.evaluate(() => document.body.innerHTML.includes('myworkdayjobs.com'))) {
    return { platform: 'generic', confidence: 0.8, signals: ['workday-dom'] };
  }

  // iCIMS detection
  if (await page.evaluate(() => document.body.innerHTML.includes('icims.com'))) {
    return { platform: 'generic', confidence: 0.8, signals: ['icims-dom'] };
  }

  // Taleo detection
  if (await page.evaluate(() => document.body.innerHTML.includes('taleo.net'))) {
    return { platform: 'generic', confidence: 0.8, signals: ['taleo-dom'] };
  }

  // SuccessFactors detection
  if (await page.evaluate(() => document.body.innerHTML.includes('successfactors.com'))) {
    return { platform: 'generic', confidence: 0.8, signals: ['successfactors-dom'] };
  }

  // Fallback to URL-based detection
  const url = page.url();
  const u = url.toLowerCase();
  if (u.includes('greenhouse')) return { platform: 'greenhouse', confidence: 0.5, signals: ['url-fallback'] };
  if (u.includes('lever.co')) return { platform: 'lever', confidence: 0.5, signals: ['url-fallback'] };
  if (u.includes('ashbyhq')) return { platform: 'ashby', confidence: 0.5, signals: ['url-fallback'] };
  if (u.includes('workable')) return { platform: 'workable', confidence: 0.5, signals: ['url-fallback'] };
  if (u.includes('smartrecruiters')) return { platform: 'smartrecruiters', confidence: 0.5, signals: ['url-fallback'] };
  if (u.includes('linkedin.com/jobs') || u.includes('linkedin.com/jobs/view')) return { platform: 'linkedin', confidence: 0.5, signals: ['url-fallback'] };
  return { platform: 'generic', confidence: 0.3, signals: ['url-fallback'] };
}
