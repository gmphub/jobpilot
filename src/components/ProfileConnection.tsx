import { useEffect, useState } from 'react';
import { useContactProfile } from './ExtensionReport';
import { sources, tailor, type CvProfile as Profile, type Posting } from '../lib/extensionCv';
import { ensureLato } from '../lib/lato';
import { renderCv } from '../lib/extensionPdf';

function Ready({profile}:{profile:Profile}) {
  useContactProfile(profile,'',true,true);
  useEffect(() => { void ensureLato(); }, []);
  const [title,setTitle]=useState('');
  const [description,setDescription]=useState('');
  const [preview,setPreview]=useState<ReturnType<typeof prepare>>();
  function prepare(job:Posting){
    try{
      const copy=tailor(profile,job);
      return {copy,pdf:renderCv(copy)};
    }catch(error){return {error:error instanceof Error?error.message:'Cannot generate this PDF.'};}
  }
  useEffect(()=>{
    function generate(e:Event){
      if(!(e instanceof CustomEvent) || typeof e.detail!=='string' || e.detail.length>40000)return;
      const request=JSON.parse(e.detail);
      const result=typeof request.letter==='string' && request.letter.trim() && request.letter.length<=10000
        ? {pdf:renderCv({source:'Cover letter',filename:'Cover_Letter.pdf',rows:[
            ['name',profile.name],['contact',[profile.email,profile.phone,profile.location].filter(Boolean).join(' | ')],
            ['heading','Cover letter'],...request.letter.split(/\n+/).filter(Boolean).map((s:string):['body',string]=>['body',s])
          ]})}
        :prepare(request);
      window.dispatchEvent(new CustomEvent('jobpilot:cv-response',{detail:JSON.stringify(result)}));
    }
    window.addEventListener('jobpilot:cv-request',generate);
    return ()=>window.removeEventListener('jobpilot:cv-request',generate);
  },[profile]);
  return <main style={{maxWidth:720,margin:'32px auto',padding:24}} data-profile-sync="ready" data-contact-profile="ready">
    <h2>JobPilot profile connection</h2>
    <p>Database profile loaded. You can close this tab.</p>
    <p>Name {profile.name?.trim()?'available':'missing'} · Email {profile.email?.trim()?'available':'missing'} · Phone {profile.phone?.trim()?'available':'missing'}</p>
    <p>{[profile.firstName,profile.lastName].filter(Boolean).join(' · ')} · {[profile.city,profile.province,profile.country].filter(Boolean).join(', ')}</p>
    <p>Street {profile.street?.trim()?'available':'missing'} · Postal code {profile.postalCode?.trim()?'available':'missing'} · Portfolio {profile.portfolio?.trim()?'available':'missing'}</p>
    <h3>Tailored CV preview</h3>
    <p>{sources(profile).length} matching CVs with readable text · {profile.masters?.length||0} source files</p>
    <input className="input" aria-label="Job title" placeholder="Job title" value={title} onChange={e=>{setTitle(e.target.value);setPreview(undefined);}}/>
    <textarea className="input" aria-label="Job description" placeholder="Job description" rows={5} value={description} onChange={e=>{setDescription(e.target.value);setPreview(undefined);}}/>
    <button className="btn btn-primary" onClick={()=>setPreview(prepare({title,description}))}>Preview tailored CV</button>
    {preview?.error && <p>{preview.error}</p>}
    {preview?.copy && <section className="document-text"><h3>{preview.copy.source}</h3>
      <a download={preview.copy.filename} href={'data:application/pdf;base64,'+preview.pdf}>Download tailored PDF</a>
      {preview.copy.rows.map(([kind,value],i)=>kind==='heading'?<h4 key={i}>{value}</h4>:<p key={i}>{value}</p>)}</section>}
  </main>;
}

export function ProfileConnection({read}:{read:()=>Promise<Profile | undefined>}) {
  const [profile,setProfile]=useState<Profile>();
  const [state,setState]=useState('loading');
  useEffect(()=>{
    let active=true;
    read().then(value=>{
      if(!active)return;
      if(value)setProfile(value);
      else setState('missing');
    }).catch(()=>{if(active)setState('failed');});
    return ()=>{active=false;};
  },[read]);
  return profile?<Ready profile={profile}/>:<main data-profile-sync={state}>
    <h2>JobPilot profile connection</h2>
    <p>{state==='loading'?'Reading your database profile…':state==='missing'?'No saved profile found.':'Could not read the database. Check your connection and sign-in.'}</p>
  </main>;
}
