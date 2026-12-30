import type { Job, RemoteScope } from '../types';
import { vacancyListingUrl } from './jobLinks';
import { scheduledEmployerUrl } from './verifiedEmployerLinks';
import { getJson, makeJob } from './sourceJob';

interface ScheduledFeedJob {
  employmentType?: string;
  companyLogo?: string;
  id?: string;
  externalId?: string;
  source?: string;
  sourceUrl?: string;
  title?: string;
  company?: string;
  location?: string;
  description?: string;
  url?: string;
  applyUrl?: string;
  tags?: string[];
  remoteScope?: RemoteScope;
  remoteEvidence?: string;
  salary?: string;
  postedAt?: string;
  expiresAt?: string;
  active?: boolean;
}

export interface ScheduledFeedHealth {
  generatedAt?: string;
  minScore?: number;
  snapshotSource?: 'pages' | 'scheduled-feed-branch';
  unknownRemoteCount?: number;
  sources: { name: string; status: 'ok' | 'error'; count?: number; unknownRemoteCount?: number; emails?: number; entries?: number; message?: string }[];
}

let lastScheduledFeedHealth: ScheduledFeedHealth | undefined;

export interface ScheduledFeedSnapshotCandidate {
  source: 'pages' | 'scheduled-feed-branch';
  data: {
    jobs?: ScheduledFeedJob[];
    unknownRemoteJobs?: ScheduledFeedJob[];
    generatedAt?: string;
    minScore?: number;
    count?: number;
    unknownRemoteCount?: number;
    sourceErrorCount?: number;
    sources?: ScheduledFeedHealth['sources'];
  };
}

function usableJob(job: ScheduledFeedJob): boolean {
  if (![job?.title, job?.company, job?.description, job?.source, job?.url].every(
    value => typeof value === 'string' && value.trim())) return false;
  // A string "false" would otherwise reopen the listing. Objects in textual
  // fields break scoring, deduplication or rendering after a successful scan.
  if ([job.id, job.externalId, job.sourceUrl, job.location, job.remoteEvidence, job.employmentType,
    job.companyLogo, job.salary, job.postedAt].some(value => value != null && typeof value !== 'string')) return false;
  if (job.active !== undefined && typeof job.active !== 'boolean') return false;
  if (job.remoteScope !== undefined && !['worldwide','region','country','onsite','unknown'].includes(job.remoteScope)) return false;
  if (job.expiresAt !== undefined && (job.source !== 'Himalayas' ||
      typeof job.expiresAt !== 'string' || !Number.isFinite(Date.parse(job.expiresAt)))) return false;
  if (job.tags !== undefined && (!Array.isArray(job.tags) || !job.tags.every(tag => typeof tag === 'string'))) return false;
  const employer = scheduledEmployerUrl(job);
  if (job.applyUrl !== undefined && !employer) return false;
  return !!vacancyListingUrl(employer ?? job.url);
}

// The standalone scanner bundles this exact check for publication. CI also
// validates the artifact's schema, scores and advancement over the prior feed.
export function usableScheduledSnapshot(data: ScheduledFeedSnapshotCandidate['data'], now = Date.now()): boolean {
  const generated = typeof data?.generatedAt === 'string' ? Date.parse(data.generatedAt) : NaN;
  if (!Number.isFinite(generated) || generated > now + 300_000
    || (data.minScore !== undefined && (!Number.isSafeInteger(data.minScore) || data.minScore < 0 || data.minScore > 100))
    || !Array.isArray(data.jobs) || (data.unknownRemoteJobs !== undefined && !Array.isArray(data.unknownRemoteJobs))
    || (data.count !== undefined && data.count !== data.jobs.length)
    || (data.unknownRemoteCount !== undefined && data.unknownRemoteCount !== (data.unknownRemoteJobs?.length ?? 0))) return false;
  const sources = data.sources ?? [];
  if (!Array.isArray(sources) || !sources.every(s => typeof s?.name === 'string' && s.name.trim()
    && (s.status === 'ok' || s.status === 'error') && (s.message === undefined || typeof s.message === 'string')
    && [s.count, s.unknownRemoteCount, s.emails, s.entries].every(n => n === undefined || Number.isSafeInteger(n) && n >= 0))
    || (data.sourceErrorCount !== undefined && data.sourceErrorCount !== sources.filter(s => s.status === 'error').length)) return false;
  return data.jobs.every(usableJob) && (data.unknownRemoteJobs ?? []).every(usableJob);
}

