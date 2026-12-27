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
      await chrome.storage.local.set({profile:{...profile,cachedAt:Date.now()}});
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

// Only the hosted updater can request activation. Read the actual installed folder.
chrome.runtime.onMessage.addListener((message,sender,reply)=>{
  if(message.type!=='jp.activate' || sender.id!==chrome.runtime.id || sender.frameId!==0 ||
     !sender.url?.startsWith('https://gmphub.github.io/jobpilot/JobPilot-Autoload.html?v='))return false;
  const target=new URL(sender.url).searchParams.get('v');
  if(!target||target.localeCompare(chrome.runtime.getManifest().version,undefined,{numeric:true})<=0)return false;
  fetch(chrome.runtime.getURL('manifest.json'),{cache:'no-store'}).then(r=>r.json()).then(m=>{
    if(m.name!=='JobPilot'||m.version!==target||m.action?.default_popup!=='popup.html')return reply({});
    reply({version:target});
    setTimeout(()=>chrome.runtime.reload(),350);
  }).catch(()=>reply({}));
  return true;
});

// Only monitor a tab linked by Fill. A receipt is a prompt to review, never a pipeline edit.
function observeReceipt(origin,until){
  if(location.origin!==origin||Date.now()>=until||window.top!==window)return;
  globalThis.jobPilotReceiptStop?.();
  let timer;
  const observer=new MutationObserver(()=>{if(!timer)timer=setTimeout(check,300);});
  const end=setTimeout(stop,until-Date.now());
  function stop(){observer.disconnect();clearTimeout(timer);clearTimeout(end);}
  function check(){
    timer=0;
    const receipt=[...document.querySelectorAll('h1,h2,[role=status],[role=alert],main p')].some(e=>
      e.getClientRects().length&&!e.closest('[hidden],[aria-hidden=true]')&&getComputedStyle(e).visibility!=='hidden'&&
      /^(?:grazie per (?:la tua |la sua |aver inviato la )?candidatura|candidatura (?:inviata|ricevuta|enviada|recebida)|obrigad[oa] (?:por se candidatar|pela sua candidatura)|thank you for applying|thanks for applying|thank you for your application|(?:we have|we ve) received your application|your application (?:was |has been )?(?:successfully )?(?:submitted|received)|application submitted successfully)\b/i.test(e.innerText.trim().replace(/[^a-z]+/gi,' ')));
    if(!receipt)return;
    stop();
    if(chrome.runtime?.id)chrome.runtime.sendMessage({type:'jp.receipt'}).catch(()=>{});
  }
  globalThis.jobPilotReceiptStop=stop;
  observer.observe(document.documentElement,{childList:true,subtree:true,characterData:true});
  check();
}
async function watchLinkedTab(id){
  const key='job:'+id;
  const job=(await chrome.storage.session.get(key))[key];
  if(!job||job.closed||Date.now()-job.at>=7200000)return;
  await chrome.scripting.executeScript({target:{tabId:id},func:observeReceipt,args:[job.origin,job.at+7200000]});
}
chrome.tabs.onUpdated.addListener((id,change)=>{
  if(change.status==='complete')watchLinkedTab(id).catch(()=>{});
});
chrome.tabs.onRemoved.addListener(id=>chrome.storage.session.remove('job:'+id).catch(()=>{}));
chrome.runtime.onMessage.addListener((message,sender,reply)=>{
  if(sender.id!==chrome.runtime.id)return false;
  if(message.type==='jp.watch'&&sender.url===chrome.runtime.getURL('popup.html')){
    watchLinkedTab(message.tabId).then(()=>reply(true),()=>reply(false));return true;
  }
  if(message.type!=='jp.receipt'||sender.frameId!==0||!sender.tab?.id)return false;
  const tabId=sender.tab.id,key='job:'+tabId;
  (async()=>{
    const job=(await chrome.storage.session.get(key))[key];
    if(!job||job.closed||Date.now()-job.at>=7200000||new URL(sender.url).origin!==job.origin)return;
    job.receiptAt ||= new Date().toISOString();
    await chrome.storage.session.set({[key]:job});
    await chrome.action.setBadgeBackgroundColor({tabId,color:'#126254'});
    await chrome.action.setBadgeText({tabId,text:'✓'});
    await chrome.action.setTitle({tabId,title:'Employer confirmation seen. Open JobPilot to record Applied.'});
  })().then(()=>reply(true),()=>reply(false));
  return true;
});
