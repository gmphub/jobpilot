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

function unixDate(value?: number): string | undefined {
  return typeof value === 'number' ? new Date(value * 1000).toISOString() : undefined;
}

function salaryRange(min?: number | null, max?: number | null, currency?: string | null, description?: string | null): string | undefined {
  if (description) return description;
  if (min == null && max == null) return undefined;
  const symbol = currency || '';
  if (min != null && max != null) return `${symbol} ${min}–${max}`.trim();
  return `${symbol} ${min ?? max}`.trim();
}

function classifyRemoteRequirement(requiredLocation: string | null | undefined, description: string): RemoteScope {
  const text = `${requiredLocation ?? ''}\n${description}`.toLowerCase();
  if (!requiredLocation && /worldwide|anywhere in the world|work from anywhere|location independent/.test(text)) return 'worldwide';
  if (/worldwide|anywhere in the world|work from anywhere|location independent/.test(text)) return 'worldwide';
  if (/europe|european union|\beu\b|emea/.test(text)) return 'region';
  if (/north america|united states|\busa\b|canada|india|uk|united kingdom|australia/.test(text)) return 'country';
  return 'unknown';
}

export const DEFAULT_SOURCE_RELAY_URL = 'https://jobpilot-relay.cyclicgmp.workers.dev';

/** Resolve a relay without requiring a one-time manual setting on GitHub Pages. */
export function resolveRelayBase(proxyUrl: string, browser = typeof window !== 'undefined'): string {
  const configuredBase = proxyUrl.trim().replace(/\/+$/, '');
  if (configuredBase) return configuredBase;
  return browser ? DEFAULT_SOURCE_RELAY_URL : 'http://127.0.0.1:3000';
}

async function fetchRelay<T>(path: string, terms: string[], proxyUrl = ''): Promise<T> {
  const query = terms.map((term) => `term=${encodeURIComponent(term)}`).join('&');
  return getJson<T>(`${resolveRelayBase(proxyUrl)}/api/relay/${path}?${query}`);
}

export function classifyHimalayasRestrictions(restrictions: string[]): { scope: RemoteScope; evidence: string } {
  const values = restrictions.filter(Boolean);
  if (!values.length || values.some((value) => /worldwide|anywhere|global/i.test(value))) {
    return { scope: 'worldwide', evidence: 'Himalayas lists the role without a country restriction; worldwide applicants are eligible.' };
  }
  const location = values.join(', ');
  if (/(europe|european|emea|\beu\b|\bitaly\b|\bitalia\b|\bit\b)/i.test(location)) {
    return { scope: 'region', evidence: 'Himalayas eligible candidate locations include Europe/Italy: ' + location + '.' };
  }
  return { scope: 'country', evidence: 'Himalayas requires candidates to be located in: ' + location + '.' };
}

async function fetchHimalayas(terms: string[], proxyUrl: string): Promise<Job[]> {
  const data = await fetchRelay<{ jobs: HimalayasRelayJob[] }>('himalayas', terms, proxyUrl);
  return (data.jobs ?? []).flatMap((item, index) => {
    const restrictions = (item.locationRestrictions ?? []).filter(Boolean);
    const location = restrictions.length ? restrictions.join(', ') : 'Worldwide';
    const geo = classifyHimalayasRestrictions(restrictions);
    const remoteScope = geo.scope;
    const remoteEvidence = geo.evidence;
    const url = item.applicationLink || item.guid;
    if (!item.title || !item.description || !url) return [];
    return [makeJob({
      id: `himalayas:${item.guid || url || index}`,
      source: 'Himalayas',
      sourceUrl: 'https://himalayas.app',
      externalId: item.guid || url || String(index),
      title: item.title,
      company: item.companyName || 'Himalayas listing',
      companyLogo: item.companyLogo,
      location,
      remoteScope,
      remoteEvidence,
      url,
      description: item.description,
      tags: [...(item.categories ?? []), ...(item.parentCategories ?? []), ...(item.seniority ?? [])],
      salary: salaryRange(item.minSalary, item.maxSalary, item.currency),
      employmentType: item.employmentType,
      postedAt: unixDate(item.pubDate),
      active: !item.expiryDate || item.expiryDate * 1000 > Date.now()
    })];
  });
}

