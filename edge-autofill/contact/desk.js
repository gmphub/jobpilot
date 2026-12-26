(() => {
  if (top !== self || location.origin!=='https://gmphub.github.io') return;
  document.documentElement.dataset.jobpilotContactVersion=chrome.runtime.getManifest?.().version || '';
  window.dispatchEvent(new Event('jobpilot:contact-connected'));
  chrome.runtime.onMessage.addListener((message,sender,reply)=>{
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
    if (['jp.lookup','jp.applied','jp.report'].includes(message.type)) {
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
