import { OWNER_UIDS, isOwner } from '../src/lib/access';
import type { AgentPolicy, AgentRow } from '../src/lib/agentQueue';
import type { AgentQuestion } from '../src/lib/agentTypes';
import { roleReservationKey } from '../src/lib/roleReservation';
import { decodeWorkspace, encodeWorkspace } from '../src/lib/workspaceCodec';
import type { AppState, Job } from '../src/types';

type Auth = {projectId:string; uid:string; ownerUid:string; idToken:string; started:string};
type Vacancy = Pick<AgentRow,'key'|'jobId'|'title'|'company'|'url'|'discovered'>;
type Outcome = {state:'confirmed'|'uncertain'|'blocked'|'review'|'excluded';reason:string;questions?:AgentQuestion[]};
type Snapshot = {state:AppState; policy:AgentPolicy; rows:AgentRow[]; version:string};
type Value = {stringValue?:string;integerValue?:string;booleanValue?:boolean;timestampValue?:string;
  doubleValue?:number;nullValue?:null;mapValue?:{fields?:Fields};arrayValue?:{values?:Value[]}};
type Fields = Record<string, Value>;
// Firestore may abort a transaction while two authorized clients compete.
// This is a hard stop, never permission to send or retry a reserved message.
export class ReservationConflict extends Error {
  constructor() { super('Application reservation changed concurrently. Check the existing attempt before retrying.'); }
}
type Document = {name:string; updateTime:string; fields:Fields};
type Batch = {transaction?:string;found?:Document;missing?:string};
type Write = {update: {name:string; fields:Fields}; updateMask?:{fieldPaths:string[]};
  currentDocument:{exists:false}|{updateTime:string}; updateTransforms?:{fieldPath:string;setToServerValue:'REQUEST_TIME'}[]};

function requireValue(condition: unknown): asserts condition {
  if (!condition) throw Error('Invalid or stale application state.');
}
function fromFields(fields:Fields) {
  return Object.fromEntries(Object.entries(fields).map(([field,v])=>[field,decode(v)]));
}
function decode(v:Value):unknown {
  if (v.mapValue) return fromFields(v.mapValue.fields ?? {});
  if (v.arrayValue) return (v.arrayValue.values ?? []).map(decode);
  if (v.integerValue !== undefined) {
    const n=Number(v.integerValue);
    requireValue(Number.isSafeInteger(n));
    return n;
  }
  if ('nullValue' in v) return null;
  const value=v.stringValue ?? v.timestampValue ?? v.booleanValue ?? v.doubleValue;
  requireValue(value !== undefined);
  return value;
}
function toFields(data:object):Fields {
  return Object.fromEntries(Object.entries(data).filter(([,v])=>v !== undefined).map(([k,v])=>[k,encode(v)]));
}
function encode(value:unknown):Value {
  if (value === null) return {nullValue:null};
  if (typeof value === 'string') return {stringValue:value};
  if (typeof value === 'boolean') return {booleanValue:value};
  if (typeof value === 'number' && Number.isFinite(value))
    return Number.isSafeInteger(value) ? {integerValue:String(value)} : {doubleValue:value};
  if (Array.isArray(value)) return {arrayValue:{values:value.map(encode)}};
  requireValue(value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype);
  return {mapValue:{fields:toFields(value)}};
}
function stamp(name:string):NonNullable<Write['updateTransforms']> {
  return [{fieldPath:name,setToServerValue:'REQUEST_TIME'}];
}
function patch(doc:Document, data:object):Write {
  return {update:{name:doc.name,fields:toFields(data)},updateMask:{fieldPaths:Object.keys(data)},
    currentDocument:{updateTime:doc.updateTime},updateTransforms:stamp('updated')};
}
function rowOf(doc:Document):AgentRow {
  const {updated,started,leaseSeconds,questionIds,...row}=fromFields(doc.fields);
  requireValue(typeof updated==='string' && typeof started==='string' && typeof leaseSeconds==='number' &&
    typeof row.key==='string' && doc.name.endsWith('/queue/'+row.key) &&
    Number.isFinite(Date.parse(started)) && Number.isFinite(Date.parse(updated)));
  return {...row,started:Date.parse(started),updated:Date.parse(updated),
    leaseUntil:row.state==='preparing' ? Date.parse(updated)+leaseSeconds*1000 : 0} as AgentRow;
}

