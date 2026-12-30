import { standingAnswersOf } from '../lib/standingAnswers';
import { renderCv } from '../lib/extensionPdf';
import { formIdentity } from '../lib/formIdentity';
import { useStore } from '../store/useStore';
import { useEffect, useState } from 'react';
import { identityValueOrEmpty, portfolioForForm } from '../lib/identity';
import type { Job, Profile } from '../types';

export const labels = { coverLetterFile:'Cover letter PDF', cv:'Tailored CV', coverLetter:'Cover letter', question:'Question', username:'Username', name:'Full name', firstName:'First name', lastName:'Last name', email:'Email', phone:'Phone' };
export const states = { filled:'Filled', existing:'Already entered', review:'Check manually', missing:'Missing in profile', ambiguous:'Multiple matches' };
type Field = { key: keyof typeof labels; state: keyof typeof states; category?: string };
type Report = { profileEmailVerified: boolean; fields: Field[]; required: number; host: string; at: string };

export function useContactProfile(profile: Profile, role: string, enabled: boolean, fromServer = false) {
  const settings = useStore(state=>state.settings);
  const cvs = useStore(state=>state.cvs);
  useEffect(() => {
    if (!enabled) return;
    const contacts = (event: Event) => {
      if (!(event instanceof CustomEvent) || event.detail !== role || (!fromServer && !window.__jobPilotWorkspaceHydrated)) return;
      const resolved = fromServer ? formIdentity(profile) : formIdentity(profile,cvs);
      const {name,firstName,lastName,street,addressLine2,city,province,postalCode,country,timezone} = resolved;
      const standing=fromServer?(profile as Profile & {standing?:ReturnType<typeof standingAnswersOf>}).standing:standingAnswersOf(settings);
      const previousEmployer=resolved.previousEmployer;
      const values = {
        answerVersion:5, remoteOnly:resolved.remoteOnly, availability:standing?.availability==="immediate"?"Immediately":undefined, confirmedEmployer:resolved.previousEmployer, verifiedName:resolved.verifiedName, previousEmployer, countryAnswers:resolved.countryAnswers, formPreferences:resolved.formPreferences,
        attachTailoredCv:fromServer?(profile as Profile & {attachTailoredCv?:boolean}).attachTailoredCv:settings?.attachTailoredCv!==false,
        metro:city?.trim().toLowerCase()==='sennori' && province==='SS'?'Sassari':city,
        workUS:standing?.workAuthorisation==='yes'?'Yes':standing?.workAuthorisation==='no'?'No':undefined,
        sponsorship:standing?standing.sponsorshipRequired?'Yes':'No':undefined,
        updatedAt:profile.updatedAt,
        linkedin:identityValueOrEmpty('linkedin',resolved.linkedin),
        portfolio:portfolioForForm(resolved.portfolio),
        portfolio2:portfolioForForm(resolved.portfolio?.split('·')[1]),
        location:identityValueOrEmpty('location',resolved.location),
        examples:profile.experiences?.flatMap(e=>e.bullets||[]).filter(s=>s.length<=330).slice(0,20),
        tools:profile.tools?.join(', '),
        summary:profile.summary, headline:profile.headline, skills:profile.skills?.join(', '),
        degree:profile.education?.[0]?.degree, institution:profile.education?.[0]?.institution,
        identityVersion:2, name, firstName, lastName, street, addressLine2, city, province, postalCode, country, timezone,
        fluentLanguages:resolved.languages?.filter(l=>/\b(native|fluent|bilingual|mother tongue|c1|c2|madrelingua|fluente)\b/i.test(l.level)).map(l=>l.name).join(', '),
        email: identityValueOrEmpty('email', resolved.email), phone: identityValueOrEmpty('phone', resolved.phone)
      };
      window.dispatchEvent(new CustomEvent('jobpilot:contact-response',{detail:JSON.stringify(values)}));
    };
    window.addEventListener('jobpilot:contact-request',contacts);
    if (!role) window.dispatchEvent(new Event('jobpilot:profile-ready'));
    return () => window.removeEventListener('jobpilot:contact-request',contacts);
  },[profile,role,enabled,fromServer,cvs,settings]);
}

