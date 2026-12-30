import { createMailStore } from '../mailStore.mts';
import { linkedInPrep } from '../../src/lib/linkedInPrep';
import { linkedInReviews } from '../../src/lib/linkedInReview';
import { eligibilityHold, matches as preferenceMatches, filterKey, type HistoryRecord } from '../../src/lib/mailEligibility';
import { roleReservationKey } from '../../src/lib/roleReservation';
import { scheduledJobsFromSnapshot } from '../../src/lib/scheduledFeed';
import type { AppState } from '../../src/types';
import { vacancyKey } from '../../src/lib/vacancy';
import { publicBoardPage } from '../../src/lib/verifiedEmployerLinks';

type Store = {
  sql: {exec(sql: string, ...args: string[]): Iterable<Record<string, unknown>>};
  transactionSync<T>(fn: () => T): T;
  sync(): Promise<void>;
};
type Options = {
  store: Store; auth: Parameters<typeof createMailStore>[0]; topic: string; records: HistoryRecord[];
  version: string; request?: typeof fetch; now?: number;
  snapshot?: ReturnType<typeof createMailStore>['snapshot'];
};

const title = 'JobPilot | Easy Apply details prepared';
const listing = /^https:\/\/www\.linkedin\.com\/jobs\/view\/(\d{6,16})$/;
const week = 7 * 86400000;

// This is an alert about a private JobPilot review, never a submission receipt.
// Use only the two public labels. No profile, saved answers, CV or mail text.
function publicLabel(value?: string) {
  return !!value?.trim() && value.length <= 180 &&
    !/[\p{Cc}\p{Cf}<>@]|https?:|www\.|\.(?:pdf|docx?)\b|(?:\d[ ().-]*){7}|^unknown company$|\b(?:token|secret|password)=/iu.test(value);
}

function recent(records: HistoryRecord[], started: number, now: number) {
  const sources = new Map<string, HistoryRecord>();
  const seen = new Set<string>();
  for (const {job,first,restricted} of records) {
    const url = job?.url;
    if (!url || !listing.test(url)) continue;
    // Multiple records for one URL, including a withdrawal, are ambiguous.
    if (seen.has(url)) { sources.delete(url); continue; }
    seen.add(url);
    const at = Date.parse(first);
    if (restricted || !(at > started && at > now-week && at <= now) ||
        job.active === false || job.applyUrl || (job.expiresAt && !(Date.parse(job.expiresAt)>now)) ||
        job.source !== 'LinkedIn alert' || publicBoardPage(job) !== url ||
        !publicLabel(job.company) || !publicLabel(job.title) ||
        !Array.isArray(job.tags) || !job.tags.includes('LinkedIn Easy Apply')) continue;
    sources.set(url,{job,first});
  }
  return sources;
}

// Keep the exact posting forever. Suppress other IDs for this company and
// title during the catch-up window, without hiding future openings forever.
// An uncertain receipt keeps both locks until it can be reconciled.
function ledger(store: Store, now: number) {
  const {sql} = store;
  sql.exec("CREATE TABLE IF NOT EXISTS jobpilot_linkedin_prep (posting TEXT PRIMARY KEY, role TEXT NOT NULL, claimed TEXT NOT NULL, state TEXT NOT NULL CHECK(state IN ('pending','accepted')))");
  sql.exec("CREATE INDEX IF NOT EXISTS jobpilot_linkedin_role ON jobpilot_linkedin_prep(role)");
  const since = new Date(now-week).toISOString();
  const status = (posting: string, role: string) => {
    const rows = Array.from(sql.exec("SELECT posting,role,state FROM jobpilot_linkedin_prep WHERE posting=? OR (role=? AND (claimed>=? OR state='pending'))",posting,role,since));
    if (!rows.length) return 'open';
    return rows.length===1 && rows[0].posting===posting && rows[0].role===role ? rows[0].state : 'alias';
  };
  return {
    status,
    async claim(posting: string, role: string) {
      const won = store.transactionSync(()=>{
        if (status(posting,role)!=='open') return false;
        sql.exec("INSERT INTO jobpilot_linkedin_prep VALUES(?,?,?,'pending')",posting,role,new Date(now).toISOString());
        return true;
      });
      if (won) await store.sync();
      return won;
    },
    async finish(posting: string, accepted: boolean) {
      sql.exec(accepted ? "UPDATE jobpilot_linkedin_prep SET state='accepted' WHERE posting=?" :
        "DELETE FROM jobpilot_linkedin_prep WHERE posting=? AND state='pending'",posting);
      await store.sync();
    }
  };
}

