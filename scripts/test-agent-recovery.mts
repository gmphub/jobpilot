import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { OWNER_UIDS } from '../src/lib/access.ts';
import { makeJob } from '../src/lib/sourceJob.ts';
import type { Job } from '../src/types';
import type { AgentPolicy, AgentRow } from '../src/lib/agentQueue.ts';

// In-memory browser and queue. Never initialize real authentication, read a real
// workspace or request a real vacancy. Exercise the actual scan, store and desk glue.
const uid = OWNER_UIDS[0];
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === './firebase') return { shortCircuit:true,
      url:'data:text/javascript,export const firebaseAuth={currentUser:{uid:"'+uid+'"}},firebaseDb={};' };
    return next(specifier, context);
  }
});
const browser = { atob, btoa,
  localStorage:{ getItem:()=>null, setItem:()=>{}, removeItem:()=>{} },
  __jobPilotWorkspaceHydrated:true, __jobPilotFirebaseStatus:'synced'
};
Object.assign(globalThis, { window:browser });
Object.defineProperty(navigator, 'onLine', { value:true });
const { useStore } = await import('../src/store/useStore.ts');
const { leanJobsForSync } = await import('../src/lib/backup.ts');
const { createDesk, filterKey, matches, preflight, queuedVacancy, recoverHistory } = await import('../src/lib/agentDesk.ts');
const { vacancyKey } = await import('../src/lib/vacancy.ts');
const { getState } = useStore;
const started = Date.parse('2026-01-01T10:00:00Z');
const first = '2026-01-01T11:00:00.000Z';
const scheduled = makeJob({
  id:'scheduled:one', firstSeenAt:first, title:'Instructional Designer', company:'Classroom',
  source:'Sample', externalId:'1', location:'Remote', remoteScope:'worldwide',
  url:'https://jobs.lever.co/classroom/one', description:'Remote worldwide. Design online learning materials.'
});
const live = { ...scheduled, id:'live:one', firstSeenAt:undefined, fetchedAt:'2026-01-02T10:00:00.000Z' };
const other = { ...live, id:'live:two', url:'https://jobs.lever.co/classroom/two', externalId:'2' };
const queued = { ...scheduled, jobId:scheduled.id };

getState().updateSettings({ minScore:0, scanOnOpen:false });
getState().upsertJobs([scheduled]);
getState().upsertJobs([live,other]);
getState().syncSourceActivity({Sample:[live.id,other.id]});
const pending = queuedVacancy(getState(),queued);
assert.equal(pending?.id, scheduled.id, 'Daily Review must keep the original workspace reference');
assert.equal(pending?.firstSeenAt, first);
assert.equal(pending?.active,true);
assert.equal(getState().jobs.length,2,'two requisitions sharing a title must survive');
getState().syncSourceActivity({Sample:[other.id]});
assert.equal(queuedVacancy(getState(),queued)?.active,false);
getState().upsertJobs([scheduled]);
getState().syncSourceActivity({Sample:[scheduled.id]});
assert.equal(queuedVacancy(getState(),queued)?.active,true);

useStore.setState({jobs:[]});
getState().upsertJobs([{...live,url:'https://example.test/jobs?position=1'}, {...other,url:'https://example.test/jobs?position=2'}]);
assert.equal(getState().jobs.length,2,'unknown query parameters can be requisition IDs');
useStore.setState({jobs:[live,other]});
assert.equal(queuedVacancy(getState(),queued)?.id,live.id, 'an old swapped reference resolves uniquely');
assert.equal(queuedVacancy({...getState(),deletedJobIds:[scheduled.id]},queued),undefined);
assert.equal(queuedVacancy({...getState(),jobs:[live,{...live,id:'copy'}]},queued),undefined);
assert.equal(queuedVacancy({...getState(),jobs:[other]},queued),undefined);

useStore.setState({jobs:[]});
getState().mergeRemoteState({jobs:leanJobsForSync([{...live,firstSeenAt:first}])});
assert.equal(getState().jobs[0].description,'');
getState().upsertJobs(recoverHistory(getState(),[scheduled],started));
const restored = getState().jobs[0];
assert.equal(restored.id,live.id);
assert.equal(restored.description,scheduled.description);
assert.equal(restored.fetchedAt,live.fetchedAt);
assert.equal(matches(getState(),[restored],started).length,1);
for (const patch of [{active:false},{status:'dismissed' as const},{status:'applied' as const},{manualImportAt:first}]) {
  const prior: Job = {...restored,description:'',...patch};
  assert.deepEqual(recoverHistory({...getState(),jobs:[prior]},[scheduled],started),[]);
}
getState().upsertJobs(recoverHistory(getState(),[{...scheduled,firstSeenAt:'2025-12-30T00:00:00.000Z'}],started));
assert.equal(matches(getState(),getState().jobs,started).length,0,'older public evidence predates authorization');

useStore.setState({jobs:[]});
const policy: AgentPolicy = {enabled:true,uid,started,filterKey:await filterKey(getState()),generation:'fixture'};
const events: string[] = [];
globalThis.fetch = async url => {
  assert.equal(url,'/automation/history.json');
  events.push('history');
  return Response.json([{first,job:{ ...scheduled,id:'one' }}]);
};
const desk = createDesk(uid, async () => {
  events.push('scan');
  getState().syncSourceActivity({Sample:[]});
  browser.__jobPilotFirebaseStatus = 'saving';
}, {
  watch(callback:(p:AgentPolicy,rows:AgentRow[])=>void) { callback(policy,[]); return () => {}; },
  async enqueue(row:AgentRow) { events.push('queued:'+row.jobId); }
} as unknown as Parameters<typeof createDesk>[2]);
await desk.next();
assert.deepEqual(events,['scan']);
browser.__jobPilotFirebaseStatus = 'synced';
await desk.next();
await desk.next();
desk.stop();
assert.deepEqual(events,['scan','history','queued:scheduled:one'],'wake must recover while scanOnOpen is off and sync is delayed');
console.log('Agent recovery passed stable IDs, activity, unique posting lookup, compact records, activation and wake ordering.');

