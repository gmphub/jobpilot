import { useEffect, useState } from 'react';
import { useContactProfile } from './ExtensionReport';
import type { Profile } from '../types';

function Ready({profile}:{profile:Profile}) {
  useContactProfile(profile,'',true,true);
  return <main data-profile-sync="ready" data-contact-profile="ready">
    <h2>JobPilot profile connection</h2>
    <p>Database profile loaded. You can close this tab.</p>
    <p>Name {profile.name?.trim()?'available':'missing'} · Email {profile.email?.trim()?'available':'missing'} · Phone {profile.phone?.trim()?'available':'missing'}</p>
    <p>{[profile.firstName,profile.lastName].filter(Boolean).join(' · ')} · {[profile.city,profile.province,profile.country].filter(Boolean).join(', ')}</p>
    <p>Street {profile.street?.trim()?'available':'missing'} · Postal code {profile.postalCode?.trim()?'available':'missing'} · Portfolio {profile.portfolio?.trim()?'available':'missing'}</p>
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
