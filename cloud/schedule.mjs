const dayMs = 86400000;
export const slot = 90000;
export const ceiling = 540000;
// Set only by a deployment pinned to the independently verified Workers
// Free account. Never infer the plan just from the number of sessions.
export function free(info, verifiedMax) {
  return verifiedMax === '4' && info?.maxConcurrentSessions === 4 &&
    Number.isFinite(info.usedBrowserTimeSeconds) && info.usedBrowserTimeSeconds >= 0;
}
export function withinAllowance(info) {
  return info.usedBrowserTimeSeconds * 1000 + slot <= ceiling;
}
export function canLaunch(info, verifiedMax) {
  return free(info,verifiedMax) && Number.isSafeInteger(info.allowedBrowserAcquisitions) &&
    info.allowedBrowserAcquisitions > 0 && Array.isArray(info.activeSessions) && !info.activeSessions.length &&
    withinAllowance(info);
}

// Persist the worst case before launch. A crash forfeits the entire slot.
// Leave room for closing the connection and the idle expiry of a lost browser.
export function budget(previous, now) {
  const day = Math.floor(now/dayMs);
  const spent = previous?.day === day ? previous.spent : 0;
  return {day,spent,available: Number.isSafeInteger(spent) && spent >= 0 &&
    spent + slot <= ceiling && (day+1)*dayMs - now > slot};
}
const midnight = now => (Math.floor(now/dayMs)+1)*dayMs;
export function nextAlarm(now, busy) {
  return Math.min(now+(busy ? 10000 : 300000),midnight(now)+1000);
}
export function needsBrowser(previous, history, queue, now) {
  return previous?.history!==history || (queue.pending>0 &&
    (!queue.signature || previous?.held!==queue.signature) &&
    (previous?.deferred!==queue.signature || previous.day!==Math.floor(now/dayMs)));
}

// Only a full safe slot can be launched. A transient acquisition throttle
// or a browser already in use is not evidence that the daily budget is gone.
export function handoff(now, previous, info, verifiedMax, queue) {
  const local=budget(previous,now);
  const applicationEnabled=queue.enabled===true;
  const valid=free(info,verifiedMax) && Number.isSafeInteger(local.spent) && local.spent>=0;
  let reason='cloud';
  if(!applicationEnabled)reason='paused';
  else if(!valid)reason='unverified';
  else if(local.spent+slot>ceiling || !withinAllowance(info))reason='daily-limit';
  else if(!local.available && queue.pending>0)reason='midnight';
  else if(queue.expired>0)reason='deferred';
  const all=reason==='daily-limit' || reason==='midnight';
  return {at:new Date(now).toISOString(),until:new Date(Math.min(now+100000,midnight(now))).toISOString(),
    applicationEnabled,macRequired:all || reason==='deferred',reason,mode:all?'all':'standby'};
}

// A stale file after sleep, version skew or an ambiguous reply must never
// grant permission to take new work. The queue checks the expiry again.
export function desktopRoute(route, now=Date.now()) {
  const at=Date.parse(route?.at), until=Date.parse(route?.until);
  if(!Number.isSafeInteger(now) || !Number.isSafeInteger(at) || !Number.isSafeInteger(until) ||
      at>now || now>=until || until>at+100000 || until>midnight(at) ||
      route.at!==new Date(at).toISOString() || route.until!==new Date(until).toISOString() ||
      typeof route.applicationEnabled!=='boolean') return null;
  const all=['daily-limit','midnight'].includes(route.reason);
  if(!all && !['deferred','cloud','paused','unverified'].includes(route.reason))return null;
  if(route.macRequired!==(all || route.reason==='deferred') || route.mode!==(all?'all':'standby') ||
      route.applicationEnabled!==(route.reason!=='paused'))return null;
  return {mode:route.mode,reason:route.reason,validUntil:until};
}
// The workspace may be compressed. Only the private filter edit timestamp
// is needed here, never the serialized document or the application answers.
export async function searchRevision({projectId,uid,idToken}, request=fetch, metadata) {
  const url='https://firestore.googleapis.com/v1/projects/'+projectId+
    '/databases/(default)/documents/users/'+uid+'/workspace/main?mask.fieldPaths=jobSearchUpdatedAt';
  const response=await request(url,{redirect:'error',signal:AbortSignal.timeout(12000),
    headers:{authorization:'Bearer '+idToken}});
  if (!response.ok) throw Error('workspace');
  const doc=await response.json();
  if(metadata)metadata.version=doc.updateTime;
  const field=doc.fields?.jobSearchUpdatedAt;
  if (!field) return '';
  const value=field.stringValue;
  if (typeof value!=='string' || !Number.isFinite(Date.parse(value))) throw Error('clock');
  return value;
}

