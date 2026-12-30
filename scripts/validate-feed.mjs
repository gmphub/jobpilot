import assert from 'node:assert/strict';
import { scheduledEmployerUrl, usableScheduledSnapshot } from '../public/automation/scan.mjs';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const allowedJob = new Set(('active applyUrl company companyLogo curatedExpiresAt curatedVerifiedAt description employmentType expiresAt externalId id location matchedKeywords missingKeywords postedAt remoteEvidence remoteScope salary score source sourceUrl tags title url verdict').split(' '));
const allowedSource = new Set('count emails entries name status unknownRemoteCount visibleCount message'.split(' '));
const counts = ['fetched','eligible','unknownRemoteCandidates','unknownRemoteCount','count','sourceErrorCount'];
const allowedRoot = new Set([...counts,'generatedAt','minScore','sourceErrors','sources','jobs','unknownRemoteJobs','restrictedJobs']);
function fields(record, allowed) {
  assert(record && typeof record === 'object' && !Array.isArray(record));
  for (const key of Object.keys(record)) assert(allowed.has(key),'Unexpected snapshot field: '+key);
}
const strings = a => Array.isArray(a) && a.every(s => typeof s === 'string');
const count = n => Number.isSafeInteger(n) && n >= 0;
export function validateFeed(feed, previous, now=Date.now()) {
  fields(feed,allowedRoot);
  const time=Date.parse(feed.generatedAt);
  assert(Number.isFinite(time) && time<=now+300000,'Invalid generation time');
  if (previous) {
    assert(time>Date.parse(previous.generatedAt),'Feed must advance');
    assert(now-time<24*3600000,'Snapshot is stale');
  }
  assert(count(feed.minScore) && feed.minScore<=100);
  for (const key of counts) assert(count(feed[key]),key);
  assert(strings(feed.sourceErrors) && feed.sourceErrorCount===feed.sourceErrors.length);
  assert(Array.isArray(feed.sources) && feed.sources.some(s=>s.status==='ok' && s.count>0),'No productive source');
  for(const s of feed.sources) {
    fields(s,allowedSource);
    assert(typeof s.name==='string' && s.name && ['ok','error'].includes(s.status));
    for(const k of ['count','visibleCount','unknownRemoteCount','emails','entries']) if(k in s) assert(count(s[k]));
    if('message' in s) assert(typeof s.message==='string');
  }
  assert.equal(feed.sources.filter(s=>s.status==='error').length,feed.sourceErrorCount);
  assert(Array.isArray(feed.jobs) && feed.count===feed.jobs.length && feed.count<=feed.eligible);
  assert(Array.isArray(feed.unknownRemoteJobs) && feed.unknownRemoteCount===feed.unknownRemoteJobs.length && feed.unknownRemoteCount<=feed.unknownRemoteCandidates);
  const restricted = feed.restrictedJobs;
  assert(restricted === undefined || (Array.isArray(restricted) && restricted.length > 0), 'Invalid restricted jobs');
  for (const job of restricted ?? []) {
    assert(job && job.remoteScope === 'country' && !('applyUrl' in job), 'Invalid restriction');
    for (const k of ['id','company']) assert(typeof job[k] === 'string' && job[k].trim(), k);
  }
  for (const job of [...feed.jobs,...feed.unknownRemoteJobs,...(restricted ?? [])]) {
    fields(job,allowedJob);
    if ('expiresAt' in job) assert(job.source==='Himalayas' && typeof job.expiresAt==='string' && Number.isFinite(Date.parse(job.expiresAt)), 'Invalid listing expiry');
    if ('applyUrl' in job) assert(scheduledEmployerUrl(job), 'Unverified scheduled employer link');
    for(const k of ['title','description','source','url']) assert(typeof job[k]==='string' && job[k].trim(),k);
    assert(['https:','http:'].includes(new URL(job.url).protocol));
    assert(count(job.score) && job.score>=feed.minScore && job.score<=100);
    for(const [k,v] of Object.entries(job)) {
      if(['tags','matchedKeywords','missingKeywords'].includes(k)) assert(strings(v),k);
      else assert(v===null || ['string','number','boolean'].includes(typeof v),k);
    }
  }
  // Never publish a valid-looking JSON artifact that would make every
  // browser reject the update. Preserve specific diagnostics above.
  assert(usableScheduledSnapshot(feed, now), 'Snapshot is incompatible with the JobPilot feed reader');
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  const read=file=>JSON.parse(readFileSync(file,'utf8'));
  validateFeed(read(process.argv[2]),process.argv[3] && read(process.argv[3]));
  console.log('Validated feed structure, scores, source health and counts');
}
