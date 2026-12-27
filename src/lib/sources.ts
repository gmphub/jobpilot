Warning: truncated output (original token count: 10941)
Total output lines: 1014

/// <reference types="vite/client" />
import type { Job, RemoteScope, Settings } from '../types';
import { RELEVANCE_CORE_TITLE_PATTERNS, RELEVANCE_TITLE_EXCLUSIONS } from './constants';
import { detectRemoteScope } from './scoring';
import { includesPhrase, normalize, stripHtml } from './text';

interface SourceResult {
  name: string;
  jobs: Job[];
  status: 'ok' | 'error';
  message?: string;
}

const TIMEOUT_MS = 18_000;

async function getJson<T>(url: string, cache: RequestCache = 'default'): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(url, { signal: controller.signal, cache, headers: { Accept: 'application/json' } });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return (await response.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

async function getText(url: string): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(url, { signal: controller.signal, headers: { Accept: 'application/rss+xml, application/xml, text/xml' } });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.text();
  } finally {
    clearTimeout(timer);
  }
}

function extractSalary(description: string): string | undefined {
  const pattern = /(?:€|£|\$|USD|EUR|GBP)\s?\d[\d,.]*(?:\s*(?:-|–|—|to)\s*(?:€|£|\$|USD|EUR|GBP)?\s?\d[\d,.]*)?(?!\s*(?:[KMB]\b|million|billion))/gi;
  for (const match of description.matchAll(pattern)) {
    const index = match.index ?? 0;
    const context = description.slice(Math.max(0, index - 90), index);
    const tail = description.slice(index, index + match[0].length + 12);
    if (/\d[\d,.]*\s*(?:[KMB]\b|million|billion)/i.test(tail)) continue;
    if (/funding|raised|investment|valuation|revenue|million|billion/i.test(context)) continue;
    return match[0].replace(/\s+/g, ' ').trim();
  }
  return undefined;
}

function makeJob(partial: Partial<Job> & Pick<Job, 'id' | 'source' | 'externalId' | 'title' | 'company' | 'url' | 'description'>): Job {
  const description = stripHtml(partial.description);
  const location = partial.location ?? 'Remote';
  const scope = partial.remoteScope
    ? { scope: partial.remoteScope, evidence: partial.remoteEvidence ?? 'Declared by the source.' }
    : detectRemoteScope(description, location);
  return {
    location,
    remoteScope: scope.scope,
    remoteEvidence: partial.remoteEvidence ?? scope.evidence,
    tags: partial.tags ?? [],
    active: partial.active ?? true,
    postedAt: partial.postedAt,
    fetchedAt: new Date().toISOString(),
    status: 'new',
    notes: '',
    research: '',
    timeline: [],
    contacts: [],
    ...partial,
    salary: partial.salary ?? extractSalary(description),
    description
  };
}

interface RemotiveJob {
  id: number;
  url: string;
  title: string;
  company_name: string;
  company_logo?: string;
  tags?: string[];
  job_type?: string;
  publication_date?: string;
  candidate_required_location?: string;
  salary?: string;
  description: string;
}

async function fetchRemotive(_terms: string[]): Promise<Job[]> {
  const collected: Job[] = [];
  // Note: Remotive's API ignores `search=` and `category=` — every URL returns the same
  // ~15-item current window. Fetch it once and rely on local relevance filtering.
  const data = await getJson<{ jobs: RemotiveJob[] }>(
    'https://remotive.com/api/remote-jobs?limit=40'
  );
  for (const item of data.jobs ?? []) {
    const scope = detectRemoteScope(item.description, item.candidate_required_location ?? '');
    collected.push(
      makeJob({
        id: `remotive:${item.id}`,
        source: 'Remotive',
        externalId: String(item.id),
        title: item.title,
        company: item.company_name,
        companyLogo: item.company_logo,
        location: item.candidate_required_location || 'Remote',
        remoteScope: scope.scope,
        remoteEvidence: scope.evidence,
        url: item.url,
        description: item.description,
        tags: item.tags ?? [],
        salary: item.salary,
        employmentType: item.job_type,
        postedAt: item.publication_date
      })
    );
  }
  return collected;
}