const { scheduledJobsFromSnapshot } = await import('../src/lib/scheduledFeed.ts');
const target = 'https://jobs.ashbyhq.com/classroom/48cd80dc-7855-4262-824e-2d8e07433df7/application';
const alert = (id:number, applyUrl = target) => ({
  id:'linkedin:'+id, source:'LinkedIn alert', url:'https://www.linkedin.com/jobs/view/'+id,
  company:'Classroom', title:'Instructional Designer', remoteScope:'worldwide' as const,
  location:'Remote', description:scheduled.description, applyUrl
});
const [germany,spain,wrong,spoof,otherRole] = scheduledJobsFromSnapshot({generatedAt:first, jobs:[
  alert(9001001),alert(9001002),alert(9001003,target.replace('classroom','unrelated')),
  {...alert(9001004),id:'linkedin:9001005'}, alert(9001006,target.replace('48cd80dc','48cd80dd'))
]});
assert.equal(germany.applyUrl,target);
assert.equal(spain.applyUrl,target);
assert.equal(wrong.applyUrl,undefined);
assert.equal(spoof.applyUrl,undefined);
useStore.setState({jobs:[{...germany,applyUrl:undefined,description:'Short alert'}]});
getState().upsertJobs(recoverHistory(getState(),[germany],started));
assert.equal(getState().jobs.length,1);
assert.equal(getState().jobs[0].applyUrl,target);
assert.equal(getState().jobs[0].description,scheduled.description);
const receipt:Job = {...live,status:'applied',applicationUrl:target.replace('/application','')+'?utm_source=board'};
useStore.setState({jobs:[germany,spain,receipt,otherRole]});
assert.equal(matches(getState(),[spain],started).length,0);
assert.deepEqual(matches(getState(),getState().jobs,started).map(j=>j.id),[otherRole.id]);
console.log('Scheduled employer URLs, late enrichment, submitted aliases and separate requisitions passed.');

// A compact alert can arrive via a second client after the last history fetch.
// The runner must see the employer receipt before making a raw LinkedIn row.
const { coveredAlerts } = await import('../src/lib/agentDesk.ts');
const stale = { ...germany, jobId:germany.id, key:'alert',state:'blocked',
  reason:'Verify and save the exact employer link in JobPilot before sharing personal information.' } as unknown as AgentRow;
assert.deepEqual([...coveredAlerts([receipt,germany],[stale])],['alert']);
assert.equal(coveredAlerts([germany],[stale]).size,0);
for (const state of ['queued','review','reserved','uncertain','confirmed','excluded'] as const) {
  assert.equal(coveredAlerts([receipt,germany],[{...stale,state}]).size,0);
}
for (const patch of [{reason:'Different issue'},{jobId:'other'},{url:spain.url},{title:'Other'},{company:'Other'}]) {
  assert.equal(coveredAlerts([receipt,germany],[{...stale,...patch}]).size,0);
}
assert.equal(coveredAlerts([receipt,{...germany,applyUrl:otherRole.applyUrl}],[stale]).size,0);
assert.equal(coveredAlerts([receipt,{...germany,applyUrl:undefined}],[stale]).size,0);
const missingLink = {...alert(9001007),applyUrl:undefined};
let polls=0;
const enqueued:string[]=[];
useStore.setState({jobs:[receipt]});
globalThis.fetch = async () => {
  polls++;
  return Response.json(polls===1 ? [] : [alert(9001001),missingLink].map(job=>({first,job})));
};
const late = createDesk(uid,async()=>{},{
  watch(callback:(p:AgentPolicy,rows:AgentRow[])=>void) { callback(policy,[]); return () => {}; },
  async enqueue(row:AgentRow) { enqueued.push(row.url); }
} as unknown as Parameters<typeof createDesk>[2]);
await late.next();
assert.equal(polls,1);
getState().upsertJobs([{...germany,applyUrl:undefined,description:'Short alert'}]);
await late.next();
assert.equal(polls,2);
assert.equal(getState().jobs.find(j=>j.id===germany.id)?.applyUrl,target);
for(let i=0;i<4;i++)await late.next();
assert.deepEqual(enqueued,[missingLink.url],'a genuinely unresolved link must still reach review');
assert.equal(polls,2,'do not continuously poll history for unresolved alerts');
getState().upsertJobs([{...otherRole,applyUrl:undefined}]);
await late.next();
await late.next();
assert.equal(polls,3);
assert.deepEqual(enqueued,[missingLink.url],'stale publication must wait for the next refresh');
late.stop();
console.log('Late LinkedIn arrival, existing receipt, preserved audit and unresolved destination review passed.');

// A missing destination alone remains actionable. Dismissing its original
// workspace card retires that prompt without manufacturing a receipt.
const { resolvedAlerts } = await import('../src/lib/agentDesk.ts');
const dismissed: Job = {...germany, applyUrl:undefined, status:'dismissed'};
const before = structuredClone(stale);
assert.deepEqual([...resolvedAlerts([dismissed],[stale])],[['alert','dismissed']]);
assert.deepEqual([...coveredAlerts([dismissed],[stale])],['alert']);
assert.deepEqual(stale,before);
assert.equal(dismissed.applicationUrl,undefined);
assert.equal(resolvedAlerts([receipt,{...germany,status:'dismissed'}],[stale]).get(stale.key),'applied',
  'an exact employer receipt takes priority over dismissal of its alert');
for (const state of ['queued','preparing','blocked','review'] as const) {
  assert.equal(resolvedAlerts([dismissed],[{...stale,state}]).get(stale.key),'dismissed');
  assert.equal(resolvedAlerts([germany],[{...stale,state}]).size,0);
}
for (const state of ['reserved','uncertain','confirmed','excluded'] as const) {
  assert.equal(resolvedAlerts([dismissed],[{...stale,state}]).size,0);
}
for (const patch of [{jobId:'other'},{url:spain.url},{title:'Other'},{company:'Other'}]) {
  assert.equal(resolvedAlerts([dismissed],[{...stale,...patch}]).size,0);
}
assert.equal(resolvedAlerts([dismissed,otherRole],[{...stale,jobId:otherRole.id,url:otherRole.url}]).size,0);
assert.equal(resolvedAlerts([{...germany,status:'dismissed'}],[{...stale,state:'review',url:target}]).get('alert'),'dismissed');
assert.equal(resolvedAlerts([{...germany,status:'dismissed'}],[{...stale,state:'review',url:otherRole.applyUrl!}]).size,0);
console.log('Dismissed prompts, separate application evidence and locked queue history passed.');

const excluded: AgentRow = {...stale,uid,started,discovered:Date.parse(first),updated:Date.parse(first)+5000,
  state:'excluded',reason:'The required residence choices exclude Italy.',url:target};
