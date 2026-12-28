// One country-wide newest-first scan for all role families. The desktop and
// web relays consume its published result and never make per-user searches.
const hour = 3600000;
const pageBudget = 6;
const iso = ms => new Date(ms).toISOString();
const text = (value, limit) => typeof value === 'string' ? value.trim().slice(0,limit) : '';
const strings = value => Array.isArray(value) ? value.filter(v=>typeof v==='string' && v.length<=120) : [];

export function himalayasSeconds(value) {
  if (value == null || value==='') return undefined;
  const raw = typeof value==='string' && !/^\d+$/.test(value) ? Date.parse(value) : Number(value);
  if (!Number.isFinite(raw) || raw<=0 || raw>8640000000000000) return undefined;
  return Math.floor(raw>=1e12 ? raw/1000 : raw);
}

export function himalayasRetry(header,now) {
  const value=header?.trim();
  const after=value && /^\d+$/.test(value) ? now+Number(value)*1000 : Date.parse(value);
  return iso(Number.isFinite(after) && after>now && after<8640000000000000 ? after : now+hour);
}

function safeUrl(value) {
  try {
    const url=new URL(value);
    return typeof value==='string' && value.length<=3000 && url.protocol==='https:' && !url.username && !url.password;
  } catch { return false; }
}

// Store only public fields used by the JobPilot app. Do not copy upstream
// objects wholesale, response headers, exception strings or user settings.
function collect(item,seenAt,now,relevant,strip) {
  const title=text(item?.title,300);
  if(!title || !relevant(title))return;
  const applicationLink=item.applicationLink || item.guid;
  if(!safeUrl(applicationLink))return;
  const guid=safeUrl(item.guid) ? item.guid : applicationLink;
  const description=strip(text(item.description,80000)) || strip(text(item.excerpt,4000));
  const pubDate=himalayasSeconds(item.pubDate);
  const expiryDate=himalayasSeconds(item.expiryDate);
  if(!description || (item.expiryDate!=null && !expiryDate) ||
     (expiryDate && expiryDate*1000<=now) || !Number.isFinite(Date.parse(seenAt)))return;
  if(item.locationRestrictions!=null && (!Array.isArray(item.locationRestrictions) ||
     strings(item.locationRestrictions).length!==item.locationRestrictions.length))return;
  return {
    guid,applicationLink,title,description:description.slice(0,8000),
    companyName:text(item.companyName,240) || 'Himalayas listing',
    locationRestrictions:strings(item.locationRestrictions),
    categories:strings(item.categories).slice(0,12),parentCategories:strings(item.parentCategories).slice(0,12),
    seniority:strings(item.seniority).slice(0,10),employmentType:text(item.employmentType,100),
    ...(Number.isFinite(item.minSalary) && Number.isFinite(item.maxSalary) ?
      {minSalary:item.minSalary,maxSalary:item.maxSalary,currency:text(item.currency,8)} : {}),
    pubDate,expiryDate,seenAt
  };
}

export async function scanHimalayas({previous,relevant,strip,request=fetch,
  clock=Date.now,wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))}) {
  const start=clock();
  const valid=previous?.version===1 && previous.source==='Himalayas' && Array.isArray(previous.jobs);
  const old=valid ? previous : {};
  const rows=new Map();
  let nextPage=Number.isSafeInteger(old.nextPage) && old.nextPage>=3 ? old.nextPage : 3;
  let cycleStartedAt=Number.isFinite(Date.parse(old.cycleStartedAt)) ? old.cycleStartedAt : iso(start);
  let fetchedAt=Number.isFinite(Date.parse(old.fetchedAt)) ? old.fetchedAt : null;
  let retryAt,reason,retryPage,requests=0,received=0;
  for(const item of old.jobs??[]){
    // Cached descriptions were already stripped. Don't repeatedly decode
    // entities or treat literal examples in a job description as markup.
    const job=collect(item,item.seenAt,start,relevant,v=>v);
    if(job)rows.set(job.guid,job);
  }
  function finish() {
    const now=clock();
    const jobs=[...rows.values()].filter(j=>!j.expiryDate || j.expiryDate*1000>now)
      .sort((a,b)=>(b.pubDate??0)-(a.pubDate??0) || a.guid.localeCompare(b.guid));
    return {version:1,source:'Himalayas',checkedAt:iso(now),fetchedAt,
      status:reason?'partial':'ok',reason,retryAt,retryPage,nextPage,cycleStartedAt,requests,received,jobs};
  }
  // Persist throttling across CI runs and one-click scans, including a 429
  // received after some pages succeeded.
  if(Date.parse(old.retryAt)>start){
    reason='rate-limit';
    retryAt=old.retryAt;
    // A skipped poll has zero requests. Preserve the decision to revisit
    // page one when the previous scan was throttled on its first call.
    retryPage=old.requests===1 ? 1 : old.retryPage;
    return finish();
  }

  // Revisit recent postings every time. Overlap the last older page to
  // tolerate movement in page-based results. A short page is not the end.
  // A persistent error in an older page must not prevent head updates.
  // Resume a throttled page once. If it is throttled again, prioritize page 1.
  const resume=old.reason==='rate-limit' && old.requests!==1 &&
    Number.isSafeInteger(old.retryPage) && old.retryPage>0 ? old.retryPage : 1;
  const pages=[...new Set([resume,1,2])];
  for(let page=Math.max(3,nextPage-1);pages.length<pageBudget;page++){
    if(!pages.includes(page))pages.push(page);
  }
  const touched=new Set();
  for(const page of pages){
    if(requests)await wait(4000);
    requests++;
    const url='https://himalayas.app/jobs/api/search?country=IT&sort=recent&page='+page;
    let data;
    try {
      const res=await request(url,{redirect:'error',signal:AbortSignal.timeout(15000),
        headers:{Accept:'application/json','User-Agent':'JobPilot/1.0 (https://github.com/gmphub/jobpilot)'}});
      if(!res.ok){
        reason=res.status===429 ? 'rate-limit' : 'unavailable';
        if(res.status===429)retryAt=himalayasRetry(res.headers.get('retry-after'),clock());
        await res.body?.cancel().catch(()=>{});
        retryPage=page;
        break;
      }
      data=await res.json();
    } catch { reason='unavailable';retryPage=page;break; }
    if(!Array.isArray(data?.jobs)){
      reason='invalid';retryPage=page;break;
    }
    const now=clock();
    if(page===1 && data.jobs.length)fetchedAt=iso(now);
    received+=data.jobs.length;
    if(!data.jobs.length){
      // A completely empty first page could be an upstream outage. A retry
      // of a later page may finish a cycle before we have checked the head.
      if(page===1){reason='invalid';retryPage=1;break;}
      if(pages[0]===page && page>1)continue;
      for(const [id,job] of rows){
        if(Date.parse(job.seenAt)<Date.parse(cycleStartedAt))rows.delete(id);
      }
      cycleStartedAt=iso(now);
      nextPage=3;
      break;
    }
    for(const item of data.jobs){
      const job=collect(item,iso(now),now,relevant,strip);
      if(job && !touched.has(job.guid)){
        rows.set(job.guid,job);
        touched.add(job.guid);
      }else if(!job && himalayasSeconds(item?.expiryDate)*1000<=now){
        rows.delete(item?.guid || item?.applicationLink);
      }
    }
    if(page===nextPage)nextPage++;
  }
  return finish();
}