interface JobicyJob {
  id: number | string;
  url: string;
  jobTitle: string;
  companyName: string;
  companyLogo?: string;
  jobIndustry?: string[];
  jobType?: string[] | string;
  jobGeo?: string;
  jobLevel?: string;
  jobExcerpt?: string;
  jobDescription: string;
  pubDate?: string;
  expiryDate?: string;
  annualSalaryMin?: number | string;
  annualSalaryMax?: number | string;
  salaryCurrency?: string;
}

export function classifyJobicyGeo(jobGeo: string | undefined, description: string): { scope: RemoteScope; evidence: string } {
  const geo = String(jobGeo ?? '').trim();

  if (/\b(hybrid|on-?site|on site|in office|in the office|office based|office-based|in-?person)\b/i.test(description)) {
    return { scope: 'onsite', evidence: 'Jobicy posting contains explicit hybrid/on-site work requirements.' };
  }
  if (/exclude(?:d|s)?\s+italy|not\s+italy|italy\s+(?:excluded|not eligible)/i.test(geo)) {
    return { scope: 'country', evidence: 'Jobicy geography explicitly excludes Italy: ' + geo + '.' };
  }
  if (/\b(worldwide|global|anywhere in the world|work from anywhere|any location)\b/i.test(geo)) {
    return { scope: 'worldwide', evidence: 'Jobicy remote listing permits worldwide work: ' + geo + '.' };
  }
  if (/\b(italy|italia)\b/i.test(geo)) {
    return { scope: 'region', evidence: 'Jobicy remote listing explicitly includes Italy: ' + geo + '.' };
  }
  if (/\b(europe|european|emea|european union|eu)\b/i.test(geo)) {
    return { scope: 'region', evidence: 'Jobicy remote listing explicitly includes Europe/EMEA: ' + geo + '.' };
  }
  if (geo && !/^(remote|remote only|work from home)$/i.test(geo)) {
    return { scope: 'country', evidence: 'Jobicy remote listing is restricted to the listed geography: ' + geo + '.' };
  }
  const detected = detectRemoteScope(description, geo);
  if (detected.scope === 'worldwide' || detected.scope === 'onsite' || detected.scope === 'country') {
    return { scope: detected.scope, evidence: detected.evidence };
  }
  return {
    scope: 'unknown',
    evidence: 'Jobicy publishes this in its remote-jobs API, but eligible countries are not specified' + (geo ? ' (' + geo + ')' : '') + '.'
  };
}

export async function fetchJobicy(): Promise<Job[]> {
  const endpoints = [
    'https://jobicy.com/api/jobs?count=50&industry=education',
    'https://jobicy.com/api/jobs?count=50&tag=instructional%20design',
    'https://jobicy.com/api/jobs?count=50&tag=learning%20design'
  ];
  const pages = await Promise.all(endpoints.map((url) => getJson<{ jobs: JobicyJob[] }>(url)));
  const uniqueItems = new Map<string, JobicyJob>();
  for (const item of pages.flatMap((page) => page.jobs ?? [])) uniqueItems.set(String(item.id || item.url), item);
  const items = [...uniqueItems.values()];
  return items.flatMap((item) => {
    let safeUrl: string;
    try {
      const parsed = new URL(item.url);
      if (parsed.protocol !== 'https:') return [];
      safeUrl = parsed.toString();
    } catch { return []; }
    const salary =
      item.annualSalaryMin && item.annualSalaryMax
        ? `${item.salaryCurrency ?? ''} ${item.annualSalaryMin}–${item.annualSalaryMax}`.trim()
        : undefined;
    const jobTypes = Array.isArray(item.jobType) ? item.jobType : item.jobType ? [item.jobType] : [];
    const scope = classifyJobicyGeo(item.jobGeo, item.jobDescription);
    return [makeJob({
      id: `jobicy:${item.id}`,
      source: 'Jobicy',
      sourceUrl: 'https://jobicy.com',
      externalId: String(item.id),
      title: item.jobTitle,
      company: item.companyName,
      companyLogo: item.companyLogo,
      location: item.jobGeo || 'Remote',
      remoteScope: scope.scope,
      remoteEvidence: scope.evidence,
      url: safeUrl,
      description: item.jobDescription,
      tags: [...(item.jobIndustry ?? []), ...jobTypes, item.jobLevel ?? ''].filter(Boolean),
      salary,
      employmentType: jobTypes.join(', ') || undefined,
      postedAt: item.pubDate,
      active: !item.expiryDate || new Date(item.expiryDate).getTime() > Date.now()
    })];
  });
}

