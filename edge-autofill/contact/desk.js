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
