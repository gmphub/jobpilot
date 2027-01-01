import type { createMailStore } from './mailStore.mts';
import { validateFacts } from '../runner/confirmedAnswers.mts';
import { dispatchApplication, emailClaimKey, validSender, type Sender } from '../runner/emailDispatch.mts';
import { agentMaterials, agentLetter } from '../src/lib/agentMaterials';
import { receiptChannel } from '../src/lib/applicationHistory';
import { eligibilityHold, emailTarget, filterKey, jobsForEmail, preflight, type HistoryRecord } from '../src/lib/mailEligibility';
import { firstSeen, vacancyIdentity, vacancyKey } from '../src/lib/vacancy';
import { roleReservationKey } from '../src/lib/roleReservation';
import type { AgentRow } from '../src/lib/agentQueue';
import type { Job } from '../src/types';

type Store = ReturnType<typeof createMailStore>;
type Snapshot = Awaited<ReturnType<Store['snapshot']>>;
type Receipt = {key:string;token:string};
type MailStep = 'snapshot' | 'eligibility' | 'claim' | 'materials' | 'plan' | 'first-guard' |
  'second-guard' | 'email-lock' | 'role-lock' | 'delivery' | 'receipt' | 'finish' | 'pipeline';
type Preparation = {
  begin:(key:string,role:string)=>Promise<'first'|'retry'|'exhausted'|'locked'>;
  clear:(key:string)=>Promise<void>;
};
type Run = {
  preparation?:Preparation;
  onStep?:(step:MailStep)=>void;
  db:Store; records:HistoryRecord[]; credentials:Sender; answers:unknown;
  claim:(key:string)=>Promise<boolean>; probe?:boolean;
  receipt?:{ read():Promise<Receipt|undefined>; save(value:Receipt):Promise<void>; clear():Promise<void> };
};
const interruptedHold = {state:'blocked' as const,
  reason:'Email preparation was interrupted twice before sending. Wait for JobPilot to sync, check the listing and CV, then retry.'};
const confirmed = {state:'confirmed' as const,reason:'Gmail confirmed dispatch of the application.'};

function sameJob(row:AgentRow, job:Job) {
  return row.jobId===job.id && row.company===job.company && row.title===job.title && row.url===job.url;
}

// Reconcile independently of discovery. A conflict with another device must
// retry only the Pipeline write, never the Gmail request.
async function reconcile(db:Store,snap:Snapshot) {
  const {policy,rows,state}=snap;
  const receipts=rows.filter(r=>r.uid===policy.uid && receiptChannel(r,rows)==='email-provider');
  let count=0;
  const jobs=state.jobs.map(job=>{
    if (job.status!=='new' || job.applicationUrl || state.deletedJobIds?.includes(job.id)) return job;
    const matches=receipts.filter(row=>sameJob(row,job));
    if (matches.length!==1) return job;
    const row=matches[0];
    if (job.userStateUpdatedAt && !(Date.parse(job.userStateUpdatedAt)<row.updated)) return job;
    const at=new Date(row.updated).toISOString();
    count++;
    return {...job,status:'applied' as const,applicationUrl:row.url,applicationUpdatedAt:at,userStateUpdatedAt:at,
      followUpAt:new Date(row.updated+14*86400000).toISOString(),
      timeline:[...(job.timeline??[]),{id:row.key+'-applied',date:at,label:'Application sent by email — '+row.url}]};
  });
  if (count) await db.saveJobs(snap,jobs);
  return count;
}

