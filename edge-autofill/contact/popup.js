(async () => {
  const panel=document.createElement('section');
  panel.style.cssText='font:13px/1.5 system-ui;color:#183338;background:#fff;border:1px solid #d5dfda;border-radius:12px;padding:14px;margin:0 0 12px;min-width:260px';
  document.body.prepend(panel);
  const el=(tag,text='')=>{const node=document.createElement(tag);node.textContent=text;panel.append(node);return node;};
  el('strong','JobPilot · Contact fill').style.fontSize='16px';
  const info=el('p','Checking the active form…');
  const label={username:'Username',firstName:'First name',lastName:'Last name',name:'Full name',phone:'Phone',email:'Email'};
  const state={available:'Ready',existing:'Already entered',filled:'Filled',review:'Check manually',ambiguous:'Multiple matches',missing:'Missing in profile'};
  try {
    const [tab]=await chrome.tabs.query({active:true,currentWindow:true});
    const url=new URL(tab.url);
    if(url.protocol!=='https:' || url.origin==='https://gmphub.github.io'){
      info.textContent='Keep the job open in JobPilot Apply. Open the employer’s HTTPS form in another tab, then click this extension there.';return;
    }
    const scan=async(identity,documentId)=>{
      const [result]=await chrome.scripting.executeScript({
        target:documentId?{tabId:tab.id,documentIds:[documentId]}:{tabId:tab.id},
        func:jobPilotContactScan,args:[identity,tab.url]
      });
      if(!result?.result?.fields || !result.documentId) throw Error();
      return result;
    };
    const preview=await scan(null);
    const details=el('div');
    const render=({fields,required})=>{
      details.replaceChildren();
      for(const field of fields){
        const line=document.createElement('div');
        line.textContent=label[field.key]+' · '+state[field.state];
        details.append(line);
      }
      if(required)details.append(document.createTextNode(required+' other required controls need review.'));
    };
    render(preview.result);
    const desks=[];
    for(const t of await chrome.tabs.query({currentWindow:true})){
      if (t.id===tab.id) continue;
      const desk=await chrome.tabs.sendMessage(t.id,{type:'jp.desks'},{frameId:0}).catch(()=>null);
      if(desk?.role)desks.push({...desk,id:t.id});
    }
    if(!desks.length){info.textContent='Open the matching JobPilot Apply page in this window. Reload it after installation, then reopen this popup.';return;}
    const choice=el('select');
    choice.setAttribute('aria-label','JobPilot application');
    choice.style.cssText='width:100%;margin:12px 0;padding:7px;color:#183338;background:white';
    if(desks.length>1)choice.add(new Option('Choose the matching application',''));
    desks.forEach((desk,i)=>choice.add(new Option(desk.label,String(i))));
    info.textContent='Check the job below before sharing contact details with '+url.hostname+'. Existing entries stay unchanged.';
    let username;
    if(preview.result.fields.some(f=>f.key==='username' && f.state==='available')){
      const hint=el('label','Username defaults to your JobPilot email. Enter a different username here if needed.');
      username=el('input');
      username.id=hint.htmlFor='jp-account-name';
      username.autocomplete='off';
      username.placeholder='Use profile email';
      username.style.cssText='width:100%;box-sizing:border-box;padding:7px;margin:6px 0 12px';
    }
    const button=el('button','Fill contacts and report');
    button.type='button';
    button.style.cssText='width:100%;background:#124d45;color:white;padding:10px;border:none;border-radius:8px;font-weight:600;cursor:pointer';
    const result=el('p');
    const keys=[...new Set(preview.result.fields.filter(x=>x.state==='available').map(x=>x.key))];
    if(!keys.length)button.textContent='Send review report only';
    button.onclick=async()=>{
      if(!choice.value){result.textContent='Choose a JobPilot application first.';return;}
      const desk=desks[Number(choice.value)];
      const send=message=>chrome.tabs.sendMessage(desk.id,{...message,role:desk.role},{frameId:0});
      button.disabled=true;
      choice.disabled=true;
      let attempted=false;
      try{
        const data=keys.length?await send({type:'jp.contacts'}):{};
        if(!data){result.textContent='Wait for JobPilot to finish syncing and reopen the popup.';return;}
        const identity=Object.fromEntries(keys.map(key=>[key,key==='username' ? username.value.trim() || data.email || '' : data[key]||'']));
        const current=await chrome.tabs.query({currentWindow:true,active:true});
        if(current[0]?.id!==tab.id || current[0]?.url!==tab.url)throw Error();
        const report=(await scan(identity,preview.documentId)).result;
        attempted=true;
        render(report);
        const ack=await send({type:'jp.report',...report,host:url.hostname});
        result.textContent=ack?.received?'Report received by JobPilot Apply. Review the form before submitting.':'Report not received. Reopen Apply and retry.';
      }catch{result.textContent=attempted?'Review the form. JobPilot did not confirm delivery.':'The page or Apply session changed. Reopen this popup.';}
    };
    el('small','Passwords are left to your browser. No automatic submission. No files or consent boxes changed.');
  }catch{info.textContent='Could not inspect this tab. Open the employer form directly and allow access on click.';}
})();
