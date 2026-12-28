import type { Job, RemoteScope } from '../types';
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
  data: { jobs?: ScheduledFeedJob[]; unknownRemoteJobs?: ScheduledFeedJob[]; generatedAt?: string; minScore?: number; unknownRemoteCount?: number; sources?: ScheduledFeedHealth['sources'] };
}

/** Choose the newest valid feed snapshot; a stale HTTP 200 must not beat newer data. */
export function selectNewestScheduledSnapshot(candidates: Array<ScheduledFeedSnapshotCandidate | null>): ScheduledFeedSnapshotCandidate {
  const valid = candidates.filter((candidate): candidate is ScheduledFeedSnapshotCandidate =>
    Boolean(candidate?.source === 'pages' && Array.isArray(candidate.data?.jobs)
      && (candidate.data.unknownRemoteJobs === undefined || Array.isArray(candidate.data.unknownRemoteJobs))
      && (candidate.data.sources === undefined || Array.isArray(candidate.data.sources)))
  );
  if (!valid.length) throw new Error('No valid published snapshot is available.');
  const generatedTime = (value?: string) => {
    const parsed = value ? Date.parse(value) : 0;
    return Number.isFinite(parsed) ? parsed : 0;
  };
  return valid.reduce((newest, candidate) =>
    generatedTime(candidate.data.generatedAt) > generatedTime(newest.data.generatedAt) ? candidate : newest
  );
}

/** Health snapshot of the most recent scheduled-feed read (after scanSources). */
export function getScheduledFeedHealth(): ScheduledFeedHealth | undefined {
  return lastScheduledFeedHealth;
}

export async function fetchScheduledFeed(): Promise<Job[]> {
  if (typeof window === 'undefined') return [];
  type Snapshot = { jobs?: ScheduledFeedJob[]; unknownRemoteJobs?: ScheduledFeedJob[]; generatedAt?: string; minScore?: number; unknownRemoteCount?: number; sources?: ScheduledFeedHealth['sources'] };
  const baseUrl = (import.meta as ImportMeta & { env?: { BASE_URL?: string } }).env?.BASE_URL || '/';
  const basePath = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  const localUrl = new URL(`${basePath}automation/jobs.json`, window.location.origin).toString();
  lastScheduledFeedHealth = undefined;
  const selected = selectNewestScheduledSnapshot([{ source: 'pages', data: await getJson<Snapshot>(localUrl, 'no-store') }]);
  const data = selected.data;
  lastScheduledFeedHealth = {
    generatedAt: data.generatedAt,
    minScore: data.minScore,
    unknownRemoteCount: data.unknownRemoteCount ?? data.unknownRemoteJobs?.length ?? 0,
    snapshotSource: selected.source,
    sources: data.sources ?? []
  };
  // The scan needs explicit closures to retire cached records, even during a
  // partial update. History recovery must never rediscover an expired role.
  return scheduledJobsFromSnapshot(data, true);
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