async function fetchElearningIndustry(terms: string[], proxyUrl: string): Promise<Job[]> {
  const data = await fetchRelay<{ jobs: ElearningRelayJob[] }>('elearning-industry', terms, proxyUrl);
  return (data.jobs ?? []).flatMap((item) => {
    if (!item.title || !item.description_html) return [];
    const description = stripHtml(item.description_html);
    const location = item.remote_required_location || item.location_name || 'Remote';
    const remoteText = `${description}\n${location}`;
    const detected = detectRemoteScope(remoteText, location);
    const remoteScope: RemoteScope = item.remote_only || item.is_remote
      ? classifyRemoteRequirement(item.remote_required_location, remoteText) === 'unknown'
        ? detected.scope
        : classifyRemoteRequirement(item.remote_required_location, remoteText)
      : 'unknown';
    const remoteEvidence = item.remote_only || item.is_remote
      ? detected.evidence === 'No explicit remote statement found.'
        ? 'eLearning Industry marks this role as remote; geographic eligibility requires review.'
        : detected.evidence
      : detected.evidence;
    const canonicalUrl = `https://jobs.elearningindustry.com/job/${item.id}-${item.slug || normalize(item.title).replace(/\s+/g, '-')}`;
    const active = item.is_published !== false && !item.is_draft && !item.is_filled && (!item.expires_on || new Date(item.expires_on).getTime() > Date.now());
    return [makeJob({
      id: `elearning-industry:${item.id}`,
      source: 'eLearning Industry',
      externalId: String(item.id),
      title: item.title,
      company: item.company_name || 'eLearning Industry listing',
      companyLogo: item.company_logo,
      location,
      remoteScope,
      remoteEvidence,
      url: canonicalUrl,
      description,
      tags: [item.category?.name, item.jobtype?.name, ...(item.tags ?? []).map((tag) => tag.name)].filter(Boolean) as string[],
      salary: salaryRange(item.salary_min, item.salary_max, item.salary_currency, item.salary_description),
      employmentType: item.jobtype?.name,
      postedAt: item.published_at,
      active,
      contacts: item.apply_email ? [{ id: `email:${item.id}`, name: 'Application contact', role: 'Apply by email', email: item.apply_email }] : []
    })];
  });
}

async function fetchLxdGuild(proxyUrl: string): Promise<Job[]> {
  const data = await fetchRelay<{ jobs: SiteRelayJob[] }>('lxd-guild', [], proxyUrl);
  return (data.jobs ?? []).map((item) => makeJob({
    id: item.id,
    source: 'LXD Guild',
    externalId: item.externalId || item.id,
    title: item.title,
    company: item.company || 'LXD Guild listing',
    sourceUrl: item.sourceUrl || 'https://lxdmarketplace.lxdguild.com/jobs/remote-ld',
    location: item.location || 'Remote — eligibility not stated',
    remoteScope: item.remoteScope,
    remoteEvidence: item.remoteEvidence,
    url: item.url,
    description: item.description,
    postedAt: item.postedAt,
    active: item.active !== false,
    employmentType: item.employmentType,
    tags: item.tags || ['Instructional Design', 'Learning Experience Design']
  }));
}

async function fetchEuropeanRemoteSpecialist(source: 'Working Nomads', path: 'working-nomads', proxyUrl: string): Promise<Job[]> {
  const data = await fetchRelay<{ jobs: SiteRelayJob[] }>(path, [], proxyUrl);
  return (data.jobs ?? []).map((item) => makeJob({
    id: item.id, source, externalId: item.externalId || item.id,
    title: item.title, company: item.company || source,
    sourceUrl: item.sourceUrl, location: item.location || 'Remote — eligibility not stated',
    remoteScope: item.remoteScope, remoteEvidence: item.remoteEvidence,
    url: item.url, description: item.description, postedAt: item.postedAt,
    active: item.active !== false, employmentType: item.employmentType,
    tags: item.tags || ['Instructional Design', 'Learning Experience Design']
  }));
}

async function fetchSiteRelay(source: string, path: string, terms: string[], proxyUrl: string): Promise<Job[]> {
  const data = await fetchRelay<{ jobs: SiteRelayJob[]; status?: string }>(path, terms, proxyUrl);
  if (data.status && data.status !== 'live') throw new Error(`${source}: ${data.status.replace(/-/g, ' ')}`);
  return (data.jobs ?? []).map((item) => makeJob({
    id: item.id,
    source,
    externalId: item.externalId || item.id,
    title: item.title,
    company: item.company || source,
    companyLogo: item.companyLogo,
    sourceUrl: item.sourceUrl,
    location: item.location || 'Remote',
    remoteScope: item.remoteScope,
    remoteEvidence: item.remoteEvidence,
    url: item.url,
    description: item.description,
    salary: item.salary,
    postedAt: item.postedAt,
    active: item.active !== false,
    tags: item.tags ?? [],
    employmentType: item.employmentType
  }));
}