async function reconcile(row:AgentRow, job:Job = germany, related:AgentRow[] = []) {
  useStore.setState({jobs:[job,otherRole],irrelevantFeedback:[]});
  globalThis.fetch = async () => Response.json([]);
  const runner = createDesk(uid,async()=>{},{
    watch(callback:(p:AgentPolicy,rows:AgentRow[])=>void) { callback(policy,[row,...related]); return () => {}; },
    async enqueue() {}
  } as unknown as Parameters<typeof createDesk>[2]);
  await runner.next();
  await runner.next();
  runner.stop();
  assert.equal(getState().jobs[1].status,'new','a different requisition must remain available');
  assert.deepEqual(getState().irrelevantFeedback,[]);
  return getState().jobs[0];
}
const excludedJob = await reconcile(excluded);
assert.equal(excludedJob.status,'dismissed');
assert.equal(excludedJob.applicationUrl,undefined);
assert.equal(excludedJob.timeline.filter(event=>event.id.endsWith('-excluded')).length,1);
assert.deepEqual(matches(getState(),[otherRole],started).map(j=>j.id),[otherRole.id]);
for (const state of ['blocked','review','reserved','uncertain'] as const) {
  assert.equal((await reconcile({...excluded,state})).status,'new');
}
for (const patch of [
  {reason:'Reserved by a separately approved application.'},{uid:'different'},{started:started+1},
  {jobId:'old'},{url:otherRole.applyUrl},{title:'Different role'},{company:'Other'}
]) {
  assert.equal((await reconcile({...excluded,...patch})).status,'new');
}
for (const state of ['reserved','uncertain'] as const) {
  assert.equal((await reconcile(excluded,germany,[{...excluded,key:'other',state}])).status,'new');
}
assert.equal((await reconcile(excluded,{...germany,userStateUpdatedAt:new Date(excluded.updated+1).toISOString()})).status,'new');
assert.equal((await reconcile(excluded,{...germany,status:'saved'})).status,'saved');
assert.equal((await reconcile(excluded,{...germany,status:'applied',applicationUrl:target})).status,'applied');
console.log('Explicit runner exclusion, recovery, owner overrides and distinct future vacancies passed.');

// A source ID and URL can be reused. Restore only the exact employer and role,
// including an unambiguous cross-device alias from an earlier authorization.
const confirmedRow: AgentRow = {...excluded, state:'confirmed', reason:'Thank you for applying.',
  generation:'prior', answers:{}, started:started-1000};
for (const patch of [{reason:'Clicked submit'}, {reason:'Thank you for applying! Check the form for errors.'},
  {updated:confirmedRow.discovered-1}, {updated:Number.MAX_SAFE_INTEGER}, {started:confirmedRow.discovered}]) {
  assert.equal((await reconcile({...confirmedRow,...patch})).status,'new','Unverified queue rows cannot create a Pipeline application');
}
assert.equal((await reconcile(confirmedRow,germany,[{...confirmedRow,key:'duplicate'}])).status,'new');
for (const patch of [{title:'Other role'}, {company:'Different business'}]) {
  const changed = {...germany,...patch};
  assert.deepEqual(await reconcile(confirmedRow,changed),changed,'A reused posting must not inherit the previous receipt');
}
for (const job of [germany,{...germany,id:'other-device'}]) {
  const restored = await reconcile(confirmedRow,job);
  assert.equal(restored.status,'applied');
  assert.equal(restored.applicationUrl,target);
  assert.equal(restored.timeline.filter(event=>event.id.endsWith('-applied')).length,1);
}
console.log('Confirmed receipt identity, cross-device aliases and historical reconciliation passed.');

// A repeated scan may deliver a new ID for a board preview, even while the old
// job is present only as a compact dismissed record in the synced workspace.
for(const url of [
  'https://jobs.uxjobs.io/jobs/designer-acme-r12345/',
  'https://himalayas.app/companies/acme/jobs/instructional-designer',
  'https://acme.bamboohr.com/careers/123',
  'https://www.linkedin.com/jobs/view/9001015/'
]){
  const original:Job = {...otherRole,id:'original',url,applyUrl:undefined,status:'dismissed'};
  const alias:Job = {...original,id:'scheduled:alias',url:url+'?utm_source=api',status:'new'};
  const alternate:Job = {...alias,id:'separate',url:url.replace(/\/?$/,'8')};
  useStore.setState({jobs:[original,alias,alternate]});
  assert.equal(matches(getState(),[alias],started).length,0);
  assert.equal(matches(getState(),[alternate],started).length,1);
}
console.log('Repeated board aliases stay excluded and separate same-title openings remain eligible.');

// An assisted submission can complete the original card while the runner
// still has a question. Retire only that prompt and keep all receipt locks.
const assisted:Job = {...germany,status:'applied',applicationUrl:target,applicationUpdatedAt:new Date().toISOString()};
for (const state of ['blocked','review'] as const) {
  const prompt = {...stale,state,reason:'Missing required answer'};
  assert.equal(resolvedAlerts([assisted],[prompt]).get(prompt.key),'applied');
  assert.equal(resolvedAlerts([assisted],[{...prompt,url:target}]).get(prompt.key),'applied');
  for(const patch of [{jobId:'other'},{url:spain.url},{title:'Other'},{company:'Other'}]) {
    assert.equal(resolvedAlerts([assisted],[{...prompt,...patch}]).size,0);
  }
  assert.equal(resolvedAlerts([{...assisted,applicationUrl:undefined}],[prompt]).size,0);
  assert.equal(resolvedAlerts([{...assisted,status:'new'}],[prompt]).size,0);
}
for (const state of ['reserved','uncertain','confirmed','excluded','preparing','queued'] as const) {
  assert.equal(resolvedAlerts([assisted],[{...stale,state}]).size,0);
}
console.log('Assisted application prompts and pending receipt locks passed.');

