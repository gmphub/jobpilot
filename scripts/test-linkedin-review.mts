import assert from 'node:assert/strict';
import type { AppState, Job } from '../src/types';
import type { AgentPolicy, AgentRow } from '../src/lib/agentQueue.ts';
import { DEFAULT_APPLICATION_ASSET_CONFIG } from '../src/lib/applicationAssistant.ts';
import { defaultProfile, defaultSettings } from '../src/store/workspaceMigration.ts';
import { applicationInbox } from '../src/lib/applicationInbox.ts';
import { linkedInReviewView, linkedInReviews, isLinkedInRow } from '../src/lib/linkedInReview.ts';
import { recoverHistory } from '../src/lib/mailEligibility.ts';
import { scheduledJobsFromSnapshot } from '../src/lib/scheduledFeed.ts';
import { destinationProblem } from '../src/lib/vacancy.ts';

// No real queue, browser, auth or requests. All timestamps follow one activation.
const now = Date.now();
const first = new Date(now - 5000).toISOString();
const policy: AgentPolicy = {enabled:true, uid:'test', started:now-6000, filterKey:'test', generation:'test'};
function listing(id: string) {
  return scheduledJobsFromSnapshot({ generatedAt:first, jobs:[{
    id:'linkedin:'+id, source:'LinkedIn alert', title:'Senior Instructional Designer', company:'Test Studio',
    description:'LinkedIn job alert match. Remote worldwide. The alert email carries no job description.',
    location:'Remote worldwide', remoteScope:'worldwide', employmentType:'full-time',
    url:'https://www.linkedin.com/jobs/view/'+id, tags:['LinkedIn Easy Apply']
  }] })[0];
}
function row(job: Job): AgentRow {
  return { uid:policy.uid, started:policy.started, generation:policy.generation, key:'row-'+job.id,
    company:job.company, title:job.title, jobId:job.id, url:job.url, discovered:Date.parse(first),
    updated:now-1000, token:'', leaseUntil:0, state:'blocked', questions:[], answers:{},
    reason:destinationProblem(job)! };
}
const job = listing('123456789');
const task = row(job);
const profile = {...defaultProfile, jobSearch:{titles:['instructional'], levels:['senior'], types:['full-time'], confirmedRemoteOnly:true}};
const state: AppState = {
  profile, jobs:[job], settings:{...defaultSettings,minScore:0}, preps:{}, cvs:[], applicationDrafts:{},
  applicationBatches:{}, applicationRules:[], applicationAssetConfig:DEFAULT_APPLICATION_ASSET_CONFIG,
  irrelevantFeedback:[], deletedJobIds:[], deletedCvIds:[]
};
{
  const owner = {...job, tags:['Personal tag'], description:'Saved owner text', capturedDescriptionAt:first};
  const upgrade = recoverHistory({...state,jobs:[owner]},[job],policy.started);
  assert.deepEqual(upgrade,[{...owner,tags:['Personal tag','LinkedIn Easy Apply']}]);
  assert.deepEqual(recoverHistory({...state,jobs:upgrade},[job],policy.started),[]);
  assert.deepEqual(recoverHistory({...state,jobs:upgrade},[{...job,tags:['LinkedIn job alert']}],policy.started),[owner]);
  assert.deepEqual(recoverHistory({...state,jobs:[{...owner,status:'applied'}]},[job],policy.started),[]);
  assert.deepEqual(recoverHistory({...state,jobs:[owner]},[{...job,title:'Different role'}],policy.started),[]);
}
const before = structuredClone({state,task,policy});
function review(change: Partial<AppState> = {}, rows = [task], grant = policy) {
  return linkedInReviews({...state,...change},rows,grant);
}
const current = review();
assert.equal(current.size,1);
assert.equal(current.get(task.key)?.easyApply,true);
assert.ok(current.get(task.key)?.job.score?.total);
assert.deepEqual({state,task,policy},before,'the selector must not mutate evidence or queue state');
assert.equal(review({jobs:[{...job,tags:['Other'],description:'Easy Apply in body only'}]}).get(task.key)?.easyApply,false);
assert.equal(review({jobs:[{...job,tags:undefined,description:undefined} as unknown as Job]}).get(task.key)?.easyApply,false);
assert.equal(review({},[task],{...policy,generation:'resumed'}).size,1,'an unchanged activation survives a pause and resume');
for (const url of [job.url,'https://it.linkedin.com/jobs/search','https://lnkd.in/abc','http://linkedin.com:80/'])
  assert.equal(isLinkedInRow({url}),true);
for (const url of ['https://linkedin.com.bad.test','https://linkedin.com@example.test','bad'])
  assert.equal(isLinkedInRow({url}),false);

