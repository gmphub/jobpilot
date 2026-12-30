import type { Job } from '../types';
import type { AgentPolicy, AgentRow } from './agentQueue';
import { sourceListingKey } from './vacancy';
import { posting } from './posting';
import { normalize } from './text';
import { employerApplicationTargetUrl } from './verifiedEmployerLinks';

type Row = Pick<AgentRow, 'key' | 'uid' | 'started' | 'state' | 'jobId' | 'company' | 'title' | 'url'>;
interface QueueView {
  uid: string;
  policy: AgentPolicy | null;
  scope: string;
  rows: Row[];
  covered: Set<string>;
  hiddenReviews?: Set<string>;
}

// Unknown portals can use a query or a fragment to distinguish openings.
// Keep the full URL and both labels there. A known requisition stands alone.
function identity(job: Pick<Job, 'company' | 'title'>, url: string) {
  return posting(url)?.key ?? JSON.stringify([normalize(job.company), normalize(job.title), url]);
}

/** A read-only view over availableJobs. Never feed these display decisions back to discovery. */
export function applicationInbox(jobs: Job[], queue?: QueueView) {
  const claimed = new Set<string>();
  const originals = new Set<string>();
  const dismissed = new Set<string>();
  const tracked = new Set<string>();
  const listings = new Map<string, { key: string; job: Job }>();
  let progress = 0, review = 0, receipts = 0;

  for (const job of jobs) {
    const listing = sourceListingKey(job);
    if (listing) listings.set(job.id, { key: listing, job });
    if (job.opportunityChannel === 'freelance' || (job.status === 'new' && !job.applicationUrl)) continue;
    const keys = job.status === 'dismissed' && !job.applicationUrl ? dismissed : tracked;
    if (listing) keys.add(listing);
    for (const url of [job.url, employerApplicationTargetUrl(job), job.applicationUrl]) {
      if (url) keys.add(identity(job, url));
    }
  }

  if (queue) {
    const { policy, uid, scope, rows, covered } = queue;
    for (const row of rows) {
      if (row.uid !== uid || covered.has(row.key)) continue;
      const current = policy?.uid === uid && row.started === policy.started;
      if (row.state === 'queued' || row.state === 'preparing') {
        // A resumed grant keeps its start time. The runner reclaims old leases.
        if (!current || !policy.enabled || !scope || policy.filterKey !== scope) continue;
        progress++;
      } else if (row.state === 'review' || row.state === 'blocked') {
        if (!current) continue;
        if (!queue.hiddenReviews?.has(row.key)) review++;
      } else if (row.state === 'reserved' || row.state === 'uncertain') {
        // These locks survive pauses and changes in authorization.
        receipts++;
      } else if (row.state !== 'confirmed' && row.state !== 'excluded') continue;
      if (!row.url) continue;
      originals.add(JSON.stringify([row.jobId, row.url]));
      claimed.add(identity(row, row.url));
      const listing = listings.get(row.jobId);
      if (listing && row.company === listing.job.company && row.title === listing.job.title &&
          [listing.job.url, employerApplicationTargetUrl(listing.job)].includes(row.url)) claimed.add(listing.key);
    }
  }

  function select(candidates: Job[], includeClosed = false) {
    const seen = new Set<string>();
    return candidates.filter(job => {
      if (job.opportunityChannel === 'freelance') return true;
      if (job.applicationUrl || (job.status !== 'new' && !(includeClosed && job.status === 'dismissed'))) return false;
      const listing = listings.get(job.id)?.key;
      if (listing && (seen.has(listing) || claimed.has(listing) || tracked.has(listing) ||
          (!job.manualImportAt && job.status !== 'dismissed' && dismissed.has(listing)))) return false;
      const target = employerApplicationTargetUrl(job);
      const key = identity(job, target);
      const source = identity(job, job.url);
      if (tracked.has(key) || tracked.has(source) || claimed.has(key) || seen.has(key)) return false;
      if (!job.manualImportAt && (dismissed.has(key) || dismissed.has(source)) && job.status !== 'dismissed') return false;
      // IDs can be reused. A blocked LinkedIn preview is not a decision on
      // a subsequently verified employer application for that alert.
      const upgraded = posting(job.url)?.site === 'linkedin' && key !== source;
      if (originals.has(JSON.stringify([job.id, target])) ||
          (!upgraded && (claimed.has(source) || originals.has(JSON.stringify([job.id, job.url]))))) return false;
      if (listing) seen.add(listing);
      seen.add(key);
      return true;
    });
  }

  const summary = [
    progress && progress + ' in progress',
    review && review + ' for daily review',
    receipts && receipts + (receipts === 1 ? ' receipt to check' : ' receipts to check')
  ].filter(Boolean).join(' · ');
  return { select, summary, progress, review, receipts };
}