// A board listing can arrive under a live ID before the public history is
// enriched. Its captured description and original activation date must survive.
{
  const board:Job = {...live, id:'live:board', firstSeenAt:first, source:'Himalayas',
    url:'https://himalayas.app/companies/classroom/jobs/instructional-designer',
    description:'Owner captured: remote worldwide, design instructional materials.', capturedDescriptionAt:first};
  const employer = 'https://job-boards.greenhouse.io/classroom/jobs/10001';
  const listing = {...board, id:'himalayas:'+board.url, description:scheduled.description,
    capturedDescriptionAt:undefined, applyUrl:employer};
  const [publication] = scheduledJobsFromSnapshot({generatedAt:'2026-01-02T00:00:00.000Z',jobs:[listing]});
  assert.equal(publication.applyUrl, employer);
  const prompt:AgentRow = {...stale, uid, started, jobId:board.id, url:board.url, key:await vacancyKey(board.url),
    discovered:Date.parse(first), updated:Date.parse(first)+5000};
  const sent:Job = {...receipt, applicationUrl:employer+'?source=other'};
  const queuedRows:AgentRow[] = [];
  let reads = 0;
  useStore.setState({jobs:[]});
  globalThis.fetch = async () => { reads++; return Response.json([]); };
  const desk = createDesk(uid,async()=>{},{
    watch(callback:(p:AgentPolicy,rows:AgentRow[])=>void) { callback(policy,[prompt]); return () => {}; },
    async enqueue(row:AgentRow) { queuedRows.push({...prompt, ...row, state:'queued', reason:''}); },
    async claim() { assert.fail('an old blocked board row must never be retried'); }
  } as unknown as Parameters<typeof createDesk>[2]);
  await desk.next();
  getState().upsertJobs([{...board,capturedDescriptionAt:undefined}]);
  getState().updateJob(board.id,{description:board.description,capturedDescriptionAt:first});
  await desk.next();
  await desk.next();
  assert.equal(reads,2,'a late non-LinkedIn board triggers one immediate catch-up');
  assert.equal(queuedRows.length,0,'allow one refresh for stale published metadata');
  assert.deepEqual(recoverHistory(getState(),[{...publication,active:false}],started),[],
    'a closed listing cannot grant a new destination');
  getState().upsertJobs(recoverHistory(getState(),[publication],started));
  const [upgraded] = getState().jobs;
  assert.equal(getState().jobs.length,1);
  assert.equal(upgraded.id,board.id);
  assert.equal(upgraded.url,board.url);
  assert.equal(upgraded.applyUrl,employer);
  assert.equal(upgraded.firstSeenAt,first);
  assert.equal(upgraded.description,board.description);
  assert.equal(upgraded.capturedDescriptionAt,first);
  assert.equal(leanJobsForSync([upgraded])[0].applyUrl,employer);
  assert.equal(resolvedAlerts([upgraded],[prompt]).size,0,'a link alone is not evidence that the runner took over');
  getState().upsertJobs([{...publication,applyUrl:undefined}]);
  await desk.next();
  await desk.next();
  desk.stop();
  assert.deepEqual(queuedRows.map(row=>[row.jobId,row.url,row.discovered]),[[board.id,employer,Date.parse(first)]]);
  const [replacement] = queuedRows;
  assert.equal(resolvedAlerts([upgraded],[prompt,replacement]).get(prompt.key),'superseded');
  assert.equal(resolvedAlerts([sent,upgraded],[prompt]).get(prompt.key),'applied');
  assert.equal(matches(getState(),[upgraded],started).length,1);
  assert.equal(matches({...getState(),jobs:[sent,upgraded]},[upgraded],started).length,0);
  assert.equal(upgraded.applicationUrl,undefined);
  assert.equal(prompt.state,'blocked');
  for (const patch of [{uid:'another'}, {started:started+1}, {url:employer+'2'}, {company:'Different'}]) {
    assert.equal(resolvedAlerts([upgraded],[prompt,{...replacement,...patch}]).size,0);
  }
  for (const patch of [{reason:'Different issue'}, {url:spain.url}, {title:'Different role'}]) {
    assert.equal(resolvedAlerts([sent,upgraded],[{...prompt,...patch},replacement]).size,0);
  }

  for (const applyUrl of ['https://classroom.bamboohr.com/careers/123',
    'https://classroom.recruitee.com/o/instructional-designer/c/new']) {
    const [published] = scheduledJobsFromSnapshot({generatedAt:first,jobs:[{...listing,applyUrl}]});
    assert.equal(published.applyUrl,applyUrl);
    const role = {...board, applyUrl};
    const direct = {...live, id:'manual', url:applyUrl, applicationDraftId:'draft'};
    assert.match(preflight(role,{...getState(),jobs:[role,direct]}) ?? '', /manual draft/);
    const prior = {...sent,applicationUrl:applyUrl.replace('/c/new','')+'?ref=earlier'};
    assert.equal(resolvedAlerts([role,prior],[prompt]).get(prompt.key),'applied');
    assert.equal(resolvedAlerts([role],[prompt,{...replacement,url:applyUrl}]).get(prompt.key),'superseded');
    assert.equal(matches({...getState(),jobs:[role,prior]},[role],started).length,0);
  }
  const same = 'https://classroom.bamboohr.com/careers/123';
  assert.equal(resolvedAlerts([{...board,url:same,applyUrl:same+'/apply'}],
    [{...prompt,url:same},{...replacement,url:same+'/apply'}]).size,0,'same-key links cannot replace the original row');

  const captured = '<a href="https://job-boards.greenhouse.io/classroom/jobs/10002">Instructional Designer</a>';
  for (const patch of [{description:captured},{applyUrl:target},{manualImportAt:first},{applicationDraftId:'draft'},{status:'saved' as const}]) {
    const original = {...board,...patch};
    useStore.setState({jobs:[original]});
    assert.equal(recoverHistory(getState(),[publication],started).length,0);
    getState().upsertJobs([publication]);
    assert.equal(getState().jobs[0].applyUrl,original.applyUrl,'direct scans must respect owner and draft decisions');
  }
  for (const lock of [
    {applicationDrafts:{['application:'+board.id]:{id:'draft'}}},
    {applicationBatches:{batch:{manifest:{items:[{jobId:board.id,eligible:true}]}}}}
  ]) {
    useStore.setState({jobs:[board],applicationDrafts:{},applicationBatches:{},...lock} as never);
    assert.deepEqual(recoverHistory(getState(),[publication],started),[]);
    getState().upsertJobs([publication]);
    assert.equal(getState().jobs[0].applyUrl,undefined);
  }
  useStore.setState({jobs:[],applicationDrafts:{},applicationBatches:{}});
}
console.log('Board catch-up, owner and draft locks, stable ID, distinct employer queue and receipt evidence passed.');