for (const url of [job.url+'?currentJobId=234567890',job.url+'#fragment',job.url.replace('https:','http:'),
    job.url.replace('www.','bad@www.'),job.url.replace('123456789','234567890'),job.url.replace('linkedin.com','linkedin.com.example.test')]) {
  assert.equal(review({jobs:[{...job,url}]},[{...task,url}]).size,0,url);
}
for (const change of [{enabled:false},{uid:'different'},{started:now-8000}]) {
  assert.equal(review({},[task],{...policy,...change}).size,0);
}
for (const change of [{uid:'another'}, {title:'Someone else'}, {company:'Different'}, {jobId:'missing'},
    {discovered:now-9000}, {updated:now-9000}, {reason:'Other problem'}, {answers:{one:'Yes'}}]) {
  assert.equal(review({},[{...task,...change}]).size,0);
}
for (const state of ['queued','preparing','reserved','uncertain','confirmed','review','excluded'] as const) {
  assert.equal(review({},[{...task,state}]).size,0);
}
for (const change of [{titles:['research']},{levels:['junior']},{types:['contract']}])
  assert.equal(review({profile:{...profile,jobSearch:{...profile.jobSearch,...change}}}).size,0);
assert.equal(review({settings:{...state.settings,minScore:100}}).size,0);
assert.equal(review({settings:{...state.settings,enabledSources:{'LinkedIn alert':false}}}).size,0);
assert.equal(review({settings:{...state.settings,standingAnswers:{...defaultSettings.standingAnswers!,locationEligibility:'blocker'}}}).size,0);
assert.equal(review({deletedJobIds:[job.id]}).size,0);
assert.equal(review({jobs:[job,job]}).size,0);
assert.equal(review({},[task,task]).size,0);
assert.equal(review({profile:{...profile,excludeKeywords:['instructional']}}).size,0);
assert.equal(review({irrelevantFeedback:[{jobId:job.id,company:job.company,title:job.title,titleSignals:[],createdAt:first}]}).size,0);
const unknown = {...job,location:'Remote',description:'Remote.',remoteScope:'unknown' as const,remoteEvidence:''};
assert.equal(review({jobs:[unknown]}).size,0);
assert.equal(review({jobs:[unknown],profile:defaultProfile,settings:{...state.settings,includeUnknownRemote:false}}).size,0);
const ats = 'https://jobs.lever.co/teststudio/job-1';
const invalid: Partial<Job>[] = [
  {active:false}, {expiresAt:first}, {expiresAt:'invalid'}, {source:'Another board'}, {externalId:'987654321'},
  {status:'applied'}, {status:'rejected'}, {status:'dismissed'}, {status:'tailoring'}, {status:'saved'},
  {applicationUrl:job.url}, {manualImportAt:first}, {applicationDraftId:'draft'}, {applyUrl:ats},
  {applyUrl:job.url}, {firstSeenAt:new Date(now-9000).toISOString()}, {firstSeenAt:new Date(now+60000).toISOString()},
  {description:'Please apply by email to careers@example.test.'},
  {description:'Applicants must reside in the United States.',capturedDescriptionAt:first},
  {description:'Senior Instructional Designer at Test Studio, apply here '+ats,capturedDescriptionAt:first}
];
for (const change of invalid) assert.equal(review({jobs:[{...job,...change}]}).size,0,JSON.stringify(change));
const other = listing('234567890');
const alias = {...other, company:'TEST-STUDIO', title:'Senior instructional designer'};
const unmarked = {...other,tags:[]};
for (const pair of [[job,unmarked],[unmarked,job]]) {
  const rows = pair.map(row);
  const result = review({jobs:pair},rows);
  const {hidden} = linkedInReviewView({...state,jobs:pair},rows,policy);
  const inbox = applicationInbox(pair,{uid:policy.uid,policy,scope:policy.filterKey,rows,hiddenReviews:hidden,covered:new Set()});
  assert.equal(inbox.review,1);
  assert.deepEqual(inbox.select(pair),[],'a hidden alias must not return to Job Feed');
  assert.deepEqual([...result.keys()],[task.key],'prefer a badge once per role regardless of queue order');
}
for (const change of [{applyUrl:ats},{applicationDraftId:'draft'},{applicationUrl:ats}]) {
  assert.equal(review({jobs:[job,{...alias,...change}]}).size,0,'suppress a cross-board conflict before enqueue');
}
for (const state of ['queued','preparing','review','reserved','uncertain','confirmed'] as const) {
  const peer = {...row(alias),url:ats,state,reason:''};
  assert.equal(review({},[task,peer]).size,0,state);
  if (['reserved','uncertain','confirmed'].includes(state))
    assert.equal(review({},[task,{...peer,started:policy.started-1}]).size,0);
}
assert.equal(review({},[task,{...task,key:'other',company:'Changed',state:'reserved'}]).size,0);
assert.equal(review({jobs:[job,{...other,company:'Another employer',applicationUrl:ats}]}).size,1);
assert.equal(review({jobs:[job,{...other,applicationAliases:[job.url],company:'Other',status:'applied'}]}).size,0);
console.log('LinkedIn review passed current matching, badge provenance, manual status, duplicate locks and employer routing.');
