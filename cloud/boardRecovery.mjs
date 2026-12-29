// Recheck a bounded set of public metadata-only board links outside the
// browser. Only the authenticated workspace may retain employer copy.
import { employerEvidence } from '../scripts/board-destinations.mjs';
import { filterKey, manualApplicationOwns, matches, preflight, publishedJobs, restricted } from '../src/lib/mailEligibility.ts';
import { roleKey, vacancyKey } from '../src/lib/vacancy.ts';

const idOf = id => id?.replace(/^scheduled:/,'');
const same = (a,b) => a.url===b.url && a.title===b.title && a.company===b.company &&
  (idOf(a.id)===idOf(b.id) || idOf(a.latestSourceId)===idOf(b.id));
const preview = text => !text?.trim() || /^Metadata-only listing\./i.test(text);
export function boardRecord({job,restricted}) {
  return job?.url?.startsWith('https://jobs.uxjobs.io/jobs/') &&
    (restricted || (job.source==='UX Jobs' && preview(job.description) && job.active!==false));
}
export async function recoverBoards({db,records,request=fetch,now=Date.now(),offset=0}) {
  const sources=records.filter(boardRecord);
  const empty={changed:0,checked:0,next:0};
  if (!sources.length) return empty;
  const snap=await db.snapshot();
  const {policy,rows}=snap;
  const state={...snap.state,applicationDrafts:snap.state.applicationDrafts??{},
    applicationBatches:snap.state.applicationBatches??{},deletedJobIds:snap.state.deletedJobIds??[],
    irrelevantFeedback:snap.state.irrelevantFeedback??[]};
  if (!policy.enabled || policy.filterKey!==await filterKey(state)) return empty;
  const exclusions=new Set();
  const history=publishedJobs(sources,exclusions);
  const jobs=new Map(state.jobs.map(j=>[j.id,j]));
  const known=new Set(state.jobs.map(roleKey));
  const pending=history.filter(j=>!known.has(roleKey(j)) && !jobs.has(j.id));
  const candidates=[...state.jobs,...pending].filter(j=>
    j.source==='UX Jobs' && j.status==='new' && j.active!==false && !j.applicationUrl && !j.manualImportAt &&
    !state.deletedJobIds.includes(j.id) && !state.deletedJobIds.includes(idOf(j.id)) &&
    !manualApplicationOwns(j,state) && !/\brise(?:\s*data\s*labs)?\b/i.test(j.company) &&
    sources.some(r=>same(j,r.job)) && !rows.some(r=>(r.jobId===j.id || r.url===j.url || r.url===j.applyUrl) &&
      (r.uid!==policy.uid || r.started!==policy.started || !['queued','blocked'].includes(r.state) ||
        r.questions?.length || Object.keys(r.answers??{}).length ||
        (r.state==='blocked' && !/^(?:The posting needs a full description\.|Verify and save the exact employer link)/.test(r.reason)))));
  const date=new Date(now).toISOString();
  const selected=matches(state,candidates.map(j=>({...j,tags:j.tags??[],description:j.description??''})),policy.started);
  const links=[];
  let changed=0;
  function exclude(job,reason) {
    if (!jobs.has(job.id)) return;
    jobs.set(job.id,{...job,status:'dismissed',remoteScope:'country',userStateUpdatedAt:date,
      timeline:[...(job.timeline??[]),{id:'restriction-'+date,date,label:reason}]});
    changed++;
  }
  for (const matched of selected) {
    const job=jobs.get(matched.id)??matched;
    const refs=sources.filter(r=>same(job,r.job));
    if (refs.length!==1) continue;
    if (restricted(job,exclusions)) {
      exclude(job,'The listing explicitly restricts where applicants can work.');
      continue;
    }
    const source=refs[0].job;
    if (!preview(job.description) || job.capturedDescriptionAt || refs[0].restricted ||
        (job.applyUrl && source.applyUrl && source.applyUrl!==job.applyUrl)) continue;
    links.push({job,source});
  }
  const start=offset<links.length?offset:0;
  const batch=links.slice(start,start+3);
  for (const {job,source} of batch) {
    // No private fields, credentials or user-entered URLs go to a provider.
    const {applyUrl,description,restriction}=await employerEvidence(source,request);
    if (restriction) {
      if (!job.applyUrl || job.applyUrl===source.applyUrl) exclude(job,restriction);
      continue;
    }
    if (!applyUrl || (job.applyUrl && job.applyUrl!==applyUrl) || (!description && job.applyUrl)) continue;
    const key=await vacancyKey(applyUrl);
    if (rows.some(row=>row.key===key && (row.jobId!==job.id || row.title!==job.title ||
        row.company!==job.company || row.url!==applyUrl))) continue;
    const upgraded={...job,applyUrl,...(description ? {description,capturedDescriptionAt:date} : {})};
    if (preflight(upgraded,state)) continue;
    jobs.set(job.id,upgraded);
    changed++;
  }
  if (changed) await db.saveJobs(snap,[...jobs.values()]);
  return {changed,checked:batch.length,next:start+batch.length<links.length?start+batch.length:0};
}