export async function notifyLinkedInPrep({store,auth,topic,records,version,request=fetch,now=Date.now(),snapshot}: Options) {
  const counts = {accepted:0, pending:0, retry:0};
  const started = Date.parse(auth.started);
  const sources = recent(records,started,now);
  if (!sources.size || !version || !/^[-A-Za-z0-9_]{1,64}$/.test(topic)) return counts;
  const claims = ledger(store,now);
  const endpoint = 'https://ntfy.sh/'+topic;
  let cache: unknown[] | undefined;
  let current: {reviews:ReturnType<typeof linkedInReviews>;state:AppState} | undefined;
  for (const [click,{job:source,first}] of sources) {
    const posting = await vacancyKey(click);
    const role = await roleReservationKey({company:source.company!,title:source.title!});
    const status = claims.status(posting,role);
    if (status==='accepted' || status==='alias') continue;
    const id = listing.exec(click)![1];
    const answers = 'https://gmphub.github.io/jobpilot/automation?linkedin='+id;
    const message = [source.company,source.title,'Your details and CV selection are ready in JobPilot.',
      'Check remote eligibility and answers, then submit yourself on LinkedIn.', answers].join('\n');
    const matches = (entry: any) => entry?.event==='message' && entry.topic===topic && entry.title===title &&
      entry.click===click && entry.message===message && typeof entry.id==='string' && !!entry.id;

    // An ambiguous POST remains claimed even after the ntfy cache expires.
    // Reconcile exactly, without another attempt or a private workspace read.
    if (status==='pending') {
      if (!cache) {
        cache = [];
        try {
          const response = await request(endpoint+'/json?poll=1&since=all',{redirect:'error',signal:AbortSignal.timeout(8000)});
          if (response.ok) cache = (await response.text()).split('\n').filter(Boolean).map(line=>JSON.parse(line));
        } catch { /* No receipt. Retain the claim. */ }
      }
      if (cache.some(matches)) { await claims.finish(posting,true); counts.accepted++; }
      else counts.pending++;
      continue;
    }

    // A changed source restriction must win over any earlier workspace details.
    const published = scheduledJobsFromSnapshot({generatedAt:first,jobs:[source]})[0];
    if (!published || published.applyUrl) continue;
    const sourceHold = await eligibilityHold(published);
    if (sourceHold?.state === 'excluded') continue;
    // Only read private records if there is an unseen explicit alert.
    if (!current) {
      const snap = await (snapshot ?? createMailStore(auth).snapshot)();
      const {policy,rows} = snap;
      const state = {...snap.state,applicationDrafts:snap.state.applicationDrafts??{},applicationBatches:snap.state.applicationBatches??{},
        deletedJobIds:snap.state.deletedJobIds??[],irrelevantFeedback:snap.state.irrelevantFeedback??[]};
      if (!policy.enabled || policy.uid!==auth.uid || policy.started!==started || snap.version!==version ||
          policy.filterKey!==await filterKey(state)) return counts;
      current = {reviews:linkedInReviews(state,rows,policy),state};
    }
    const match = current.reviews.get(posting);
    if (!match?.easyApply || match.job.id.replace(/^scheduled:/,'')!==published.id.replace(/^scheduled:/,'') || match.job.url!==click || match.job.company!==source.company ||
        match.job.title!==source.title) continue;
    // A repeat alert can change the contract or location while a private
    // copy is still cached. Both must fit the current owner preferences.
    if (!preferenceMatches(current.state,[{...published,id:match.job.id}],started).length) continue;
    const hold = await eligibilityHold(match.job);
    if (hold?.state === 'excluded') continue;
    // Preparation never grants permission to apply. Allow uncertain locations
    // only when the owner explicitly includes them and both listings agree.
    if ((hold || sourceHold) && (!hold || !sourceHold ||
        current.state.settings.includeUnknownRemote !== true ||
        current.state.profile.jobSearch?.confirmedRemoteOnly !== false)) continue;
    const prep = linkedInPrep(match.job,current.state);
    if (prep.missing.length || !prep.cv || !await claims.claim(posting,role)) continue;
    let response: Response;
    try {
      response = await request(endpoint,{method:'POST',redirect:'error',signal:AbortSignal.timeout(8000),
        headers:{'Content-Type':'text/plain; charset=utf-8',Title:title,Click:click,Actions:'view, My answers, '+answers,
          'X-Sequence-ID':'jp-li-prep-'+posting.slice(0,24)},
        body:message});
    } catch { counts.pending++; break; }
    if (response.status===429) { await claims.finish(posting,false); counts.retry++; break; }
    if (!response.ok || !matches(await response.json().catch(()=>null))) { counts.pending++; break; }
    await claims.finish(posting,true);
    counts.accepted++;
    // Bound per-alarm work and recheck the next role against fresh user data.
    if (counts.accepted>=3) break;
  }
  return counts;
}
