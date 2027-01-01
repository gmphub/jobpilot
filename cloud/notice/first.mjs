// The exact receipt lines intentionally mirror the browser runner. Neither a
// successful click nor a manual Pipeline update establishes automatic delivery.
const receiptLine = /^(?:thank you for applying|thanks for applying|we(?:'ve| have) received your application|(?:your )?application (?:was |has been )?(?:successfully )?(?:submitted|received)(?: successfully)?|candidatura (?:inviata|ricevuta))[.!]?$/i;
const personio = /^we have received your application and will contact you shortly[.!]$/i;
const ashby = /^your application was successfully submitted\. we['’]ll contact you if there are next steps\.$/i;
const pipeline = new Set(['applied','interview','offer','rejected']);
const ms = x => Math.trunc(typeof x === 'string' ? Date.parse(x) : typeof x === 'number' ? x : NaN);
function authorize(policy, uid, started) {
  if (typeof uid !== 'string' || !uid || policy.uid !== uid ||
      !Number.isSafeInteger(ms(started)) || ms(started) <= 0 ||
      ms(policy.started) !== ms(started)) throw Error('Unexpected automation scope');
  // A pause does not invalidate a receipt for an already authorized attempt.
}
function fractional(value) {
  if (typeof value !== 'string') return value?.nanoseconds ?? 0;
  return Number((value.match(/\.(\d+)Z$/)?.[1] ?? '').padEnd(9,'0'));
}
function ordered(rows, uid, started) {
  return rows.filter(x => x.uid === uid && ms(x.started) === ms(started) && x.state === 'confirmed' &&
    x.answers && typeof x.answers === 'object' && !Array.isArray(x.answers) && !Object.keys(x.answers).length)
    .sort((a,b) => ms(a.updated) - ms(b.updated) ||
      fractional(a.updated) - fractional(b.updated) || a.key.localeCompare(b.key));
}
async function unpack(snapshot) {
  if (snapshot.version === 1 || snapshot.version === 2) return snapshot.state?.jobs;
  if (snapshot.version !== 3 || typeof snapshot.gzip !== 'string' || snapshot.gzip.length > 900 * 1024)
    throw Error('Unsupported workspace');
  const binary = atob(snapshot.gzip);
  const bytes = new Uint8Array(binary.length);
  for (let i=0; i<binary.length; i++) bytes[i]=binary.charCodeAt(i);
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')).getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let text = '', size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 32*1024*1024) throw Error('Oversize workspace');
      text += decoder.decode(value,{stream:true});
    }
    return JSON.parse(text + decoder.decode()).jobs;
  } finally { await reader.cancel().catch(()=>{}); }
}
export function verifyFirst({ policy, rows, jobs, uid, started }) {
  authorize(policy,uid,started);
  const row = ordered(rows,uid,started)[0];
  if (!row) return null;
  const invalid = {verified:false, inPipeline:false, receipt:null};
  const at = ms(row.updated);
  if (!Number.isSafeInteger(at) || !Number.isSafeInteger(row.discovered) ||
      !(row.discovered > ms(started) && at >= row.discovered) ||
      ![row.key,row.jobId,row.url,row.title,row.company,row.reason].every(x => typeof x === 'string' && x.trim()) ||
      !/^https:\/\//.test(row.url) ||
      !(receiptLine.test(row.reason) || personio.test(row.reason) || ashby.test(row.reason) || row.reason === 'Gmail confirmed dispatch of the application.') ||
      rows.filter(r=>r.uid === uid && ms(r.started) === ms(started) && (r.key===row.key || r.url===row.url)).length !== 1)
    return invalid;
  const pending = {verified:false, inPipeline:false, receipt:row.reason};
  if (!Array.isArray(jobs)) return pending;
  const cards = jobs.filter(j => j.applicationUrl === row.url && j.company === row.company && j.title === row.title);
  if (cards.length !== 1) return pending;
  const card = cards[0];
  if (typeof card.id !== 'string' || !card.id || (card.id !== row.jobId && (jobs.some(j=>j.id===row.jobId) || card.url !== row.url)) ||
      !pipeline.has(card.status) ||
      !(ms(card.applicationUpdatedAt) === at ||
        (Array.isArray(card.timeline) && card.timeline.some(t=>t.id?.endsWith('-applied') && ms(t.date)===at)))) return pending;
  return {verified:true, inPipeline:true, receipt:row.reason, company:row.company, title:row.title,
    recordId:card.id, at:new Date(at).toISOString()};
}

const fields = ['state','key','jobId','uid','company','title','url','reason','started','updated','discovered'];
function decode(value) {
  if ('mapValue' in value) return unpackFields(value.mapValue.fields ?? {});
  if ('arrayValue' in value) return (value.arrayValue.values ?? []).map(decode);
  if ('integerValue' in value) return Number(value.integerValue);
  return value.stringValue ?? value.timestampValue ?? value.booleanValue ?? value.doubleValue ?? null;
}
function unpackFields(data) {
  return Object.fromEntries(Object.entries(data).map(([field,value])=>[field,decode(value)]));
}

// Use the Firebase user ID token under the existing Firestore rules. No Admin
// key and no writes to the workspace, policy or application queue.
export async function readFirstRest({projectId,idToken,ownerUid,uid,started,request=fetch}) {
  try {
    if (![projectId,ownerUid,uid].every(x=>typeof x==='string' && /^[a-zA-Z0-9_-]{1,128}$/.test(x)) ||
        typeof idToken!=='string' || !idToken || /\s/.test(idToken)) throw Error('Invalid scope');
    const base='https://firestore.googleapis.com/v1/projects/'+projectId+
      '/databases/(default)/documents/users/'+ownerUid;
    const policyPath='/agent/policy';
    async function read(suffix,body) {
      const response=await request(base+suffix,{
        method:body?'POST':'GET', redirect:'error', signal:AbortSignal.timeout(12000),
        headers:{Authorization:'Bearer '+idToken,...(body?{'Content-Type':'application/json'}:{})},
        ...(body?{body:JSON.stringify(body)}:{})
      });
      if(!response.ok)throw Error('Read failed');
      return response.json();
    }
    async function document(path,mask) {
      const params=new URLSearchParams();
      for(const field of mask)params.append('mask.fieldPaths',field);
      return unpackFields((await read(path+'?'+params)).fields);
    }
    async function queue(fieldPath,stringValue) {
      // Filter assisted applications on the server. Answer values never leave
      // Firestore. The URL recheck must still see duplicates in every state.
      const match={fieldFilter:{field:{fieldPath},op:'EQUAL',value:{stringValue}}};
      const unattended=fieldPath==='state';
      const where=unattended?{compositeFilter:{op:'AND',filters:[match,
        {fieldFilter:{field:{fieldPath:'answers'},op:'EQUAL',value:{mapValue:{fields:{}}}}}
      ]}}:match;
      const result=await read(policyPath+':runQuery',{structuredQuery:{
        select:{fields:fields.map(fieldPath=>({fieldPath}))},
        from:[{collectionId:'queue'}],
        where
      }});
      return result.filter(entry=>entry.document).map(({document})=>{
        const row=unpackFields(document.fields);
        if (!row.key || document.name.split('/').pop()!==row.key || row[fieldPath]!==stringValue)
          throw Error('Inconsistent queue record');
        if (!document.updateTime) throw Error('Missing document version');
        return {...row, revision:document.updateTime, answers:unattended?{}:undefined};
      });
    }
    const policy=await document(policyPath,['enabled','uid','started']);
    authorize(policy,uid,started);
    // Idle polls query confirmed rows only. Read a workspace only when a
    // confirmation exists for this specific authorization and account.
    const first=ordered(await queue('state','confirmed'),uid,started)[0];
    if(!first)return null;
    const rows=await queue('url',first.url);
    const same=rows.find(row=>row.key===first.key);
    if(!same || same.revision!==first.revision || same.updated!==first.updated ||
       same.uid!==uid || same.started!==first.started || same.state!=='confirmed')throw Error('State changed');
    // Only the unchanged document passed the empty-answers query.
    same.answers=first.answers;
    const jobs=await unpack(await document('/workspace/main',['version','state.jobs','gzip']));
    authorize(await document(policyPath,['uid','started']),uid,started);
    return verifyFirst({policy,rows,jobs,uid,started});
  } catch {
    // Transport errors and JSON fragments may contain private data.
    throw Error('Unable to verify the authorized receipt against the server workspace');
  }
}

// A receipt lookup is independent of permission to process the queue.
// The caller still verifies the active grant and every vacancy reservation.
// Preserve the one-time ledger across transient read or delivery failures.
export async function checkFirst({auth,ledger,enabled,topic,read=readFirstRest,request=fetch}) {
  try {
    if (ledger.status()==='accepted') return {state:'accepted',reconcile:false};
    const first=await read(auth);
    const reconcile=!!first?.receipt && !first.inPipeline;
    const state=first?.verified && enabled ? await deliverFirst({first,topic,ledger,request}) : 'waiting';
    return {state,reconcile};
  } catch {
    return {state:'error',reconcile:false};
  }
}

// One named SQLite-backed Durable Object per applicant. The marker contains
// only the delivery state and an opaque attempt or acknowledgement identifier.
export function storageLedger(storage) {
  const {sql}=storage;
  sql.exec("CREATE TABLE IF NOT EXISTS jobpilot_first_notice (id INTEGER PRIMARY KEY CHECK(id=1), state TEXT NOT NULL CHECK(state IN ('pending','accepted','retry')), marker TEXT NOT NULL)");
  const status=()=>Array.from(sql.exec('SELECT state FROM jobpilot_first_notice WHERE id=1'))[0]?.state ?? 'open';
  const save=(value,marker)=>sql.exec('INSERT OR REPLACE INTO jobpilot_first_notice (id,state,marker) VALUES (1,?,?)',value,marker);
  return {
    status,
    async claim(attempt) {
      const won=storage.transactionSync(()=>{
        if(!['open','retry'].includes(status()))return false;
        save('pending',attempt);
        return true;
      });
      if(won)await storage.sync();
      return won;
    },
    async release(attempt) {
      sql.exec("UPDATE jobpilot_first_notice SET state='retry' WHERE id=1 AND state='pending' AND marker=?",attempt);
      await storage.sync();
    },
    async accept(id) {
      storage.transactionSync(()=>{if(status()!=='accepted')save('accepted',id);});
      await storage.sync();
    }
  };
}

const root='https://ntfy.sh/';
const clean=v=>String(v||'').replace(/[\p{Cc}\p{Cf}]/gu,' ').replace(/\s+/gu,' ').trim().slice(0,320);
export function notice(first) {
  if(first?.verified!==true || first.inPipeline!==true || !first.receipt)return null;
  const id=first.recordId;
  if(typeof id!=='string' || !id || id.length>1200 || id==='.' || id==='..' ||
    /[\p{Cc}\p{Cf}]|@|(?:auth|session|signature|secret|token|key|password|credential|code)(?:=|%3D)/iu.test(id))
    throw Error('Unsafe record id');
  const company=clean(first.company),title=clean(first.title);
  if(!company||!title)throw Error('Incomplete receipt');
  const click='https://gmphub.github.io/jobpilot/jobs/'+encodeURIComponent(id).replace(/[!'()*]/g,s=>'%'+s.charCodeAt(0).toString(16).toUpperCase());
  const message=company+'\n'+title+'\n'+click;
  if(new TextEncoder().encode(message).length>3900)throw Error('Oversize notification');
  return {title:'JobPilot | First automated application confirmed',message,click};
}
async function sequenceId(click) {
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(click));
  return 'jp-first-'+Array.from(new Uint8Array(digest,0,12),b=>b.toString(16).padStart(2,'0')).join('');
}
function matches(item,topic,post) {
  return item?.event==='message' && item.topic===topic && item.title===post.title &&
    item.message===post.message && item.click===post.click && typeof item.id==='string' && !!item.id;
}
async function cached(topic,post,request) {
  const response=await request(root+topic+'/json?poll=1&since=all',{redirect:'error',signal:AbortSignal.timeout(10000)});
  if(!response.ok)throw Error('Notification cache unavailable');
  return (await response.text()).split('\n').filter(Boolean).map(s=>JSON.parse(s)).find(entry=>matches(entry,topic,post));
}
const definiteConnectionFailures=new Set(['EAI_AGAIN','ENOTFOUND','ECONNREFUSED','ENETUNREACH','EHOSTUNREACH','UND_ERR_CONNECT_TIMEOUT']);

// A successful response or an exact cached receipt closes the one-time ledger.
// Ambiguous failures keep the claim and are reconciled on the next poll, never reposted.
export async function deliverFirst({first,topic,ledger,request=fetch}) {
  const post=notice(first);
  if(!post)return 'waiting';
  if(typeof topic!=='string'||!/^[-A-Za-z0-9_]{1,64}$/.test(topic))throw Error('Invalid notification destination');
  try {
    const status=await ledger.status();
    if(status==='accepted')return 'accepted';
    if(!['pending','open','retry'].includes(status))throw Error('Invalid ledger');
    let prior;
    try { prior=await cached(topic,post,request); }
    catch { return status==='pending'?'unconfirmed':'retry'; }
    if(prior){await ledger.accept(prior.id);return 'accepted';}
    if(status==='pending')return 'unconfirmed';
    const attempt=crypto.randomUUID();
    const sequence=await sequenceId(post.click);
    if(!await ledger.claim(attempt))return await ledger.status()==='accepted'?'accepted':'unconfirmed';
    let response;
    try {
      response=await request(root+topic,{method:'POST',redirect:'error',signal:AbortSignal.timeout(12000),
        headers:{'Content-Type':'text/plain; charset=utf-8',Title:post.title,Click:post.click,
          'X-Sequence-ID':sequence},body:post.message});
    } catch(e) {
      if(definiteConnectionFailures.has(e?.cause?.code)){await ledger.release(attempt);return 'retry';}
      return 'unconfirmed';
    }
    if(response.status===429){await ledger.release(attempt);return 'retry';}
    if(!response.ok)return 'unconfirmed';
    const entry=await response.json().catch(()=>null);
    if(!matches(entry,topic,post))return 'unconfirmed';
    await ledger.accept(entry.id);
    return 'accepted';
  } catch {
    // Drop transport and storage messages, which can include private paths or URLs.
    throw Error('Notification ledger or transport unavailable');
  }
}
