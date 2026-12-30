import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { registerHooks } from 'node:module';
import { initializeApp, deleteApp } from 'firebase/app';
import { getFirestore, connectFirestoreEmulator, doc, getDocFromServer } from 'firebase/firestore';
import { jsPDF } from 'jspdf';
import { OWNER_UIDS } from '../src/lib/access.ts';
import { vacancyKey } from '../src/lib/vacancy.ts';
import { makeJob } from '../src/lib/sourceJob.ts';
import { approveBatch } from '../src/lib/batchApproval.ts';
import type { ApplicationDraft, CVAsset, Profile, Settings } from '../src/types';

// Only the signed-in identity and browser storage are simulated. Exercise
// the real approval, CV download, workspace and Firestore reservation paths.
const address = process.env.FIRESTORE_EMULATOR_HOST;
assert.ok(address && /^127\.0\.0\.1:\d+$/.test(address), 'Use the demo Firestore emulator on loopback only');
const app = initializeApp({projectId:'demo-jobpilot'},'batch-live');
const db = getFirestore(app);
const owner = OWNER_UIDS[0];
connectFirestoreEmulator(db,'127.0.0.1',Number(address.split(':')[1]),{mockUserToken:{sub:owner}});
const auth = {currentUser:{uid:owner}};
const storage = new Map<string,string>();
const browser = {
  __jobPilotWorkspaceHydrated:true,
  localStorage:{ getItem:(k:string)=>storage.get(k) ?? null, setItem:(k:string,v:string)=>storage.set(k,v),
    removeItem:(k:string)=>storage.delete(k) }
};
Object.assign(globalThis,{window:browser, batchDemo:{auth,db}});
const stubs = registerHooks({
  resolve(specifier,context,next) {
    if (specifier === './firebase') return {shortCircuit:true,
      url:'data:text/javascript,export const firebaseAuth=globalThis.batchDemo.auth,firebaseDb=globalThis.batchDemo.db;'};
    return next(specifier,context);
  }
});
const network = globalThis.fetch;
globalThis.fetch = async (input,init) => {
  assert.equal(new URL(new Request(input).url).origin, 'http://' + address);
  return network(input,init);
};
try {
  const { useStore } = await import('../src/store/useStore.ts');
  const { buildBatchManifest, authorizeReadyBatchItems } = await import('../src/lib/batchBuilder.ts');
  const { getRunnerApprovedBatches, persistRunnerBatchExecution, prepareRunnerBatchSelection, checkRunnerBatchItem, verifyRunnerBatchItem } =
    await import('../src/lib/batchRunnerBridge.ts');
  const {getState} = useStore;
  assert.ok(useStore.persist.hasHydrated());
  const at = '2026-01-03T11:00:00.000Z';
  const profile:Profile = {
    name:'Sample Applicant', email:'applicant@example.invalid', phone:'+1 202 555 0146', location:'Rome, Italy',
    headline:'Learning Designer', linkedin:'', portfolio:'', summary:'I design courses for remote teams.',
    skills:[], tools:[], languages:[], experiences:[], education:[], certifications:[], excludeKeywords:[],
    targetTitles:['Learning Designer'], timezone:'Europe/Rome', remoteOnly:true, updatedAt:at
  };
  const settings:Settings = {
    enabledSources:{Fixture:true}, scanOnOpen:false, minScore:40, searchTerms:['learning designer'], proxyUrl:'',
    digestEmail:profile.email, theme:'light', onboardingComplete:true, includeUnknownRemote:true,
    notifyOnNewJobs:false, attachTailoredCv:false,
    standingAnswers:{locationEligibility:'pass',workAuthorisation:'yes',sponsorshipRequired:false,
      availability:'immediate',salaryNotStated:'proceed'}
  };
  const pdf = new jsPDF();
  pdf.setFileId('00112233445566778899AABBCCDDEEFF');
  pdf.setCreationDate(new Date(at));
  pdf.text('Fictional test CV for an isolated application batch',12,16);
  const bytes = Buffer.from(pdf.output('arraybuffer'));
  const cv:CVAsset = {id:'cv-fixture',label:'Sample CV',source:'upload',fileName:'Sample.pdf',active:true,
    category:'lxd',defaultForCategories:['lxd'],profile,createdAt:at,updatedAt:at,
    localDataUrl:'data:application/pdf;base64,'+bytes.toString('base64')};
  const destination = 'https://boards.greenhouse.io/fixture/jobs/7201';
  const job = makeJob({id:'job-7201',externalId:'7201',source:'Fixture',title:'Learning Designer',company:'Fixture',
    url:'https://board.example/jobs/7201',applyUrl:destination,location:'Remote worldwide',status:'saved',
    description:'Work from anywhere in the world. Design self-paced learning experiences.'});
  const draft:ApplicationDraft = {
    id:'application:'+job.id,jobId:job.id,cvAssetId:cv.id,ats:'greenhouse',state:'ready-for-approval',
    answers:(['name','email','phone'] as const).map(id => ({
      id,label:id,value:profile[id],source:'profile',confidence:'high',sensitive:false,requiresApproval:false
    })),
    formAnswers:[{id:'sample',question:'Which tools have you used?',answer:'Figma'}],
    coverLetter:'I design self-paced courses and am applying for the Learning Designer role at Fixture.',
    decision:{selectedCoverLetterId:'sample',ruleScore:1,fallback:false,reasons:[],warnings:[]},
    checks:[],uploads:[],evidence:[],blockers:[],warnings:[],selectedReason:'Fixture',createdAt:at,updatedAt:at
  };
  useStore.setState({profile,settings,jobs:[job],cvs:[cv],applicationDrafts:{[draft.id]:draft},applicationBatches:{}});
  for (const altered of [{...cv,storageSha256:'0'.repeat(64)}, {...cv,size:bytes.length+1}]) {
    const unsafe = await buildBatchManifest(owner,[{job,cv:altered,cvs:[altered],draft,settings}]);
    assert.equal(unsafe.manifest?.items.length ?? 0,0,'changed CV cannot establish its own new trusted hash');
  }
  const built = await buildBatchManifest(owner,[{job,cv,cvs:[cv],draft,settings}]);
  assert.deepEqual(built.excluded,[]);
  assert.ok(built.manifest.items[0].readyForApproval,built.manifest.items[0].blockers.join(', '));
  const manifest = authorizeReadyBatchItems(built.manifest);
  const approval = await approveBatch(manifest,owner);
  const digest = approval.manifestSha256;
  const batchId = 'batch-7201';
  getState().createApplicationBatch({id:batchId,state:'draft',manifest,manifestSha256:digest,
    createdAt:at,updatedAt:at,execution:{[job.id]:{jobId:job.id,status:'queued',updatedAt:at}}});
  assert.equal((await getRunnerApprovedBatches()).length,0);
  assert.ok(getState().approveApplicationBatch(batchId,approval));
  assert.equal((await getRunnerApprovedBatches()).length,1);
  const prepare = () => prepareRunnerBatchSelection(batchId,job.id);
  const changedCv = {...cv,localDataUrl:'data:application/pdf;base64,'+Buffer.concat([bytes,Buffer.from('x')]).toString('base64')};
  useStore.setState({cvs:[changedCv]});
  await assert.rejects(prepare(),/CV bytes/);
  assert.equal(getState().applicationDrafts[draft.id].sendAttempt,undefined);
  useStore.setState({cvs:[cv]});

  const before = getState();
  const unapproved = draft.answers.map(a => ({...a,sensitive:true,requiresApproval:true,approved:false}));
  const newChecks:Partial<ApplicationDraft>[] = [
    {answers:unapproved}, {blockers:['New employer question']},
    {checks:[{key:'location',required:true,label:'Location',status:'blocker',detail:'Changed'}]}
  ];
  for (const patch of newChecks) {
    getState().updateApplicationDraft(draft.id,patch);
    await assert.rejects(prepare(), 'A changed approval requirement must block before preparation');
    assert.equal(getState().applicationDrafts[draft.id].sendAttempt,undefined);
    useStore.setState(before,true);
  }

  const {selection,fileBase64} = await prepare();
  assert.deepEqual(Buffer.from(fileBase64,'base64'),bytes);
  assert.equal(selection.fileSha256,createHash('sha256').update(bytes).digest('hex'));
  assert.equal(selection.email,profile.email);
  assert.equal(selection.url,destination);
  assert.equal(selection.coverLetter,draft.coverLetter);
  await assert.rejects(prepare(),/attempt already exists/);
  const key = await vacancyKey(destination);
  const marker = doc(db,'users',owner,'agent','policy','legacy',key);
  const check = () => checkRunnerBatchItem(batchId,job.id,digest,selection.id);
  const reserve = () => verifyRunnerBatchItem(batchId,job.id,digest,selection.id);
  assert.ok(await check(),'Valid prepared selection must survive preflight');
  assert.ok(await check(),'Preflight cannot consume the reservation');
  assert.equal((await getDocFromServer(marker)).exists(),false);
  assert.equal(await checkRunnerBatchItem(batchId,job.id,digest,'another-id'),false);
  assert.equal(await checkRunnerBatchItem(batchId,job.id,'0'.repeat(64),selection.id),false);
  auth.currentUser.uid = OWNER_UIDS[1];
  assert.equal(await check(),false);
  auth.currentUser.uid = owner;
  browser.__jobPilotWorkspaceHydrated = false;
  assert.equal(await check(),false);
  browser.__jobPilotWorkspaceHydrated = true;

  const prepared = getState();
  const pending = prepared.applicationDrafts[draft.id];
  const edit = (patch:Partial<ApplicationDraft>) => ({applicationDrafts:{[draft.id]:{...pending,...patch}}});
  const batch = prepared.applicationBatches[batchId];
  const execution = batch.execution[job.id];
  const changes:Record<string,Partial<typeof prepared>> = {
    'draft job':edit({jobId:'another'}),
    'pending destination':edit({sendAttempt:{...pending.sendAttempt!,url:destination+'2'}}),
    'execution status':{applicationBatches:{[batchId]:{...batch,execution:{[job.id]:{...execution,status:'confirmed'}}}}},
    'draft status':edit({state:'submission-uncertain'}),
    'approval status':edit({answers:unapproved}),
    'PDF bytes':{cvs:[changedCv]},
    'posting':{jobs:[{...job,description:'Revised posting'}]},
    'destination':{jobs:[{...job,applyUrl:destination+'2'}]},
    'closed':{jobs:[{...job,active:false}]},
    'letter':edit({coverLetter:'Changed'}),
    'answer source':edit({answers:pending.answers.map(a => ({...a,source:'user-entered'}))}),
    'answer text':edit({formAnswers:[{...draft.formAnswers![0],answer:'Changed'}]}),
    'review blocker':edit({blockers:['A required question changed']}),
    'standing permission':{settings:{...settings,standingAnswers:{...settings.standingAnswers!,locationEligibility:'ask'}}},
    'batch state':{applicationBatches:{[batchId]:{...prepared.applicationBatches[batchId],state:'blocked'}}}
  };
  for (const [label,change] of Object.entries(changes)) {
    useStore.setState(change);
    assert.equal(await check(),false,label+' changed before disclosure');
    assert.equal(await reserve(),false,label+' changed before final reservation');
    useStore.setState(prepared,true);
  }
  assert.equal((await getDocFromServer(marker)).exists(),false);
  assert.ok(await check());
  assert.deepEqual((await Promise.all([reserve(),reserve()])).sort(),[false,true]);
  assert.equal((await getDocFromServer(marker)).get('selectionId'),selection.id);
  assert.equal(await reserve(),false,'A replay cannot reserve the same submission');
  assert.equal(getState().jobs[0].status,'saved','A reservation alone cannot mark a job Applied');
  persistRunnerBatchExecution(batchId,{jobId:job.id,status:'uncertain',updatedAt:new Date().toISOString()});
  assert.equal(getState().applicationBatches[batchId].execution[job.id].receiptId, selection.id);
  console.log('Live batch bridge passed synthetic owner approval, fixed PDF, preflight, changes and exclusive reservation.');
} finally {
  stubs.deregister();
  globalThis.fetch = network;
  await deleteApp(app);
}