// A newer public restriction supersedes a stale alert without changing
// owner records, claiming another job or manufacturing a receipt.
{
  const current:Job = {...germany,id:'live:board',latestSourceId:germany.id,notes:'Owner notes'};
  const cached = [current,otherRole];
  const before = structuredClone(cached);
  useStore.setState({jobs:cached});
  const marker = {first,restricted:true,job:{id:'linkedin:9001001',title:current.title,company:current.company,
    url:current.url,active:false,remoteScope:'country'}};
  globalThis.fetch = async () => Response.json([marker,{first,job:alert(9001001)}]);
  const pending:AgentRow = {...excluded, jobId:current.id, key:await vacancyKey(target), state:'queued',
    token:'', reason:'', generation:policy.generation};
  const added:string[] = [];
  const runner = createDesk(uid,async()=>{},{
    watch(callback:(p:AgentPolicy,rows:AgentRow[])=>void) { callback(policy,[pending]); return () => {}; },
    async enqueue(row:AgentRow) { added.push(row.url); },
    async claim(key:string) { assert.equal(key,pending.key); return 'lease'; },
    async get() { return {...pending, state:'preparing', token:'lease', leaseUntil:Date.now()+120000}; },
    async finish(key:string, token:string, outcome:AgentRow) {
      assert.equal(key,pending.key);
      assert.equal(token,'lease');
      assert.equal(outcome.state,'excluded');
      Object.assign(pending,outcome);
    }
  } as unknown as Parameters<typeof createDesk>[2]);
  for(let i=0;i<3;i++) assert.equal(await runner.next(),null);
  runner.stop();
  assert.equal(pending.state,'excluded');
  assert.deepEqual(added,[otherRole.applyUrl]);
  assert.deepEqual(getState().jobs,before);
}
console.log('Public restrictions hold a cached application and preserve owner records and unrelated openings.');

// The recovered text can release only a metadata-only hold for the same
// employer form. A changed review or an older capture must never be retried.
{
  const job = {...scheduled,id:'UXJobs:dou:701023',source:'UX Jobs',externalId:'dou:701023',
    url:'https://jobs.uxjobs.io/jobs/instructional-designer-classroom-zz99zz/',
    applyUrl:'https://jobs.dou.ua/companies/classroom/vacancies/701023/',
    capturedDescriptionAt:'2026-01-02T00:00:00.000Z'};
  const row:AgentRow = {...stale, uid, started, jobId:job.id, title:job.title, company:job.company,
    generation:policy.generation, key:await vacancyKey(job.applyUrl),url:job.applyUrl,
    discovered:Date.parse(first),updated:Date.parse(first)+5000,state:'blocked',
    questions:[],answers:{},reason:'The posting needs a full description.'};
  for (const [held,expected] of [[row,1],[{...row,reason:'Sign in'},0],
    [{...row,updated:Date.parse(job.capturedDescriptionAt)},0],[{...row,title:'Other'},0]] as const) {
    useStore.setState({jobs:[job]});
    let resumed=0;
    globalThis.fetch=async()=>Response.json([]);
    const desk=createDesk(uid,async()=>{},{
      watch(fn:(p:AgentPolicy,rows:AgentRow[])=>void){fn(policy,[held]);return ()=>{};},
      async answer(key:string,answers:object,observed:AgentRow){
        assert.equal(key,row.key);assert.deepEqual(answers,{});assert.equal(observed,held);resumed++;
      },
      async enqueue(){assert.fail('never enqueue a second copy');}
    } as unknown as Parameters<typeof createDesk>[2]);
    await desk.nextForms();
    await desk.nextForms();
    desk.stop();
    assert.equal(resumed,expected);
  }
  const {agentMaterials}=await import('../src/lib/agentMaterials.ts');
  for(const prompt of ['Include your answers to the following questions','Надішліть портфоліо та відповіді: 1. Який застосунок?']){
    const {profile,cvs,settings}=getState();
    await assert.rejects(agentMaterials({...job,description:prompt},profile,cvs,settings),/personal screening/);
  }
}

// The forms-only cloud runner must retire stale rows even when the compact
// workspace can't recover the description or the original board target.
{
  const compact:Job = {...germany,description:''};
  const source:Job = {...compact,applyUrl:undefined};
  const marker = {first,restricted:true,job:{...alert(9001001),active:false,remoteScope:'country'}};
  const board:AgentRow = {...excluded, jobId:compact.id, key:await vacancyKey(compact.url), url:compact.url,
    state:'queued', generation:policy.generation, leaseUntil:0, token:'', reason:'', questions:[],answers:{}};
  const employer = {...board,url:target,key:await vacancyKey(target)};
  async function poll(job:Job, entry:AgentRow, options:{
    restrict?:boolean; changed?:Job; lease?:Partial<AgentRow>; cutoff?:number; revoked?:boolean
  } = {}) {
    useStore.setState({jobs:[job]});
    globalThis.fetch = async () => Response.json(options.restrict ? [marker] : []);
    const row = {...entry};
    const added:AgentRow[] = [];
    let claims = 0;
    let finished = 0;
    let publish:(policy:AgentPolicy,rows:AgentRow[])=>void;
    const desk = createDesk(uid,async()=>{},{
      watch(callback:typeof publish) { publish=callback; publish(policy,[row]); return () => {}; },
      async enqueue(input:AgentRow) { added.push(input); },
      async claim(key:string,_?:unknown,until?:number) {
        assert.equal(key,row.key);
        assert.equal(until,options.cutoff);
        assert.equal(++claims,1,'an old board row must never be retried');
        Object.assign(row,{state:'preparing',token:'lease',leaseUntil:Date.now()+120000});
        return 'lease';
      },
      async get() {
        if (options.changed) useStore.setState({jobs:[options.changed]});
        if (options.revoked) publish({...policy,generation:'other'},[]);
        return {...row,...options.lease};
      },
      async finish(key:string,token:string,outcome:AgentRow) {
        assert.equal(key,row.key);
        assert.equal(token,'lease');
        assert.equal(++finished,1);
        Object.assign(row,outcome);
      }
    } as unknown as Parameters<typeof createDesk>[2]);
    for(let i=0;i<4;i++) assert.equal(await desk.nextForms(options.cutoff),null);
    desk.stop();
    assert.deepEqual(getState().jobs,[options.changed ?? job],'no invented receipt or workspace changes');
    return {row,claims,finished,added:added.map(job=>job.url)};
  }
  const upgrade = await poll(compact,board);
  assert.equal(upgrade.row.state,'blocked');
  assert.match(upgrade.row.reason,/^Verify and save the exact employer link/);
  assert.deepEqual(upgrade.added,[target],'a distinct verified employer key is queued once');
  assert.equal(resolvedAlerts([compact],[upgrade.row,employer]).get(board.key),'superseded');
  const unknown: Job = {...germany,remoteScope:'unknown',remoteEvidence:'Remote',
    description:'Design instructional materials. Fully remote.'};
  assert.equal(matches(getState(),[unknown],started).length,1,'Unknown geography stays visible by preference');
  assert.equal(matches({...getState(), settings:{...getState().settings,includeUnknownRemote:false}},[unknown],started).length,0);
  const unresolved = (await poll(unknown,employer)).row;
  assert.equal(unresolved.state,'review','A visible remote vacancy is not permission to disclose applicant data');
  assert.match(unresolved.reason,/Italy/);
  assert.equal(unresolved.questions.length,1);
  const location = unresolved.questions[0];
  assert.deepEqual(location.options,['Yes, I verified this', 'No, skip this vacancy']);
  const verified = {[location.id]:location.options[0]};
  assert.equal((await poll(unknown,{...employer,answers:{[location.id]:location.options[1]}})).row.state,'excluded');
  const edited = (await poll({...unknown,description:unknown.description+' New terms.'},{...employer,answers:verified})).row;
  assert.equal(edited.state,'review','Answers cannot carry over to changed eligibility evidence');
  assert.notEqual(edited.questions[0].id,location.id);
  const {eligibilityHold} = await import('../src/lib/mailEligibility.ts');
  assert.equal(await eligibilityHold(unknown,verified),undefined);
  assert.equal((await eligibilityHold({...unknown,applyUrl:otherRole.applyUrl},verified))?.state,'review');
  assert.equal((await eligibilityHold({...unknown,remoteEvidence:'Remote, excluding Italy'},verified))?.state,'excluded');
  assert.equal(await eligibilityHold({...unknown,location:'Remote within Europe'}),undefined);
  for (const row of [board,employer]) {
    for (const result of [await poll(compact,row,{restrict:true}),await poll({...compact,status:'dismissed'},row)]) {
      assert.equal(result.row.state,'excluded');
      assert.deepEqual(result.added,[]);
    }
  }
  assert.equal((await poll(source,board,{restrict:true})).row.state,'excluded');
  assert.equal((await poll(source,board)).claims,0,'a compact record alone is not evidence');
  assert.equal((await poll(compact,board,{cutoff:0})).claims,0);
  assert.equal((await poll(compact,{...board,state:'preparing',leaseUntil:0},{cutoff:0})).row.state,'blocked');
  for (const patch of [
    {key:'wrong'},{jobId:'other'},{company:'Other'},{title:'Other'},{url:spain.url,key:await vacancyKey(spain.url)},
    {uid:'other'},{started:started+1},{state:'preparing',leaseUntil:Date.now()+60000},
    ...['blocked','reserved','confirmed','review','uncertain','excluded'].map(state=>({state}))
  ] as Partial<AgentRow>[]) {
    const result = await poll({...compact,status:'dismissed'},{...board,...patch});
    assert.equal(result.claims,0,JSON.stringify(patch));
  }
  for (const lease of [{token:'stolen'},{leaseUntil:0},{generation:'other'},{jobId:'other'},{url:target},{key:'wrong'}]) {
    assert.equal((await poll(compact,board,{lease})).finished,0);
  }
  assert.equal((await poll(compact,board,{revoked:true})).finished,0);
  assert.equal((await poll(compact,board,{changed:source})).finished,0);
  assert.equal((await poll(compact,board,{changed:{...compact,status:'dismissed'}})).row.state,'excluded');
  for (const entry of [{...board,state:'blocked' as const,reason:'Another issue'}, {...upgrade.row,key:'wrong'}]) {
    const result = await poll(compact,entry);
    assert.equal(result.claims,0);
    assert.deepEqual(result.added,[]);
  }
}
console.log('Exact stale board, dismissal and restriction retirement, replacement and lease races passed.');

