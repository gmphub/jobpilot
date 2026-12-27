import { detectRemoteScope, scoreJob } from '../lib/scoring';
import { useEffect } from 'react';
import { useStore } from '../store/useStore';
import { labels, states } from '../components/ExtensionReport';

function matches(raw: string | undefined, current: URL) {
  if (!raw) return false;
  try {
    const target = new URL(raw);
    if (target.origin !== current.origin || current.protocol !== 'https:') return false;
    const path = target.pathname.replace(/\/$/,'');
    const req = (url: URL) => url.pathname.match(/^(.*?\/job\/.+_REQ_[0-9]+)(?:\/apply(?:\/.*)?)?\/?$/i)?.[1];
    if (target.hostname.endsWith('.myworkdayjobs.com') && req(target)) return req(target) === req(current);
    const ids = (url: URL) => [...url.searchParams].filter(([key])=>/^(id|job|jobid|job_id|jobcode|gh_jid|jobseqno|requisitionid|postingid|vacancyid|jk)$/i.test(key))
      .map(([k,v])=>[k.toLowerCase(),v]).sort();
    const keys = ids(target);
    if (JSON.stringify(keys)!==JSON.stringify(ids(current))) return false;
    if (!keys.length && (!path || /^\/(?:jobs?|careers?|apply|login|application|register)$/i.test(path))) return false;
    return current.pathname.replace(/\/$/,'')===path || (!!path && current.pathname.startsWith(path+'/apply') && /^\/apply(?:\/|$)/.test(current.pathname.slice(path.length)));
  } catch { return false; }
}