interface HimalayasRelayJob {
  title: string;
  companyName?: string;
  companyLogo?: string;
  employmentType?: string;
  minSalary?: number | null;
  maxSalary?: number | null;
  currency?: string | null;
  seniority?: string[];
  locationRestrictions?: string[];
  timezoneRestrictions?: number[];
  categories?: string[];
  parentCategories?: string[];
  description: string;
  pubDate?: number;
  expiryDate?: number;
  applicationLink?: string;
  guid: string;
}

interface ElearningRelayJob {
  id: number | string;
  uid?: string;
  title: string;
  slug?: string;
  description_html?: string;
  location_name?: string | null;
  is_remote?: boolean;
  remote_only?: boolean;
  remote_required_location?: string | null;
  published_at?: string;
  expires_on?: string;
  is_published?: boolean;
  is_draft?: boolean;
  is_filled?: boolean;
  salary_min?: number | null;
  salary_max?: number | null;
  salary_currency?: string | null;
  salary_description?: string | null;
  apply_url?: string | null;
  apply_email?: string | null;
  company_name?: string;
  company_logo?: string;
  tags?: { name?: string }[];
  category?: { name?: string } | null;
  jobtype?: { name?: string } | null;
}

interface SiteRelayJob {
  id: string;
  externalId?: string;
  title: string;
  company?: string;
  companyLogo?: string;
  sourceUrl?: string;
  location?: string;
  description: string;
  url: string;
  postedAt?: string;
  active?: boolean;
  remoteScope?: RemoteScope;
  remoteEvidence?: string;
  salary?: string;
  tags?: string[];
  employmentType?: string;
}

function unixDate(va…5941 tokens truncated…rl !== 'string' || !item.url.trim()
      || typeof item.description !== 'string' || !item.description.trim()) return [];
    const id = item.id || item.url || String(index);
    return [makeJob({
      id: `scheduled:${id}`,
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
      description: item.description,
      tags: item.tags ?? [],
      salary: item.salary,
      postedAt: item.postedAt,
      active: item.active !== false
    })];
  });
}

// ---------------------------------------------------------------------------
// Adzuna (optional, personal job search). Credentials are the owner's own and
// live only in this browser's localStorage: never in Zustand Settings, cloud
// sync, backups, logs or source URLs. The app sends them to the relay in a POST
// body and the relay never echoes them back.
// ---------------------------------------------------------------------------

export const ADZUNA_CREDENTIALS_KEY = 'gmp-jobpilot-adzuna-creds-v1';
export const ADZUNA_LAST_FETCH_KEY = 'gmp-jobpilot-adzuna-last-fetch-v1';
export const ADZUNA_ATTRIBUTION_URL = 'https://www.adzuna.com/';
/** The free personal-search tier is rate limited: at most one refresh per interval. */
export const ADZUNA_MIN_INTERVAL_MS = 10 * 60_000;

export interface AdzunaCredentials {
  appId: string;
  appKey: string;
}

export function readAdzunaCredentials(): AdzunaCredentials | undefined {
  if (typeof window === 'undefined' || !window.localStorage) return undefined;
  try {
    const raw = window.localStorage.getItem(ADZUNA_CREDENTIALS_KEY);
    if (!raw) return undefined;
    const parsed = JSON.parse(raw) as Partial<AdzunaCredentials>;
    const appId = String(parsed.appId ?? '').trim();
    const appKey = String(parsed.appKey ?? '').trim();
    return appId && appKey ? { appId, appKey } : undefined;
  } catch {
    return undefined;
  }
}

