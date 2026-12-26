(() => {
  if (top !== self || location.origin!=='https://gmphub.github.io') return;
  if(globalThis.jobPilotDeskConnected)return;
  globalThis.jobPilotDeskConnected=true;
  document.documentElement.dataset.jobpilotContactVersion=chrome.runtime.getManifest?.().version || '';
  window.dispatchEvent(new Event('jobpilot:contact-connected'));
  // Cache only the contact profile and job links, never passwords, CV files or field answers.
  const connection=location.href==='https://gmphub.github.io/jobpilot/?extension-profile=1';
  if(!connection && chrome.storage?.local){
    const local=chrome.storage.local;
    const ask=(type,detail,response)=>{
      let value;
      const read=e=>{try{value=JSON.parse(e.detail);}catch{}};
      window.addEventListener(response,read,{once:true});
      window.dispatchEvent(new CustomEvent(type,{detail}));
      window.removeEventListener(response,read);
      return value;
    };
    const job=msg=>ask('jobpilot:extension-job',JSON.stringify(msg),'jobpilot:extension-answer');
    let running=false;
    const refresh=async()=>{
      if(running || !document.querySelector('[data-contact-profile]'))return;
      running=true;
      try{
        const profile=ask('jobpilot:contact-request','','jobpilot:contact-response');
        if(!profile || !(profile.email || profile.name || profile.phone))return;
        // A missing job list or a full job index cannot block profile refresh.
        const old=(await local.get('profile')).profile;
        if(old?.email!==profile.email)await local.remove('index');
        await local.set({profile});
        if(!profile.email)return;
        const index=job({type:'jp.index'})?.jobs;
        if(!index)return;
        await local.set({index}).catch(()=>{});
        const data=await local.get(null);
        for(const [key,item] of Object.entries(data)){
          if(!key.startsWith('out:') || item.owner!==profile.email || !index.some(j=>j.role===item.message.role))continue;
          const ack=job(item.message);
          if(ack?.received){
            const done=()=>local.remove(key);
            window.addEventListener('jobpilot:firebase-synced',done,{once:true});
            setTimeout(()=>window.removeEventListener('jobpilot:firebase-synced',done),60000);
          }
        }
      }finally{running=false;}
    };
    const schedule=()=>setTimeout(()=>refresh().catch(()=>{}),250);
    schedule();
    window.addEventListener('jobpilot:workspace-hydrated',schedule);
    window.addEventListener('jobpilot:extension-ready',schedule);
    window.addEventListener('jobpilot:profile-ready',schedule);
    window.addEventListener('jobpilot:firebase-disconnected',()=>local.remove(['profile','index']));
    window.addEventListener('focus',schedule);
  }
  chrome.runtime.onMessage.addListener((message,sender,reply)=>{
    if(connection){
      if(sender.id!==chrome.runtime.id || sender.url!==chrome.runtime.getURL('connect.js') || message.type!=='jp.readProfile')return false;
      const status=document.querySelector('[data-profile-sync]')?.dataset.profileSync||'loading';
      let profile;
      if(status==='ready'){
        const read=e=>{profile=JSON.parse(e.detail);};
        window.addEventListener('jobpilot:contact-response',read,{once:true});
        window.dispatchEvent(new CustomEvent('jobpilot:contact-request',{detail:''}));
        window.removeEventListener('jobpilot:contact-response',read);
      }
      reply({status:status==='ready' && !profile?'loading':status,profile});
      return false;
    }
    if (sender.id !== chrome.runtime.id || sender.url!==chrome.runtime.getURL('popup.html') ||
        !location.pathname.startsWith('/jobpilot/')) return false;
    const desk=location.pathname.startsWith('/jobpilot/apply/') && document.querySelector('[data-contact-desk]');
    const role=desk ? desk.dataset.contactDesk : '';
    if (!role && !document.querySelector('[data-contact-profile]')) return false;
    if (message.type==='jp.desks') {
      const target=document.querySelector('[data-contact-target]')?.dataset.contactTarget;
      reply({role,label:role?desk.dataset.roleLabel:'JobPilot profile',target:role?target:undefined});
      return false;
    }
    if (['jp.lookup','jp.answers','jp.applied','jp.report'].includes(message.type)) {
      let answer;
      const read=e=>{answer=JSON.parse(e.detail);};
      window.addEventListener('jobpilot:extension-answer',read,{once:true});
      window.dispatchEvent(new CustomEvent('jobpilot:extension-job',{detail:JSON.stringify(message)}));
      window.removeEventListener('jobpilot:extension-answer',read);
      if(answer){
        if(!answer.received || message.type==='jp.lookup'){reply(answer);return false;}
        const finish=synced=>{
          clearTimeout(timer);
          window.removeEventListener('jobpilot:firebase-synced',saved);
          reply({...answer,stored:true,synced});
        };
        const saved=()=>finish(true);
        const timer=setTimeout(()=>finish(false),2500);
        window.addEventListener('jobpilot:firebase-synced',saved);
        return true;
      }
      if(message.type!=='jp.report')return false;
    }
    if (message.role!==role) return false;
    if (message.type==='jp.contacts') {
      const provide=event=>reply(JSON.parse(event.detail));
      window.addEventListener('jobpilot:contact-response',provide,{once:true});
      window.dispatchEvent(new CustomEvent('jobpilot:contact-request',{detail:role}));
      window.removeEventListener('jobpilot:contact-response',provide);
    }
    if (role && message.type==='jp.report') {
      const received=!window.dispatchEvent(new CustomEvent('jobpilot:field-report',{
        detail:JSON.stringify(message),cancelable:true
      }));
      reply({received});
    }
    return false;
  });
})();
