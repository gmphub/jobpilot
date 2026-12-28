import type { Job } from '../types';
import { stripHtml } from './text';
import { detectRemoteScope } from './scoring';

const TIMEOUT_MS = 18_000;

export async function getJson<T>(url: string, cache: RequestCache = 'default', timeoutMs = TIMEOUT_MS): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { signal: controller.signal, cache, headers: { Accept: 'application/json' } });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return (await response.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

export async function getText(url: string): Promise<string> {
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

export function makeJob(partial: Partial<Job> & Pick<Job, 'id' | 'source' | 'externalId' | 'title' | 'company' | 'url' | 'description'>): Job {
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
