// The updater reads declarative label mappings only. Executable files stay packaged.
(async()=>{
  const local=chrome.storage.local;
  const $=id=>document.getElementById(id);
  const base='https://gmphub.github.io/jobpilot/';
  const version=chrome.runtime.getManifest().version;
  $('version').textContent='v'+version;
  const message=text=>$('notice').textContent=text;
  $('clear').onclick=async()=>{const pending=Object.keys(await local.get(null)).filter(k=>k.startsWith('out:'));
    if(pending.length){message(pending.length+' pending updates. Open JobPilot to sync before clearing.');return;}
    if(!confirm('Clear this browser’s profile, preferences and remembered answers?'))return;
    await local.clear();await chrome.storage.session.clear();location.reload();};
  $('upload').onclick=()=>$('file').click();
  $('file').onchange=async()=>{
    try{
      const file=$('file').files[0];
      if(!file || file.size>25000000)throw Error();
      const raw=JSON.parse(await file.text());
      const source=raw.profile||raw.state?.profile||raw;
      const profile={};
      for(const k of ['name','firstName','lastName','email','phone','linkedin','location','portfolio','portfolio2','previousEmployer','metro','headline','skills','summary','institution','degree','street','addressLine2','city','province','postalCode','country','timezone','fluentLanguages']){
        const v=source[k];
        if(typeof v==='string' && v.trim())profile[k]=v.trim().slice(0,8000);
      }
      if(profile.portfolio){
        const [primary,secondary]=profile.portfolio.split('·').map(v=>v.trim());
        profile.portfolio=primary;
        profile.portfolio2=secondary||profile.portfolio2||'';
      }
      if(profile.name){
        const parts=profile.name.split(/\s+/);
        profile.firstName ||= parts.length>1?parts.slice(0,-1).join(' '):parts[0];
        profile.lastName ||= parts.length>1?parts.at(-1):'';
      }else if(profile.firstName)profile.name=[profile.firstName,profile.lastName].filter(Boolean).join(' ');
      const answers=Object.entries(raw.answers||{}).filter(([k,v])=>k && typeof v==='string').slice(0,500);
      if(!Object.keys(profile).length && !answers.length)throw Error();
      const saved=await local.get(['profile','imported','uploaded']);
      const owner=profile.email || saved.profile?.email || saved.imported?.email || '';
      if(saved.profile?.email && owner!==saved.profile.email){message('This file belongs to another profile. No data imported.');return;}
      const previous=saved.imported?.email===owner?saved.imported:{};
      const known=saved.uploaded?.owner===owner?saved.uploaded.answers:[];
      await local.set({imported:{...previous,...profile,email:owner},uploaded:{owner,answers:[...new Map([...known,...answers])]}});
      location.reload();
    }catch{message('Choose a JobPilot profile or answers JSON file.');}
  };
  const update=async manual=>{
    try{
      if(manual)message('Checking for updates…');
      const response=await fetch(base+'jobpilot-extension.json',{cache:'no-store',credentials:'omit'});
      if(!response.ok)throw Error();
      const data=await response.json();
      if(!/^\d+\.\d+\.\d+$/.test(data.version) || !Array.isArray(data.labels))throw Error();
      const labels=data.labels.filter(x=>Array.isArray(x)&&typeof x[0]==='string'&&x[0].length<=120 &&
        ['linkedin','location','portfolio','summary','headline','skills','degree','institution'].includes(x[1])).slice(0,500);
      await local.set({labels,lastCheck:Date.now(),latest:data.version});
      if(manual)message('v'+version+' is current. Field mappings refreshed.');
      show(data.version);
      if(manual && !$('download').hidden)await chrome.tabs.create({url:$('download').href});
    }catch{if(manual)message('Update unavailable. Saved fields still work.');}
  };
  function show(latest){
    $('download').hidden=true;
    if(latest && latest.localeCompare(version,undefined,{numeric:true})>0){
      $('download').hidden=false;
      $('download').textContent='Update to v'+latest;
      $('download').href=base+'JobPilot-Autoload.html?v='+encodeURIComponent(latest);
      message('Choose your existing JobPilot folder in the updater. No reinstall needed.');
    }
  }
  $('update').onclick=()=>update(true);
  $('reload').onclick=()=>chrome.runtime.reload();
  const data=await local.get(['lastCheck','latest']);
  show(data.latest);
  if(!data.lastCheck || Date.now()-data.lastCheck>86400000)update(false);
})();