/** Saves to localStorage only, or clears both values when either is empty. */
export function saveAdzunaCredentials(credentials: Partial<AdzunaCredentials> | undefined): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  const appId = String(credentials?.appId ?? '').trim();
  const appKey = String(credentials?.appKey ?? '').trim();
  if (!appId || !appKey) {
    window.localStorage.removeItem(ADZUNA_CREDENTIALS_KEY);
    return;
  }
  window.localStorage.setItem(ADZUNA_CREDENTIALS_KEY, JSON.stringify({ appId, appKey }));
}

interface AdzunaRelayJob {
  id?: string;
  country?: string;
  market?: string;
  marketDomain?: string;
  title?: string;
  company?: string;
  location?: string;
  description?: string;
  url?: string;
  postedAt?: string;
  salary?: string;
  contractType?: string;
  contractTime?: string;
  category?: string;
}

/**
 * Maps one relay-normalized Adzuna ad to a Job. The redirect URL is preserved
 * exactly as Adzuna returned it; an ad without a safe http(s) URL is dropped
 * rather than given an invented employer link.
 */
export function adzunaJobToJob(item: AdzunaRelayJob): Job | undefined {
  const title = String(item.title ?? '').trim();
  const url = String(item.url ?? '').trim();
  if (!title || !/^https?:\/\//i.test(url)) return undefined;
  // The market label is part of the location text so US/UK/Canada results are
  // classified by the same geography rules as every other source.
  const location = [item.location, item.market].filter(Boolean).join(' · ') || 'Remote';
  const description = [
    item.description,
    item.contractType ? 'Contract: ' + item.contractType : '',
    item.contractTime ? 'Time: ' + item.contractTime : ''
  ].filter(Boolean).join('\n');
  return makeJob({
    id: `adzuna:${item.id || url}`,
    source: 'Adzuna',
    sourceUrl: item.marketDomain || ADZUNA_ATTRIBUTION_URL,
    externalId: String(item.id || url),
    title,
    company: String(item.company ?? 'Adzuna listing'),
    location,
    url,
    description,
    tags: ['Adzuna', item.category, item.contractType].filter((tag): tag is string => Boolean(tag)),
    postedAt: item.postedAt,
    salary: item.salary
  });
}

export async function fetchAdzuna(terms: string[], now = Date.now()): Promise<Job[]> {
  const credentials = readAdzunaCredentials();
  if (!credentials) return [];
  if (typeof window !== 'undefined' && window.localStorage) {
    const last = Number(window.localStorage.getItem(ADZUNA_LAST_FETCH_KEY) ?? 0) || 0;
    if (now - last < ADZUNA_MIN_INTERVAL_MS) return [];
    window.localStorage.setItem(ADZUNA_LAST_FETCH_KEY, String(now));
  }
  const response = await fetch(`${resolveRelayBase('')}/api/relay/adzuna`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      appId: credentials.appId,
      appKey: credentials.appKey,
      what: terms.slice(0, 3).join(' ') || 'instructional designer'
    })
  });
  if (!response.ok) throw new Error(`Adzuna relay HTTP ${response.status}`);
  const payload = (await response.json()) as { jobs?: AdzunaRelayJob[] };
  const seen = new Set<string>();
  return (payload.jobs ?? []).flatMap((item) => {
    const job = adzunaJobToJob(item);
    if (!job || seen.has(job.url)) return [];
    seen.add(job.url);
    return [job];
  });
}

