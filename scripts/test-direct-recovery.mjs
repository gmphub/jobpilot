import assert from 'node:assert/strict';
import { directRecord, discoveryDue, recoverDirect, sameOpening } from '../cloud/directRecovery.mjs';
import { eligibilityHold, emailTarget, filterKey, jobsForEmail, matches, missingDestination } from '../src/lib/mailEligibility.ts';
import { scoreJob } from '../src/lib/scoring.ts';
import { vacancyKey } from '../src/lib/vacancy.ts';
import { planEmail } from '../src/lib/emailPlan.ts';

globalThis.fetch=async()=>{ throw Error('External requests are disabled'); };
const now=Date.now(),first=new Date(now-60000).toISOString();
const profile={name:'Fixture',email:'fixture@example.invalid',targetTitles:['Product Designer'],
  portfolio:'https://example.org/work',excludeKeywords:[],remoteOnly:true,headline:'Product Designer',
  summary:'I design illustrations.',skills:['Design'],tools:['Figma'],languages:[],experiences:[]};
const settings={enabledSources:{Himalayas:true},minScore:0,searchTerms:profile.targetTitles,includeUnknownRemote:true};
const policy={enabled:true,uid:'user',started:now-120000,generation:'scope',filterKey:await filterKey({profile,settings})};
const description='Remote in Europe. '+Array.from({length:17},(_,i)=>
  'Design component '+i+' with your product designer and engineering colleagues through iterative studies.').join(' ');
const title='Product Designer', company='Cycloid';
const base='https://himalayas.app/companies/cycloid/jobs/product-designer';
const job={id:'himalayas:'+base,source:'Himalayas',title,company,url:base+'?utm_source=api',description,
  remoteScope:'region',location:'Remote, Europe',remoteEvidence:'Remote in Europe',tags:[],status:'new',firstSeenAt:first};
const source={...job,id:'scheduled:'+job.id,description:''};
const url='https://cycloid.jobs.personio.com/job/1234567';
const offer={company,title,location:'Remote in Europe',description,url,applyUrl:url+'/apply'};
const row={...policy,key:await vacancyKey(source.url),jobId:source.id,url:source.url,title,company,
  state:'blocked',reason:missingDestination,questions:[],answers:{}};
assert.ok(directRecord({job}));
assert.ok(sameOpening(job,offer));
assert.equal(await vacancyKey(url),await vacancyKey(offer.applyUrl.replace('.com/','.de/')));
for (const patch of [{company:'Other'}, {title:'Senior '+title},{description:'Unrelated. '.repeat(100)},
  {applyUrl:offer.applyUrl+'?redirect=x'}, {applyUrl:offer.applyUrl.replace('1234567','2345678')},
  {url:url.replace('cycloid','other'),applyUrl:offer.applyUrl.replace('cycloid','other')}])
  assert.equal(sameOpening(job,{...offer,...patch}),false);
async function run({patch={},other=[],rows=[row],offers=[offer],control=policy,records=[{job,first}],deleted=[]}={}) {
  const snapshot={policy:control,rows,state:{jobs:[{...source,...patch},...other],profile,settings,
    deletedJobIds:deleted,irrelevantFeedback:[],applicationDrafts:{},applicationBatches:{}}};
  let saved=0;
  const db={snapshot:()=>snapshot,saveJobs:(s,jobs,links)=>{
    assert.equal(s,snapshot); saved++; snapshot.state.jobs=jobs;
    assert.equal(links.length,1); assert.equal(links[0].from,row.key);
  }};
  const action=()=>recoverDirect({db,records,now,discover:async()=>offers});
  const result=await action();
  assert.equal(result.updated,saved);
  assert.equal((await action()).updated,0);
  return snapshot.state.jobs;
}
const [prior,direct]=await run();
assert.equal(prior.url,source.url);
assert.equal(prior.status,'dismissed');
assert.equal(prior.applyUrl,undefined);
assert.equal(direct.company,company);
assert.equal(direct.url,url);
assert.equal(direct.applyUrl,offer.applyUrl);
assert.equal(direct.description,description);
assert.equal(direct.remoteScope,'region');
assert.equal(await eligibilityHold(direct),undefined);
assert.deepEqual(matches({profile,settings,jobs:[prior,direct],irrelevantFeedback:[]},[prior,direct],policy.started)
  .map(j=>j.id),[direct.id]);
for(const patch of [{applicationUrl:url},{status:'rejected'},{manualImportAt:first},{userStateUpdatedAt:first},
  {applyUrl:offer.applyUrl},{coverLetter:'Owner text'},{active:false},{status:'dismissed'},{firstSeenAt:'2020-01-01'}])
  assert.equal((await run({patch})).length,1);
for(const data of [{control:{...policy,enabled:false}},{control:{...policy,filterKey:'changed'}},{offers:[]},
    {offers:[offer,offer]}, {rows:[]},{deleted:[source.id]},{deleted:[direct.id]},
    {records:[{first,job:{...job,expiresAt:'2020-01-01'}}]}, {records:[{first,job:{...job,source:'LinkedIn alert'}}]},
    {offers:[{...offer,location:'Hybrid, London'}]}])
  assert.equal((await run(data)).length,1);