// Only suppress an exact, stable set of held rows observed on both sides
// of a completed browser pass. Concurrent arrivals must trigger another pass.
export function heldSignature(before,after,result) {
  if (!result.complete || !(result.held>0) || !after?.enabled || after.pending!==result.held ||
      before.signature!==after.signature || before.pending!==after.pending) return undefined;
  return after.signature;
}

export function activity(records, started, now, revision='') {
  if (!Array.isArray(records) || !Number.isFinite(Date.parse(started))) throw Error('history');
  const list=[];
  for (const {first,job} of records) {
    const arrival=Date.parse(first);
    if (!Number.isFinite(arrival) || !job?.id || !job.url) throw Error('history');
    if (arrival > Date.parse(started) && arrival <= now) {
      const identity=[job.id,job.url,job.applyUrl||'',job.active!==false,job.title,job.company];
      if (revision) identity.push(job.employmentType,job.location,job.remoteScope,job.remoteEvidence,job.description);
      // A repeated email may add or withdraw only the Easy Apply badge.
      if (job.source==='LinkedIn alert' && Array.isArray(job.tags) && job.tags.includes('LinkedIn Easy Apply'))
        identity.push('LinkedIn Easy Apply');
      list.push(JSON.stringify(identity));
    }
  }
  return JSON.stringify(revision ? [revision,list.sort()] : list.sort());
}
export async function fingerprint(text) {
  const raw=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text));
  return Array.from(new Uint8Array(raw), b=>b.toString(16).padStart(2,'0')).join('');
}
export async function refresh(config, request=fetch) {
  const result=await request('https://securetoken.googleapis.com/v1/token?key='+encodeURIComponent(config.apiKey),{
    method:'POST', redirect:'error', signal:AbortSignal.timeout(12000),
    body:new URLSearchParams({grant_type:'refresh_token',refresh_token:config.refreshToken})
  });
  if (!result.ok) throw Error('authentication');
  const token=await result.json();
  if (token.user_id!==config.uid || !token.id_token || !token.refresh_token) throw Error('identity');
  return {idToken:token.id_token,refreshToken:token.refresh_token};
}
export async function checkQueue({projectId,uid,idToken,started}, request=fetch) {
  const base='https://firestore.googleapis.com/v1/projects/'+projectId+
    '/databases/(default)/documents/users/'+uid+'/agent/policy';
  async function get(path,body) {
    const result=await request(base+path,{
      method:body?'POST':'GET',redirect:'error',signal:AbortSignal.timeout(12000),
      headers:{authorization:'Bearer '+idToken,'content-type':'application/json'},
      ...(body?{body:JSON.stringify(body)}:{})
    });
    if (!result.ok) throw Error('read');
    return result.json();
  }
  const policy=(await get('')).fields;
  if(policy.uid.stringValue!==uid || !Number.isFinite(Date.parse(started)) ||
      Date.parse(policy.started.timestampValue)!==Date.parse(started)) throw Error('grant');
  if(policy.enabled.booleanValue!==true)return {enabled:false};
  const rows=await get(':runQuery',{structuredQuery:{
    from:[{collectionId:'queue'}],
    select:{fields:['uid','started','state','updated','leaseSeconds','generation'].map(fieldPath=>({fieldPath}))},
    where:{fieldFilter:{field:{fieldPath:'state'},op:'IN',value:{arrayValue:{
      values:['queued','preparing'].map(stringValue=>({stringValue}))
    }}}}
  }});
  const candidates=[],leases=[];
  let expired=0;
  for(const entry of rows){
    const row=entry.document?.fields;
    if(!row || row.uid?.stringValue!==uid || Date.parse(row.started?.timestampValue)!==Date.parse(started))continue;
    const updated=row.updated?.timestampValue;
    if(row.state.stringValue==='preparing'){
      leases.push([entry.document.name,updated]);
      if(Date.parse(updated)+Number(row.leaseSeconds?.integerValue)*1000 <= Date.now())expired++;
      else if(row.generation?.stringValue===policy.generation?.stringValue)continue;
    }else if(row.state.stringValue!=='queued')continue;
    candidates.push([entry.document.name,updated]);
  }
  return {enabled:true,expired,pending:candidates.length,preparing:leases.length,leases:await fingerprint(JSON.stringify(leases.sort())),signature:await fingerprint(JSON.stringify(candidates.sort()))};
}
