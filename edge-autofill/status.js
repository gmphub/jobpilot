// Available even when the current application has no working content script.
(() => {
  const bar = document.createElement('div');
  bar.style.cssText='display:flex;align-items:center;justify-content:space-between;margin-bottom:10px;font:12px system-ui;color:#6b655c';
  const version = document.createElement('span');
  version.textContent='JobPilot · v'+chrome.runtime.getManifest().version;
  const reload = document.createElement('button');
  reload.type='button';
  reload.id='jobpilot-reload';
  reload.textContent='↻ Reload extension';
  reload.title='Load the installed JobPilot update. This popup will close. The application page stays open.';
  reload.style.cssText='cursor:pointer;border:1px solid #918a7f;border-radius:5px;padding:7px 10px;background:transparent;color:#1c1a17;font:600 12px system-ui';
  reload.addEventListener('click',()=>{
    reload.disabled=true;
    reload.textContent='Reloading…';
    try { chrome.runtime.reload(); }
    catch {
      reload.disabled=false;
      reload.textContent='Retry reload';
      version.textContent='Could not reload';
    }
  });
  bar.append(version,reload);
  bar.id='jobpilot-release';
  document.body.prepend(bar);
})();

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
    panel.style.cssText='margin:0 0 12px;padding:12px;border:1px solid #777;border-radius:8px;font:13px/1.45 system-ui,sans-serif';
    document.getElementById('jobpilot-release').after(panel);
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
  const aquent = /^https:\/\/talent\.aquent\.com\/quick-apply\/\d+\/(start|submit)\/?(?:[?#]|$)/.test(tab.url || '');
  const list=document.createElement('dl');
  if (aquent) {
    // The legacy popup planner only understands Ashby, Greenhouse and Lever.
    for (const el of document.querySelectorAll('#source,section.block,footer')) el.style.display='none';
    panel.append(list);
  }
  function render(report) {
    if (aquent) {
      list.replaceChildren();
      for (const field of report.fields || []) {
        const label=document.createElement('dt'), value=document.createElement('dd');
        label.style.cssText='font-weight:bold;text-transform:capitalize;margin-top:8px';
        value.style.cssText='margin:0;white-space:pre-wrap;overflow-wrap:anywhere;user-select:text';
        label.textContent=field.label;
        value.textContent=field.value;
        list.append(label,value);
      }
    }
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
      if (update.error || update.attached || (aquent && update.ready)) break;
    }
  }
})();
