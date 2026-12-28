// Compose in the popup. Employer page text selects topics, never applicant facts.
function composeLetter(person,job){
  const clean=s=>String(s||'').replace(/\s+/g,' ').trim();
  const body=clean(job.description);
  const title=clean(job.title);
  if(/metadata.only listing|linkedin job alert match|alert email carries no job description/i.test(body)||body.length<60 || !person.name)return '';
  const themes=[
    [/user research|usability|user journeys?|user interviews?/gi,'user research','I would start by watching people work through a key task, then use what I learn to prototype a simpler path and test it with them.'],
    [/design systems?|component librar|typography|visual design/gi,'visual consistency','I would compare the screens people use most, identify where similar actions look different and test a small set of reusable components with the team.'],
    [/prototyp|wirefram|product design|interface design|figma/gi,'product design','I would work with product and engineering to prototype the most uncertain part of a user journey before committing to a full build.'],
    [/onboarding|new hires?/gi,'onboarding','I would start with a task a new colleague needs to perform independently, build a short guided exercise and check whether they can repeat it without help.'],
    [/assessments?|scenario|simulation/gi,'practice and assessment','I would turn a difficult decision into a realistic scenario, then use the choices learners make to see where feedback needs to be clearer.'],
    [/accessibilit|wcag|inclusive design/gi,'accessibility','I would test the first prototype with keyboard navigation and a screen reader, while changes to the structure are still easy to make.'],
    [/artificial intelligence|\bAI\b|machine learning/gi,'the use of AI','I would compare a small AI-assisted workflow with the existing process and examine both the quality of the results and where human review is essential.'],
    [/teach(?:ing)?|classroom|lesson plans?/gi,'teaching','I would build a lesson around a question students find difficult, give them a chance to explain their reasoning and adjust the next activity in response.'],
    [/instructional design|learning experience|e-?learning|curricul|course|training|learning design/gi,'learning design','I would work with subject experts to identify one observable outcome, build an activity around it and test the activity with learners before developing the full course.']
  ].map(([pattern,focus,plan])=>({focus,plan,count:(body.match(pattern)||[]).length})).sort((a,b)=>b.count-a.count);
  const words=new Set(body.toLowerCase().match(/[a-z]{4,}/g)||[]);
  const skills=[...new Set([person.skills,person.tools].filter(Boolean).join(',').split(','))].map(clean).filter(s=>s.length>2 && s.length<60 && body.toLowerCase().includes(s.toLowerCase())).slice(0,3);
  const example=(person.examples||[]).map(clean).filter(s=>/^(?:applied|organised|organized|provided|designed|developed|implemented|created|built|taught|led|redesigned|conducted|produced|managed|delivered|tested|collaborated|worked|translated|structured|simplified|prototyped|improved)\b/i.test(s))
    .map(s=>({s,score:[...new Set(s.toLowerCase().match(/[a-z]{5,}/g)||[])].filter(w=>words.has(w)&&!/^(?:their|where|there|which|through|about|while|these|other|using|across|within|working)$/.test(w)).length}))
    .sort((a,b)=>b.score-a.score)[0];
  const evidence=clean(person.summary).split(/(?<=[.!?])\s+/).filter(s=>s.length>20 && s.length<=360)
    .map(s=>({s,score:(s.toLowerCase().match(/[a-z]{4,}/g)||[]).filter(w=>words.has(w)).length})).sort((a,b)=>b.score-a.score)[0]?.s;
  const focus=themes[0].count?themes[0].focus:skills[0];
  if(!focus || (!evidence && !skills.length && !person.headline))return '';
  const role=title && title.length<110 && !/https?:|@|[<>]|^apply\b/i.test(title)?'the '+title+' position':'this position';
  const company=clean(job.company);
  const at=company && company.length<90 && !/https?:|@|[<>]/i.test(company)?' at '+company:'';
  const intro='I am applying for '+role+at+'. I was particularly interested in your focus on '+focus+'.';
  const introFact=evidence?.replace(/^Educator and information designer who builds\b/i,'I am an educator and information designer who builds');
  const background=example?.score?'I '+example.s[0].toLowerCase()+example.s.slice(1).replace(/([^.!?])$/,'$1.'):introFact || (person.headline?'My professional focus is '+clean(person.headline)+'.':'');
  const matched=skills.length?'I would draw on my experience with '+new Intl.ListFormat('en').format(skills)+' in this role.':'';
  const approach=themes[0].count?themes[0].plan:'I would welcome the chance to discuss how your team currently uses '+focus+' and where I could contribute.';
  const link=person.portfolio && /^https?:\/\/\S+$/i.test(person.portfolio)?'You can see examples of my work at '+person.portfolio:'';
  return ['Dear Hiring Team,',intro,[background,matched].filter(Boolean).join(' '),approach,link,'Thank you for considering my application.','Kind regards,\n'+person.name].filter(Boolean).join('\n\n');
}