// REST writes use the authorized user's ID token, never privileged credentials.
// Server timestamps and Firestore rules arbitrate leases with the desktop SDK.
export function createMailStore(auth:Auth, request:typeof fetch=fetch) {
  const {ownerUid,uid,projectId,idToken,started}=auth;
  requireValue(ownerUid===OWNER_UIDS[0] && isOwner(uid) && /^[-a-zA-Z0-9_]+$/.test(projectId) &&
    Number.isFinite(Date.parse(started)) && idToken && !/\s/.test(idToken));
  const root='projects/'+projectId+'/databases/(default)/documents';
  const base=root+'/users/'+ownerUid;
  const workspace=base+'/workspace/main', control=base+'/agent/policy';
  const rowName=(key:string)=>{
    requireValue(/^[A-Za-z0-9_-]{1,256}$/.test(key) && !key.startsWith('mailrole_'));
    return control+'/queue/'+key;
  };
  let version='';
  const envelopes=new WeakMap<Snapshot, {version:string;compressed?:AppState}>();
  const activations=new WeakMap<AgentPolicy,string>();
  const revisions=new WeakMap<AgentPolicy,Map<string,string>>();

  async function api(path:string,body?:object,conflict=false) {
    const res=await request('https://firestore.googleapis.com/v1/'+path,{
      method:body?'POST':'GET',redirect:'error',signal:AbortSignal.timeout(12000),
      headers:{authorization:'Bearer '+idToken,'content-type':'application/json'},
      ...(body?{body:JSON.stringify(body)}:{})
    });
    if (conflict && (res.status===409 || res.status===412)) {
      await res.body?.cancel();
      return null;
    }
    if (!res.ok) {
      await res.body?.cancel();
      if (res.status===409 && (path.endsWith(':commit') || path.endsWith(':batchGet')))
        throw new ReservationConflict();
      throw Error('Application storage request failed ('+res.status+').');
    }
    return res.json();
  }
  async function batch(paths:string[],lock=false,fieldPaths?:string[]) {
    const result=await api(root+':batchGet',{documents:paths,
      ...(fieldPaths?{mask:{fieldPaths}}:{}),
      ...(lock?{newTransaction:{readWrite:{}}}:{})}) as Batch[];
    const get=(name:string)=>result.find(x=>x.found?.name===name)?.found;
    const transaction=result.find(x=>x.transaction)?.transaction;
    requireValue(!lock || transaction);
    return {get,transaction};
  }
  async function commit(writes:Write[],transaction?:string,conflict=false) {
    const result=await api(root+':commit',{writes,transaction},conflict) as {writeResults?:{updateTime:string}[]}|null;
    if (conflict && result===null) return null;
    requireValue(result?.writeResults?.length===writes.length && result.writeResults[0]?.updateTime);
    return result.writeResults[0].updateTime;
  }
  function policyOf(doc?:Document):AgentPolicy {
    const data=doc?.fields;
    const exact=data?.started?.timestampValue;
    const generation=data?.generation?.stringValue, filterKey=data?.filterKey?.stringValue;
    requireValue(data && exact && Date.parse(exact)===Date.parse(started) && data.uid?.stringValue===uid &&
      typeof data.enabled?.booleanValue==='boolean' && generation && filterKey);
    const policy={uid,enabled:data.enabled.booleanValue,started:Date.parse(exact),generation,filterKey};
    activations.set(policy,exact);
    return policy;
  }
  function active(doc:Document|undefined,policy:AgentPolicy) {
    const live=policyOf(doc);
    requireValue(policy.enabled && live.enabled && live.generation===policy.generation &&
      live.filterKey===policy.filterKey && live.uid===policy.uid && live.started===policy.started &&
      activations.get(live)===activations.get(policy));
  }
  async function snapshot():Promise<Snapshot> {
    const {get}=await batch([control,workspace]);
    const policy=policyOf(get(control)), doc=get(workspace);
    requireValue(doc?.updateTime);
    const envelope=fromFields(doc.fields);
    const format=Number(envelope.version);
    requireValue([1,2,3].includes(format));
    const {state}=await decodeWorkspace(envelope) as {state:AppState};
    requireValue(state?.settings && state.profile && Array.isArray(state.jobs) && Array.isArray(state.cvs));
    const rows:AgentRow[]=[];
    const observed=new Map<string,string>();
    let cursor='';
    do {
      const part=await api(control+'/queue?pageSize=300'+(cursor?'&pageToken='+encodeURIComponent(cursor):'')) as
        {documents?:Document[];nextPageToken?:string};
      for (const row of part.documents ?? []) {
        rows.push(rowOf(row));
        observed.set(row.name,row.updateTime);
      }
      cursor=part.nextPageToken ?? '';
    } while (cursor);
    rows.sort((a,b)=>a.discovered-b.discovered);
    version=doc.updateTime;
    const result={state,policy,rows,version};
    revisions.set(policy,observed);
    envelopes.set(result,{version,compressed:format===3 ? structuredClone({...state,jobs:[]}) : undefined});
    return result;
  }

  async function saveJobs(snap:Snapshot,jobs:Job[],links:{from:string;to:string}[]=[]) {
    const info=envelopes.get(snap);
    requireValue(info && snap.version===info.version && Array.isArray(jobs));
    const fields:Fields=toFields({updatedAt:new Date().toISOString()});
    const fieldPaths=['updatedAt'];
    if (info.compressed) {
      // Retain compressed envelopes, even if a small replacement could fit inline.
      const state={...info.compressed,jobs};
      const packed=await encodeWorkspace(state);
      let gzip=packed.gzip;
      if (!gzip) {
        const stream=new Blob([JSON.stringify(state)]).stream().pipeThrough(new CompressionStream('gzip'));
        const bytes=new Uint8Array(await new Response(stream).arrayBuffer());
        let binary='';
        for(let i=0;i<bytes.length;i+=8192) binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
        gzip=btoa(binary);
      }
      requireValue(gzip.length<=900*1024);
      fields.gzip={stringValue:gzip};
      fieldPaths.push('gzip');
    } else {
      fields.state={mapValue:{fields:{jobs:encode(jobs)}}};
      fieldPaths.push('state.jobs');
    }
    let transaction:string|undefined;
    if (links.length) {
      // A manual retry, pause or competing send while we were reading an
      // external catalogue invalidates the whole reconciliation.
      const watch = links.flatMap(({from,to}) =>
        [rowName(from),rowName(to),control+'/legacy/'+from,control+'/legacy/'+to]);
      const lock = await batch([control,...new Set(watch)],true);
      try {
        active(lock.get(control),snap.policy);
        transaction=lock.transaction;
        for (const {from,to} of links) {
          const old=lock.get(rowName(from));
          requireValue(old && old.updateTime===revisions.get(snap.policy)?.get(rowName(from)) &&
            !lock.get(rowName(to)) && !lock.get(control+'/legacy/'+from) && !lock.get(control+'/legacy/'+to));
        }
      } catch (error) {
        await api(root+':rollback',{transaction:lock.transaction}).catch(()=>{});
        throw error;
      }
    }
    await commit([{update:{name:workspace,fields},updateMask:{fieldPaths},
      currentDocument:{updateTime:info.version}}],transaction);
    version='';
  }

  async function enqueue(v:Vacancy,policy:AgentPolicy) {
    const name=rowName(v.key);
    const exact=activations.get(policy);
    requireValue(exact && policy.enabled && Number.isSafeInteger(v.discovered) &&
      v.discovered>policy.started && v.discovered<=Date.now());
    const {get}=await batch([control,name,control+'/legacy/'+v.key]);
    active(get(control),policy);
    if (get(name) || get(control+'/legacy/'+v.key)) return false;
    const fields=toFields({key:v.key,jobId:v.jobId,title:v.title,company:v.company,url:v.url,discovered:v.discovered,
      uid,generation:policy.generation,state:'queued',reason:'',questions:[],questionIds:[],answers:{},token:'',leaseSeconds:0});
    fields.started={timestampValue:exact};
    const created=await commit([{update:{name,fields},currentDocument:{exists:false},
      updateTransforms:stamp('updated')}],undefined,true);
    if (!created) return false;
    revisions.get(policy)?.set(name,created);
    return true;
  }

  async function claim(key:string,policy:AgentPolicy) {
    const name=rowName(key);
    const {get}=await batch([control,name]);
    active(get(control),policy);
    const doc=get(name);
    // The applicant could have supplied new answers since the worker scanned.
    // A competing preparation also invalidates the previously observed row.
    if (!doc || revisions.get(policy)?.get(name)!==doc.updateTime) return null;
    const row=rowOf(doc);
    if (row.uid!==uid || doc.fields.started.timestampValue!==activations.get(policy) ||
        (row.state!=='queued' && !(row.state==='preparing' &&
          (row.leaseUntil<=Date.now() || row.generation!==policy.generation)))) return null;
    const token=crypto.randomUUID();
    const won=await commit([patch(doc,{state:'preparing',token,generation:policy.generation,leaseSeconds:120})],undefined,true);
    return won ? token : null;
  }

  function preparing(doc:Document|undefined,token:string,policy:AgentPolicy) {
    requireValue(doc && token && doc.fields.started.timestampValue===activations.get(policy));
    const row=rowOf(doc);
    requireValue(row.uid===uid && row.state==='preparing' && row.token===token &&
      row.generation===policy.generation && row.leaseUntil>Date.now());
    return row;
  }

  async function guard(key:string,token:string,policy:AgentPolicy,expected=version) {
    const name=rowName(key);
    // Check the workspace version before taking the permanent role lock.
    // The full transaction still verifies it again at reservation.
    const {get}=await batch([control,name,workspace],false,[
      'enabled','generation','started','uid','filterKey','key','token','state','updated','leaseSeconds'
    ]);
    requireValue(expected && get(workspace)?.updateTime===expected);
    active(get(control),policy);
    const doc=get(name);
    preparing(doc,token,policy);
    // Explicitly preserve the active state on a lease heartbeat. Avoid an
    // empty REST mask, which otherwise relies on timestamp-only semantics.
    await commit([patch(doc!,{state:'preparing'})]);
  }

  async function reserve(key:string,token:string,policy:AgentPolicy,expected=version) {
    const name=rowName(key);
    requireValue(expected);
    // Read-lock the workspace and policy and compare the precise updateTime
    // of the version the caller validated. No message is sent in a transaction.
    const {get,transaction}=await batch([control,name,workspace],true);
    let committing=false;
    try {
      active(get(control),policy);
      const doc=get(name);
      const row=preparing(doc,token,policy);
      requireValue(get(workspace)?.updateTime===expected);
      const role=await roleReservationKey(row);
      const marker:Write={update:{name:control+'/legacy/'+role,fields:toFields({uid,selectionId:'email:'+key})},
        currentDocument:{exists:false},updateTransforms:stamp('reserved')};
      committing=true;
      await commit([patch(doc!,{state:'reserved'}),marker],transaction);
    } finally {
      if (!committing) await api(root+':rollback',{transaction}).catch(()=>{});
    }
    // A lost response or revocation at this point must leave the attempt locked.
    const checked=await batch([control,workspace],false,['enabled','generation','started','uid','filterKey']);
    active(checked.get(control),policy);
    requireValue(checked.get(workspace)?.updateTime===expected);
  }

  async function finish(key:string,token:string,outcome:Outcome) {
    const name=rowName(key);
    const doc=await api(name) as Document;
    const row=rowOf(doc);
    requireValue(row.uid===uid && row.token===token && token && typeof outcome.reason==='string' && outcome.reason.trim());
    const {state,reason}=outcome;
    if (state==='confirmed' || state==='uncertain') {
      requireValue(row.state==='reserved' || (row.state==='uncertain' && state==='confirmed'));
      await commit([patch(doc,{state,reason})]);
      return;
    }
    requireValue(row.state==='preparing' && row.leaseUntil>Date.now() && ['review','blocked','excluded'].includes(state));
    const questions=state==='review' ? outcome.questions ?? [] : [];
    const questionIds=questions.map(q=>q.id);
    requireValue((state==='review')===(questions.length>0) && questions.length<=50 &&
      new Set(questionIds).size===questions.length && questions.every(q=>q.id && q.id.length<=512 &&
        !Object.hasOwn(Object.prototype,q.id) && !/^__.*__$/.test(q.id) && q.label.trim() && Array.isArray(q.options)));
    await commit([patch(doc,{state,reason,questions,questionIds})]);
  }
  return {snapshot,saveJobs,enqueue,claim,guard,reserve,finish};
}