export async function scanSources(settings: Settings): Promise<SourceResult[]> {
  const tasks: { name: string; run: () => Promise<Job[]> }[] = [];
  const terms = settings.searchTerms.length ? settings.searchTerms : ROLE_TERMS;
  if (settings.enabledSources.Remotive !== false) tasks.push({ name: 'Remotive', run: () => fetchRemotive(terms) });
  if (settings.enabledSources.Jobicy !== false) tasks.push({ name: 'Jobicy', run: fetchJobicy });
  if (settings.enabledSources.Himalayas !== false) tasks.push({ name: 'Himalayas', run: () => fetchHimalayas(terms, settings.proxyUrl) });
  if (settings.enabledSources['eLearning Industry'] !== false) tasks.push({ name: 'eLearning Industry', run: () => fetchElearningIndustry(terms, settings.proxyUrl) });
  if (settings.enabledSources.HigherEdJobs !== false) tasks.push({ name: 'HigherEdJobs', run: () => fetchSiteRelay('HigherEdJobs', 'higheredjobs', terms, settings.proxyUrl) });
  if (settings.enabledSources.TES !== false) tasks.push({ name: 'TES', run: () => fetchSiteRelay('TES', 'tes', terms, settings.proxyUrl) });
  if (settings.enabledSources['Teamed for Learning'] !== false) tasks.push({ name: 'Teamed for Learning', run: () => fetchSiteRelay('Teamed for Learning', 'teamed', terms, settings.proxyUrl) });
  if (settings.enabledSources['LXD Guild'] !== false) tasks.push({ name: 'LXD Guild', run: () => fetchLxdGuild(settings.proxyUrl) });
  if (settings.enabledSources['Working Nomads'] !== false) tasks.push({ name: 'Working Nomads', run: () => fetchEuropeanRemoteSpecialist('Working Nomads', 'working-nomads', settings.proxyUrl) });
  if (settings.enabledSources.Aquent !== false) tasks.push({ name: 'Aquent', run: () => fetchSiteRelay('Aquent', 'aquent', terms, settings.proxyUrl) });
  if (settings.enabledSources['UX Jobs'] !== false) tasks.push({ name: 'UX Jobs', run: () => fetchUxJobs(settings.proxyUrl) });
  if (settings.enabledSources.Arbeitnow !== false) tasks.push({ name: 'Arbeitnow', run: fetchArbeitnow });
  if (settings.enabledSources['Remote OK'] !== false) tasks.push({ name: 'Remote OK', run: fetchRemoteOk });
  if (settings.enabledSources['We Work Remotely'] !== false) tasks.push({ name: 'We Work Remotely', run: fetchWeWorkRemotely });
  if (settings.enabledSources.Foundever !== false) tasks.push({ name: 'Foundever', run: fetchFoundever });
  if (settings.enabledSources['Remote Leaf'] !== false) tasks.push({ name: 'Remote Leaf', run: () => fetchRemoteLeaf(terms, settings.proxyUrl) });
  // Adzuna also needs the owner's own credentials; without them the source is skipped.
  if (settings.enabledSources.Adzuna !== false && readAdzunaCredentials()) tasks.push({ name: 'Adzuna', run: () => fetchAdzuna(terms) });
  tasks.push({ name: 'Scheduled feed', run: fetchScheduledFeed });

  const results = await Promise.all(
    tasks.map(async (task) => {
      try {
        const jobs = await task.run();
        return { name: task.name, jobs, status: 'ok' as const };
      } catch (error) {
        return {
          name: task.name,
          jobs: [] as Job[],
          status: 'error' as const,
          message: error instanceof Error ? error.message : 'Unknown error'
        };
      }
    })
  );
  return results;
}

export function dedupeJobs(jobs: Job[]): Job[] {
  const seen = new Map<string, Job>();
  for (const job of jobs) {
    const key = `${normalize(job.company)}|${normalize(job.title)}`;
    if (!seen.has(key)) seen.set(key, job);
  }
  return [...seen.values()];
}

// Only role-defining LXD/ID phrases rescue a non-matching title. Weak body
// words ("enablement", "customer education") appear in unrelated postings.
const STRONG_DESCRIPTION_RELEVANCE = /\binstructional design\b|\blearning experience\b|\blearning designer\b|\be-?learning\b|\bcurriculum design\b|\bcourse design\b|\blearning design\b|\blearning content\b|\blearning solutions\b|\blearning architect\b|\btraining design\b/i;
const STRONG_TAG_RELEVANCE = /instructional|learning design|e-?learning|curriculum|customer education|learning and development|l&d/i;

export function filterRelevant(jobs: Job[]): Job[] {
  return jobs.filter((job) => {
    if (job.manualImportAt) return true;
    if (isRelevantTitle(job.title)) return true;
    if (hasOffFamilyTitle(job.title)) return false;
    if ((job.tags ?? []).some((tag) => STRONG_TAG_RELEVANCE.test(tag))) return true;
    return STRONG_DESCRIPTION_RELEVANCE.test(job.description ?? '');
  });
}