(async () => {
  const panel=document.createElement('section');
  panel.style.cssText='font:13px/1.5 system-ui;color:#183338;background:#fff;border:1px solid #d5dfda;border-radius:12px;padding:14px;margin:0 0 12px;min-width:260px';
  document.body.prepend(panel);
  const el=(tag,text='')=>{const node=document.createElement(tag);node.textContent=text;panel.append(node);return node;};
  el('strong','JobPilot').style.cssText='font-size:19px;background:#ffda28;padding:4px 10px;border-radius:6px';
  const info=el('p','Checking the active form…');
  const label={coverLetterFile:'Cover letter PDF',portfolio:'Portfolio 1',portfolio2:'Portfolio 2',cv:'Tailored CV',coverLetter:'Cover letter',username:'Username',firstName:'First name',lastName:'Last name',name:'Full name',phone:'Phone',email:'Email'};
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

    if(!tab?.url || !tab.url.startsWith('https://')){
      info.textContent='This tab is not an accessible HTTPS page. Switch to the employer form and click Contact Fill there.';

      return;
    }
    const url=new URL(tab.url);
    if(url.origin==='https://gmphub.github.io'){
      if(!url.href.startsWith(home)){
        info.textContent='This is a GitHub Pages tab. Open JobPilot to select a job.';
        return;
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

        action('Check again',()=>location.reload());
      }
      return;
    }
    const scan=async(identity,documentId)=>{
      const [result]=await chrome.scripting.executeScript({
        target:documentId?{tabId:tab.id,documentIds:[documentId]}:{tabId:tab.id},
        func:jobPilotContactScan,args:[identity,tab.url,true]
      });
      if(!result?.result?.fields || !result.documentId) throw Error();
      return result;
    };
    const preview=await scan(null);
    const geo=el('div');
    geo.style.cssText='padding:9px;border-radius:8px;margin-bottom:8px;background:#edf4f1;';
    const gate=document.createElement('input');
    gate.type='checkbox';
    function locationCheck(scan){
      geo.replaceChildren();geo.dataset.reason=scan.eligibility;
      geo.style.background=scan.restrictedLocation?'#fff0c7':'#edf4f1';
      const text=document.createElement('strong');
      text.textContent=(scan.restrictedLocation?'Likely ineligible · ':'Italy · ')+(scan.eligibility||'Unconfirmed');
      geo.append(text);
      if(scan.restrictedLocation){
        const label=document.createElement('label');
        label.style.display='block';gate.checked=false;
        label.append(gate,' I reviewed the location restriction. Allow filling.');
        geo.append(label);
      }
    }
    locationCheck(preview.result);
    if(preview.result.frameCount){
      el('small','Embedded content detected. Fields inside frames cannot be filled from this page.');
      if(preview.result.frame){
        const frame=new URL(preview.result.frame);
        if(!frame.username&&!frame.password)action('Open frame on '+frame.hostname,()=>open(frame.href));
      }
    }
    if(preview.result.uploadReview)el('small','Unrecognized upload field. Check the file type and attach manually.');

    const note=el('div');
    note.style.cssText='font-weight:600;margin:8px 0;color:#15564b';
    note.setAttribute('role','status');
    info.textContent='Reading saved details…';
    const timed=(promise,ms)=>new Promise(resolve=>{
      const timer=setTimeout(()=>resolve(null),ms);
      promise.then(result=>{clearTimeout(timer);resolve(result);},()=>{clearTimeout(timer);resolve(null);});
    });
    const send=(desk,type,extra={})=>timed(chrome.tabs.sendMessage(desk.id,{type,role:desk.role,...extra},{frameId:0}),['jp.save','jp.report','jp.applied'].includes(type)?4500:type==='jp.desks'?200:450);
    const local=chrome.storage?.local;
    const cache=local?await timed(local.get(['profile','imported','index','uploaded','labels','applicationPreferences']),400)||{}:{};
    const hasCache=!!(cache.profile?.email || cache.imported?.email);
    function samePosting(link){
      const key=u=>u.pathname.replace(/\/apply(?:\/.*)?$/i,'').replace(/\/$/,'');
      if(link.origin!==url.origin || !key(link) || key(link)!==key(url))return false;
      const ids=u=>JSON.stringify([...u.searchParams].filter(([k])=>/^(id|job|jobid|job_id|jobcode|gh_jid|jobseqno|requisitionid|postingid|vacancyid|jk)$/i.test(k)).map(([k,v])=>[k.toLowerCase(),v]).sort());
      if(ids(link)==='[]'&&/^\/(?:jobs?|careers?|apply|login|application|register)$/i.test(key(link)))return false;
      return ids(link)===ids(url) || (link.hostname.endsWith('.myworkdayjobs.com') && /_REQ_\d+$/.test(key(link)));
    }
    const tabs=await timed(chrome.tabs.query({url:home+'*'}),400)||[];
    const desks=(await Promise.all(tabs.filter(t=>t.id!==tab.id && !t.discarded).map(t=>timed((async()=>{
      let meta=await send(t,'jp.desks');
      if(!meta && t.url?.startsWith(home)){
        try{
          await timed(chrome.scripting.executeScript({target:{tabId:t.id},files:['desk.js']}),350);
          meta=await send(t,'jp.desks');
        }catch{}
      }
      if(!meta?.label)return null;
      let match=false;
      try{
        const target=new URL(meta.target);
        match=samePosting(target);
      }catch{ /* Older Apply tabs do not have a target. */ }
      return {...meta,id:t.id,match,local:t.windowId===tab.windowId};
    })(),hasCache?260:850)))).filter(Boolean).sort((a,b)=>Number(b.match)-Number(a.match)||Number(b.local)-Number(a.local));
    // Profile selection never depends on which vacancy, if any, matched.
    const liveProfiles=(await Promise.all(desks.map(d=>send(d,'jp.contacts').catch(()=>null))))
      .filter(p=>p && (p.email || p.phone || p.name || p.firstName));
    if(new Set(liveProfiles.map(x=>x.email?.toLowerCase()).filter(Boolean)).size>1){
      info.textContent='Multiple JobPilot identities are open. Close the other account before filling.';return;
    }
    const live=liveProfiles.sort((a,b)=>String(b.updatedAt||'').localeCompare(String(a.updatedAt||'')))[0];
    const required=preview.result.fields.filter(x=>x.state==='available').map(x=>x.key==='username'?'email':x.key);
    const page=preview.result.posting;
    const fileKey=preview.result.fileKey;
    const letterKey=preview.result.letterKey;
    const extraFields=preview.result.questions?.some(q=>['portfolio','portfolio2','bothPortfolios','metro','previousEmployer','workUS','sponsorship','firstName','availability'].includes(q.semantic));
    const age=Date.now()-Number(cache.profile?.cachedAt);
    const expired=!live && !!cache.profile && !(age>=0 && age<12*3600000);
    let profile=live||(expired?undefined:cache.profile);
    let connection;
    const outdated=profile && profile.identityVersion!==2 && (required.some(k=>k==='firstName'||k==='lastName') || preview.result.questions?.some(q=>q.semantic));
    const refreshAnswers=extraFields && (!profile || profile.answerVersion!==5 ||
      preview.result.questions.some(q=>['portfolio','portfolio2','previousEmployer'].includes(q.semantic)&&!profile[q.semantic]&&
        !(q.semantic==='previousEmployer' && profile.email && cache.applicationPreferences?.owner===profile.email && cache.applicationPreferences.previousEmployer)));
    const needsProfile=expired || (refreshAnswers && (!!profile||!cache.imported?.email)) || (letterKey&&!profile) || outdated || required.some(key=>!(profile||cache.imported)?.[key]) || (!profile && !cache.imported && preview.result.questions?.length);
    if((needsProfile||(!profile && /^(?:www\.)?(edtech\.com|edtechjobs\.io)$/.test(url.hostname))) && chrome.runtime?.sendMessage){
      info.textContent='Reading your JobPilot database profile…';
      const progress=setTimeout(()=>{info.textContent='Waiting for the database. This check stops after 14 seconds.';},3500);
      connection=await timed(chrome.runtime.sendMessage({type:'jp.connect'}),14000);
      clearTimeout(progress);
      info.dataset.connection=connection?.status||'unreachable';
      if(connection?.profile){
        if(live?.email && live.email!==connection.profile.email){
          info.textContent='The active account changed. Reopen JobPilot before filling.';return;
        }
        profile=connection.profile;
      }
    }
    if((expired&&!profile)||connection?.status==='signed-out'||connection?.status==='missing'){
      await local?.remove(['profile','index']);info.textContent='No signed-in JobPilot profile found. Reconnect before filling.';action('Connect JobPilot',()=>open(home+'?extension-profile=1'));return;
    }
    const data={...(profile||cache.imported||{})};
    const fromImport=[];
    if(data.email && data.email===cache.imported?.email){
      for(const [key,value] of Object.entries(cache.imported))if(value && (!profile||!data[key])){data[key]=value;fromImport.push(key);}
    }
    if(fromImport.length)el('small','Imported fields · '+fromImport.join(', '));
    if(!live && profile && !connection?.profile)el('small','Cached profile · '+(profile.cachedAt?new Date(profile.cachedAt).toLocaleString():'last refresh unknown')+'. Review before filling.');
    if(connection && !connection.profile)el('small','Refresh failed. Check saved values.');

    if(profile && data.identityVersion!==2 && data.name){
      const parts=data.name.trim().split(/\s+/);
      if(parts.length>2 && data.firstName===parts[0] && data.lastName===parts.slice(1).join(' ')){
        data.firstName=parts.slice(0,-1).join(' ');data.lastName=parts.at(-1);
      }
    }
    if(live && local && !connection?.profile)local.set({profile:{...live,cachedAt:Date.now()}}).catch(()=>{});
    const matches=desks.filter((d,i)=>d.match && d.role && desks.findIndex(a=>a.match && a.role===d.role)===i);
    const clean=new URL(url.origin+url.pathname);
    for(const [k,v] of url.searchParams){
      if(/^(id|job|jobid|job_id|jobcode|gh_jid|jobseqno|requisitionid|postingid|vacancyid|jk)$/i.test(k))clean.searchParams.append(k,v);
    }
    const lookup=async(query='',previous='')=>{
      if(!desks.length && cache.profile?.email){
        return (cache.index||[]).filter(job=>previous?job.role===previous:query?job.label.toLowerCase().includes(query):
          job.urls.some(raw=>{try{
            const link=new URL(raw);
            return samePosting(link);
          }catch{return false;}})).slice(0,5);
      }
      const results=await Promise.all(desks.map(async d=>{
        const found=await send(d,'jp.lookup',{url:clean.href,query,previous});
        return (found?.jobs||[]).map(job=>({...d,...job,bridge:true,source:d}));
      }));
      return results.flat().filter((d,i,all)=>all.findIndex(j=>j.role===d.role)===i);
    };
    const session=chrome.storage?.session;
    const sessionKey='job:'+tab.id;
    let inferred=false;
    let found=await lookup().catch(()=>[]);
    // Only reuse a recent link in the same tab and origin on a completion page.
    if(!found.length && !matches.length && session && (preview.result.receipt || /(?:^|[/_-])(?:thanks|thank[-_]?you|confirmation|application[-_]?(?:submitted|complete)|success)(?:[/_.-]|$)/i.test(url.pathname))){
      const last=(await timed(session.get(sessionKey),300))?.[sessionKey];
      if(last?.origin===url.origin && last.owner===profile?.email && Date.now()-last.at<7200000){
        inferred=true;
        found=await lookup('',last.role);
        if(!found.length && last.imported && last.owner===profile?.email)found=[{role:last.role,imported:last.imported,label:last.label,id:desks[0]?.id}];
      }
    }
    const available=[...found,...desks.filter(d=>d.role && !found.some(f=>f.role===d.role))];
    let reportTo=found.length===1 ? found[0] : !found.length && matches.length===1 ? matches[0] : null;

    if(!reportTo && !found.length && !matches.length && (fileKey||letterKey||preview.result.questions?.length||required.length) && page?.title && page.description?.length>=60 &&
       !/^(?:apply|application|careers?|jobs?)\b/i.test(page.title) && clean.pathname.length>1){
      const imported={title:page.title,company:page.company||url.hostname,url:clean.href};
      const role='page-'+Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(clean.href+' '+page.title)))).slice(0,12).map(v=>v.toString(16).padStart(2,'0')).join('');
      reportTo={id:desks[0]?.id,role,imported,label:imported.company+' · '+imported.title};
    }
    const pendingKey=role=>'pendingApplied:'+JSON.stringify([data.email,role]);
    if(reportTo && local && data.email){
      const key=pendingKey(reportTo.role);
      const record=(await local.get(key))[key];
      if(record && reportTo.status!=='applied')reportTo.queuedAt=record;
      else if(record && reportTo.status==='applied')await local.remove(key);
    }
    const route=el('strong');
    const confirmJob=document.createElement('input');
    if(inferred && reportTo){
      const label=el('label');confirmJob.type='checkbox';confirmJob.id='confirmJob';
      label.style.display='block';label.append(confirmJob,' I confirm this is the job I submitted.');
    }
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
      route.textContent=reportTo?reportTo.label:'';
      more.hidden=!desks.length && !cache.index?.length;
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
        b.onclick=async()=>{if(building)return;if(reportTo?.role!==d.role && (questionInputs.length||fileKey)){const next=await getDraft(d);await buildCv(d,next);applyPreferences();const answers=new Map((next.answers||[]).map(([k,v])=>[exact(k),v]));for(const {q,input} of questionInputs){
            if(q.semantic==='coverLetter'){
              const letter=letterFor(d,next);
              approvals.get(q)?.parentElement?.remove();
              approvals.delete(q);
              if(letter.changed)requireReview(q,'Use this letter despite the changed description');
              input.value=letter.text;
              input.parentElement.querySelector('small').textContent=letter.origin+' · Review before filling';
            }else{
              approvals.get(q)?.parentElement?.remove();
              approvals.delete(q);
              input.value=standingChoice(exact(q.title),q.options)||(q.semantic && data[q.semantic])||(!sensitive(q)&&answers.get(exact(q.title)))||'';
            }
          }}inferred=false;confirmJob.parentElement?.remove();reportTo=d;describe();more.open=false;if(button.isConnected)button.hidden=false;showApplied();if(pending)saveReport(d,pending);};
        options.append(b);
      }
      if(!items.length)options.textContent=query.length>=2?'No job found.':'Type at least two characters.';
    };
    filter.oninput=draw;draw();
    const keys=[...new Set(preview.result.fields.filter(x=>x.state==='available').map(x=>x.key))];
    const questions=[...(preview.result.questions||[])];
    const standalone=fileKey&&!letterKey&&!questions.some(q=>q.semantic==='coverLetter');
    if((letterKey||standalone) && !questions.some(q=>q.semantic==='coverLetter')){
      questions.push({title:'Cover letter PDF',semantic:'coverLetter',token:'letter-file',options:[]});
    }
    const exact=s=>String(s||'').trim().replace(/\s+/g,' ').replace(/\s*\*$/,'').toLowerCase();
    const uploaded=cache.uploaded?.owner===(data.email||'')?cache.uploaded.answers:[];
    const getDraft=async dest=>dest?.id?await send(dest,'jp.answers')||{}:{};
    const draft=(questions.length||fileKey||page?.description?.length>=180)?await getDraft(reportTo).catch(()=>({})):{};
    const postingFor=(dest,source)=>{
      const saved=source.posting||dest?.posting;
      if(page?.description?.trim().length>=60 && (!dest || dest===initialJob)){
        return {...page,title:page.title||saved?.title,company:page.company||saved?.company};
      }
      return saved;
    };
    const initialJob=reportTo;
    const cvBox=el('div');
    let documentResult;
    let building=false;
    const buildCv=async(dest,source)=>{
      if(!fileKey)return;
      documentResult=null;
      if(data.attachTailoredCv===false){cvBox.textContent='Tailoring is off. Attach your original CV using the employer file chooser.';return;}
      const posting=postingFor(dest,source);
      if(/metadata.only listing|linkedin job alert match|alert email carries no job description/i.test(posting?.description||'') || !posting?.description || posting.description.trim().length<60){
        cvBox.textContent='CV needs a job description on this page or in JobPilot.';return;
      }
      cvBox.textContent='Preparing a tailored PDF from JobPilot…';
      building=true;
      delete cvBox.dataset.cvResult;
      const started=Date.now();
      const request=()=>timed(chrome.runtime.sendMessage({type:'jp.connect',posting:{...posting,selectedCvId:source.selectedCvId||dest?.selectedCvId}}),14000);
      let response=await request();
      // Only retry a transient read. Never retry a fill, submission or account mismatch.
      if(response?.status==='failed' && Date.now()-started<1200)response=await request();
      const outcome=!response?.profile?.email ? response?.status||'unreachable'
        : data.email && response.profile.email!==data.email ? 'identity-mismatch'
        : response.documentResult?.copy && response.documentResult.pdf?.startsWith('JVBER') ? 'ready' : 'invalid-document';
      cvBox.dataset.cvResult=outcome;
      console.debug('JobPilot CV read',outcome,Date.now()-started,'ms');
      building=false;
      if(!response?.profile?.email || (data.email && response.profile.email!==data.email)){
        cvBox.textContent='CV unavailable. Check your JobPilot account.';return;
      }
      Object.assign(data,response.profile);
      if(data.formPreferences?.remoteOnly===true)data.remoteOnly=true;
      const doc=response.documentResult;
      if(!doc?.copy || !doc.pdf?.startsWith('JVBER')){
        cvBox.textContent=doc?.error||'CV unavailable. Refresh JobPilot and reopen JP.';return;
      }
      documentResult=doc;
      const summary=document.createElement('summary');
      summary.textContent='Tailored CV · '+doc.copy.source;
      const view=document.createElement('details');
      view.append(summary);
      const prose=document.createElement('div');
      prose.style.cssText='max-height:210px;overflow:auto;white-space:pre-wrap';
      prose.textContent=doc.copy.rows.map(row=>row[1]).join('\n\n');
      view.append(prose);
      const download=document.createElement('a');
      download.download=doc.copy.filename;
      download.href='data:application/pdf;base64,'+doc.pdf;
      download.textContent='Download PDF';
      const choice=document.createElement('label');
      const attach=document.createElement('input');
      attach.type='checkbox';attach.checked=true;attach.id='attachCv';
      choice.append(attach,' Attach this CV when filling');
      choice.style.display='block';
      cvBox.replaceChildren(view,download,choice);
    };
    await buildCv(reportTo,draft);
    for(const key of ['portfolio','portfolio2']){
      if(!data[key])continue;
      try{
        const url=new URL(/^https?:\/\//i.test(data[key])?data[key]:'https://'+data[key]);
        data[key]=url.hostname.includes('.')&&!url.username&&!url.password?url.href:'';
      }catch{data[key]='';}
    }
    data.bothPortfolios=[data.portfolio,data.portfolio2].filter(Boolean).join('\n');
    if(extraFields && data.bothPortfolios){
      const links=el('details');
      const heading=document.createElement('summary');
      heading.textContent='Portfolio links in use';
      links.append(heading);
      for(const [i,v] of [data.portfolio,data.portfolio2].entries())if(v){
        const line=document.createElement('div');line.textContent=(i+1)+' · '+v;links.append(line);
      }
    }
    const letterFor=(dest,source)=>{
      const savedLetter=source.letter?.trim();
      if(savedLetter){
        const saved=source.posting||dest?.posting;
        const changed=page?.description?.trim().length>=60 && exact(page.description)!==exact(saved?.description);
        return {text:savedLetter,origin:changed?'Saved letter · page differs from saved posting':'Saved JobPilot letter',changed};
      }
      const savedJob=source.posting||dest?.posting;
      const posting=postingFor(dest,source);
      const facts=documentResult?.copy.rows.filter(([kind])=>kind==='bullet').map(([,value])=>value);
      const text=posting?composeLetter(facts?.length?{...data,examples:facts}:data,posting):'';
      return {text,origin:text?(posting===savedJob?'Draft from JobPilot description':'Draft from this page'):'No suitable description or profile evidence found'};
    };
    const memoryKey='answers:'+JSON.stringify([data.email||'',url.origin,reportTo?.role||clean.href]);
    const memory=local?(await timed(local.get(memoryKey),300))?.[memoryKey]||[]:[];
    const saved=new Map([...uploaded,...memory,...(draft.answers||[])].map(([q,a])=>[exact(q),a]));
    const aliases=new Map([...(cache.labels||[]),['linkedin','linkedin'],['linkedin profile url','linkedin'],['portfolio','portfolio'],['website','portfolio'],['location','location'],['tell us about yourself','summary'],['professional summary','summary'],['skills','skills'],['degree','degree'],['university','institution'],['headline','headline']]);
    // Personal builds may seed an owner-scoped preference record. Public builds have none.
    const bundledPreferences=null;
    const seed=bundledPreferences||cache.applicationPreferences;
    const owner=!!data.email && (seed?.owner===data.email||!!data.formPreferences||data.remoteOnly===true);
    const prefs={remoteOnly:data.remoteOnly,...(data.email&&seed?.owner===data.email?seed:{}),...data.formPreferences};
    function applyPreferences(){
      if(owner && !data.confirmedEmployer && prefs.previousEmployer)data.previousEmployer=prefs.previousEmployer;
      if(owner && prefs.portfolio && prefs.portfolio2){
        data.portfolio||=prefs.portfolio;data.portfolio2||=prefs.portfolio2;
      }
      if(owner && prefs.firstName && prefs.lastName && !data.verifiedName && exact(data.name)===exact(prefs.firstName+' '+prefs.lastName)){
        data.firstName=prefs.firstName;data.lastName=prefs.lastName;
      }
      for(const country of ['IT','DE','FR','GB','ES','CA']){
        for(const field of ['authorisation','sponsorship']){
          const value=data.countryAnswers?.[country]?.[field];
          if(['Yes','No'].includes(value))data[field+country]=value;
        }
      }
    }
    applyPreferences();
    if(local && seed?.owner && seed.owner===data.email){
      if(bundledPreferences)await local.set({applicationPreferences:seed});
      if(desks.length && (!data.formPreferences?.source||!data.confirmedEmployer||!data.verifiedName))await send(desks[0],'jp.preferences',{owner:data.email,prefs:seed});
    }
    function generalDraft(q,posting){
      if(/metadata.only listing|linkedin job alert match|alert email carries no job description/i.test(posting?.description||'')||q.options.length||q.semantic||!q.token.includes('"textarea"')||!posting?.description)return '';
      const prompt=q.title.toLowerCase();
      if(/\b(?:salary|pay|years|citizen|visa|sponsor|work auth|status|health|disability|gender|age|religion|criminal|reference|agree|certify|location|relocat\w*|availability|example|past|previous|when did|tell us about a time|have you|experience|achieved|accomplish\w*|metrics|salary|confidential)\b/.test(prompt))return '';
      const body=posting.description.toLowerCase();
      const topic=[
        [/onboarding|new hires?/,'helping new team members handle their first tasks independently','a task new hires often need help with'],
        [/accessibility|accessible/,'making learning materials accessible','a task where learners encounter an accessibility barrier'],
        [/instructional design|learning|curriculum|course|training/,'turning complex information into practical learning activities','a decision learners need to make on the job'],
        [/user research|user experience|product design|usability/,'making a product easier to use','a task people struggle to complete']
      ].find(([re])=>re.test(body));
      if(/^(?:how (?:would|do) you|what (?:is|would be) your approach)/.test(prompt)){
        if(/conflict|incident|dispute|breach|emergency|incident|challenge you faced/.test(prompt))return '';
        if(/accessib|inclusive design/.test(prompt))return 'I would check keyboard navigation, reading order, contrast and captions in the first prototype. I would then test a representative task with people who use assistive technology and repeat the test after fixing barriers.';
        if(/prioriti[sz]|competing deadlines/.test(prompt))return 'I would rank the work by its impact on users, deadlines and dependencies. I would confirm the tradeoffs with the team, deliver the smallest useful change first and revisit priorities as evidence comes in.';
        if(/collaborat|stakeholder|subject matter expert|feedback|remote team/.test(prompt))return 'I would agree on the outcome with the team, share an early draft and ask reviewers to flag anything inaccurate or unclear. I would record what changed and check the revised version with the people who will use it.';
        if(/measur|evaluat|effectiveness|assess impact/.test(prompt))return 'I would define what people should be able to do, observe how they perform the task today and compare that with a similar task after the change. I would use recurring errors to decide what to revise.';
        if(topic&&/(?:design|develop|creat|approach).*(?:training|course|workshop|lesson|prototype|onboarding|curriculum|learning|user research)|first 90 days|first three months/.test(prompt))return 'I would start with '+topic[2]+'. I would observe the task, build a small prototype and test it with a few people before expanding it. Their questions and mistakes would guide my revisions.';
      }
      if(topic && /^(?:why (?:do you want|would you like|are you interested|are you applying)|what (?:interests|attracts|excites|motivates) you)/.test(prompt)){
        const fact=(data.examples||[]).find(t=>typeof t==='string'&&t.length<200&&/^(designed|developed|created|taught|built|produced|coordinated|delivered|applied) /i.test(t)&&/learn|design|training|teaching|onboarding|courses|usability/i.test(t));
        return 'What interests me about this role is the opportunity to work on '+topic[1]+'. '+(fact?'I '+fact[0].toLowerCase()+fact.slice(1).replace(/[. ]+$/,'')+'. ':'')+'I would start by finding out where people get stuck and testing whether a small change helps them complete the task independently.';
      }
      return '';
    }
    function standingChoice(title,options){
      if(!owner||!options.length)return '';
      let match;
      if(prefs.declineDemographics && /\b(gender|transgender|sexual orientation|ethnicity|veteran status|disability status)\b/.test(title)){
        match=/^i (don['’]t|do not) wish to answer$/i;
      }else if(prefs.remoteOnly && /^are you (?:open|willing) to relocat(?:e|ing)\b/.test(title)){
        match=/^no(?:, i am not willing to relocate)?$/i;
      }else if(prefs.source && title===exact(prefs.source.question)){
        return options.find(v=>exact(v)===exact(prefs.source.answer))||'';
      }
      const found=match?options.filter(v=>match.test(v)):[];
      return found.length===1?found[0]:'';
    }
    const sensitive=q=>/sponsor|workUS|manualWork|authorisation/.test(q.semantic||'')||/visa|sponsor|work authori|authorized|authorised|gender|orientation|disability|veteran|ethnicity|race|salary|religion|citizenship|conviction|medical|transgender/i.test(q.title);
    const approvals=new Map();
    function requireReview(q,text){
      const label=document.createElement('label'),check=document.createElement('input');
      check.type='checkbox';label.append(check,' '+text);label.style.display='block';
      details.append(label);approvals.set(q,check);
    }
    const questionInputs=[];
    const inputs=new Map();
    const details=el('div');
    const style='display:block;width:100%;padding:7px;box-sizing:border-box;margin:3px 0 8px;border:1px solid #91aaa4;border-radius:6px';
    for(const key of keys){
      const wrap=document.createElement('label');
      wrap.textContent=label[key]+(key==='username'?' · defaults to email':'');
      const input=document.createElement('input');
      input.value=data[key==='username'?'email':key] || '';
      input.autocomplete='off';
      input.placeholder=key==='username'?'Use profile email':'Enter once or upload a profile';
      input.style.cssText=style;
      wrap.append(input);details.append(wrap);inputs.set(key,input);
    }
    for(const q of questions){
      const title=exact(q.title),simple=title.replace(/[?:.]$/,'');
      const wrap=document.createElement('label');
      wrap.textContent=q.title;
      const input=document.createElement(q.options.length?'select':'textarea');
      const letter=q.semantic==='coverLetter'?letterFor(reportTo,draft):null;
      let value=letter?letter.text:q.semantic==='unusedLink'?'':standingChoice(title,q.options) || (q.semantic && data[q.semantic]) || (!sensitive(q)&&saved.get(title)) || (!sensitive(q)&&data[aliases.get(simple)]) || '';
      if(!value && !letter){
        value=generalDraft(q,postingFor(reportTo,draft));
        if(value){
          requireReview(q,'Use this suggested answer after review');
        }
      }
      if(letter){
        if(letter.changed)requireReview(q,'Use this letter despite the changed description');
        const note=document.createElement('small');
        note.style.cssText='display:block;color:#126254';
        note.textContent=letter.origin+' · Review before filling';
        wrap.append(note);
        input.setAttribute('aria-label','Cover letter draft');
      }
      if(q.options.length){
        input.add(new Option('Choose an answer',''));
        for(const opt of q.options)input.add(new Option(opt,opt));
        const choice=q.options.find(opt=>exact(opt)===exact(value));
        const alternatives=q.options.filter(opt=>{
          if(q.semantic==='timezone' && value.includes('/'))return exact(opt).split(/[^a-z]+/).includes(exact(value.split('/').pop()));
          if(q.semantic==='country' && /^(italy|italia)$/i.test(value))return /^(italy|italia|it)$/i.test(opt);
          return false;
        });
        input.value=choice || (alternatives.length===1?alternatives[0]:'');
      }else{
        input.value=value;input.placeholder='Enter an answer or leave blank';input.rows=letter?8:value.length>80?4:2;
      }
      input.style.cssText=style;
      wrap.append(input);
      if(!q.options.length && !input.value && !q.semantic && /name|email|telephone|phone|website|portfolio|link/i.test(q.title)){
        const shortcuts=document.createElement('div');
        for(const k of ['name','firstName','lastName','email','phone','portfolio','portfolio2']){
          if(!data[k])continue;
          const link=document.createElement('button');
          link.type='button';link.textContent=label[k];
          link.style.cssText='font-size:11px;padding:3px 6px;margin:0 3px 6px 0';
          link.onclick=()=>{input.value=data[k];};
          shortcuts.append(link);
        }
        wrap.append(shortcuts);
      }
      details.append(wrap);questionInputs.push({q,input});
    }
    const declines=questionInputs.filter(({q})=>/\b(gender|transgender|sexual orientation|ethnicity|veteran status|disability status)\b/i.test(q.title))
      .map(({q,input})=>[input,q.options.find(v=>/^i (don['’]t|do not) wish to answer$/i.test(v))]).filter(([,v])=>v);
    if(declines.length){
      const decline=document.createElement('button');
      decline.type='button';
      decline.textContent='Choose “I don’t wish to answer” for unanswered demographics';
      decline.onclick=()=>{for(const [input,value] of declines)if(!input.value)input.value=value;};
      details.prepend(decline);
    }
    const remember=document.createElement('input');
    remember.type='checkbox';
    if(questionInputs.length){
      const choice=document.createElement('label');
      choice.append(remember,' Remember these answers for this application on this browser');
      details.append(choice);
    }
    const originalRole=reportTo?.role;
    const canFill=keys.length||questions.length||fileKey;
    const listing=preview.result.listing;
    info.textContent=canFill?(live?'JobPilot profile':cache.profile?'Saved JobPilot profile':data.email?'Imported profile':'Enter details here or use Upload')+' · '+url.hostname:
      listing?'This listing has no application form. Click Apply Now on the page, then open JP on the form.':'No empty supported fields on this page.';
    if(connection?.profile)info.textContent='Loaded from JobPilot database · '+url.hostname;
    const missing=required.filter(key=>!data[key]);
    if(missing.length){
      const reason=connection?.status==='signed-out'?'Sign in to JobPilot in this browser to access your profile.':
        connection?.status==='missing' || connection?.profile?'Your database profile is missing '+missing.map(k=>label[k]).join(', ')+'.':
        'Could not load '+missing.map(k=>label[k]).join(', ')+'. Check JobPilot sign-in and connectivity.';
      info.textContent=reason;
      action('Connect JobPilot',()=>open(home+'?extension-profile=1'));
      action('Retry profile',()=>location.reload());
    }
    const render=({fields,required})=>{
      let i=0;
      for(const field of fields){
        if(field.state==='available')continue;
        const line=document.createElement('div');
        const title=['question','coverLetter'].includes(field.key)?questions[i++]?.title:label[field.key];
        line.textContent=(title||'Question')+' · '+(field.key==='question' && field.state==='missing'?'Needs answer':state[field.state]);
        details.append(line);
      }
      if(required)details.append(document.createTextNode(required+' required controls need review.'));
    };
    render(preview.result);
    const result=el('p');
    if(initialJob?.id && data.email && draft.posting && (!draft.posting.description?.trim()||/metadata.only listing|linkedin job alert match|alert email carries no job description/i.test(draft.posting.description)) && page?.description?.trim().length>=180){
      const summary=el('textarea');
      summary.value=page.description.trim().slice(0,10000);
      summary.setAttribute('aria-label','Review description before saving to JobPilot');
      action('Save reviewed description to JobPilot',async()=>{
        if(reportTo!==initialJob)return;
        const answer=await send(initialJob,'jp.description',{owner:data.email,url:clean.href,description:summary.value});
        result.textContent=answer?.captured?'Description saved in JobPilot. Check sync status in the workspace.':'No change confirmed. Check the original listing, description and application status.';
      });
    }
    if(local && data.email){
      const entries=Object.entries(await local.get(null));
      const failures=entries.filter(([key,v])=>key.startsWith('failed:out:')&&v?.owner===data.email);
      if(failures.length){
        const warning=el('strong',failures.length+' queued update(s) stopped because the Pipeline stage changed. Check Pipeline.');
        const dismiss=action('Dismiss sync warning',async()=>{await local.remove(failures.map(([key])=>key));warning.remove();dismiss.remove();});
      }
    }
    if(['edtech.com','edtechjobs.io'].includes(url.hostname.replace(/^www\./,'')) && clean.pathname.length>1 &&
        !/^\/(?:jobs?|careers?|search|jobs\/instructional-design(?:-jobs)?)\/?$/i.test(clean.pathname)){
      el('strong','Save an individual EdTech listing');
      const field=(label,max,value='')=>{
        const input=el('input');input.placeholder=label;input.setAttribute('aria-label',label);
        input.maxLength=max;input.value=value.slice(0,max);input.style.width='96%';return input;
      };
      const title=field('Job title',140,tab.title||'');
      const company=field('Employer name',100);
      const locationText=field('Job location',120);
      const summary=field('Your notes or summary',12000);
      action('Save to JobPilot',async()=>{
        const [current]=await chrome.tabs.query({currentWindow:true,active:true});
        if(current?.id!==tab.id||current.url!==tab.url)throw Error();
        if(!data.email||!profile?.email){result.textContent='Connect your JobPilot account first.';return;}
        if(!company.value.trim()||!title.value.trim()){result.textContent='Enter the title and employer first.';return;}
        const imported={title:title.value.trim(),company:company.value.trim(),location:locationText.value.trim(),description:summary.value.trim(),url:clean.href};
        const role='page-'+Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(clean.href)))).slice(0,12).map(v=>v.toString(16).padStart(2,'0')).join('');
        const dest={role,imported,id:desks[0]?.id};
        const ack=dest.id?await send(dest,'jp.save',{owner:data.email,imported}):null;
        if(ack?.locked){result.textContent='Previously deleted. Review in JobPilot.';return;}
        if(ack?.duplicate||ack?.existing){result.textContent='Already in JobPilot. Existing stage preserved.';return;}
        if(!ack?.synced)await queue(dest,'jp.save');
        result.textContent=ack?.received?'Pipeline · Saved. '+(ack.synced?'Database synced.':'Database sync pending.'):'Save queued for JobPilot.';
      });
    }
    const fill=async(mode='all')=>{
      if(building)return;
      const check=(await scan(null,preview.documentId)).result;
      if(check.restrictedLocation && (!gate.checked||!geo.contains(gate)||check.eligibility!==geo.dataset.reason)){
        locationCheck(check);geo.dataset.reason=check.eligibility;geo.scrollIntoView();
        result.textContent='Filling paused. Review the location restriction above.';return;
      }
      const tokens=scanResult=>JSON.stringify((scanResult.questions||[]).map(q=>q.token));
      if(check.embeddedUrl!==preview.result.embeddedUrl||tokens(check)!==tokens(preview.result)){
        result.textContent='Questions changed. Reopen JobPilot to review the current fields.';return;
      }
      const dest=reportTo;
      const current=await chrome.tabs.query({currentWindow:true,active:true});
      if(current[0]?.id!==tab.id || current[0]?.url!==tab.url)throw Error();
      const identity=Object.fromEntries(keys.map(k=>[k,inputs.get(k).value.trim()]));
      identity.embeddedUrl=preview.result.embeddedUrl||"";
      if(keys.includes('username')&&!identity.username)identity.username=data.email||'';
      const approved=q=>!approvals.has(q)||approvals.get(q).checked;
      identity.questions=questionInputs.map(({q,input})=>({token:q.token,answer:approved(q)?input.value.trim():''}));
      if(mode!=='all'){
        for(const k of keys)delete identity[k];
        identity.questions=identity.questions.filter((q,i)=>mode==='letter' && questionInputs[i].q.semantic==='coverLetter');
      }
      if(mode!=='letter' && documentResult && (mode==='cv'||document.getElementById('attachCv')?.checked)){
        const fresh=(await scan(null,preview.documentId)).result;
        if(fresh.fileKey!==fileKey || JSON.stringify(fresh.posting)!==JSON.stringify(page)){
          result.textContent='The listing or upload field changed. Reopen JobPilot.';return;
        }
        identity.cv={key:fileKey,pdf:documentResult.pdf,filename:documentResult.copy.filename};
      }
      if(canFill && !identity.cv && !keys.some(k=>identity[k]) && !identity.questions.some(q=>q.answer)){
        result.textContent='No values available. Nothing was filled or reported.';
        return;
      }
      if(local && remember.checked && originalRole===dest?.role){
        const entries=questionInputs.filter(({q})=>approved(q)&&!sensitive(q)&&q.semantic!=='coverLetter').map(({q,input})=>[q.title,input.value.trim()]).filter(([,v])=>v);
        await local.set({[memoryKey]:[...new Map([...memory,...entries])]});
      }
      if(!profile && local){
        const contacts=Object.fromEntries(keys.filter(k=>k!=='username' && identity[k]).map(k=>[k,identity[k]]));
        if(Object.keys(contacts).length)await local.set({imported:{...cache.imported,...contacts}});
      }
      if(letterKey && mode!=='cv'){
        const text=questionInputs.find(x=>x.q.semantic==='coverLetter'&&approved(x.q))?.input.value.trim();
        if(text){
          building=true;
          result.textContent='Preparing the cover letter PDF…';
          const renderLetter=()=>timed(chrome.runtime.sendMessage({type:'jp.connect',posting:{letter:text}}),14000);
          let response=await renderLetter();
          if(!response?.documentResult?.pdf && !['signed-out','missing'].includes(response?.status) && (!response?.profile || response.profile.email===data.email)){
            result.textContent='Retrying cover letter PDF…';
            response=await renderLetter();
          }
          building=false;
          const pdf=response?.documentResult?.pdf;
          if(!pdf?.startsWith('JVBER')||!data.email||response.profile?.email!==data.email){
            result.textContent='Letter PDF unavailable. Check your JobPilot connection. Nothing was attached.';return;
          }
          const [active]=await chrome.tabs.query({currentWindow:true,active:true});
          const fresh=(await scan(null,preview.documentId)).result;
          if(active?.id!==tab.id||active.url!==tab.url||fresh.letterKey!==letterKey||JSON.stringify(fresh.posting)!==JSON.stringify(page)){
            result.textContent='The page changed. Reopen JobPilot.';return;
          }
          const filename=(data.name||'Applicant').replace(/[^\p{L}\d]+/gu,'_')+'_Cover_Letter.pdf';
          identity.letter={key:letterKey,pdf,filename};
          const save=el('a','Download cover letter PDF');
          save.download=filename;save.href='data:application/pdf;base64,'+pdf;
        }
      }
      const report=(await scan(identity,preview.documentId)).result;
      const copy=identity.cv&&report.fields.some(f=>f.key==='cv'&&f.state==='filled')?documentResult.copy:undefined;
      const letter=report.fields.some(f=>['coverLetter','coverLetterFile'].includes(f.key)&&f.state==='filled')?questionInputs.find(x=>x.q.semantic==='coverLetter')?.input.value:undefined;
      if(copy||letter)report.documents={copy,letter};
      if(data.email && identity.email===data.email && report.fields.some(f=>f.key==='email' && f.state==='filled')){
        report.profileEmailVerified=true;
      }
      details.replaceChildren();render(report);
      const review=report.fields.filter(x=>['missing','review','ambiguous'].includes(x.state)).length;
      if(review)el('strong',review+' supported fields still need review.');
      if(identity.cv||identity.letter)el('small','A selected file still needs employer acceptance. Check for upload errors before submitting.');
      button.remove();
      for(const b of extras)b.remove();
      if(!dest){pending=report;result.textContent='Checked '+url.hostname+'. No report sent. '+(more.hidden?'No linked job available.':'Select a job above to save this check.');return;}
      await saveReport(dest,report);
    };
    const button=action((fileKey||letterKey)?'Fill everything':canFill?'Fill in':'Send review report only',()=>fill());
    const extras=[];
    if(fileKey && documentResult)extras.push(action('Attach tailored CV only',()=>fill('cv')));
    if(standalone)extras.push(action('Download cover letter PDF',async()=>{
      const letter=questionInputs.find(x=>x.q.semantic==='coverLetter').input.value.trim();
      if(!letter){result.textContent='Enter a cover letter first.';return;}
      const response=await timed(chrome.runtime.sendMessage({type:'jp.connect',posting:{letter}}),14000);
      const pdf=response?.documentResult?.pdf;
      if(!pdf?.startsWith('JVBER')||!data.email||response.profile?.email!==data.email){
        result.textContent='Letter PDF unavailable. Check your JobPilot connection.';return;
      }
      const save=el('a','Save cover letter');
      save.download='Cover_Letter.pdf';save.href='data:application/pdf;base64,'+pdf;
      save.click();
      result.textContent='No dedicated letter upload found. The CV slot was left alone.';
    }));
    else if(questionInputs.some(x=>x.q.semantic==='coverLetter'))extras.push(action(letterKey?'Attach cover letter only':'Fill cover letter only',()=>fill('letter')));
    for(const b of extras){b.style.background='#edf4f1';b.style.color='#124d45';panel.insertBefore(b,details);}
    async function queue(dest,type,extra={}){
      if(!data.email || !local || (!profile?.email && !documentResult))return false;
      const eventId=extra.eventId||(type==='jp.save'?'save-'+dest.role:crypto.randomUUID());
      await local.set({['out:'+eventId]:{owner:data.email,message:{...extra,imported:dest.imported,type,role:dest.role,eventId}}});
      return true;
    }
    async function saveReport(dest,report){
      pending=null;
      more.remove();
      if(session)await session.set({[sessionKey]:{role:dest.role,origin:url.origin,at:Date.now(),imported:dest.imported,label:dest.label,owner:data.email}}).catch(()=>{});
      if(session && chrome.runtime?.sendMessage)chrome.runtime.sendMessage({type:'jp.watch',tabId:tab.id}).catch(()=>{});
      result.textContent='Saving field report…';
      if(!dest.id){
        result.textContent=await queue(dest,'jp.report',{...report,host:url.hostname})?'Report queued. It will sync when JobPilot reconnects.':'Report not saved.';
        return;
      }
      const payload={...(local&&data.email?{owner:data.email,eventId:crypto.randomUUID()}:{}),imported:dest.imported,...report,host:url.hostname};
      const ack=await send(dest,'jp.report',payload);
      if(!ack?.synced && payload.eventId && (!ack?.received||ack.receipt)){
        const queued=await queue(dest,'jp.report',payload);
        if(queued&&!ack?.received){result.textContent='Report queued. Awaiting JobPilot sync.';return;}
      }
      if(report.documents && ack?.documentsSaved===false)el('strong','Document history exceeded its limit. Save the PDF separately.');
      result.textContent=ack?.received?'Report received by JobPilot Apply. '+(ack.stored?(ack.synced?'Database synced. ':'Database sync pending. '):'Tab only. Refresh JobPilot to enable saving. ')+(report.profileEmailVerified?'Email matched your profile. ':'')+'Review the form before submitting.':'Review the form. JobPilot did not confirm delivery.';
    }
    const applied=action('Applied',async()=>{
      const dest=reportTo;
      if(!dest)return;
      const [current]=await chrome.tabs.query({currentWindow:true,active:true});
      if(current?.id!==tab.id || current.url!==tab.url)throw Error();
      if(inferred&&!confirmJob.checked){note.textContent='Confirm the vacancy above before recording Applied.';return;}
      const latest=session?(await session.get(sessionKey))[sessionKey]:null;
      const linked=latest?.role===dest.role && latest?.owner===data.email && latest.origin===url.origin && !latest.closed && Date.now()-latest.at<7200000;
      const at=linked&&preview.result.receipt&&latest.receiptAt||new Date().toISOString();
      async function finish(){
        if(linked)await session.set({[sessionKey]:{...latest,closed:true}});
        if(chrome.action){
          await chrome.action.setBadgeText({tabId:tab.id,text:''});
          await chrome.action.setTitle({tabId:tab.id,title:'JobPilot'});
        }
      }
      note.textContent='Recording Applied…';
      if(!dest.id){
        if(await queue(dest,'jp.applied',{at})){
          dest.queuedAt=at;
          await finish();
          await local.set({[pendingKey(dest.role)]:at});
          showApplied();
          result.textContent='Applied queued for Pipeline. It will sync when JobPilot reconnects.';
          applied.hidden=true;
        }else note.textContent='Could not queue Applied. No profile connected.';
        return;
      }
      const ack=await send(dest,'jp.applied',{owner:data.email,imported:dest.imported,at});
      if(!ack?.locked && !ack?.synced && (!ack?.received||ack.receipt) && await queue(dest,'jp.applied',{at})){
        await local.set({[pendingKey(dest.role)]:at});
        if(!ack?.received){dest.queuedAt=at;showApplied();result.textContent='Applied queued. Awaiting JobPilot sync.';return;}
      }
      if(ack?.received){
        dest.status='applied';
        dest.appliedAt=ack.appliedAt||at;
        dest.synced=ack.synced;
        await finish();
        result.textContent='Moved to Pipeline · Applied. '+(ack.synced?'Database synced.':'Database sync pending.');
        showApplied();
      }else note.textContent=ack?.locked?'Current pipeline status protected.':'No confirmation. Refresh JobPilot and check Pipeline.';
    });
    applied.style.background='#ffda28';
    applied.style.color='#132c32';
    panel.insertBefore(applied,more);
    function showApplied(){
      const receipt=preview.result.receipt?'Employer confirmation detected. ':'';
      const time=reportTo?.appliedAt||reportTo?.queuedAt;
      const stamp=time&&Number.isFinite(Date.parse(time))?' · '+new Date(time).toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short'}):'';
      const recorded=reportTo?.status==='applied';
      applied.hidden=!reportTo || recorded || !!reportTo.queuedAt;
      note.textContent=receipt+(!reportTo?(receipt?'No linked job. Check Pipeline.':''):recorded?
        'Already in Pipeline · Applied'+stamp+(reportTo.synced===false?' · Database sync pending':reportTo.synced?' · Database synced':''):
        reportTo.queuedAt?'Applied queued'+stamp+' · Awaiting JobPilot sync':
        receipt?'Click Applied to record this in Pipeline.':'Click Applied after submitting to update Pipeline.');
    }
    showApplied();
    if(reportTo&&!preview.result.receipt&&!reportTo.queuedAt&&reportTo.status!=='applied')el('small','Employer confirmation not detected. Only mark Applied after submitting.');
    if(!canFill && (!reportTo || listing))button.hidden=true;
    if(canFill)panel.insertBefore(button,details);
    el('small','Passwords and consent stay manual. Nothing is submitted.');
  }catch{info.textContent='Could not inspect this tab. Open the employer form directly and allow access on click.';}
})();