async function fetchUxJobs(proxyUrl: string): Promise<Job[]> {
  const data = await fetchRelay<{ jobs: SiteRelayJob[] }>('uxjobs', [], proxyUrl);
  return (data.jobs ?? []).map((item) => makeJob({
    id: item.id,
    source: 'UX Jobs',
    sourceUrl: item.sourceUrl,
    externalId: item.externalId || item.id,
    title: item.title,
    company: item.company || 'UX Jobs listing',
    companyLogo: item.companyLogo,
    location: item.location || 'Remote — country not stated',
    remoteScope: item.remoteScope,
    remoteEvidence: item.remoteEvidence,
    url: item.url,
    description: item.description,
    salary: item.salary,
    postedAt: item.postedAt,
    active: item.active !== false,
    tags: item.tags ?? [],
    employmentType: item.employmentType
  }));
}

interface ArbeitnowJob {
  slug: string;
  company_name: string;
  title: string;
  description: string;
  remote: boolean;
  url: string;
  tags?: string[];
  job_types?: string[];
  location?: string;
  created_at?: number;
}

async function fetchArbeitnow(): Promise<Job[]> {
  const data = await getJson<{ data: ArbeitnowJob[] }>('https://www.arbeitnow.com/api/job-board-api');
  return (data.data ?? []).map((item) => {
    const scope: { scope: RemoteScope; evidence: string } = item.remote
      ? detectRemoteScope(item.description, item.location ?? '')
      : { scope: 'onsite', evidence: `Listed for ${item.location ?? 'a fixed location'} without a remote flag.` };
    return makeJob({
      id: `arbeitnow:${item.slug}`,
      source: 'Arbeitnow',
      externalId: item.slug,
      title: item.title,
      company: item.company_name,
      location: item.location || 'Europe',
      remoteScope: scope.scope,
      remoteEvidence: scope.evidence,
      url: item.url,
      description: item.description,
      tags: item.tags ?? [],
      employmentType: item.job_types?.join(', '),
      postedAt: item.created_at ? new Date(item.created_at * 1000).toISOString() : undefined
    });
  });
}


interface RemoteOkJob {
  id: string | number; slug?: string; position?: string; company?: string; company_logo?: string;
  description?: string; tags?: string[]; location?: string; date?: string; url?: string; apply_url?: string;
}

async function fetchRemoteOk(): Promise<Job[]> {
  const data = await getJson<(RemoteOkJob | { legal: string })[]>('https://remoteok.com/api');
  return data.flatMap((item) => {
    if (!('position' in item) || !item.position || !item.company || !item.description) return [];
    const url = item.apply_url || item.url || `https://remoteok.com/remote-jobs/${item.slug ?? item.id}`;
    const scope = detectRemoteScope(item.description, item.location ?? 'Remote');
    return [makeJob({ id: `remoteok:${item.id}`, source: 'Remote OK', externalId: String(item.id), title: item.position,
      company: item.company, companyLogo: item.company_logo, location: item.location || 'Remote', remoteScope: scope.scope,
      remoteEvidence: scope.evidence, url, description: item.description, tags: item.tags ?? [], postedAt: item.date })];
  });
}

type RssItem = Element | Record<string, string>;

function decodeXml(value: string): string {
  return value
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .trim();
}

function parseRssItems(xml: string): Record<string, string>[] {
  const items: Record<string, string>[] = [];
  for (const match of xml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)) {
    const fields: Record<string, string> = {};
    for (const field of ['title', 'description', 'link', 'region', 'category', 'skills', 'pubDate']) {
      fields[field] = decodeXml(match[1].match(new RegExp(`<${field}[^>]*>([\\s\\S]*?)</${field}>`, 'i'))?.[1] ?? '');
    }
    items.push(fields);
  }
  return items;
}

function rssText(item: RssItem, selector: string): string {
  if (typeof (item as Element).querySelector === 'function') return (item as Element).querySelector(selector)?.textContent?.trim() ?? '';
  return (item as Record<string, string>)[selector] ?? '';
}

function rssItems(xml: string): RssItem[] {
  if (typeof DOMParser !== 'undefined') {
    const document = new DOMParser().parseFromString(xml, 'application/xml');
    return [...document.querySelectorAll('item')];
  }
  return parseRssItems(xml);
}

const WWR_FEEDS = [
  'https://weworkremotely.com/categories/remote-design-jobs.rss'
];

