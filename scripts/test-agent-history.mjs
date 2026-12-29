import assert from 'node:assert/strict';
import { buildHistory } from './agent-history.mjs';
import { validateFeed } from './validate-feed.mjs';
import { activity } from '../cloud/schedule.mjs';

const now = Date.parse('2026-03-05T12:00:00Z');
const at = hours => new Date(now - hours * 3600000).toISOString();
const role = {id:'linkedin:900001', title:'Instructional Designer', company:'Classroom',
  url:'https://www.linkedin.com/jobs/view/900001', source:'LinkedIn alert', score:75,
  description:'Remote instructional design', remoteScope:'unknown'};
const restricted = {...role, remoteScope:'country', remoteEvidence:'Requires US residence.'};
const empty = {generatedAt:at(1), minScore:40, fetched:1, eligible:0, unknownRemoteCandidates:0,
  count:0, unknownRemoteCount:0, sources:[{name:role.source,status:'ok',count:1}],
  sourceErrorCount:0, sourceErrors:[], jobs:[], unknownRemoteJobs:[]};
const initial = {...empty,generatedAt:at(2), unknownRemoteCandidates:1,unknownRemoteCount:1,unknownRemoteJobs:[role]};
const update = {...empty,restrictedJobs:[restricted]};
validateFeed(update,initial,now);
for (const invalid of [null, [], {}, [{...restricted,company:''}], [{...restricted,id:undefined}],
  [role], [{...restricted,applyUrl:'https://jobs.lever.co/classroom/role'}],
  [{...restricted,profile:'private'}]]) {
  assert.throws(()=>validateFeed({...update,restrictedJobs:invalid},initial,now));
}

const active = buildHistory([initial],now);
const guarded = buildHistory([initial,update,{...initial,generatedAt:at(0)}],now);
assert.equal(guarded.length,1);
assert.deepEqual(guarded[0],{first:initial.generatedAt, restricted:true,
  job:{id:role.id,title:role.title,company:role.company,url:role.url,active:false,remoteScope:'country'}});
assert.notEqual(activity(active,at(3),now),activity(guarded,at(3),now),'the cloud sees the explicit change');
for (const patch of [{id:'another'}, {title:'Designer'}, {company:'Different'}, {url:role.url+'2'}]) {
  const unrelated = {...update,restrictedJobs:[{...restricted,...patch}]};
  assert.deepEqual(buildHistory([initial,unrelated],now).filter(r=>!r.restricted),active);
}
assert.deepEqual(buildHistory([{...update,generatedAt:at(169)},initial],now),active);
assert.deepEqual(buildHistory([initial,{...update,restrictedJobs:[role]}],now),active);
assert.equal(role.remoteScope,'unknown');
console.log('Public history respects exact restrictions, stale snapshots, distinct roles and the cloud wake signal.');