export function ExtensionReport({job,profile}: {job:Job;profile:Profile}) {
  useContactProfile(profile,job.id,true);
  const [version,setVersion] = useState('');
  useEffect(() => {
    const readVersion = () => setVersion(document.documentElement.dataset.jobpilotContactVersion || '');
    window.addEventListener('jobpilot:contact-connected',readVersion);
    readVersion();
    return () => window.removeEventListener('jobpilot:contact-connected',readVersion);
  },[]);
  const [reports,setReports] = useState<Report[]>([]);
  const [report,...previous] = reports;
  useEffect(() => {
    const receive = (event: Event) => {
      if (!(event instanceof CustomEvent) || typeof event.detail !== 'string' || !window.__jobPilotWorkspaceHydrated) return;
      try {
        const data = JSON.parse(event.detail);
        if (data.role !== job.id || typeof data.host !== 'string' || !/^[a-z0-9.-]{1,253}$/i.test(data.host)
          || !Number.isInteger(data.required) || data.required < 0 || !Array.isArray(data.fields) || data.fields.length > 500) return;
        const fields: Field[] = [];
        for (const {key,state,category} of data.fields) {
          if (typeof key !== 'string' || typeof state !== 'string' ||
              !Object.prototype.hasOwnProperty.call(labels,key) || !Object.prototype.hasOwnProperty.call(states,state)) return;
          fields.push({category:key==='question'&&['address','portfolio','language','location','work','employer','identity','other'].includes(category)?category:undefined,key:key as Field['key'],state:state as Field['state']});
        }
        const profileEmailVerified = data.profileEmailVerified === true && fields.some(f=>f.key==='email' && f.state==='filled');
        const check = {profileEmailVerified,fields,required:data.required,host:data.host,at:new Date().toLocaleTimeString()};
        setReports(history => [check,...history].slice(0,10));
        event.preventDefault();
      } catch { /* An incomplete message cannot change a job. */ }
    };

    window.addEventListener('jobpilot:field-report',receive);
    return () => {

      window.removeEventListener('jobpilot:field-report',receive);
    };
  },[job.id,profile]);
  return <section className="card card-pad mt-16" aria-label="Extension report" aria-live="polite"
    data-contact-desk={job.id} data-role-label={job.company + ' · ' + job.title}>
    <h3 className="card-title">Application fill</h3>
    {job.timeline?.filter(item=>item.id.startsWith('fill-')&&item.detail).slice(-1).map(item=>{
      try{
        const {copy,letter}=JSON.parse(item.detail!);
        return <details key={item.id}><summary>Latest extension documents</summary>
          {copy && <a download={copy.filename} href={'data:application/pdf;base64,'+renderCv(copy)}>Download {copy.filename}</a>}
          {letter && <p className="document-text" style={{whiteSpace:'pre-wrap'}}>{letter}</p>}</details>;
      }catch{return null;}
    })}
    <p className="hint">{version ? 'Contact Fill ' + version + ' connected' : 'Extension version unavailable. Refresh this tab after installing or updating Contact Fill.'}</p>
    {job.timeline?.some(item=>item.id.startsWith("fill-")) && <details><summary>Saved form checks</summary>{job.timeline.filter(item=>item.id.startsWith("fill-")).slice(-10).reverse().map(item=><p key={item.id}>{new Date(item.date).toLocaleString()} · {item.label}</p>)}</details>}
    {report ? <>
      {report.profileEmailVerified && <p>Email matched your profile after filling. Apply received the report.</p>}
      <p className="hint">{report.host} · {report.at} · {report.fields.filter(f=>f.state==='filled').length} filled this time</p>
      {report.fields.length ? <ul>{report.fields.map(({key,state,category},i)=><li key={i}>{labels[key]}{category ? " ("+category+")" : ""} · {states[state]}</li>)}</ul>
        : <p>No supported contact fields found.</p>}
      <p>{report.required === 0 ? 'No other visible required controls detected. Review any missing or invalid fields above.' :
        report.required === 1 ? '1 other required field needs review.' : report.required + ' other required fields need review.'}
        {' '}Check the form before submitting.</p>
      {previous.length > 0 && <details>
        <summary>Previous checks ({previous.length})</summary>
        {previous.map((entry,i) => <div key={i}>
          <p className="hint">{entry.host} · {entry.at} · Other required fields to review: {entry.required}</p>
          <ul>{entry.fields.map(({key,state,category},j) => <li key={j}>{labels[key]}{category ? " ("+category+")" : ""} · {states[state]}</li>)}</ul>
        </div>)}
      </details>}
      <p className="hint">Recent checks in this tab. The job timeline keeps field outcomes without your answers. Documents may be stored in activity history. Filling alone does not mark a job Applied.</p>
      <button type="button" className="btn btn-ghost btn-sm" onClick={()=>setReports([])}>Clear checks</button>
    </> : <p className="hint">Keep this tab open for live results or use the extension with the dashboard open.</p>}
  </section>;
}

