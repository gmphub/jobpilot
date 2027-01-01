// An independent employer vacancy is never a replacement URL on a board.
// Only reconcile exact syndicated copies after BOTH listings pass the filters.
import { employerOpenings } from '../scripts/direct-employers.mjs';
import { filterKey, manualApplicationOwns, matches, missingDestination, preflight, restricted,
  publishedJobs } from '../src/lib/mailEligibility.ts';
import { applicationPortalKey, posting } from '../src/lib/posting.ts';
import { publicBoardPage } from '../src/lib/verifiedEmployerLinks.ts';
import { italyRemoteEligibility } from '../src/lib/scoring.ts';
import { vacancyIdentity, vacancyKey } from '../src/lib/vacancy.ts';
import { byEmailOnly } from '../src/lib/emailApplication.ts';

const clean = value => String(value ?? '').normalize('NFKD').toLowerCase()
  .replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9]+/g,' ').trim();
const title = text => clean(text).replace(/ remote$/, '');
const idOf = key => key?.replace(/^scheduled:/,'');
const tenants = new Map([
  ['cycloid.jobs.personio.de','cycloid'], ['cycloid.jobs.personio.com','cycloid'],
  ['aikidosecurity.recruitee.com','aikido security'],
  ['j-recruit.careers-page.com','j recruit recruitment agency'],
  ['www.careers-page.com','axiom recruit'], ['prismstudio.bamboohr.com','prism studio']
]);
const boards = new Set(['Himalayas','Jobicy','We Work Remotely']);
export function directRecord({job}) {
  return !!job && boards.has(job.source) && !!publicBoardPage(job) &&
    (job.company === 'Recruitee' || [...tenants.values()].includes(clean(job.company)));
}
function identity(raw) {
  return applicationPortalKey(raw) ?? (posting(raw)?.site === 'bamboohr' ? posting(raw).key : undefined);
}

