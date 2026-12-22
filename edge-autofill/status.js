// Display automatic filling status on supported application pages.
// The original manual review remains available on other pages.
(async () => {
  const [tab]=await chrome.tabs.query({active:true,currentWindow:true});
  if (!tab?.id) return;
  const report=await chrome.tabs.sendMessage(tab.id,{type:'jobpilot.auto.status'}).catch(()=>null);
  if (!report) return;
  const title=document.createElement('h2');
  title.textContent='JobPilot · Automatic filling';
  const status=document.createElement('p');
  status.textContent=report.ready
    ? 'Local profile connected. Check your answers and any remaining required fields before submitting.'
    : 'Waiting for the local profile. Check the native host and approved CV if this persists.';
  const detail=document.createElement('p');
  detail.textContent=report.attached?'CV attached by JobPilot.':'No new CV attachment on this page.';
  document.body.replaceChildren(title,status,detail);
  document.body.style.padding='18px';
})();