export function useExtensionJobs(enabled: boolean) {
  useEffect(()=>{
    if (!enabled) return;
    const handle = (event: Event) => {
      if (!(event instanceof CustomEvent) || !window.__jobPilotWorkspaceHydrated) return;
      try {
        const m = JSON.parse(event.detail);
        const store = useStore.getState();
        const respond = (data: object) => window.dispatchEvent(new CustomEvent('jobpilot:extension-answer',{detail:JSON.stringify(data)}));
        if(m.owner && m.owner!==store.profile.email)return;
        const roles = store.jobs.filter(j=>j.opportunityChannel!=='freelance');
        const posting=(job:typeof roles[number])=>({title:job.title,company:job.company,description:(job.description||'').slice(0,12000)});
        const cvFor=(j:typeof roles[number])=>j.selectedCvId||store.applicationDrafts?.[j.applicationDraftId??'application:'+j.id]?.cvAssetId;
        const appliedAt=(j:typeof roles[number])=>j.timeline?.filter(t=>t.id.endsWith('-applied')||/^Application sent/.test(t.label)).map(t=>t.date).sort().at(-1) || j.applicationUpdatedAt;
        if(m.type==='jp.preferences'){
          const p=store.profile;
          if(!p.email || m.owner!==p.email || !m.prefs || typeof m.prefs!=='object')return;
          const v=m.prefs;
          const patch:Partial<typeof p>={};
          if(!p.previousEmployer && typeof v.previousEmployer==='string' && v.previousEmployer.trim())patch.previousEmployer=v.previousEmployer.trim().slice(0,120);
          if(!p.verifiedName && typeof v.firstName==='string' && typeof v.lastName==='string' && (v.firstName+' '+v.lastName).trim().toLowerCase()===p.name.trim().toLowerCase()){
            patch.firstName=v.firstName;patch.lastName=v.lastName;patch.verifiedName=true;
          }
          if(typeof v.portfolio==='string' && typeof v.portfolio2==='string' &&
             [v.portfolio,v.portfolio2].every(raw=>/^https:\/\/[^\s]+$/.test(raw)&&raw.length<300) &&
             (!p.portfolio||p.portfolio.split('·').every(link=>/^(https?:\/\/)?(www\.)?(professorparticular\.info|fluencia\.it)(\/.*)?$/i.test(link.trim()))) &&
             p.portfolio!==v.portfolio+' · '+v.portfolio2)patch.portfolio=v.portfolio+' · '+v.portfolio2;
          {
            const source=typeof v.source?.question==='string' && typeof v.source?.answer==='string'?{question:v.source.question.slice(0,200),answer:v.source.answer.slice(0,120)}:undefined;
            const merged={remoteOnly:v.remoteOnly===true,declineDemographics:v.declineDemographics===true,...(source?{source}:{}),...p.formPreferences};
            if(!p.formPreferences || Object.keys(merged).length!==Object.keys(p.formPreferences).length)patch.formPreferences=merged;
          }
          if(Object.keys(patch).length)store.updateProfile(patch);
          respond({migrated:true});return;
        }
        if(m.type==='jp.index'){
          respond({jobs:roles.map((j,i)=>({posting:i<500?{...posting(j),description:(j.description||'').slice(0,2400)}:undefined,role:j.id,label:j.company+' · '+j.title,status:j.status,selectedCvId:cvFor(j),appliedAt:appliedAt(j),urls:[j.url,j.applyUrl,j.applicationUrl].filter(Boolean)}))});
          return;
        }
        if (m.type==='jp.lookup') {
          const url = new URL(m.url);
          const query = String(m.query || '').trim().toLowerCase();
          const found = roles.filter(j=>m.previous ? j.id===m.previous : query ? query.length>=2 && (j.company+' '+j.title).toLowerCase().includes(query)
            : [j.url,j.applyUrl,j.applicationUrl].some(link=>matches(link,url)));
          respond({jobs:found.slice(0,5).map(j=>({role:j.id,label:j.company+' · '+j.title,status:j.status,selectedCvId:cvFor(j),appliedAt:appliedAt(j)}))});
          return;
        }
        let job = roles.find(j=>j.id===m.role);
        if(m.type==='jp.save'){
          if(!m.owner || !/^page-[a-f0-9]{24}$/.test(m.role) || !m.imported)return;
          const {url,title,company,location,description}=m.imported;
          const link=new URL(url);
          const host=link.hostname.replace(/^www\./,'');
          if(!['edtech.com','edtechjobs.io'].includes(host)||link.protocol!=='https:'||link.username||link.password||link.port||
             !/^\/(?:jobs?\/)?[^/]+/i.test(link.pathname)||/^\/(?:jobs?|careers?|search)\/?$/i.test(link.pathname)||
             ![title,company,location,description].every(t=>typeof t==='string')||!title.trim()||!company.trim()||
             title.length>140||company.length>100||location.length>120||description.length>12000)return;
          const receipt='save-'+m.role;
          if(job?.timeline?.some(t=>t.id===receipt)){respond({received:true,receipt,existing:true,status:job.status});return;}
          if(job||store.jobs.some(j=>[j.url,j.applicationUrl,j.applyUrl].some(raw=>matches(raw,link)))){respond({duplicate:true});return;}
          if(store.deletedJobIds?.includes(m.role)){respond({locked:true});return;}
          const now=new Date().toISOString();
          const remote=detectRemoteScope(description,location);
          const saved:typeof roles[number]={id:m.role,source:host==='edtech.com'?'EdTech.com':'EdTechJobs.io',
            externalId:m.role,url,title,company,location,tags:[],description,remoteScope:remote.scope,remoteEvidence:remote.evidence,
            fetchedAt:now,manualImportAt:now,status:'saved',notes:'',research:'',timeline:[{id:receipt,date:now,label:'Saved from the browser'}],contacts:[]};
          useStore.setState({jobs:[saved,...store.jobs]});
          respond({received:true,receipt});return;
        }
        if(!job && m.imported && /^page-[a-f0-9]{24}$/.test(m.role) && ['jp.report','jp.applied'].includes(m.type)){
          const {url,title,company}=m.imported;
          const link=new URL(url);
          if(link.protocol!=='https:'||link.username||link.password||!title||typeof title!=='string'||title.length>140||
             typeof company!=='string'||company.length>100||store.deletedJobIds?.includes(m.role)||
             (m.type==='jp.report'&&m.host!==link.hostname))return;
          const now=new Date().toISOString();
          job={id:m.role,source:'JobPilot extension',externalId:m.role,url,title,company,location:'',tags:[],
            description:'',remoteScope:'unknown',remoteEvidence:'',fetchedAt:now,manualImportAt:now,
            status:'new',notes:'',research:'',timeline:[],contacts:[]};
          useStore.setState({jobs:[job,...store.jobs]});
        }
        if (!job) return;
        if(m.type==='jp.description'){
          if(!m.owner || typeof m.description!=='string' || m.description.trim().length<180 || m.description.length>10000 ||
             /metadata.only listing|linkedin job alert match|alert email carries no job description/i.test(m.description) ||
             !['new','saved','tailoring'].includes(job.status) || job.applicationDraftId ||
             (job.description?.trim()&&!/metadata.only listing|linkedin job alert match|alert email carries no job description/i.test(job.description)) ||
             ![job.url,job.applyUrl].some(link=>matches(link,new URL(m.url))))return;
          const description=m.description.trim();
          const remote=detectRemoteScope(description,job.location);
          const now=new Date().toISOString();
          const changes={description,capturedDescriptionAt:now,remoteScope:remote.scope,remoteEvidence:remote.evidence};
          store.updateJob(job.id,{...changes,score:scoreJob({...job,...changes},store.profile,store.profile),
            timeline:[...(job.timeline||[]),{id:'posting-'+now,date:now,label:'Saved full description from listing'}]});
          respond({captured:true});return;
        }
        if (m.type==='jp.answers') {
          const draft=store.applicationDrafts[job.applicationDraftId ?? 'application:'+job.id];
          const answers = [
            ...(draft?.answers || []).filter(a=>!a.sensitive && (a.approved || (!a.requiresApproval && a.source==='user-entered'))).map(a=>[a.label,a.value]),
            ...(draft?.formAnswers || []).map(a=>[a.question,a.answer])
          ];
          respond({answers,selectedCvId:job.selectedCvId||draft?.cvAssetId,posting:posting(job),letter:draft?.coverLetter || job.coverLetter || ''});
          return;
        }
        if (m.type==='jp.applied') {
          if (!['new','saved','tailoring','applied'].includes(job.status)) { respond({locked:true}); return; }
          const at=typeof m.at==='string' && Date.parse(m.at)<=Date.now() && Date.parse(m.at)>0 ? new Date(m.at).toISOString() : undefined;
          if (job.status!=='applied') store.markJobApplied(job.id,{at,applicationUrl:job.applicationUrl || job.applyUrl || job.url});
          const marked=useStore.getState().jobs.find(j=>j.id===job.id && j.status==='applied');
          respond({received:!!marked,appliedAt:marked&&appliedAt(marked),receipt:marked?.timeline?.filter(t=>t.id.endsWith('-applied')||/^Application sent/.test(t.label)).at(-1)?.id});
        } else if (m.type==='jp.report') {
          if (!/^[a-z0-9.-]{1,253}$/i.test(m.host) || !Number.isSafeInteger(m.required) || m.required<0 ||
              !Array.isArray(m.fields) || m.fields.length>500) return;
          const categories=['address','portfolio','language','location','work','employer','identity','other'];
          const results = m.fields.map(({key,state,category}:{key:keyof typeof labels;state:keyof typeof states;category?:string})=>{
            if (typeof key!=='string' || typeof state!=='string' || !Object.hasOwn(labels,key) || !Object.hasOwn(states,state)) throw Error();
            return labels[key]+(key==='question' && category && categories.includes(category)?' ('+category+')':'')+' · '+states[state];
          });
          const id='fill-'+(typeof m.eventId==='string' && /^[a-f0-9-]{36}$/.test(m.eventId)?m.eventId:crypto.randomUUID());
          if(job.timeline?.some(item=>item.id===id)){ respond({received:true,receipt:id}); return; }
          const copy=m.documents?.copy;
          const letter=typeof m.documents?.letter==='string'?m.documents.letter.slice(0,10000):'';
          const valid=copy && typeof copy.filename==='string' && /^[\p{L}\d_-]+\.pdf$/u.test(copy.filename) &&
            Array.isArray(copy.rows) && copy.rows.length>0 && copy.rows.length<=100 &&
            copy.rows.every((row:unknown)=>Array.isArray(row)&&row.length===2&&typeof row[0]==='string'&&typeof row[1]==='string'&&row[1].length<=2400);
          const detail=(valid||letter)?JSON.stringify({copy:valid?copy:undefined,letter}):'';
          const entry = {id,...(detail && detail.length<30000?{detail}:{}),date:new Date().toISOString(),
            label:'Form check · '+m.host+' · '+(results.join(', ') || 'No contact fields')+' · Other required controls: '+m.required};
          store.updateJob(job.id,{timeline:[...(job.timeline || []),entry]});
          window.dispatchEvent(new CustomEvent('jobpilot:field-report',{detail:event.detail,cancelable:true}));
          respond({received:true,receipt:id,documentsSaved:!!detail&&detail.length<30000});
        }
      } catch { /* Ignore incomplete extension messages. */ }
    };
    window.addEventListener('jobpilot:extension-job',handle);
    window.dispatchEvent(new Event('jobpilot:extension-ready'));
    return ()=>window.removeEventListener('jobpilot:extension-job',handle);
  },[enabled]);
}