// One alarm handles at most one application. Keep the app's filters, current
// activation, typed answers, review queue and lease checks on the server.
export async function runMail({db,records,credentials,answers,claim,probe=false,receipt,onStep,preparation}:Run) {
  onStep?.('snapshot');
  let snap=await db.snapshot();
  const {policy,rows}=snap;
  if (!probe) {
    const pending=await receipt?.read();
    if (pending) {
      const row=rows.find(r=>r.key===pending.key && r.uid===policy.uid && r.token===pending.token);
      if (!row) throw Error('Cannot match the email receipt.');
      if (row.state!=='confirmed') {
        await db.finish(pending.key,pending.token,confirmed);
        snap=await db.snapshot();
      }
      await receipt!.clear();
    }
    if (await reconcile(db,snap) || pending) return {action:'reconciled'};
  }
  const state={...snap.state,applicationDrafts:snap.state.applicationDrafts??{},
    applicationBatches:snap.state.applicationBatches??{},deletedJobIds:snap.state.deletedJobIds??[],
    irrelevantFeedback:snap.state.irrelevantFeedback??[]};
  if (!policy.enabled || policy.filterKey!==await filterKey(state)) return {action:'paused'};
  if (!validSender(credentials,state.profile.email)) return {action:'blocked'};
  onStep?.('eligibility');
  const candidates=jobsForEmail(state,records,policy.started);
  if (probe) {
    // Render in memory using a synthetic role. Do not claim, upload, or send.
    const demo={...state.jobs[0],id:'probe',tags:[],title:'Product Designer',company:'Example',
      description:'Design a clear and accessible product experience.',selectedCvId:undefined};
    const materials=await agentMaterials(demo,state.profile,state.cvs,state.settings);
    const letter=await agentLetter(materials);
    return {action:'probe',matching:candidates.length,documents:!!(materials.cv.sha256 && letter.file.sha256),
      facts:!!validateFacts(answers,state.profile.email)};
  }
  const held=new Set(await Promise.all(rows.filter(r=>['confirmed','reserved','uncertain'].includes(r.state) ||
    (r.state==='preparing' && r.leaseUntil>Date.now() && r.generation===policy.generation)).map(roleReservationKey)));
  // Failed leases wait behind untouched work. An expired preparation is
  // claimable only after a new snapshot, full eligibility check and CAS.
  const interrupted=new Set(rows.filter(r=>r.state==='preparing').map(r=>r.jobId));
  candidates.sort((a,b)=>Number(interrupted.has(a.id))-Number(interrupted.has(b.id)));
  for (const job of candidates) {
    if (held.has(await roleReservationKey(job))) continue;
    const {company,title,url}=job;
    const key=await vacancyKey(url);
    const row=rows.find(r=>r.key===key);
    if (row && (row.uid!==policy.uid || row.started!==policy.started ||
        (row.state!=='queued' && !(row.state==='preparing' &&
          (row.leaseUntil<=Date.now() || row.generation!==policy.generation))))) continue;
    if (rows.some(r=>r.key!==key && (vacancyIdentity(r.url)===vacancyIdentity(url) ||
        (r.jobId===job.id && ['preparing','reserved','confirmed','uncertain','review','excluded'].includes(r.state))))) continue;
    // A changed source ID cannot inherit a vacancy-specific answer or
    // manufacture an exact Pipeline receipt for a different workspace row.
    if (row && !sameJob(row,job)) {
      if (row.url!==url || row.title!==title || row.company!==company ||
          candidates.some(candidate=>sameJob(row,candidate))) continue;
      const token=await db.claim(key,policy);
      if (!token) continue;
      await db.finish(key,token,{state:'blocked',reason:'The posting changed. Check the original listing and application history.'});
      return {action:'blocked'};
    }
    const reason=preflight(job,state);
    if (reason && !row) continue;
    // A scheduled publication may predate the next desktop sync. Persist its
    // identity first so even an interrupted send can later join the receipt.
    if (!state.jobs.some(j=>j.id===job.id)) {
      await db.saveJobs(snap,[job,...state.jobs]);
      return {action:'changed'};
    }
    if (!row && !await db.enqueue({key,jobId:job.id,company,title,url,discovered:Date.parse(firstSeen(job))},policy)) continue;
    onStep?.('claim');
    const token=await db.claim(key,policy);
    if (!token) continue;
    const attempt=await preparation?.begin(key,emailClaimKey(state.profile.email,company,title));
    // Once a lock was requested, an exception cannot prove that the lock
    // failed. Do not retry or replace the queue's reservation or receipt.
    let locking=false;
    const prepare=async()=>{
      if (attempt==='locked') return {state:'blocked' as const,
        reason:'An email attempt is already locked. Check Gmail Sent and Pipeline before taking further action.'};
      if (attempt==='exhausted') return interruptedHold;
      onStep?.('eligibility');
      const hold=await eligibilityHold(job,row?.answers);
      if (hold && !reason) return hold;
      onStep?.('materials');
      const materials=reason ? undefined : await agentMaterials({...job,tags:job.tags??[]},state.profile,state.cvs,state.settings).catch(()=>undefined);
      if (!materials) return {state:'blocked' as const,reason:reason || 'Check the CV, applicant profile and job description.'};
      let checked=false;
      onStep?.('plan');
      return dispatchApplication({
        key,token,url,title,company,materials,answers:row?.answers??{},email:emailTarget(job)
      },{
        guard:async()=>{
          onStep?.(checked ? 'second-guard' : 'first-guard');
          await db.guard(key,token,policy,snap.version);
          checked=true;
        },
        reserve:async()=>{
          locking=true;
          onStep?.('role-lock');
          await db.reserve(key,token,policy,snap.version);
          onStep?.('delivery');
        },
        fetchLetter:()=>agentLetter(materials)
      },{credentials,facts:validateFacts(answers,state.profile.email)??{},
        claim:lock=>{locking=true;onStep?.('email-lock');return claim(lock);}});
    };
    let result:Awaited<ReturnType<typeof prepare>>;
    try {
      result=await prepare();
    } catch (error) {
      if (locking || !attempt) throw error;
      // Do not renew a stale lease or touch owner answers. An alarm can
      // try once after expiry. Only the exact active token may finish it.
      if (attempt==='first') return {action:'retry'};
      result=interruptedHold;
    }
    onStep?.('receipt');
    if (result.state==='confirmed') await receipt?.save({key,token});
    onStep?.('finish');
    await db.finish(key,token,result);
    await preparation?.clear(key);
    if (result.state==='confirmed') {
      onStep?.('pipeline');
      await receipt?.clear();
      await reconcile(db,await db.snapshot());
    }
    return {action:result.state};
  }
  return {action:'idle'};
}
