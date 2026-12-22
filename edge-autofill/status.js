// Display automatic filling status on supported application pages.
// The original manual review remains available on other pages.
(async () => {
  const [tab]=await chrome.tabs.query({active:true,currentWindow:true});
  if (!tab?.id) return;
  const read = ()=>chrome.tabs.sendMessage(tab.id,{type:'jobpilot.auto.status'},{frameId:0}).catch(()=>null);
  let report=await read();
  if (!report) report=await chrome.runtime.sendMessage({type:'jobpilot.ensure'}).catch(()=>null);
  if (!report) return;
  let panel=document.getElementById('jobpilot-auto-status');
  if (!panel) {
    panel=document.createElement('section');
    panel.id='jobpilot-auto-status';
    panel.setAttribute('role','status');
    panel.style.cssText='margin:12px;padding:12px;border:1px solid #777;border-radius:8px;font:13px/1.45 system-ui,sans-serif';
    document.body.prepend(panel);
  }
  panel.replaceChildren();
  const title=document.createElement('strong');
  title.textContent='JobPilot · Automatic filling';
  const status=document.createElement('p');
  const reasons = {
    'page-unavailable':'Edge has not granted access to this application. Check the JobPilot site permissions for this tab.',
    'profile-not-configured':'Local profile not configured. Install the verified JobPilot profile and approved CV.',
    'profile-incomplete':'The local profile is missing the required name or email.',
    'cv-changed':'The approved CV changed. Re-verify the PDF before automatic filling.',
    'site-disabled':'This employer site is not enabled in local automatic-filling settings.',
    'host-unavailable':'JobPilot native host is unavailable. Reinstall or reconnect the native host.'
  };
  const detail=document.createElement('p');
  panel.append(title,status,detail);
  function render(report) {
    status.textContent=report.ready
    ? 'Local profile connected. Check your answers and any remaining required fields before submitting.'
    : (reasons[report.error] || (report.error ? `Automatic filling stopped: ${report.error}` : 'Waiting for the local profile response. Check the native host if this persists.'));
    detail.textContent=report.error?'':report.attached?'CV attached by JobPilot.':'CV attachment will be detected when the employer form requests it.';
  }
  render(report);
  if (!report.ready && !report.error) {
    for (let i=0;i<8;i++) {
      await new Promise(resolve=>setTimeout(resolve,700));
      const update=await read();
      if (!update) break;
      render(update);
      if (update.error || update.attached) break;
    }
  }
})();
