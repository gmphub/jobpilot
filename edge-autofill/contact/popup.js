Warning: truncated output (original token count: 13467)
Total output lines: 806

// Compose in the popup. Employer page text selects topics, never applicant facts.
function composeLetter(person,job){
  const clean=s=>String(s||'').replace(/\s+/g,' ').trim();
  const body=clean(job.description);
  const title=clean(job.title);
  if(body.length<60 || !person.name)return '';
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
        search.placeholder='Search role or compan…8467 tokens truncated…upload field changed. Reopen JobPilot.';return;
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
          const response=await timed(chrome.runtime.sendMessage({type:'jp.connect',posting:{letter:text}}),14000);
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
      const eventId=crypto.randomUUID();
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
      const ack=await send(dest,'jp.report',{...(data.email?{owner:data.email,eventId:crypto.randomUUID()}:{}),imported:dest.imported,...report,host:url.hostname});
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
      const linked=latest?.role===dest.role && latest?.owner===data.email && latest.origin===url.origin;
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