/** Choose the newest valid feed snapshot; a stale HTTP 200 must not beat newer data. */
export function selectNewestScheduledSnapshot(candidates: Array<ScheduledFeedSnapshotCandidate | null>): ScheduledFeedSnapshotCandidate {
  const valid = candidates.filter((candidate): candidate is ScheduledFeedSnapshotCandidate =>
    candidate?.source === 'pages' && usableScheduledSnapshot(candidate.data)
  );
  if (!valid.length) throw new Error('No valid published snapshot is available.');
  return valid.reduce((newest, candidate) =>
    Date.parse(candidate.data.generatedAt!) > Date.parse(newest.data.generatedAt!) ? candidate : newest
  );
}

/** Health snapshot of the most recent scheduled-feed read (after scanSources). */
export function getScheduledFeedHealth(): ScheduledFeedHealth | undefined {
  return lastScheduledFeedHealth;
}

export async function fetchScheduledFeed(previousGeneratedAt?: string): Promise<Job[]> {
  if (typeof window === 'undefined') return [];
  type Snapshot = ScheduledFeedSnapshotCandidate['data'];
  const baseUrl = (import.meta as ImportMeta & { env?: { BASE_URL?: string } }).env?.BASE_URL || '/';
  const basePath = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  const localUrl = new URL(`${basePath}automation/jobs.json`, window.location.origin);
  // no-store bypasses the browser cache but does not dislodge a stale CDN 200.
  localUrl.searchParams.set('refresh', String(Date.now()));
  lastScheduledFeedHealth = undefined;
  const selected = selectNewestScheduledSnapshot([{ source: 'pages', data: await getJson<Snapshot>(localUrl.href, 'no-store') }]);
  const data = selected.data;
  if (!data.sources?.some(s => s.status === 'ok' && (s.count ?? 0) > 0)) throw new Error('Published snapshot has no productive source.');
  const previous = Date.parse(previousGeneratedAt ?? '');
  if (previous <= Date.now() + 300_000 && Date.parse(data.generatedAt!) < previous) {
    throw new Error('Published snapshot is older than the last successful scan.');
  }
  const jobs = scheduledJobsFromSnapshot(data, true);
  lastScheduledFeedHealth = {
    generatedAt: data.generatedAt,
    minScore: data.minScore,
    unknownRemoteCount: data.unknownRemoteCount ?? data.unknownRemoteJobs?.length ?? 0,
    snapshotSource: selected.source,
    sources: data.sources ?? []
  };
  // The scan needs explicit closures to retire cached records, even during a
  // partial update. History recovery must never rediscover an expired role.
  return jobs;
}

export function expiredHimalayas(job: {source?: string; expiresAt?: string}, now = Date.now()) {
  return job.source === 'Himalayas' && job.expiresAt != null && !(Date.parse(job.expiresAt) > now);
}

export function scheduledJobsFromSnapshot(data: ScheduledFeedSnapshotCandidate['data'], includeExpired = false): Job[] {
  const feedJobs = [...(data.jobs ?? []), ...(data.unknownRemoteJobs ?? [])];
  return feedJobs.flatMap((item, index) => {
    if (!item || typeof item.title !== 'string' || !item.title.trim()
      || typeof item.url !== 'string' || !item.url.trim()
      || typeof item.description !== 'string' || !item.description.trim()) return [];
    const expired = expiredHimalayas(item);
    if (expired && !includeExpired) return [];
    const id = item.id || item.url || String(index);
    return [makeJob({
      id: `scheduled:${id}`,
      firstSeenAt: data.generatedAt,
      source: item.source || 'Scheduled feed',
      sourceUrl: item.sourceUrl,
      externalId: item.externalId || id,
      title: item.title,
      company: item.company || 'Scheduled feed listing',
      companyLogo: item.companyLogo,
      employmentType: item.employmentType,
      location: item.location || 'Remote',
      remoteScope: item.remoteScope,
      remoteEvidence: item.remoteEvidence,
      url: item.url,
      applyUrl: scheduledEmployerUrl(item),
      description: item.description,
      tags: item.tags ?? [],
      salary: item.salary,
      postedAt: item.postedAt,
      ...(item.source === 'Himalayas' && item.expiresAt ? {expiresAt:item.expiresAt} : {}),
      active: !expired && item.active !== false
    })];
  });
}
