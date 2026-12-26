// Use the app's first-party sign-in. Never receive a password or Firebase credential.
const endpoint='https://gmphub.github.io/jobpilot/?extension-profile=1';
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
let current;
function readConnection(expected,posting){
  if(location.href!==expected || window!==top)return {status:'loading',stage:'navigation'};
  const status=document.querySelector('[data-profile-sync]')?.dataset.profileSync||'loading';
  if(status!=='ready')return {status,stage:document.querySelector('[data-profile-sync]')?'read':'mount'};
  let profile;
  const receive=event=>{profile=JSON.parse(event.detail);};
  window.addEventListener('jobpilot:contact-response',receive,{once:true});
  window.dispatchEvent(new CustomEvent('jobpilot:contact-request',{detail:''}));
  window.removeEventListener('jobpilot:contact-response',receive);
  let documentResult;
  if(posting && profile){
    const read=e=>{documentResult=JSON.parse(e.detail);};
    window.addEventListener('jobpilot:cv-response',read,{once:true});
    window.dispatchEvent(new CustomEvent('jobpilot:cv-request',{detail:JSON.stringify(posting)}));
    window.removeEventListener('jobpilot:cv-response',read);
  }
  return profile?{status,profile,documentResult}:{status:'loading',stage:'bridge'};
}
async function connect(posting){
  const tab=await chrome.tabs.create({url:'about:blank',active:false});
  try{
    await chrome.tabs.update(tab.id,{url:endpoint});
    let stage='start';
    const until=Date.now()+12000;
    while(Date.now()<until){
      await sleep(220);
      const result=await Promise.race([
        chrome.scripting.executeScript({target:{tabId:tab.id},func:readConnection,args:[endpoint,posting||null]})
          .then(values=>values[0]?.result).catch(()=>({status:'loading',stage:'tab-access'})),
        sleep(posting?3500:650).then(()=>null)
      ]);
      if(!result || result.status==='loading'){stage=result?.stage||'tab-timeout';continue;}
      if(result.status!=='ready')return {status:result.status};
      const profile=result.profile;
      if(!profile?.email && !profile?.phone && !profile?.name)return {status:'missing'};
      const saved=await chrome.storage.local.get('profile');
      if(saved.profile?.email!==profile.email)await chrome.storage.local.remove('index');
      await chrome.storage.local.set({profile});
      return {status:'ready',profile,documentResult:result.documentResult};
    }
    return {status:'timeout-'+stage};
  }finally{
    const last=await chrome.tabs.get(tab.id).catch(()=>null);
    if(last && !last.active && last.url===endpoint)await chrome.tabs.remove(tab.id).catch(()=>{});
  }
}
chrome.runtime.onMessage.addListener((message,sender,reply)=>{
  if(sender.id!==chrome.runtime.id || sender.url!==chrome.runtime.getURL('popup.html') || message.type!=='jp.connect')return false;
  if(message.posting){
    connect(message.posting).catch(()=>({status:'failed'})).then(reply);
    return true;
  }
  current ||= connect().catch(()=>({status:'failed'})).finally(()=>{current=null;});
  current.then(reply);
  return true;
});
