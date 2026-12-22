// Display automatic filling status on supported application pages.
// The original manual review remains available on other pages.
(async () => {
  const [tab]=await chrome.tabs.query({active:true,currentWindow:true});
  if (!tab?.id) return;
  const report=await chrome.tabs.sendMessage(tab.id,{type:'jobpilot.auto.status'}).catch(()=>null);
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
  status.textContent=report.ready
    ? 'Local profile connected. Check your answers and any remaining required fields before submitting.'
    : 'Waiting for the local profile. Check the native host and approved CV if this persists.';
  const detail=document.createElement('p');
  detail.textContent=report.attached?'CV attached by JobPilot.':'CV attachment will be detected when the employer form requests it.';
  panel.append(title,status,detail);
})();