function verified(opening) {
  try {
    const {url,applyUrl,company,description,location,title} = opening;
    if (![url,applyUrl,company,description,location,title].every(s => typeof s === 'string' && s.trim()) ||
        description.length < 400 || description.length > 32000 || title.length > 150) return false;
    const site = new URL(url);
    if (tenants.get(site.hostname) !== clean(company) || !identity(url) || identity(url)!==identity(applyUrl) ||
        [url,applyUrl].some(s=>!s.startsWith(site.origin+'/') || /[?#%\\\s]/.test(s) || s!==new URL(s).href)) return false;
    if (site.hostname === 'www.careers-page.com' && !site.pathname.startsWith('/axiom-recruit/job/')) return false;
    return applyUrl === url.replace(/\/$/,'') +
      (site.hostname.endsWith('.bamboohr.com') ? '' : site.hostname.endsWith('.recruitee.com') ? '/c/new' : '/apply');
  } catch { return false; }
}

// Require distributed evidence, not a few shared keywords or boilerplate.
// A job platform listed in the employer field needs the actual name in the body.
export function sameOpening(board, offer) {
  if (!verified(offer) || title(board.title)!==title(offer.title)) return false;
  const company=clean(offer.company), body=clean(board.description);
  if (clean(board.company)!==company &&
      !(board.company==='Recruitee' && new URL(offer.url).hostname.endsWith('.recruitee.com') &&
        company==='aikido security' && /\baikido\b/.test(body))) return false;
  const text=' '+clean(offer.description)+' ';
  const words=body.split(' ');
  if (words.length<70) return false;
  let found=0, total=0;
  const distinct=new Set();
  for(let i=0;i+10<=words.length;i+=10) {
    const phrase=words.slice(i,i+10).join(' ');
    if (distinct.has(phrase)) continue;
    distinct.add(phrase);
    total++;
    if (text.includes(' '+phrase+' ')) found++;
  }
  return found>=6 && found>=total*0.75;
}

function untouched(job,state,rows,policy) {
  if (job.applyUrl || job.applicationUrl || job.applicationDraftId || job.manualImportAt ||
      job.capturedDescriptionAt || job.letterSavedFor || job.selectedCvId || job.tailoredCvId ||
      (job.coverLetter && !job.timeline?.some(e=>e.label?.startsWith('Cover letter auto-drafted'))) ||
      job.notes || job.research || job.contacts?.length || job.userStateUpdatedAt ||
      job.opportunityChannel==='freelance' || manualApplicationOwns(job,state) ||
      state.deletedJobIds.some(id=>idOf(id)===idOf(job.id))) return false;
  const old=rows.filter(r=>r.jobId===job.id || r.url===job.url);
  return old.length===1 && old.every(r=>r.uid===policy.uid && r.started===policy.started && r.generation===policy.generation &&
    r.jobId===job.id && r.url===job.url && r.company===job.company && r.title===job.title &&
    r.state==='blocked' && r.reason?.startsWith(missingDestination) && !r.questions?.length &&
    !Object.keys(r.answers??{}).length);
}

// Do not cache a failed read or concurrent update as an hour of success.
// A failed pass has no authority to send. Re-read all locks on each retry.
export function discoveryDue(last, now, revision, cursor) {
  if (!last || last.revision!==revision || !Number.isFinite(last.at)) return true;
  if (last.error) return now-last.at >= Math.min(3600000,300000*2**Math.min(4,Math.max(0,(last.failures??1)-1)));
  // A queue can acquire its missing-link rows just after the empty pass.
  // Empty passes perform no catalogue reads.
  return now-last.at>=3600000 || (last.checked===0 && cursor!==last.cursor);
}

export async function recoverDirect({db,records,now=Date.now(),request=fetch,discover=employerOpenings,
  stage=()=>{}}) {
  const sources=records.filter(directRecord);
  const none={checked:0,updated:0};
  if (!sources.length) return none;
  stage('snapshot');
  const snap=await db.snapshot();
  stage('selection');
  const {policy,rows}=snap;
  const state={...snap.state,applicationDrafts:snap.state.applicationDrafts??{},
    applicationBatches:snap.state.applicationBatches??{},deletedJobIds:snap.state.deletedJobIds??[],
    irrelevantFeedback:snap.state.irrelevantFeedback??[]};
  if (!policy.enabled || policy.filterKey!==await filterKey(state) ||
      state.settings.enabledSources['Employer careers']===false) return none;
  const exclusions=new Set();
  const sourceJobs=publishedJobs(sources,exclusions);
  const candidates=[];
  for (const job of state.jobs) {
    if (!boards.has(job.source) || job.status!=='new' || job.active===false ||
        !untouched(job,state,rows,policy) || restricted(job,exclusions)) continue;
    const matchesSource=sourceJobs.filter(j=>j.source===job.source && j.company===job.company &&
      j.title===job.title && j.url===job.url && (idOf(j.id)===idOf(job.id) || idOf(j.id)===idOf(job.latestSourceId)));
    if (rows.find(r=>r.jobId===job.id)?.key!==await vacancyKey(job.url) || matchesSource.length!==1 || matchesSource[0].applyUrl || matchesSource[0].active===false) continue;
    const source=matchesSource[0];
    if (job.description && clean(job.description)!==clean(source.description)) continue;
    if (source.expiresAt && !(Date.parse(source.expiresAt)>now)) continue;
    candidates.push({...job,tags:job.tags??[],description:source.description});
  }
  const eligible=matches(state,candidates,policy.started);
  if (!eligible.length) return none;
  stage('catalogues');
  const openings=await discover(request);
  stage('matching');
  const jobs=new Map(state.jobs.map(j=>[j.id,j]));
  const links=[];
  const date=new Date(now).toISOString();
  for (const board of eligible) {
    const choices=openings.filter(o=>sameOpening(board,o));
    if (choices.length!==1) continue;
    const opening=choices[0];
    if (eligible.filter(j=>sameOpening(j,opening)).length!==1) continue;
    const {company,title:role,url,applyUrl,location,description}=opening;
    const key=identity(url);
    const id='employer:'+key;
    const rowKey=await vacancyKey(applyUrl);
    const sameRole=j=>clean(j.company)===clean(company) && title(j.title)===title(role);
    if (state.deletedJobIds.includes(id) || jobs.has(id) ||
        rows.some(r=>r.jobId!==board.id && (sameRole(r) || r.key===rowKey || vacancyIdentity(r.url)===key)) ||
        [...jobs.values()].some(j=>j.id!==board.id && (sameRole(j) ||
          [j.url,j.applyUrl,j.applicationUrl,...(j.applicationAliases??[])].some(u=>u && vacancyIdentity(u)===key)))) continue;
    // Keep the publication and Apply destination intact on the archived
    // board copy. Build the first-party vacancy only from employer evidence.
    const remoteEvidence=description.split(/[\n.!?]+/).find(s=>
      /\b(?:remote|located|based|work)\b/i.test(s) && /\b(?:europe|european|eu|emea|italy)\b/i.test(s))?.trim()??'';
    const direct={id,externalId:key,source:'Employer careers',company,title:role,url,
      ...(!byEmailOnly(description) ? {applyUrl} : {}),location,description,
      remoteScope:'unknown',remoteEvidence:remoteEvidence.slice(0,320),tags:[],status:'new',
      active:true,firstSeenAt:board.firstSeenAt,fetchedAt:date,capturedDescriptionAt:date,
      notes:'',research:'',contacts:[],timeline:[]};
    const geo=italyRemoteEligibility(direct);
    if (state.profile.remoteOnly && geo.reason==='onsite' && location.startsWith('Remote / hybrid, ')) {
      // The public copy omitted the employer's work-mode restriction. Keep
      // the original record and audit row, without a new application target.
      const prior=jobs.get(board.id);
      jobs.set(board.id,{...prior,status:'dismissed',userStateUpdatedAt:date,
        timeline:[...(prior.timeline??[]),{id:'restriction-'+date,date,
          label:'Employer also lists hybrid work. Excluded by the remote-only filter. '+url}]});
      links.push({from:await vacancyKey(board.url),to:rowKey});
      continue;
    }
    if (geo.reason==='ok: region covers Europe') direct.remoteScope='region';
    if (geo.reason==='ok: worldwide') direct.remoteScope='worldwide';
    if (preflight(direct,state) || !matches(state,[direct],policy.started).length) continue;
    const prior=jobs.get(board.id);
    jobs.set(board.id,{...prior,status:'dismissed',userStateUpdatedAt:date,
      timeline:[...(prior.timeline??[]),{id:'syndicated-'+date,date,label:'Duplicate of a verified employer listing: '+url}]});
    jobs.set(id,direct);
    links.push({from:await vacancyKey(board.url),to:rowKey});
  }
  const updated=links.length;
  stage('save');
  if (updated) await db.saveJobs(snap,[...jobs.values()],links);
  return {checked:eligible.length,updated};
}