// Missing recipient text must not turn a board into a verified employer form.
{
  const {emailApplication} = await import('../src/lib/emailApplication.ts');
  const board:Job = {...scheduled, id:'scheduled:sample:123', title:'Course editor', company:'Lesson Grove',
    url:'https://example.com/jobs/course-editor', description:[
      'How to apply', 'Email these to with "Course editor" as the subject.',
      'Which course would you improve? How would you measure the result?',
      'Your application comes by email to our hiring team.'
    ].join('\n')};
  const row:AgentRow = {...stale,jobId:board.id,title:board.title,company:board.company,url:board.url,questions:[]};
  const before = structuredClone({row,board});
  assert.deepEqual(emailApplication(row,board),{listing:board.url,subject:'Course editor'});
  assert.deepEqual({row,board},before);
  const current = {...getState(),jobs:[board]};
  // Route explicit email instructions to the planner, never to an unverified web form.
  assert.equal(preflight(board,current),undefined);
  const {planEmail} = await import('../src/lib/emailPlan.ts');
  const applicant = {name:'Sam Lee',email:'sam@sample.example',portfolio:''};
  assert.equal(planEmail(board,applicant,{},{}).state,'blocked','Unknown questions must not be skipped.');
  const simple = {...board,description:'Email your CV to with "Course editor" as the subject.'};
  assert.equal(preflight(simple,current),undefined);
  const pending = planEmail(simple,applicant,{},{});
  assert.equal(pending.state,'review');
  assert.deepEqual(pending.questions.map(q=>q.id),['email:recipient']);
  for (const description of [
    'For accommodation requests, email help@sample.example.',
    'We do not accept applications by email.',
    'Apply via email or through our careers portal.',
    'Apply online. Email your CV to careers@sample.example only if requested.'
  ]) assert.match(preflight({...board,description},current) ?? '',/^Verify and save the exact employer link/);
  for (const url of ['http://example.com/role','https://guest@example.com/role','https://localhost.local/role']) {
    assert.match(preflight({...simple,url},current) ?? '',/Unsafe employer destination/);
  }
  assert.match(preflight({...simple,company:'Rise Data Labs'},current) ?? '',/deferred/);
  const prior = {...simple,id:'other-board',url:'https://other.example/role',applicationUrl:target,status:'applied' as const};
  assert.match(preflight(simple,{...current,jobs:[simple,prior]}) ?? '',/existing application/);
  assert.match(preflight(simple,{...current,settings:{...current.settings,
    standingAnswers:{...current.settings.standingAnswers,locationEligibility:'blocker'}}}) ?? '',/standing location/);
  assert.equal(resolvedAlerts([board],[row]).size,0);
  assert.equal(resolvedAlerts([{...board,status:'dismissed'}],[row]).get(row.key),'dismissed');
  assert.equal(resolvedAlerts([{...board,status:'applied',applicationUrl:board.url}],[row]).get(row.key),'applied');

  const inspect = (description:string) => emailApplication(row,{...board,description});
  assert.deepEqual(inspect('Email your CV to team@example.invalid with “Learning lead” as the subject line.'),
    {listing:board.url,subject:'Learning lead'});
  assert.deepEqual(inspect('Apply by email only.\nSubject: Course editor 42'),{listing:board.url,subject:'Course editor 42'});
  assert.deepEqual(inspect('Never send money. Applications by email only, with the subject line "Course editor".'),
    {listing:board.url,subject:'Course editor'});
  assert.deepEqual(inspect('Submit your application via e-mail.'),{listing:board.url,subject:undefined});
  for (const text of [
    '', 'Email these to with "Feedback" as the subject.', 'Your application comes by email to our team.',
    'We will confirm your application via email.', 'Email us for help completing your application.',
    'To update your data, email our privacy team.', 'Do not apply by email.',
    'Apply by email or use the online form.', 'Apply online. Email your CV to team@example.invalid if requested.',
    'We do not accept applications by email.', 'An email address is required to apply.',
    'You may apply by email or via our careers portal.', 'Email applications will not be accepted.'
  ]) assert.equal(inspect(text),undefined,text);
  for (const subject of [
    'https://example.invalid/', 'team@example.invalid', '<b>Editor</b>', 'Editor\u202eabc',
    'Editor\nBcc: other@example.invalid', 'x'.repeat(100), 'One\nSubject: Two'
  ]) assert.deepEqual(inspect('Apply via email.\nSubject: '+subject),{listing:board.url,subject:undefined});
  for (const url of ['mailto:team@example.invalid','http://example.test/jobs/editor','https://guest@example.test/job']) {
    assert.equal(emailApplication({...row,url},{...board,url})?.listing,undefined);
  }
  for (const patch of [{jobId:'other'},{url:target},{title:'Tutor'},{company:'Other'},{reason:'Question pending'}])
    assert.equal(emailApplication({...row,...patch},board),undefined);
  for (const state of ['queued','review','reserved','uncertain','confirmed','excluded'] as const)
    assert.equal(emailApplication({...row,state},board),undefined);
  for (const patch of [{applyUrl:target},{applicationUrl:target},{description:''}])
    assert.equal(emailApplication(row,{...board,...patch}),undefined);
}
console.log('Email preflight preserves owner review, eligibility, duplicate and destination safeguards.');

