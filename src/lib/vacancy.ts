import type { Job } from '../types';
import { applicationBoardKey, applicationPortalKey, posting } from './posting';
import { normalize } from './text';
import { employerApplicationTargetUrl, verifiedEmployerApplicationUrl, slugMatchesCompany } from './verifiedEmployerLinks';

// The old direct importer kept the board detail URL. The current relay
// returns the outgoing listing instead. This is a suppression key only. It
// never grants permission to apply or changes a stored job or a send lock.
export function sourceListingKey(job: Job): string | undefined {
  if (job.source !== 'eLearning Industry' || job.opportunityChannel === 'freelance') return;
  const match = /^(?:scheduled:)?(elearning-industry|eLearningIndustry):(\d+)$/.exec(job.id);
  if (!match || match[2] !== job.externalId || !job.company?.trim() || !job.title?.trim()) return;
  try {
    const url = new URL(job.url);
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return;
    if (url.hostname === 'jobs.elearningindustry.com') {
      if (/^\/job\/(\d+)(?:-|\/?$)/.exec(url.pathname)?.[1] !== match[2]) return;
    } else if (match[1] === 'elearning-industry') return;
  } catch { return; }
  return JSON.stringify(['eLearning Industry', match[2], normalize(job.company), normalize(job.title)]);
}

// An ATS requisition is stronger evidence than a title shared by several openings.
export function roleKey(job: Job) {
  // For unknown portals even the query or fragment may identify the role.
  // Never merge workspace records merely because a duplicate-send guard
  // conservatively treats their ambiguous employer URLs as one destination.
  const key = posting(job.url)?.key ?? (job.url || job.id);
  return JSON.stringify([normalize(job.company), normalize(job.title), key]);
}

// A board and its scheduled copy may have different IDs. Only suppress a
// dismissed requisition, never another opening with the same title.
export function dismissalKeys(jobs: Job[]) {
  const keys = new Set<string>();
  for (const job of jobs) {
    if (job.status !== 'dismissed' || job.applicationUrl || job.opportunityChannel === 'freelance') continue;
    keys.add(roleKey(job));
    const listing = sourceListingKey(job);
    if (listing) keys.add(listing);
    for (const url of [job.url,job.applyUrl]) {
      const known = url && posting(url);
      if (known) keys.add(known.key);
    }
  }
  return keys;
}
export function wasDismissed(job: Job, keys: Set<string>) {
  if (!keys.size || job.manualImportAt || job.opportunityChannel === 'freelance') return false;
  return keys.has(roleKey(job)) || isSubmitted(job,keys);
}

export function firstSeen(job: Job) {
  return job.firstSeenAt ?? job.fetchedAt;
}

export function earlier(a: Job, b: Job) {
  return [firstSeen(a), firstSeen(b)].filter(Boolean).sort()[0];
}

export function vacancyIdentity(raw: string): string {
  const known = posting(raw);
  if (known) return known.key;
  const portal = applicationPortalKey(raw);
  if (portal) return portal;
  try {
    const url = new URL(raw);
    // An unexpected selector must not compare equal to a supported portal
    // form after the generic URL fallback drops its query or fragment.
    if (applicationPortalKey(url.origin + url.pathname)) return url.href;
    const id = ['jobId','job_id','job','gh_jid','reqId','id','opportunityId','vacancyId','postingId'].find(k => url.searchParams.has(k));
    return url.hostname.toLowerCase() + url.pathname.replace(/\/(?:apply|application)\/?$|\/$/i, '') +
      (id ? '?' + url.searchParams.get(id) : '');
  } catch { return ''; }
}

function submittedKey(raw?: string) {
  return raw && (posting(raw)?.key ?? applicationPortalKey(raw) ?? applicationBoardKey(raw));
}

// Employer posting identity survives /application, referral links and
// redistribution through different job boards. A title alone is not an ID.
export function submittedVacancies(jobs: Job[]) {
  const submitted = new Set<string>();
  for (const job of jobs) {
    if (!job.applicationUrl && !['applied', 'interview', 'offer', 'rejected'].includes(job.status)) continue;
    const listing = sourceListingKey(job);
    if (listing) submitted.add(listing);
    for (const raw of [job.applicationUrl, job.applyUrl, job.url]) {
      const key = submittedKey(raw);
      if (key) submitted.add(key);
    }
    for (const alias of Array.isArray(job.applicationAliases) ? job.applicationAliases : []) {
      const key = applicationBoardKey(alias);
      if (key) submitted.add(key);
    }
  }
  return submitted;
}

export function isSubmitted(job: Job, submitted: Set<string>) {
  const listing = sourceListingKey(job);
  if (listing && submitted.has(listing)) return true;
  return [job.url,job.applyUrl].some(raw => {
    const key = submittedKey(raw);
    return !!key && submitted.has(key);
  });
}

export async function agentHash(value: string) {
  const data = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(data), b => b.toString(16).padStart(2, '0')).join('');
}

export const vacancyKey = (url: string) => agentHash(vacancyIdentity(url));

// An explicit override must not turn a board, sign-in or redirect into
// a verified employer form. Check the effective target, even on old records.
export function employerLinkRequired(raw: string) {
  try {
    const url = new URL(raw);
    return /(^|\.)(linkedin\.com|lnkd\.in|himalayas\.app|uxjobs\.io|jobicy\.com|weworkremotely\.com|remoteok\.com|workingnomads\.com|access\.mercor\.com)\.?$/i.test(url.hostname) ||
      /\/(?:sign-?in|sign-?up|log-?in|register|oauth2?|authorize|authentication)(?:\/|$)/i.test(url.pathname) ||
      [...url.searchParams.keys()].some(k=>/^(?:access_token|authorization_session_id|client_secret|redirect_uri|id_token)$/i.test(k));
  } catch { return true; }
}

/** A feed link alone cannot authorize disclosing the applicant's information. */
export function destinationProblem(job: Job): string | undefined {
  const raw = employerApplicationTargetUrl(job);
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' || url.username || url.password || url.port ||
        !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(url.hostname) ||
        /\.(localhost|local|internal|test)$/i.test(url.hostname) ||
        /^(?:localhost|metadata)\./i.test(url.hostname)) return 'Unsafe employer destination.';
    if (/\brise(?:\s*data\s*labs)?\b/i.test(job.company) || /risedatalabs/i.test(raw + job.url)) return 'Rise is deferred.';
    if (employerLinkRequired(raw)) return 'Verify and save the exact employer link in JobPilot before sharing personal information.';
    if (verifiedEmployerApplicationUrl(job) === raw || job.applyUrl?.trim() === raw) return;
    if (['lever','ashby','greenhouse'].includes(posting(raw)?.site ?? '') && slugMatchesCompany(url, job.company)) return;
    return 'Verify and save the exact employer link in JobPilot before sharing personal information.';
  } catch { return 'Missing employer destination.'; }
}
