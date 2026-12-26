(async () => {
  const panel=document.createElement('section');
  panel.style.cssText='font:13px/1.5 system-ui;color:#183338;background:#fff;border:1px solid #d5dfda;border-radius:12px;padding:14px;margin:0 0 12px;min-width:260px';
  document.body.prepend(panel);
  const el=(tag,text='')=>{const node=document.createElement(tag);node.textContent=text;panel.append(node);return node;};
  el('strong','JobPilot').style.cssText='font-size:19px;background:#ffda28;padding:4px 10px;border-radius:6px';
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
      return b;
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
          const item={active:row.classList.contains('is-active'),id:title.querySelector('a[href]')?.href || label,target:apply.href,label};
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
        info.textContent='Already on the employer form? Click Contact Fill there to use your profile directly. '+next;
        const search=el('input');
        search.type='search';
        search.placeholder='Search role or company';
        search.setAttribute('aria-label',search.placeholder);
        search.style.cssText='width:100%;padding:8px;box-sizing:border-box';
        const list=el('div');
        const draw=()=>{
          list.replaceChildren();
          const q=search.value.toLowerCase().trim().split(/\s+/);
          const matches=rows.filter(r=>q.every(word=>r.label.toLowerCase().includes(word)));
          const focus=matches.find(r=>r.active);
          const shown=search.value.trim()?matches.slice(0,5):focus?[focus]:matches.slice(0,3);
          for(const row of shown){
            const b=action('Prepare and open · '+row.label+' · '+external(row.target).hostname,async()=>{
              if(!(await inspect(row))?.prepared)throw Error();
              await open(external(row.target).href);
            });
            list.append(b);
          }
          if(!matches.length)list.textContent='No visible job matches this search.';
          else if(matches.length>shown.length)list.append(document.createTextNode('Search to find other jobs on this page.'));
        };
        search.oninput=draw;
        draw();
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
    info.textContent='Getting your JobPilot profile…';
    const timed=(promise,ms)=>new Promise(resolve=>{
      const timer=setTimeout(()=>resolve(null),ms);
      promise.then(result=>{clearTimeout(timer);resolve(result);},()=>{clearTimeout(timer);resolve(null);});
    });
    const send=(desk,type,extra={})=>timed(chrome.tabs.sendMessage(desk.id,{type,role:desk.role,...extra},{frameId:0}),['jp.report','jp.applied'].includes(type)?4500:1800);
    let tabs=await chrome.tabs.query({url:home+'*'});
    if(!tabs.length && chrome.tabs.create){
      info.textContent='Connecting to JobPilot…';
      const background=await chrome.tabs.create({url:home,active:false});
      for(let i=0;i<24;i++){
        await new Promise(resolve=>setTimeout(resolve,300));
        const meta=await send(background,'jp.desks');
        if(meta && await send({...background,...meta},'jp.contacts'))break;
      }
      tabs=[background];
    }
    const desks=(await Promise.all(tabs.filter(t=>t.id!==tab.id && !t.discarded).map(async t=>{
      const meta=await send(t,'jp.desks');
      if(!meta?.label)return null;
      let match=false;
      try{
        const target=new URL(meta.target);
        const path=target.pathname.replace(/\/$/,'');
        const workdayJob=u=>u.pathname.match(/^(.*?\/job\/.+_REQ_[0-9]+)(?:\/apply(?:\/.*)?)?\/?$/i)?.[1];
        if(url.hostname.endsWith('.myworkdayjobs.com') && workdayJob(target)){
          match=target.origin===url.origin && workdayJob(target)===workdayJob(url);
        }else match=target.origin===url.origin && !!path && (url.pathname===path || url.pathname.startsWith(path+'/')) &&
          (!target.search || target.search===url.search);
      }catch{ /* Older Apply tabs do not have a target. */ }
      return {...meta,id:t.id,match,local:t.windowId===tab.windowId};
    }))).filter(Boolean).sort((a,b)=>Number(b.match)-Number(a.match)||Number(b.local)-Number(a.local));
    const retry=()=>action('Try again',()=>location.reload());
    if(!desks.length){
      info.textContent='Open JobPilot and sign in. If it is already open, refresh that tab once after installation. Then return to this form.';
      feed();retry();return;
    }
    const matches=desks.filter((d,i)=>d.match && d.role && desks.findIndex(a=>a.match && a.role===d.role)===i);
    const clean=new URL(url.origin+url.pathname);
    for(const [k,v] of url.searchParams){
      if(/^(id|job|jobid|job_id|jobcode|gh_jid|jobseqno|requisitionid|postingid|vacancyid|jk)$/i.test(k))clean.searchParams.append(k,v);
    }
    const lookup=async(query='',previous='')=>{
      const results=await Promise.all(desks.map(async d=>{
        const found=await send(d,'jp.lookup',{url:clean.href,query,previous});
        return (found?.jobs||[]).map(job=>({...d,...job,bridge:true,source:d}));
      }));
      return results.flat().filter((d,i,all)=>all.findIndex(j=>j.role===d.role)===i);
    };
    const session=chrome.storage?.session;
    const sessionKey='job:'+tab.id;
    let found=await lookup();
    // Only reuse a recent link in the same tab and origin on a completion page.
    if(!found.length && !matches.length && session && /(?:^|[/_-])(?:thanks|thank[-_]?you|confirmation|application[-_]?(?:submitted|complete)|success)(?:[/_.-]|$)/i.test(url.pathname)){
      const last=(await session.get(sessionKey))[sessionKey];
      if(last?.origin===url.origin && Date.now()-last.at<7200000)found=await lookup('',last.role);
    }
    const available=[...found,...desks.filter(d=>d.role && !found.some(f=>f.role===d.role))];
    let reportTo=found.length===1 ? found[0] : !found.length && matches.length===1 ? matches[0] : null;
    const desk=reportTo?.source || reportTo || desks.find(d=>!d.role) || desks[0];
    const route=el('strong');
    const more=el('details');
    const heading=document.createElement('summary');
    more.append(heading);
    const filter=document.createElement('input');
    filter.type='search';
    filter.placeholder='Job title or company';
    const options=document.createElement('div');
    more.append(filter,options);
    let pending;
    const describe=()=>{
      route.textContent=reportTo?reportTo.label:'No matching job. You can still fill this form.';
      heading.textContent=reportTo?'Change job':'Find job for reporting and Applied';
    };
    describe();
    let sequence=0;
    const draw=async()=>{
      const id=++sequence;
      const query=filter.value.trim().toLowerCase();
      const items=query.length>=2?await lookup(query):available;
      if(id!==sequence)return;
      options.replaceChildren();
      for(const d of items.slice(0,5)){
        const b=document.createElement('button');
        b.type='button';b.textContent=d.label;
        b.onclick=()=>{reportTo=d;describe();more.open=false;if(button.isConnected)button.hidden=false;showApplied();if(pending)saveReport(d,pending);};
        options.append(b);
      }
      if(!items.length)options.textContent=query.length>=2?'No job found.':'Type at least two characters.';
    };
    filter.oninput=draw;draw();
    const keys=[...new Set(preview.result.fields.filter(x=>x.state==='available').map(x=>x.key))];
    const data=keys.length?await send(desk,'jp.contacts'):{};
    if(!data){
      info.textContent='JobPilot has not returned a profile. Check sign-in and sync, then retry.';
      retry();return;
    }
    info.textContent='Review before filling '+url.hostname+'. Existing entries stay unchanged.';
    const inputs=new Map();
    const details=el('div');
    for(const key of keys){
      const wrap=document.createElement('label');
      wrap.textContent=label[key]+(key==='username'?' · defaults to email':'');
      const input=document.createElement('input');
      input.value=data[key==='username'?'email':key] || '';
      input.autocomplete='off';
      input.placeholder=key==='username'?'Use profile email':'Missing in profile';
      input.style.cssText='display:block;width:100%;padding:7px;box-sizing:border-box;margin:3px 0 8px;border:1px solid #91aaa4;border-radius:6px';
      wrap.append(input);details.append(wrap);inputs.set(key,input);
    }
    const render=({fields,required})=>{
      for(const field of fields){
        if(field.state==='available')continue;
        const line=document.createElement('div');
        line.textContent=label[field.key]+' · '+state[field.state];
        details.append(line);
      }
      if(!fields.length)details.append(document.createTextNode('No supported visible contact fields. Open the form directly.'));
      if(required)details.append(document.createTextNode(required+' other required controls need review.'));
    };
    render(preview.result);
    const result=el('p');
    const button=action(keys.length?'Fill contacts':'Send review report only',async()=>{
      const dest=reportTo;
      if(!keys.length&&!dest){result.textContent='No empty contact fields. Link an Apply tab to send a report.';return;}
      const current=await chrome.tabs.query({currentWindow:true,active:true});
      if(current[0]?.id!==tab.id || current[0]?.url!==tab.url)throw Error();
      const fresh=keys.length?await send(desk,'jp.contacts'):{};
      if(!fresh || keys.some(k=>fresh[k==='username'?'email':k]!==data[k==='username'?'email':k])){
        info.textContent='JobPilot changed or closed. Reopen Contact Fill to refresh the preview.';return;
      }
      const identity=Object.fromEntries(keys.map(k=>[k,inputs.get(k).value.trim()]));
      if(keys.includes('username')&&!identity.username)identity.username=data.email||'';
      const report=(await scan(identity,preview.documentId)).result;
      if(data.email && identity.email===data.email && report.fields.some(f=>f.key==='email' && f.state==='filled')){
        report.profileEmailVerified=true;
      }
      details.replaceChildren();render(report);
      button.remove();
      if(!dest){pending=report;more.open=true;result.textContent='Checked '+url.hostname+'. No report sent. Select the job above to save this check.';return;}
      await saveReport(dest,report);
    });
    async function saveReport(dest,report){
      pending=null;
      more.remove();
      if(session)await session.set({[sessionKey]:{role:dest.role,origin:url.origin,at:Date.now()}}).catch(()=>{});
      result.textContent='Saving field report…';
      const ack=await send(dest,'jp.report',{...report,host:url.hostname});
      result.textContent=ack?.received?'Report received by JobPilot Apply. '+(ack.stored?(ack.synced?'Database synced. ':'Database sync pending. '):'Tab only. Refresh JobPilot to enable saving. ')+(report.profileEmailVerified?'Email matched your profile. ':'')+'Review the form before submitting.':'Review the form. JobPilot did not confirm delivery.';
    }
    const applied=action('Applied',async()=>{
      const dest=reportTo;
      if(!dest)return;
      const [current]=await chrome.tabs.query({currentWindow:true,active:true});
      if(current?.id!==tab.id || current.url!==tab.url)throw Error();
      const ack=await send(dest,'jp.applied');
      if(ack?.received){
        dest.status='applied';
        if(session)await session.remove(sessionKey).catch(()=>{});
        result.textContent='Moved to Pipeline · Applied. '+(ack.synced?'Database synced.':'Database sync pending.');
        showApplied();
      }else result.textContent=ack?.locked?'Current pipeline status protected.':'No confirmation. Refresh JobPilot and check Pipeline.';
    });
    applied.style.background='#ffda28';
    applied.style.color='#132c32';
    const note=el('small');
    function showApplied(){
      applied.hidden=!reportTo || reportTo.status==='applied';
      note.textContent=!reportTo?'':reportTo.status==='applied'?'Already in Pipeline · Applied':'Click Applied after you submit. It only updates JobPilot.';
    }
    showApplied();
    if(!keys.length&&!reportTo)button.hidden=true;
    el('small','Edits apply once. Passwords and consent stay manual. Nothing is submitted.');
  }catch{info.textContent='Could not inspect this tab. Open the employer form directly and allow access on click.';}
})();