// The cloud sender and desktop share eligibility even if the desktop is
// asleep. The opt-in forms-only runner still discovers and reconciles mail.
{
  const {jobsForEmail, inputVersion} = await import('../src/lib/mailEligibility.ts');
  const mail:Job = {...scheduled,id:'scheduled:mail-role',company:'Lumenleaf',
    url:'https://careers.lumenleaf.example/jobs/designer',
    description:scheduled.description+' Email your CV to careers@lumenleaf.example.'};
  const record = {first,job:{...mail,id:'mail-role'}};
  const empty = {...getState(),jobs:[] as Job[],applicationDrafts:{},applicationBatches:{},deletedJobIds:[] as string[]};
  const mailIds = (jobs:Job[]) => jobs.map(job => job.id);
  assert.deepEqual(mailIds(jobsForEmail(empty,[record,record],started)),[mail.id]);
  assert.deepEqual(mailIds(jobsForEmail({...empty,jobs:[mail,scheduled]},[],started)),[mail.id]);
  const compact = {...mail,id:'live:mail-role',latestSourceId:mail.id,description:'',notes:'private'};
  const cached = {...empty,jobs:[compact]};
  const [restored] = jobsForEmail(cached,[record],started);
  assert.equal(restored.id,compact.id);
  assert.equal(restored.notes,compact.notes);
  assert.equal(restored.description,mail.description);
  assert.equal(compact.description,'','Cloud discovery must not mutate the source workspace');
  assert.notEqual(await inputVersion(cached,restored),await inputVersion(cached,
    {...restored,description:mail.description.replace('careers@','alternate@')}));
  const marker = {first,restricted:true,job:{...record.job,active:false,remoteScope:'country' as const}};
  assert.deepEqual(jobsForEmail({...empty,jobs:[restored]},[record,marker],started),[]);
  assert.deepEqual(jobsForEmail(empty,[{...record,first:'2025-12-29T11:00:00Z'}],started),[]);
  assert.deepEqual(jobsForEmail({...empty,deletedJobIds:[mail.id]},[record],started),[]);
  assert.deepEqual(jobsForEmail({...empty,settings:{...empty.settings,
    enabledSources:{...empty.settings.enabledSources,[mail.source]:false}}},[record],started),[]);
  for (const patch of [{active:false},{status:'dismissed' as const},{status:'applied' as const},
    {manualImportAt:first},{applicationDraftId:'draft'},{applyUrl:target},{company:'Rise Data Labs'}]) {
    assert.deepEqual(jobsForEmail({...empty,jobs:[{...mail,...patch}]},[record],started),[],JSON.stringify(patch));
  }

  useStore.setState({jobs:[mail,scheduled],applicationDrafts:{},applicationBatches:{},deletedJobIds:[]});
  const current = {...policy,filterKey:await filterKey(getState())};
  const queueRow = async (job:Job):Promise<AgentRow> => ({...excluded,jobId:job.id,key:await vacancyKey(job.url),
    title:job.title,company:job.company,url:job.url,state:'queued',token:'',reason:'',generation:current.generation});
  const emailRow = await queueRow(mail);
  const formRow = await queueRow(scheduled);
  // Isolate only document construction. A submit click or a receipt from the
  // other channel must be kept uncertain even if the runner reports success.
  const materials = registerHooks({
    resolve(specifier, context, next) {
      if (specifier === './agentMaterials') return {shortCircuit:true,
        url:'data:text/javascript,export const agentMaterials=async job=>({jobId:job.id});'};
      return next(specifier, context);
    }
  });
  try {
    const sent = 'Gmail confirmed dispatch of the application.';
    const received = 'Thank you for applying.';
    globalThis.fetch = async () => Response.json([]);
    for (const [source,reason,expected] of [
      [emailRow,received,'uncertain'], [formRow,sent,'uncertain'], [formRow,'Clicked submit','uncertain'],
      [emailRow,sent,'confirmed'], [formRow,received,'confirmed']
    ] as const) {
      const row = {...source,answers:{}};
      const desk = createDesk(uid,async()=>{},{
        watch(callback:(p:AgentPolicy,rows:AgentRow[])=>void) { callback(current,[row]); return () => {}; },
        async enqueue() {},
        async claim() { return 'lease'; },
        async get() { return {...row,state:'preparing',token:'lease',leaseUntil:Date.now()+60_000}; },
        async policy() { return current; },
        async reserve(_:string,token:string,channel:string) {
          assert.equal(channel,source===emailRow?'email':'form');
          assert.equal(token,'lease');
          row.state='reserved';
        },
        async finish(_:string,token:string,outcome:AgentRow) {
          assert.equal(row.state,'reserved');
          assert.equal(token,'lease');
          Object.assign(row,outcome);
        }
      } as unknown as Parameters<typeof createDesk>[2]);
      const task = await desk.next();
      assert.ok(task);
      await desk.reserve(task.key,task.token);
      await desk.finish(task.key,task.token,{state:'confirmed',reason});
      assert.equal(row.state,expected);
      desk.stop();
    }
  } finally { materials.deregister(); }
  const claims:[string, number | undefined][] = [];
  const enqueued:string[] = [];
  let rows: AgentRow[] = [emailRow,formRow];
  globalThis.fetch = async () => Response.json([record]);
  const makeDesk = () => createDesk(uid,async()=>{},{
    watch(callback:(p:AgentPolicy,rows:AgentRow[])=>void) { callback(current,rows); return () => {}; },
    async enqueue(row:AgentRow) { enqueued.push(row.jobId); },
    async claim(key:string,_?:unknown,until?:number) { claims.push([key,until]); return undefined; }
  } as unknown as Parameters<typeof createDesk>[2]);
  const forms = makeDesk();
  await forms.nextForms(0);
  assert.deepEqual(claims,[],'Do not start new forms after the cutoff');
  await forms.nextForms();
  assert.deepEqual(claims.splice(0),[[formRow.key,undefined]]);
  await forms.next();
  assert.deepEqual(claims.splice(0),[[emailRow.key,undefined],[formRow.key,undefined]],'Legacy runner can handle both channels');
  for (const row of rows) Object.assign(row,{state:'preparing',leaseUntil:0});
  await forms.nextForms(0);
  assert.deepEqual(claims.splice(0),[[formRow.key,0]],'Expired mail leases stay with the cloud sender');
  forms.stop();
  assert.deepEqual(enqueued,[]);
  rows = [];
  useStore.setState({jobs:[]});
  const discovery = makeDesk();
  await discovery.nextForms();
  await discovery.nextForms();
  discovery.stop();
  assert.deepEqual(enqueued,[mail.id],'Forms-only discovery must still enqueue email applications');
  rows = [{...emailRow,state:'confirmed',reason:'Gmail confirmed dispatch of the application.',answers:{}}];
  const receipts = makeDesk();
  await receipts.nextForms();
  const applied = getState().jobs.find(job=>job.id===mail.id)!;
  assert.equal(applied.status,'applied');
  assert.equal(applied.applicationUrl,mail.url);
  await receipts.nextForms();
  receipts.stop();
  assert.deepEqual(getState().jobs,[applied],'A confirmed email must only be reconciled once');
  assert.deepEqual(claims,[]);
}
console.log('Cloud email recovery, eligibility, forms-only handoff, discovery and receipt reconciliation passed.');

