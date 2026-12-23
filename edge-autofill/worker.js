// Runs in the JobPilot service worker, never in the employer's page world.
(() => {
  const sites = new Map([
    ['talent.aquent.com', /^\/quick-apply\/\d+\/(?:start|submit)\/?$/],
    ['careers.firstam.com', /^\/apply\/?$/],
    ['jobs.lever.co', /^\/[^/]+\/[^/]+\/apply\/?$/],
    ['jobs.ashbyhq.com', /^\/[^/]+\/[^/]+\/application\/?$/],
    ['boards.greenhouse.io', /^(?:\/[^/]+\/jobs\/\d+|\/embed\/job_app)\/?$/],
    ['job-boards.greenhouse.io', /^(?:\/[^/]+\/jobs\/\d+|\/embed\/job_app)\/?$/],
    ['my.greenhouse.io', /^\/jobs\/\d+\/apply\/?$/]
  ]);
  // Reloading an unpacked extension leaves already-open tabs with an
  // invalidated content script. Recover only on the active, allowed form.
  async function ensureForm(tab) {
    if (!tab?.active || !tab.url || !tab.id) return;
    const url = new URL(tab.url);
    if (url.protocol !== 'https:' || !sites.get(url.host)?.test(url.pathname)) return;
    if (url.hostname === 'careers.firstam.com' && !url.searchParams.get('jobSeqNo')) return;
    const ping = () => chrome.tabs.sendMessage(tab.id,{type:'jobpilot.auto.status'},{frameId:0}).catch(()=>null);
    const report = await ping();
    if (report) return report;
    try {
      await chrome.scripting.executeScript({
        target:{tabId:tab.id,frameIds:[0]},files:['automatic.js','confirmation.js']
      });
      return await ping() || {error:'page-unavailable'};
    } catch { return {error:'page-unavailable'}; }
  }
  if (chrome.tabs && chrome.scripting) {
    chrome.tabs.onUpdated.addListener((_id,change,tab)=>{
      if (change.status==='complete' || change.url) void ensureForm(tab);
    });
    chrome.tabs.onActivated.addListener(({tabId})=>{
      void chrome.tabs.get(tabId).then(ensureForm).catch(()=>{});
    });
    chrome.runtime.onInstalled.addListener(()=>{
      void chrome.tabs.query({active:true,lastFocusedWindow:true}).then(([tab])=>ensureForm(tab));
    });
    chrome.runtime.onMessage.addListener((message,sender,reply)=>{
      if (message?.type!=='jobpilot.ensure' || sender.id!==chrome.runtime.id || sender.tab) return false;
      chrome.tabs.query({active:true,lastFocusedWindow:true}).then(([tab])=>ensureForm(tab)).then(reply,()=>reply(null));
      return true;
    });
  }
  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (message?.type === 'jobpilot.confirmed') {
      if (sender.id !== chrome.runtime.id || !sender.tab || !sender.url) return false;
      const url = new URL(sender.url);
      if (url.protocol !== 'https:' || !sites.has(url.host)) return false;
      if (url.host === 'talent.aquent.com' && sender.frameId !== 0) return false;
      chrome.runtime.sendNativeMessage('com.jobpilot.host', {
        type:'application.auto', receipt:{action:'save',url:url.href}
      }).then(reply, () => reply({ok:false}));
      return true;
    }
    if (message?.type !== 'jobpilot.autofill') return false;
    if (sender.id !== chrome.runtime.id || !sender.tab?.active || !sender.url || !Number.isInteger(sender.frameId)) return false;
    const url = new URL(sender.url);
    if (url.protocol !== 'https:' || !sites.get(url.host)?.test(url.pathname)) return false;
    if (url.host === 'talent.aquent.com' && (sender.frameId !== 0 ||
        (message.file && !message.application && !url.pathname.endsWith('/submit')))) return false;
    const job = url.host === 'careers.firstam.com' ? url.searchParams.get('jobSeqNo') : url.pathname;
    if (!job) return false;
    chrome.runtime.sendNativeMessage('com.jobpilot.host', {
      type: 'application.auto', site: url.host, job, application: url.host==='talent.aquent.com' && message.application===true, file: message.file === true
    }).then(reply, () => reply({error:'host-unavailable'}));
    return true;
  });
})();

// Keep one native connection per open JobPilot tab. Poll in the worker so
// background employer tabs never receive records from another profile.
chrome.runtime.onConnect?.addListener(port => {
  const sender = port.sender;
  if (port.name !== 'jobpilot.receipts' || sender?.id !== chrome.runtime.id ||
      !sender.tab || sender.frameId !== 0 || !sender.url?.startsWith('https://gmphub.github.io/jobpilot/')) return;
  const host = chrome.runtime.connectNative('com.jobpilot.host');
  const send = receipt => host.postMessage({type:'application.auto',receipt});
  const poll = () => send({action:'list'});
  const timer = setInterval(poll, 5000);
  host.onMessage.addListener(response => {
    if (response.items?.length) port.postMessage(response.items);
  });
  port.onMessage.addListener(({id}) => send({action:'ack',id}));
  port.onDisconnect.addListener(() => { clearInterval(timer); host.disconnect(); });
  host.onDisconnect.addListener(() => { clearInterval(timer); port.disconnect(); });
  poll();
});
