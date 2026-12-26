(() => {
  if (top !== self || location.origin!=='https://gmphub.github.io') return;
  chrome.runtime.onMessage.addListener((message,sender,reply)=>{
    if (sender.id !== chrome.runtime.id || sender.tab || sender.url!==chrome.runtime.getURL('popup.html') ||
        !location.pathname.startsWith('/jobpilot/apply/')) return false;
    const desk=document.querySelector('[data-contact-desk]');
    if (!desk) return false;
    const role=desk.dataset.contactDesk;
    if (message.type==='jp.desks') reply({role,label:desk.dataset.roleLabel});
    if (message.role!==role) return false;
    if (message.type==='jp.contacts') {
      const provide=event=>reply(JSON.parse(event.detail));
      window.addEventListener('jobpilot:contact-response',provide,{once:true});
      window.dispatchEvent(new CustomEvent('jobpilot:contact-request',{detail:role}));
      window.removeEventListener('jobpilot:contact-response',provide);
    }
    if (message.type==='jp.report') {
      const received=!window.dispatchEvent(new CustomEvent('jobpilot:field-report',{
        detail:JSON.stringify(message),cancelable:true
      }));
      reply({received});
    }
    return false;
  });
})();