async function fetchWeWorkRemotely(): Promise<Job[]> {
  const seen = new Set<string>();
  const jobs: Job[] = [];
  for (const feed of WWR_FEEDS) {
    let xml: string;
    try {
      xml = await getText(feed);
    } catch {
      continue; // one feed down must not sink the other
    }
    for (const [index, item] of rssItems(xml).entries()) {
      const title = rssText(item, 'title'); const description = rssText(item, 'description'); const url = rssText(item, 'link');
      if (!title || !description || !url) continue;
      const key = url || `${title}-${index}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const location = rssText(item, 'region') || 'Remote';
      const scope = detectRemoteScope(`${description}\n${location}`, location);
      jobs.push(makeJob({ id: `wwr:${key}`, source: 'We Work Remotely', externalId: key, title,
        company: title.split(':')[0] || 'We Work Remotely listing', location, remoteScope: scope.scope, remoteEvidence: scope.evidence,
        url, description, tags: [rssText(item, 'category'), rssText(item, 'skills')].filter(Boolean), postedAt: rssText(item, 'pubDate') }));
    }
  }
  return jobs;
}

async function fetchFoundever(): Promise<Job[]> {
  const directUrl = 'https://jobs.foundever.com/services/rss/category/?catid=9234100';
  let xml: string;
  try {
    // The board sends no CORS headers, so a browser can only read it through the relay.
    const relayed = await getJson<{ xml?: string }>(`${resolveRelayBase('')}/api/relay/foundever`);
    if (!relayed.xml) throw new Error('empty relay payload');
    xml = relayed.xml;
  } catch {
    xml = await getText(directUrl);
  }
  return rssItems(xml).flatMap((item, index) => {
    const title = rssText(item, 'title');
    const description = rssText(item, 'description');
    const url = rssText(item, 'link');
    if (!title || !description || !url) return [];
    const scope = detectRemoteScope(`${title}\n${description}`);
    if (scope.scope === 'onsite') return [];
    return [makeJob({
      id: `foundever:${url || index}`,
      source: 'Foundever',
      externalId: url || String(index),
      title,
      company: 'Foundever',
      location: title.match(/\(([^)]+)\)/)?.[1] ?? 'Remote',
      remoteScope: scope.scope,
      remoteEvidence: scope.evidence,
      url,
      description,
      tags: ['Remote', 'Foundever'],
      postedAt: rssText(item, 'pubDate')
    })];
  });
}

interface RemoteLeafRelayJob {
  id?: string;
  externalId?: string;
  title?: string;
  company?: string;
  location?: string;
  description?: string;
  url?: string;
  remoteScope?: RemoteScope;
  remoteEvidence?: string;
  postedAt?: string;
  tags?: string[];
}

// Remote Leaf no longer exposes an RSS feed (it is an SPA). Its XML sitemaps still
// enumerate every live opening; the relay scrapes them (browser fetch is CORS-blocked).
async function fetchRemoteLeaf(terms: string[], proxyUrl: string): Promise<Job[]> {
  if (!proxyUrl) return []; // relay required — browser cannot reach the sitemaps
  const data = await fetchRelay<{ jobs: RemoteLeafRelayJob[] }>('remote-leaf', terms, proxyUrl);
  return (data.jobs ?? []).map((job) =>
    makeJob({
      id: job.id ?? `remoteleaf:${job.url}`,
      source: 'Remote Leaf',
      externalId: job.externalId ?? job.url ?? job.title ?? 'unknown',
      title: job.title ?? 'Remote Leaf listing',
      company: job.company ?? 'Remote Leaf listing',
      location: job.location ?? 'Remote',
      remoteScope: (job.remoteScope as RemoteScope) ?? 'worldwide',
      remoteEvidence: job.remoteEvidence ?? 'Listed in the Remote Leaf worldwide/Europe sitemap.',
      url: job.url ?? '',
      description: job.description ?? job.title ?? '',
      tags: job.tags ?? [],
      postedAt: job.postedAt
    })
  );
}

const ROLE_TERMS = ['instructional designer', 'learning experience designer', 'learning designer', 'e-learning designer'];

function hasCoreLearningTitle(title: string): boolean {
  const t = normalize(title);
  return RELEVANCE_CORE_TITLE_PATTERNS.some((pattern) => includesPhrase(t, pattern));
}

/** A title from a clearly unrelated family; learning boilerplate in the body must not rescue it. */
function hasOffFamilyTitle(title: string): boolean {
  const t = normalize(title);
  // Exclude internships/trainee roles even when the title also contains a core LXD/ID phrase.
  // Word boundaries prevent "intern" from matching "international".
  if (/(?:^|[^a-z])(?:intern|internship|trainee|apprentice)(?:$|[^a-z])/.test(t)) return true;
  if (hasCoreLearningTitle(title)) return false;
  if (RELEVANCE_TITLE_EXCLUSIONS.some((pattern) => includesPhrase(t, pattern))) return true;
  // "Enablement" is a learning term only next to learning/education wording;
  // alone it is sales, partner or revenue enablement.
  return includesPhrase(t, 'enablement') && !/(learning|education|curriculum|instructional|training)/.test(t);
}

export function isRelevantTitle(title: string): boolean {
  const t = normalize(title);
  if (hasOffFamilyTitle(title)) return false;
  const learningFamily = /(instructional|learning experience|learning design|learning designer|learning architect|learning content|learning solutions|learning partner|customer education|enablement|curriculum|educational|e-?learning|training|course design|course developer|course development|course creator|course instructor|course author|online course|courseware|l&d|l and d|ux|user experience|product design|product designer|interaction design|content design|service design|user research)/.test(t);
  const roleFamily = /(design|developer|architect|experience|content|partner|program|specialist|manager|consultant|trainer|educator|strategist|coach|analyst|designer|researcher)/.test(t);
  return learningFamily && roleFamily;
}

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
  tags?: string[];
  remoteScope?: RemoteScope;
  remoteEvidence?: string;
  salary?: string;
  postedAt?: string;
  active?: boolean;
}

// The scheduled workflow commits the latest scan to public/automation/jobs.json on main
// (via an auto-merged seed PR), so Pages serves it same-origin — no auth and no CORS needed.
// The scheduled scan publishes its snapshot to this branch every hour (and opens
// a PR to main). Read the deployed same-origin copy first; fall back to the branch
// file (raw GitHub allows CORS) when the deployed copy is missing or stale.
const SCHEDULED_FEED_BRANCH_URL = 'https://raw.githubusercontent.com/gmphub/jobpilot/automation/scheduled-feed/public/automation/jobs.json';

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
    Boolean(candidate && Array.isArray(candidate.data?.jobs)
      && (candidate.data.unknownRemoteJobs === undefined || Array.isArray(candidate.data.unknownRemoteJobs))
      && (candidate.data.sources === undefined || Array.isArray(candidate.data.sources)))
  );
  if (!valid.length) throw new Error('Neither the deployed Pages feed nor the scheduled-feed branch returned a valid jobs snapshot.');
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

async function fetchScheduledFeed(): Promise<Job[]> {
  if (typeof window === 'undefined') return [];
  type Snapshot = { jobs?: ScheduledFeedJob[]; unknownRemoteJobs?: ScheduledFeedJob[]; generatedAt?: string; minScore?: number; unknownRemoteCount?: number; sources?: ScheduledFeedHealth['sources'] };
  const baseUrl = (import.meta as ImportMeta & { env?: { BASE_URL?: string } }).env?.BASE_URL || '/';
  const basePath = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  const localUrl = new URL(`${basePath}automation/jobs.json`, window.location.origin).toString();
  // A stale but valid Pages JSON must not mask a newer scheduled-feed branch snapshot.
  // Read both candidates and select by generatedAt; never trust a 200 response alone.
  const candidates = await Promise.all([
    getJson<Snapshot>(localUrl, 'no-store').then((data) => ({ source: 'pages' as const, data })).catch(() => null),
    getJson<Snapshot>(SCHEDULED_FEED_BRANCH_URL, 'no-store').then((data) => ({ source: 'scheduled-feed-branch' as const, data })).catch(() => null)
  ]);
  const selected = selectNewestScheduledSnapshot(candidates);
  const data = selected.data;
  lastScheduledFeedHealth = {
    generatedAt: data.generatedAt,
    minScore: data.minScore,
    unknownRemoteCount: data.unknownRemoteCount ?? data.unknownRemoteJobs?.length ?? 0,
    snapshotSource: selected.source,
    sources: data.sources ?? []
  };
  return scheduledJobsFromSnapshot(data);
}

export function scheduledJobsFromSnapshot(data: ScheduledFeedSnapshotCandidate['data']): Job[] {
  const feedJobs = [...(data.jobs ?? []), ...(data.unknownRemoteJobs ?? [])];
  return feedJobs.flatMap((item, index) => {
    if (!item || typeof item.title !== 'string' || !item.title.trim()
      || typeof item.url !== 'string' || !item.url.trim()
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
