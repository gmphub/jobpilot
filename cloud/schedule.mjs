const dayMs = 86400000;
export const slot = 90000;
export const ceiling = 540000;
// Set only by a deployment pinned to the independently verified Workers
// Free account. Never infer the plan just from the number of sessions.
export function free(info, verifiedMax) {
  return verifiedMax === '4' && info?.maxConcurrentSessions === 4 &&
    Number.isFinite(info.usedBrowserTimeSeconds) && info.usedBrowserTimeSeconds >= 0;
}
export function canLaunch(info, verifiedMax) {
  return free(info,verifiedMax) && Number.isSafeInteger(info.allowedBrowserAcquisitions) &&
    info.allowedBrowserAcquisitions > 0 && Array.isArray(info.activeSessions) && !info.activeSessions.length &&
    info.usedBrowserTimeSeconds * 1000 + slot <= ceiling;
}

// Persist the worst case before launch. A crash forfeits the entire slot.
// Leave room for closing the connection and the idle expiry of a lost browser.
export function budget(previous, now) {
  const day = Math.floor(now/dayMs);
  const spent = previous?.day === day ? previous.spent : 0;
  return {day,spent,available: Number.isSafeInteger(spent) && spent >= 0 &&
    spent + slot <= ceiling && (day+1)*dayMs - now > slot};
}
export function activity(records, started, now) {
  if (!Array.isArray(records) || !Number.isFinite(Date.parse(started))) throw Error('history');
  const list=[];
  for (const {first,job} of records) {
    const arrival=Date.parse(first);
    if (!Number.isFinite(arrival) || !job?.id || !job.url) throw Error('history');
    if (arrival > Date.parse(started) && arrival <= now) {
      list.push(JSON.stringify([job.id,job.url,job.applyUrl||'',job.active!==false,job.title,job.company]));
    }
  }
  return JSON.stringify(list.sort());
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
  for(const entry of rows){
    const row=entry.document?.fields;
    if(!row || row.uid?.stringValue!==uid || Date.parse(row.started?.timestampValue)!==Date.parse(started))continue;
    const updated=row.updated?.timestampValue;
    if(row.state.stringValue==='preparing')leases.push([entry.document.name,updated]);
    if(row.state.stringValue==='queued' || (row.state.stringValue==='preparing' &&
      (Date.parse(updated)+Number(row.leaseSeconds?.integerValue)*1000 < Date.now() ||
        row.generation?.stringValue!==policy.generation?.stringValue))) candidates.push([entry.document.name,updated]);
  }
  return {enabled:true,pending:candidates.length,preparing:leases.length,leases:await fingerprint(JSON.stringify(leases.sort())),signature:await fingerprint(JSON.stringify(candidates.sort()))};
}
