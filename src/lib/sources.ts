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

async function fetchRemotive(terms: string[]): Promise<Job[]> {
  const collected: Job[] = [];
  for (const term of terms) {
    const data = await getJson<{ jobs: RemotiveJob[] }>(
      `https://remotive.com/api/remote-jobs?search=${encodeURIComponent(term)}&limit=40`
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

async function fetchHimalayas(): Promise<Job[]> {
  const xml = await getText('https://himalayas.app/jobs/rss');
  const document = new DOMParser().parseFromString(xml, 'application/xml');
  return [...document.querySelectorAll('item')].flatMap((item, index) => {
    const title = xmlText(item, ['title']);
    const description = xmlText(item, ['content:encoded', 'description']);
    const url = xmlText(item, ['link']);
    if (!title || !description || !url) return [];
    const restrictions = [...item.getElementsByTagName('himalayasJobs:locationRestriction')]
      .map((node) => node.textContent?.trim() ?? '')
      .filter(Boolean);
    const location = restrictions.length ? restrictions.join(', ') : 'Worldwide';
    if (restrictions.length && !restrictions.some((value) => /italy/i.test(value))) return [];
    const expiryDate = xmlText(item, ['himalayasJobs:expiryDate']);
    const active = !expiryDate || new Date(expiryDate).getTime() > Date.now();
    const scope = restrictions.length
      ? { scope: 'unknown' as const, evidence: `Himalayas location restriction: ${location}.` }
      : { scope: 'worldwide' as const, evidence: 'Himalayas lists the role without a country restriction.' };
    return [makeJob({
      id: `himalayas:${xmlText(item, ['guid']) || url || index}`,
      source: 'Himalayas',
      externalId: xmlText(item, ['guid']) || url || String(index),
      title,
      company: xmlText(item, ['himalayasJobs:companyName']) || 'Himalayas listing',
      companyLogo: xmlAttribute(item, ['media:content'], 'url') || xmlText(item, ['himalayasJobs:companyLogo']) || undefined,
      location,
      remoteScope: scope.scope,
      remoteEvidence: scope.evidence,
      url,
      description,
      tags: [...item.querySelectorAll('category')].map((node) => node.textContent?.trim() ?? '').filter(Boolean),
      postedAt: xmlText(item, ['pubDate']),
      active
    })];
  });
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

function rssText(item: Element, selector: string): string {
  return item.querySelector(selector)?.textContent?.trim() ?? '';
}

async function fetchWeWorkRemotely(): Promise<Job[]> {
  const xml = await getText('https://weworkremotely.com/categories/remote-design-jobs.rss');
  const document = new DOMParser().parseFromString(xml, 'application/xml');
  return [...document.querySelectorAll('item')].flatMap((item, index) => {
    const title = rssText(item, 'title'); const description = rssText(item, 'description'); const url = rssText(item, 'link');
    if (!title || !description || !url) return [];
    const location = rssText(item, 'region') || 'Remote';
    const scope = detectRemoteScope(`${description}\n${location}`, location);
    return [makeJob({ id: `wwr:${url || index}`, source: 'We Work Remotely', externalId: url || String(index), title,
      company: title.split(':')[0] || 'We Work Remotely listing', location, remoteScope: scope.scope, remoteEvidence: scope.evidence,
      url, description, tags: [rssText(item, 'category'), rssText(item, 'skills')].filter(Boolean), postedAt: rssText(item, 'pubDate') })];
  });
}

async function fetchFoundever(): Promise<Job[]> {
  const xml = await getText('https://jobs.foundever.com/services/rss/category/?catid=9234100');
  const document = new DOMParser().parseFromString(xml, 'application/xml');
  return [...document.querySelectorAll('item')].flatMap((item, index) => {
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

const ROLE_TERMS = ['instructional designer', 'learning experience designer', 'learning designer', 'e-learning designer'];

export function isRelevantTitle(title: string): boolean {
  const t = normalize(title);
  const learningFamily = /(instructional|learning|curriculum|education|e-?learning|training|course|enablement)/.test(t);
  const roleFamily = /(design|developer|architect|experience|content|program|specialist|partner|trainer|manager|lead)/.test(t);
  return learningFamily && roleFamily;
}

export async function scanSources(settings: Settings): Promise<SourceResult[]> {
  const tasks: { name: string; run: () => Promise<Job[]> }[] = [];
  const terms = settings.searchTerms.length ? settings.searchTerms : ROLE_TERMS;
  if (settings.enabledSources.Remotive !== false) tasks.push({ name: 'Remotive', run: () => fetchRemotive(terms) });
  if (settings.enabledSources.Jobicy !== false) tasks.push({ name: 'Jobicy', run: fetchJobicy });
  if (settings.enabledSources.Himalayas !== false) tasks.push({ name: 'Himalayas', run: fetchHimalayas });
  if (settings.enabledSources.Arbeitnow !== false) tasks.push({ name: 'Arbeitnow', run: fetchArbeitnow });
  if (settings.enabledSources['Remote OK'] !== false) tasks.push({ name: 'Remote OK', run: fetchRemoteOk });
  if (settings.enabledSources['We Work Remotely'] !== false) tasks.push({ name: 'We Work Remotely', run: fetchWeWorkRemotely });
  if (settings.enabledSources.Foundever !== false) tasks.push({ name: 'Foundever', run: fetchFoundever });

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
      job.tags.some((tag) => /instructional|learning design|e-learning/i.test(tag)) ||
      /instructional design|learning experience|learning designer|e-?learning|curriculum design|course design|learning and development|\bl&d\b|training design/i.test(job.description)
  );
}