for (const patch of [{state:'uncertain'},{state:'reserved'},{state:'confirmed'},{state:'queued'},{state:'preparing'},
    {state:'review'},{questions:[{}]},{answers:{owner:'yes'}},{uid:'other'},{reason:'Interview required'},
    {key:'wrong'},{generation:'prior'}]) assert.equal((await run({rows:[{...row,...patch}]})).length,1);
assert.equal((await run({other:[{...direct,id:'another',status:'applied'}]})).length,2);
assert.equal((await run({rows:[row,{...row,jobId:'alias',url,company:'different',state:'reserved'}]})).length,1);

const hybrid=await run({offers:[{...offer,location:'Remote / hybrid, Belgium'}]});
assert.equal(hybrid.length,1);
assert.equal(hybrid[0].status,'dismissed');
assert.equal(hybrid[0].applyUrl,undefined);
const agency='https://j-recruit.careers-page.com/jobs/12345678-1000-4000-abcd-000000000001';
const mail={...direct,id:'employer:'+agency.slice(8),company:'J-Recruit Recruitment Agency',url:agency,applyUrl:undefined,
  location:'Remote, Poland',description:description+' How to Apply Send your CV and design portfolio via any of the channels below: Email: vacancy@j-recruit.com WhatsApp/Telegram: +1000000000 WeChat: Agency'};
const hold=await eligibilityHold(mail);
assert.equal(hold?.state,'review');
const approval={[hold.questions[0].id]:hold.questions[0].options[0]};
assert.equal(await eligibilityHold(mail,approval),undefined);
assert.equal((await eligibilityHold({...mail,description:mail.description+' New condition'},approval)).state,'review');
const email=emailTarget(mail);
// Compact workspace rows can retain a full email invitation without tags.
// Check the actual sender's rescore path without restoring anything from history.
const {tags, ...untagged} = mail;
const {description:omitted, ...compact} = untagged;
const sender = jobs => jobsForEmail({jobs,profile,settings,deletedJobIds:[],irrelevantFeedback:[],
  applicationDrafts:{},applicationBatches:{}},[],policy.started);
assert.deepEqual(emailTarget(untagged),email);
assert.deepEqual(sender([untagged]).map(job=>job.id),[mail.id]);
assert.equal(emailTarget(compact),undefined);
assert.deepEqual(sender([compact]),[]);
const score = job => scoreJob(job,{...profile,skills:[...profile.skills,'undefined']},settings);
assert.deepEqual(score(untagged),score({...untagged,tags:[]}));
assert.deepEqual(score(compact),score({...compact,tags:[],description:''}));
assert.deepEqual(score({...compact,salary:'€65k'}),score({...compact,salary:'€65k',tags:[],description:''}));
const plan=planEmail(email,profile,{workCountry:'Italy'},{});
assert.equal(plan.state,'ready');
assert.equal(plan.attachCV,true);
assert.match(plan.body,/based in Italy/);
assert.ok(plan.body.includes(profile.portfolio));
for (const desc of [mail.description+' CC: other@example.org',mail.description+' and a passport',
    mail.description.replace('vacancy@','privacy@'),mail.description.replace('j-recruit.com','j-recruit.com.invalid'),
    'Do not send your CV. '+mail.description])
  assert.notEqual(planEmail({...email,description:desc},profile,{},{}).state,'ready');
assert.equal((await eligibilityHold({...direct,description:description+' Shipped PC games and Unreal Engine required.'})).state,'review');
console.log('PASS independent employer match, preserved board, route conflicts, live filters, eligibility review, portfolio disclosure and replay protection');

const check={at:now,revision:'r1',cursor:'same',checked:0};
const due=(last,seconds,cursor='same',revision='r1')=>discoveryDue(last,now+seconds*1000,revision,cursor);
assert.ok(due(undefined,0));
assert.ok(!due(check,10));
assert.ok(due(check,10,'new'));
assert.ok(!due({...check,checked:1},300,'new'));
assert.ok(due({...check,checked:1},3600));
assert.ok(due(check,1,'same','r2'));
for (const [failures,seconds] of [[1,300],[2,600],[3,1200],[4,2400],[5,3600],[10,3600]]) {
  const failed={...check,error:true,failures};
  assert.ok(!due(failed,seconds-1,'new'));
  assert.ok(due(failed,seconds));
}
const phases=[];
let locked=false;
const raced={snapshot:()=>({policy,rows:[locked?{...row,state:'reserved'}:row],
  state:{jobs:[source],profile,settings}}),saveJobs:()=>{locked=true;throw Error('conflict');}};
const attempt=()=>recoverDirect({db:raced,records:[{first,job}],now,discover:async()=>[offer],stage:x=>phases.push(x)});
await assert.rejects(attempt,/conflict/);
assert.equal(phases.at(-1),'save');
assert.deepEqual(await attempt(),{checked:0,updated:0});
assert.equal(phases.filter(x=>x==='save').length,1);
console.log('PASS discovery backoff, newly blocked listings, and rechecking the reservation after a race');