// No real browser, credentials or mailbox. Exercise the desktop dispatcher
// against a simulated stale page, then change the handoff while it is running.
{
  const {processNext} = await import('../runner/agent.mts');
  const {JOBPILOT_HOME} = await import('../runner/launcher.mts');
  const {mkdtemp,rm,writeFile} = await import('node:fs/promises');
  const {tmpdir} = await import('node:os');
  const {join} = await import('node:path');
  const dir = await mkdtemp(join(tmpdir(),'jobpilot-mail-mode-'));
  const marker = join(dir,'cloud-mail.enabled');
  const env = process.env;
  const before = {JOBPILOT_CLOUD_MAIL:env.JOBPILOT_CLOUD_MAIL,JOBPILOT_ANSWER_FILE:env.JOBPILOT_ANSWER_FILE};
  try {
    env.JOBPILOT_CLOUD_MAIL = '1';
    env.JOBPILOT_ANSWER_FILE = join(dir,'answers.json');
    let all = 0;
    const forms:(number|undefined)[] = [];
    const api = {
      next:()=>{ all++; return null; },
      nextForms:undefined as undefined | ((until?:number) => unknown)
    };
    const page = {
      url:()=>JOBPILOT_HOME,
      evaluateHandle:async()=>({
        evaluate:(callback:(a:typeof api,b:unknown)=>unknown,arg:unknown)=>callback(api,arg),
        dispose:async()=>{}
      })
    } as unknown as Parameters<typeof processNext>[0];
    assert.equal(await processNext(page),false);
    assert.equal(all,0,'Old pages must never fall back to mixed claims in cloud mode');
    api.nextForms = until=>{ forms.push(until); return null; };
    await processNext(page);
    delete env.JOBPILOT_CLOUD_MAIL;
    await writeFile(marker,'');
    await processNext(page,'standby');
    const until = Math.min(Date.now()+60_000,(Math.floor(Date.now()/86400000)+1)*86400000);
    await processNext(page,'all',until);
    assert.deepEqual(forms,[undefined,0,until]);
    api.nextForms = ()=>({email:{id:'unexpected'}});
    assert.equal(await processNext(page),false,'A bad desk result must not reach local mail');
    assert.equal(all,0);
    await rm(marker);
    await processNext(page);
    assert.equal(all,1,'Without opt-in the existing desktop sender stays available');
  } finally {
    for (const [key,value] of Object.entries(before)) {
      if (value === undefined) delete env[key]; else env[key] = value;
    }
    await rm(dir,{recursive:true,force:true});
  }
}
console.log('Desktop cloud email opt-in, deadline, stale-page and wrong-channel checks passed.');

// Re-importing the same board listing with an external URL must not
// bypass an older decision or restart the clock for standing permission.
{
  const saved = getState().jobs;
  const detail = {...scheduled,id:'elearning-industry:3664',externalId:'3664',source:'eLearning Industry',
    url:'https://jobs.elearningindustry.com/job/3664-instructional-designer'};
  const outgoing = {...detail,id:'scheduled:eLearningIndustry:3664',url:'https://dynamitejobs.com/apply/demo'};
  for (const previous of [
    {...detail, status:'applied' as const}, {...detail,status:'saved' as const},
    {...detail,status:'dismissed' as const}, {...detail,applicationDraftId:'existing'},
    {...detail,firstSeenAt:undefined,fetchedAt:new Date(started-100).toISOString()}
  ]) {
    useStore.setState({jobs:[previous,outgoing]});
    assert.equal(matches(getState(),[outgoing],started).length,0,'older eLearning listing must retain ownership');
  }
  useStore.setState({jobs:[detail,outgoing]});
  assert.equal(matches(getState(),[detail,outgoing],started).length,1);
  assert.equal(matches(getState(),[detail],started).length + matches(getState(),[outgoing],started).length,1);
  useStore.setState({jobs:saved});
}
