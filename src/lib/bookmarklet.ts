import type { Profile } from '../types';

function siteBase(): string {
  const base = import.meta.env.BASE_URL.replace(/\/$/, '');
  return `${window.location.origin}${base}`;
}

function profileData(profile: Profile) {
  const withProtocol = (value: string) => {
    if (!value) return '';
    return value.startsWith('http') ? value : `https://${value}`;
  };
  return {
    name: profile.name,
    email: profile.email,
    phone: profile.phone,
    location: profile.location,
    linkedin: profile.linkedin ? withProtocol(profile.linkedin) : ''
  };
}

function buildBookmarklet(data: ReturnType<typeof profileData>, jobId?: string): string {
  const payload = JSON.stringify(data);
  const trackUrl = jobId
    ? `${siteBase()}/#applied=${encodeURIComponent(jobId)}&ats=`
    : '';

  const tracker = trackUrl
    ? `let fired=false;const track=()=>{if(fired)return;fired=true;const u=${JSON.stringify(trackUrl)}+encodeURIComponent(location.href);const w=window.open(u,'_blank','noopener,noreferrer');if(!w)location.href=u;};const submit=(e)=>{if(e.target&&e.target.tagName==='FORM')track();};const click=(e)=>{const el=e.target.closest('button,[role="button"],input[type="submit"]');if(!el)return;const t=((el.innerText||el.value||'')+'').toLowerCase();if(/submit|send application|apply now/.test(t))track();};document.addEventListener('submit',submit,true);document.addEventListener('click',click,true);`
    : '';

  return `javascript:(()=>{const d=${payload};const q=(rx)=>[...document.querySelectorAll('input,textarea')].find(e=>rx.test(((e.name||'')+' '+(e.id||'')+' '+(e.placeholder||'')+' '+(e.getAttribute('aria-label')||'')+' '+(Array.from(e.labels||[]).map(l=>l.textContent).join(' '))).toLowerCase()));const set=(el,val)=>{if(!el||!val)return;const proto=el.tagName==='TEXTAREA'?window.HTMLTextAreaElement.prototype:window.HTMLInputElement.prototype;const s=Object.getOwnPropertyDescriptor(proto,'value')?.set;if(s)s.call(el,val);else el.value=val;el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));el.dispatchEvent(new Event('blur',{bubbles:true}));};set(q(/full.?name|^name|first.?last|your.?name/),d.name);set(q(/e.?mail/),d.email);set(q(/phone|mobile|tel/),d.phone);set(q(/location|city|where.*based|current.*location/),d.location);set(q(/linkedin/),d.linkedin);${tracker}console.log('JobPilot: fields filled. Review before submitting.');})();`;
}

export function buildAutofillBookmarklet(profile: Profile): string {
  return buildBookmarklet(profileData(profile));
}

export function buildApplyBookmarklet(jobId: string, profile: Profile): string {
  return buildBookmarklet(profileData(profile), jobId);
}
