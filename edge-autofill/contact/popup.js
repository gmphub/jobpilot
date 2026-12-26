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
    const home='https://gmphub.github.io/jobpilot/';
    const action=(title,run)=>{
      const b=el('button',title);
      b.type='button';
      b.style.cssText='width:100%;margin:6px 0;padding:10px;background:#124d45;color:white;border:0;border-radius:8px;cursor:pointer';
      b.onclick=async()=>{
        b.disabled=true;
        try{await run();}
        catch{info.textContent='The tab changed. Reopen Contact Fill on the current page.';}
        finally{b.disabled=false;}
      };
    };
    const open=url=>chrome.tabs.create({url,active:true,windowId:tab.windowId});
    const feed=()=>action('Open JobPilot feed',()=>open(home+'feed'));
    if(!tab?.url || !tab.url.startsWith('https://')){
      info.textContent='This tab is not an accessible HTTPS page. Switch to the employer form and click Contact Fill there.';
      if(tab)feed();
      return;
    }
    const url=new URL(tab.url);
    if(url.origin==='https://gmphub.github.io'){
      if(!url.href.startsWith(home)){
        info.textContent='This is a GitHub Pages tab. Open JobPilot to select a job.';
        feed();return;
      }
      // Only inspect JobPilot's visible job rows and the selected application.
      // No profile data is retrieved by the launcher.
      function inspectDesk(expected,selected){
        if(location.href!==expected || !location.href.startsWith('https://gmphub.github.io/jobpilot/'))return null;
        const desk=document.querySelector('[data-contact-desk]');
        const target=document.querySelector('[data-contact-target]')?.dataset.contactTarget ||
          [...document.querySelectorAll('[aria-label="Selected application"] a[href]')].find(a=>a.textContent.trim()==='Open employer form')?.href;
        if(desk)return {label:desk.dataset.roleLabel,target};
        const rows=[];
        for(const row of document.querySelectorAll('article.job-row')){
          const title=row.querySelector('h3');
          const apply=[...row.querySelectorAll('a[href]')].find(a=>a.textContent.trim()==='Apply ↗');
          const prepare=[...row.querySelectorAll('button')].find(b=>b.textContent.trim()==='Prepare application');
          if(!title || !apply || !prepare || prepare.disabled || !row.getClientRects().length)continue;
          const label=[row.querySelector('.company')?.textContent,title.textContent].filter(Boolean).join(' · ');
          const item={id:title.querySelector('a[href]')?.href || label,target:apply.href,label};
          if(selected && selected.id===item.id && selected.target===item.target){
            prepare.click();
            return {prepared:true};
          }
          rows.push(item);
        }
        return {rows};
      }
      const inspect=async selected=>(await chrome.scripting.executeScript({
        target:{tabId:tab.id},func:inspectDesk,args:[tab.url,selected]
      }))[0]?.result;
      const external=raw=>{
        try{
          const dest=new URL(raw);
          return dest.protocol==='https:' && dest.origin!==url.origin && !dest.username && !dest.password ? dest : null;
        }catch{return null;}
      };
      const context=await inspect(null);
      const next='On the new tab, go to the form and click Contact Fill again. If the form is already open, switch to it instead.';
      if(context?.label){
        el('strong',context.label);
        const dest=external(context.target);
        if(dest){
          info.textContent='JobPilot Apply is ready. '+next;
          action('Open '+dest.hostname,()=>open(dest.href));
        }else info.textContent='Leave Apply open. Switch to the employer’s HTTPS form and click Contact Fill there. No direct HTTPS link is available here.';
        return;
      }
      const rows=context?.rows?.filter(r=>external(r.target)) || [];
      if(rows.length){
        info.textContent='Select a job to prepare it in JobPilot and open its application link. '+next;
        const select=el('select');
        select.setAttribute('aria-label','Choose a job');
        select.style.cssText='width:100%;padding:7px';
        select.add(new Option('Choose a job',''));
        rows.forEach((r,i)=>select.add(new Option(r.label,String(i))));
        const site=el('p');
        select.onchange=()=>{site.textContent=select.value ? external(rows[Number(select.value)].target).hostname : '';};
        action('Prepare and open job link',async()=>{
          if(!select.value){site.textContent='Select a job first.';return;}
          const row=rows[Number(select.value)];
          if(!(await inspect(row))?.prepared)throw Error();
          await open(external(row.target).href);
        });
      }else{
        info.textContent='Sign in to JobPilot and choose Prepare application for your role. Keep Apply open and click Contact Fill on the employer tab.';
        if(url.pathname!=='/jobpilot/feed')feed();
        action('Check again',()=>location.reload());
      }
      return;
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
    if(!desks.length){
      info.textContent='Form detected on '+url.hostname+'. Choose Prepare application in JobPilot in this window. If Apply is already open, refresh it once after installing. Then return here.';
      feed();
      action('Check again',()=>location.reload());
      return;
    }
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
