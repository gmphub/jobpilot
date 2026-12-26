// Use the app's first-party sign-in. Never receive a password or Firebase credential.
const endpoint='https://gmphub.github.io/jobpilot/?extension-profile=1';
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
let current;
async function connect(){
  const tab=await chrome.tabs.create({url:endpoint,active:false});
  try{
    const until=Date.now()+12000;
    while(Date.now()<until){
      await sleep(220);
      const result=await Promise.race([
        chrome.tabs.sendMessage(tab.id,{type:'jp.readProfile'},{frameId:0}).catch(()=>null),
        sleep(650).then(()=>null)
      ]);
      if(!result || result.status==='loading')continue;
      if(result.status!=='ready')return {status:result.status};
      const profile=result.profile;
      if(!profile?.email && !profile?.phone && !profile?.name)return {status:'missing'};
      const saved=await chrome.storage.local.get('profile');
      if(saved.profile?.email!==profile.email)await chrome.storage.local.remove('index');
      await chrome.storage.local.set({profile});
      return {status:'ready',profile};
    }
    return {status:'timeout'};
  }finally{
    const last=await chrome.tabs.get(tab.id).catch(()=>null);
    if(last && !last.active && last.url===endpoint)await chrome.tabs.remove(tab.id).catch(()=>{});
  }
}
chrome.runtime.onMessage.addListener((message,sender,reply)=>{
  if(sender.id!==chrome.runtime.id || sender.url!==chrome.runtime.getURL('popup.html') || message.type!=='jp.connect')return false;
  current ||= connect().catch(()=>({status:'failed'})).finally(()=>{current=null;});
  current.then(reply);
  return true;
});
