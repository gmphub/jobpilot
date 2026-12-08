import type { Job, RemoteScope, Settings } from '../types';
import { detectRemoteScope } from './scoring';
import { normalize, stripHtml, unique } from './text';

interface SourceResult {
  name: string;
  jobs: Job[];
  status: 'ok' | 'error';
  message?: string;
}

const TIMEOUT_MS = 18_000;

async function getJson<T>(url: string): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(url, { signal: controller.signal, headers: { Accept: 'application/json' } });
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
  jobType?: string[];
  jobGeo?: string;
  jobLevel?: string;
  jobExcerpt?: string;
  jobDescription: string;
  pubDate?: string;
  annualSalaryMin?: number | string;
  annualSalaryMax?: number | string;
  salaryCurrency?: string;
}

function xmlText(item: Element, names: string[]): string {
  for (const name of names) {
    const node = item.getElementsByTagName(name)[0];
    if (node?.textContent?.trim()) return node.textContent.trim();
  }
  return '';
}

function xmlAttribute(item: Element, names: string[], attribute: string): string {
  for (const name of names) {
    const node = item.getElementsByTagName(name)[0];
    const value = node?.getAttribute(attribute);
    if (value) return value;
  }
  return '';
}

async function fetchJobicy(): Promise<Job[]> {
  const endpoints = [
    'https://jobicy.com/api/v2/remote-jobs?count=50&industry=education',
    'https://jobicy.com/api/v2/remote-jobs?count=50&tag=instructional%20design',
    'https://jobicy.com/api/v2/remote-jobs?count=50&tag=learning%20design'
  ];
  const pages = await Promise.all(endpoints.map((url) => getJson<{ jobs: JobicyJob[] }>(url).catch(() => ({ jobs: [] }))));
  const items = pages.flatMap((page) => page.jobs ?? []);
  return items.map((item) => {
    const salary =
      item.annualSalaryMin && item.annualSalaryMax
        ? `${item.salaryCurrency ?? ''} ${item.annualSalaryMin}–${item.annualSalaryMax}`.trim()
        : undefined;
    const scope = detectRemoteScope(item.jobDescription, item.jobGeo ?? '');
    return makeJob({
      id: `jobicy:${item.id}`,
      source: 'Jobicy',
      externalId: String(item.id),
      title: item.jobTitle,
      company: item.companyName,
      companyLogo: item.companyLogo,
      location: item.jobGeo || 'Remote',
      remoteScope: scope.scope,
      remoteEvidence: scope.evidence,
      url: item.url,
      description: item.jobDescription,
      tags: [...(item.jobIndustry ?? []), ...(item.jobType ?? []), item.jobLevel ?? ''].filter(Boolean),
      salary,
      employmentType: item.jobType?.join(', '),
      postedAt: item.pubDate
    });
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
  location?: string;
  description: string;
  url: string;
  postedAt?: string;
  active?: boolean;
  remoteScope?: RemoteScope;
  remoteEvidence?: string;
  salary?: string;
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

async function fetchRelay<T>(path: string, terms: string[], proxyUrl = ''): Promise<T> {
  const query = terms.map((term) => `term=${encodeURIComponent(term)}`).join('&');
  const configuredBase = proxyUrl.trim().replace(/\/+$/, '');
  const runtimeBase = typeof window === 'undefined' ? 'http://127.0.0.1:3000' : '';
  return getJson<T>(`${configuredBase || runtimeBase}/api/relay/${path}?${query}`);
}

async function fetchHimalayas(terms: string[], proxyUrl: string): Promise<Job[]> {
  const data = await fetchRelay<{ jobs: HimalayasRelayJob[] }>('himalayas', terms, proxyUrl);
  return (data.jobs ?? []).flatMap((item, index) => {
    const restrictions = (item.locationRestrictions ?? []).filter(Boolean);
    const location = restrictions.length ? restrictions.join(', ') : 'Worldwide';
    const restrictionText = restrictions.join(' ');
    const remoteScope: RemoteScope = !restrictions.length || /worldwide|anywhere|global/i.test(restrictionText)
      ? 'worldwide'
      : /europe|european|emea|\beu\b/i.test(restrictionText)
        ? 'region'
        : /italy|\bit\b/i.test(restrictionText)
          ? 'unknown'
          : 'country';
    const remoteEvidence = restrictions.length
      ? `Himalayas location restriction: ${location}.`
      : 'Himalayas lists the role without a country restriction.';
    const url = item.applicationLink || item.guid;
    if (!item.title || !item.description || !url) return [];
    return [makeJob({
      id: `himalayas:${item.guid || url || index}`,
      source: 'Himalayas',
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

async function fetchSiteRelay(source: string, path: string, terms: string[], proxyUrl: string): Promise<Job[]> {
  const data = await fetchRelay<{ jobs: SiteRelayJob[]; status?: string }>(path, terms, proxyUrl);
  if (data.status && data.status !== 'live') throw new Error(`${source}: ${data.status.replace(/-/g, ' ')}`);
  return (data.jobs ?? []).map((item) => makeJob({
    id: item.id,
    source,
    externalId: item.externalId || item.id,
    title: item.title,
    company: item.company || source,
    location: item.location || 'Remote',
    remoteScope: item.remoteScope,
    remoteEvidence: item.remoteEvidence,
    url: item.url,
    description: item.description,
    salary: item.salary,
    postedAt: item.postedAt,
    active: item.active !== false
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
  description?: string; tags?: string[]; location?: string; date?: string; url?: string;
}

async function fetchRemoteOk(): Promise<Job[]> {
  const data = await getJson<(RemoteOkJob | { legal: string })[]>('https://remoteok.com/api');
  return data.flatMap((item) => {
    if (!('position' in item) || !item.position || !item.company || !item.description) return [];
    const url = item.url || `https://remoteok.com/remote-jobs/${item.slug ?? item.id}`;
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
  'https://weworkremotely.com/categories/remote-customer-support-jobs.rss',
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
  const xml = await getText('https://jobs.foundever.com/services/rss/category/?catid=9234100');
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

async function fetchWorkingNomads(): Promise<Job[]> {
  const xml = await getText('https://workingnomads.com/jobs/rss');
  return rssItems(xml).flatMap((item, index) => {
    const title = rssText(item, 'title');
    const description = rssText(item, 'description');
    const url = rssText(item, 'link');
    if (!title || !description || !url) return [];
    const location = rssText(item, 'region') || 'Remote';
    const scope = detectRemoteScope(`${description}\n${location}`, location);
    return [makeJob({ id: `workingnomads:${url || index}`, source: 'Working Nomads', externalId: url || String(index), title,
      company: title.split(':')[0] || 'Working Nomads listing', location, remoteScope: scope.scope, remoteEvidence: scope.evidence,
      url, description, tags: [rssText(item, 'category'), rssText(item, 'skills')].filter(Boolean), postedAt: rssText(item, 'pubDate') })];
  });
}

async function fetchJobspresso(): Promise<Job[]> {
  const xml = await getText('https://jobspresso.co/feed/');
  return rssItems(xml).flatMap((item, index) => {
    const title = rssText(item, 'title');
    const description = rssText(item, 'description');
    const url = rssText(item, 'link');
    if (!title || !description || !url) return [];
    const location = rssText(item, 'location') || 'Remote';
    const scope = detectRemoteScope(`${description}\n${location}`, location);
    return [makeJob({ id: `jobspresso:${url || index}`, source: 'Jobspresso', externalId: url || String(index), title,
      company: title.split(' at ')[1]?.split(' - ')[0] || 'Jobspresso listing', location, remoteScope: scope.scope, remoteEvidence: scope.evidence,
      url, description, tags: [rssText(item, 'category')].filter(Boolean), postedAt: rssText(item, 'pubDate') })];
  });
}

// Remote Leaf no longer exposes an RSS feed (it is an SPA). Its XML sitemaps still
// enumerate every live opening, so derive title/employer from the URL slug — good
// enough for relevance filtering and one click away from the real posting.
const REMOTELEAF_SITEMAPS = [
  'https://remoteleaf.com/sitemap-jobs-worldwide.xml',
  'https://remoteleaf.com/sitemap-jobs-europe.xml'
];
const REMOTELEAF_INTEREST = /(learning|instructional|design|curriculum|course|training|education|coach|faculty|customer|support|success|service|onboarding|trainer|facilitator|enablement)/i;

async function fetchRemoteLeaf(): Promise<Job[]> {
  const jobs: Job[] = [];
  const seen = new Set<string>();
  for (const sitemap of REMOTELEAF_SITEMAPS) {
    let xml: string;
    try {
      xml = await getText(sitemap);
    } catch {
      continue;
    }
    for (const match of xml.matchAll(/<loc>([^<]+)<\/loc>/g)) {
      const url = match[1].trim();
      if (seen.has(url)) continue;
      const slug = url.replace(/\/$/, '').split('/').pop() ?? '';
      if (!REMOTELEAF_INTEREST.test(slug)) continue;
      seen.add(url);
      const slugWords = slug.replace(/-anywhere$|-remote$/i, '').replace(/-/g, ' ').trim();
      if (!slugWords) continue;
      const title = slugWords.replace(/\s+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
      jobs.push(makeJob({
        id: `remoteleaf:${url}`,
        source: 'Remote Leaf',
        externalId: url,
        title,
        company: 'Remote Leaf listing',
        location: 'Remote',
        remoteScope: 'worldwide',
        remoteEvidence: 'Listed in the Remote Leaf worldwide/Europe sitemap; remote by definition.',
        url,
        description: `${title}. Remote-first role listed on Remote Leaf; employment terms and exact eligibility are stated on the original posting.`,
        tags: [],
        postedAt: undefined
      }));
    }
  }
  return jobs;
}

async function fetchAuthenticJobs(): Promise<Job[]> {
  const xml = await getText('https://authenticjobs.com/feed/');
  return rssItems(xml).flatMap((item, index) => {
    const title = rssText(item, 'title');
    const description = rssText(item, 'description');
    const url = rssText(item, 'link');
    if (!title || !description || !url) return [];
    const location = rssText(item, 'location') || 'Remote';
    const scope = detectRemoteScope(`${description}\n${location}`, location);
    return [makeJob({ id: `authenticjobs:${url || index}`, source: 'Authentic Jobs', externalId: url || String(index), title,
      company: title.split(' at ')[1]?.split(' - ')[0] || 'Authentic Jobs listing', location, remoteScope: scope.scope, remoteEvidence: scope.evidence,
      url, description, tags: [rssText(item, 'category')].filter(Boolean), postedAt: rssText(item, 'pubDate') })];
  });
}

const ROLE_TERMS = ['instructional designer', 'learning experience designer', 'learning designer', 'e-learning designer'];

export const CUSTOMER_ROLE_PATTERN =
  /(customer (support|success|service|care|experience|advocacy)|client support|customer happiness|cliente|atendimento|suporte ao cliente|assistenza|servizio clienti|supporto clienti|assistenza clienti|customer-facing)/;

export function isRelevantTitle(title: string): boolean {
  const t = normalize(title);
  const learningFamily = /(instructional|learning experience|learning design|learning designer|learning architect|learning content|learning solutions|learning partner|customer education|enablement|curriculum|educational|e-?learning|training|course|l&d|l and d)/.test(t);
  const roleFamily = /(design|developer|architect|experience|content|partner|program|specialist|manager|consultant|trainer|educator|enablement|strategist|coach|analyst|designer)/.test(t);
  // Customer-facing roles (EN/IT/PT) are a deliberate second family: Italy/Portugal-time-zone
  // support desks are the realistic entry route for it/en and it/pt language pairs.
  const customerFamily = CUSTOMER_ROLE_PATTERN.test(t);
  return (learningFamily && roleFamily) || customerFamily;
}

interface ScheduledFeedJob {
  id?: string;
  externalId?: string;
  source?: string;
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
}

async function fetchScheduledFeed(): Promise<Job[]> {
  if (typeof window === 'undefined') return [];
  const baseUrl = import.meta.env.BASE_URL || '/';
  const basePath = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  const url = new URL(`${basePath}automation/jobs.json`, window.location.origin).toString();
  const data = await getJson<{ jobs?: ScheduledFeedJob[] }>(url);
  return (data.jobs ?? []).flatMap((item, index) => {
    if (!item.title || !item.url || !item.description) return [];
    const id = item.id || item.url || String(index);
    return [makeJob({
      id: `scheduled:${id}`,
      source: item.source || 'Scheduled feed',
      externalId: item.externalId || id,
      title: item.title,
      company: item.company || 'Scheduled feed listing',
      location: item.location || 'Remote',
      remoteScope: item.remoteScope,
      remoteEvidence: item.remoteEvidence,
      url: item.url,
      description: item.description,
      tags: item.tags ?? [],
      salary: item.salary,
      postedAt: item.postedAt
    })];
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
  if (settings.enabledSources['Remote.co'] !== false) tasks.push({ name: 'Remote.co', run: () => fetchSiteRelay('Remote.co', 'remote-co', terms, settings.proxyUrl) });
  if (settings.enabledSources.Arbeitnow !== false) tasks.push({ name: 'Arbeitnow', run: fetchArbeitnow });
  if (settings.enabledSources['Remote OK'] !== false) tasks.push({ name: 'Remote OK', run: fetchRemoteOk });
  if (settings.enabledSources['We Work Remotely'] !== false) tasks.push({ name: 'We Work Remotely', run: fetchWeWorkRemotely });
  if (settings.enabledSources.Foundever !== false) tasks.push({ name: 'Foundever', run: fetchFoundever });
  if (settings.enabledSources['Working Nomads'] !== false) tasks.push({ name: 'Working Nomads', run: fetchWorkingNomads });
  if (settings.enabledSources.Jobspresso !== false) tasks.push({ name: 'Jobspresso', run: fetchJobspresso });
  if (settings.enabledSources['Remote Leaf'] !== false) tasks.push({ name: 'Remote Leaf', run: fetchRemoteLeaf });
  if (settings.enabledSources['Authentic Jobs'] !== false) tasks.push({ name: 'Authentic Jobs', run: fetchAuthenticJobs });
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

export function filterRelevant(jobs: Job[]): Job[] {
  return jobs.filter(
    (job) =>
      isRelevantTitle(job.title) ||
      job.tags.some((tag) => /instructional|learning design|e-learning|customer education|enablement|curriculum|training|customer support|customer success|customer service|customer care/i.test(tag)) ||
      /\binstructional design\b|\blearning experience\b|\blearning designer\b|\be-?learning\b|\bcurriculum design\b|\bcourse design\b|\blearning design\b|\blearning content\b|\blearning solutions\b|\blearning architect\b|\btraining design\b|\bcustomer education\b|\benablement\b|\bpartner enablement\b|\bcustomer (support|success|service|care|experience)\b|\bsupporto clienti\b|\bassistenza clienti\b|\bservizio clienti\b|\batendimento\b|\bsuporte ao cliente\b/i.test(job.description)
  );
}
