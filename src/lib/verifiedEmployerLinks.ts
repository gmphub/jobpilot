import type { Job } from '../types';
import { applicationPortalKey, posting, teamtailorHost } from './posting';

/**
 * Explicitly verified source-to-employer mappings.
 *
 * Jobicy's Veriff listing gates the external destination behind its human-verification
 * flow and does not expose the ATS URL in its public API/HTML. This mapping was verified
 * against the exact Jobicy listing and Veriff's live Greenhouse job page.
 *
 * Entries require exact source ID, source URL, title and company matches. Never infer
 * an employer destination from a company name or an unrelated job with a similar title.
 */
const VERIFIED_EMPLOYER_LINKS: Record<string, {
  source: string;
  sourceUrl: string;
  title: string;
  company: string;
  applyUrl: string;
}> = {
  'HigherEdJobs:https://www.higheredjobs.com/details.cfm?JobCode=179639281': {
    source: 'HigherEdJobs',
    sourceUrl: 'https://www.higheredjobs.com/details.cfm?JobCode=179639281',
    title: 'Assistant Professor of Learning, Design, and Technology (AI and Learning Technologies)',
    company: 'Penn State (University Park, PA)',
    applyUrl: 'https://psu.wd1.myworkdayjobs.com/en-US/PSU_Academic/job/Penn-State-University-Park/Assistant-Professor-of-Learning--Design--and-Technology--AI-and-Learning-Technologies-_REQ_0000084684/apply/autofillWithResume?source=HigherEdJobs'
  },
  'jobicy:168550': {
    source: 'Jobicy',
    sourceUrl: 'https://jobicy.com/jobs/168550-learning-architect',
    title: 'Learning Architect',
    company: 'CodePath',
    applyUrl: 'https://job-boards.greenhouse.io/codepath/jobs/5322306007'
  },
  'jobicy:168822': {
    source: 'Jobicy',
    sourceUrl: 'https://jobicy.com/jobs/168822-senior-director-of-product-marketing-2',
    title: 'Senior Director of Product Marketing',
    company: 'Veriff',
    applyUrl: 'https://www.veriff.com/careers/position/8626079002?gh_jid=8626079002#apply-now'
  }
};

export function verifiedEmployerApplicationUrl(
  job: Pick<Job, 'id' | 'source' | 'url' | 'title' | 'company'>
): string | undefined {
  const match = VERIFIED_EMPLOYER_LINKS[job.id];
  if (!match) return undefined;
  if (
    job.source !== match.source ||
    job.url !== match.sourceUrl ||
    job.title.trim() !== match.title ||
    job.company.trim().toLowerCase() !== match.company.toLowerCase()
  ) return undefined;
  return match.applyUrl;
}

/** Text used only for conservative identity comparisons: lowercase, ASCII letters/digits, single spaces. */
function normWords(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function compact(value: string): string {
  return normWords(value).replace(/\s+/g, '');
}

const GENERIC_SLUGS = new Set(['jobs', 'job', 'careers', 'career', 'apply', 'board', 'boards', 'www', 'en', 'us', 'uk']);

/**
 * Canonical direct ATS hosts only. Branded wrappers such as veriff.com cannot be verified from
 * arbitrary description HTML without loading the page, so they stay in the exact registry above.
 */
function canonicalAtsSite(url: URL): 'greenhouse' | 'lever' | 'ashby' | undefined {
  const host = url.hostname.toLowerCase();
  const path = url.pathname.replace(/\/$/, '');
  // Query strings and fragments can point a seemingly canonical path at another posting or an
  // open redirect; discovery only accepts the posting URL itself.
  const clean = url.protocol === 'https:' && !url.username && !url.password && !url.port && !url.search && !url.hash;
  if (!clean) return undefined;
  if (
    /^(?:job-boards|boards)(?:\.eu)?\.greenhouse\.io$/.test(host) &&
    /^\/[\w.-]+\/jobs\/\d+$/.test(path)
  ) return 'greenhouse';
  if (/^jobs(?:\.eu)?\.lever\.co$/.test(host) && /^\/[\w.-]+\/[\w-]+(?:\/apply)?$/.test(path))
    return 'lever';
  if (host === 'jobs.ashbyhq.com' && /^\/[\w.-]+\/[\w-]+(?:\/application)?$/.test(path))
    return 'ashby';
  return undefined;
}

/**
 * A candidate URL is attributable to this employer only when the first path segment is the
 * employer's exact normalized slug on the canonical ATS host. Prefix/suffix matches are rejected:
 * "Meta" must never claim "metabase", nor "Code" claim "codepath". Generic slugs (`jobs`, `careers`,
 * `apply`) are rejected as well.
 */
export function slugMatchesCompany(url: URL, company: string): boolean {
  let slug: string;
  try {
    slug = decodeURIComponent(url.pathname.split('/').filter(Boolean)[0] ?? '').toLowerCase();
  } catch {
    return false;
  }
  const slugKey = compact(slug);
  const companyKey = compact(company);
  if (!slugKey || !companyKey || slugKey.length < 3 || GENERIC_SLUGS.has(slugKey)) return false;
  return slugKey === companyKey;
}

type Listing = {
  id?: string; source?: string; externalId?: string; title?: string;
  company?: string; url?: string; applyUrl?: string;
};

const genericTenant = /^(?:jobs?|careers?|apply|boards?|www|en|us|unknown(?:company)?|company|linkedin|remote|confidential)$/;

// Teamtailor syndicates an RSS GUID, not the requisition number in its
// public job URL. Never derive a branded domain from the GUID's prefix.
export function uxTeamtailorIdentity(item: Listing) {
  if (item.source !== 'UX Jobs' || !item.company || !publicBoardPage(item)) return;
  const host = teamtailorHost(compact(item.company));
  const match = /^(?:scheduled:)?UXJobs:([a-z0-9.-]+):([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/.exec(item.id ?? '');
  if (match && host && match[1] === host) return {host, guid:match[2]};
}

/** Check the identity again at import. A board URL, referral or a login URL
 * never becomes an employer form just because its host is familiar. */
export function canonicalEmployerForm(item: Listing, raw: string): string | undefined {
  if (typeof item.company !== 'string' || typeof raw !== 'string' || raw.length > 1024 ||
      !/^https:\/\//.test(raw) || /[\s\\%]/.test(raw.split('?')[0])) return;
  const company = compact(item.company);
  if (company.length < 3 || genericTenant.test(company)) return;
  try {
    const target = new URL(raw);
    if (target.href !== raw || target.username || target.password || target.port ||
        (target.hash && target.hash !== '#apply' && target.hash !== '#app')) return;
    for (const [key, val] of target.searchParams) {
      if (!/^(?:utm_(?:source|medium|campaign|content|term)|gh_src|source|ref|lever-source)$/i.test(key) ||
          !/^[\w .-]{0,100}$/.test(val)) return;
    }
    target.search = '';
    target.hash = '';
    const parts = target.pathname.split('/').filter(Boolean);
    const id = item.id?.replace(/^scheduled:/, '');
    const ux = id?.match(/^UXJobs:([\w.-]+):([\w-]+)$/i);
    const owner = target.hostname.split('.')[0];
    const site = canonicalAtsSite(target);
    if (site && slugMatchesCompany(target, item.company)) {
      const jobId = parts[site === 'greenhouse' ? 2 : 1];
      if (site !== 'greenhouse' && !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(jobId)) return;
      if (ux && ux[2] !== jobId) return;
      return target.href;
    }
    if (posting(target.href)?.site === 'bamboohr' && compact(owner) === company &&
        (!ux || (compact(ux[1]) === company && ux[2] === parts[1]))) return target.href;
    const portal = applicationPortalKey(target.href);
    if (!portal) return;
    if (target.hostname.endsWith('.applytojob.com') && compact(owner) === company &&
        compact(parts[2]) === compact(item.title ?? '') && (!ux || (compact(ux[1]) === company && ux[2] === parts[1])))
      return target.href;
    const tenant = target.hostname.endsWith('.teamtailor.com') ? owner : company;
    if (compact(tenant) === company && teamtailorHost(tenant) === target.hostname) {
      const match = /^\/jobs\/([1-9]\d{4,12})-([a-z0-9-]+)(?:\/applications\/new)?$/.exec(target.pathname);
      if (!match || !item.title || compact(match[2]) !== compact(item.title)) return;
      if (item.source === 'UX Jobs' || ux) {
        const numeric = ux?.[1] === target.hostname && ux[2] === match[1];
        if (!numeric && uxTeamtailorIdentity(item)?.host !== target.hostname) return;
      }
      return target.origin + '/jobs/' + match[1] + '-' + match[2] + '/applications/new';
    }
    if (target.hostname === 'jobs.dou.ua') {
      // DOU's company slug may include a region or legal suffix. Require
      // the board-supplied DOU vacancy number as independent evidence.
      const slug = parts[1].split('-');
      if (item.source === 'UX Jobs' && ux?.[1] === 'dou' && ux[2] === parts[3] &&
          (compact(parts[1]) === company || (company.length >= 5 && slug[0] === company && slug[1] === 'ua')))
        return 'https://' + portal + '/';
      return;
    }
    if (target.hostname.endsWith('.recruitee.com')) {
      if (compact(owner) !== company || !item.title || !compact(item.title) ||
          compact(parts[1]) !== compact(item.title)) return;
      return 'https://' + portal + '/c/new';
    }
    if (target.hostname === 'apply.workable.com' && slugMatchesCompany(target, item.company) &&
        (!ux || ux[2] === parts[2])) return target.href;
    if (target.hostname === 'jobs.smartrecruiters.com' && slugMatchesCompany(target, item.company) &&
        (!ux || ux[2] === parts[1].split('-')[0])) return target.href;
  } catch { return; }
}

/** Limit listing reads to fixed public hosts and known single-opening paths.
 * Never request a URL from a description, email or redirected Apply link. */
export function publicBoardPage(item: Listing): string | undefined {
  if (!item.url || !item.id || !item.source) return;
  try {
    const url = new URL(item.url);
    if (url.protocol !== 'https:' || url.username || url.password || url.port || url.href !== item.url ||
        url.hash || [...url.searchParams.keys()].some(k => !/^utm_(source|medium|campaign)$/.test(k))) return;
    const { hostname: host, pathname: path } = url;
    const id = item.id.replace(/^scheduled:/, '');
    const linkedIn = /^\/jobs\/view\/(\d{6,16})\/?$/.exec(path);
    if (host === 'www.linkedin.com' && item.source === 'LinkedIn alert' && !url.search && linkedIn &&
        id === 'linkedin:' + linkedIn[1] && (!item.externalId || item.externalId === linkedIn[1] || item.externalId === id))
      return url.origin + path;
    if (host === 'jobs.uxjobs.io' && item.source === 'UX Jobs' && /^UXJobs:[\w.-]+:[\w-]+$/.test(id) &&
        (!item.externalId || item.externalId === id.slice(7) || item.externalId === id) &&
        posting(item.url)?.site === 'uxjobs') return url.origin + path;
    if (host === 'himalayas.app' && item.source === 'Himalayas' &&
        id === 'himalayas:' + url.origin + path && posting(item.url)?.site === 'himalayas') return url.origin + path;
    const jobicy = /^\/jobs\/(\d+)-[a-z0-9-]+\/?$/.exec(path);
    if (host === 'jobicy.com' && jobicy && item.source === 'Jobicy' && id === 'jobicy:' + jobicy[1]) return url.origin + path;
    if (host === 'weworkremotely.com' && item.source === 'We Work Remotely' &&
        posting(item.url)?.site === 'wwr') return url.origin + path;
    if ((host === 'remotive.com' && /^\/remote-jobs\/[\w-]+\/[\w-]+-\d+\/?$/.test(path)) ||
        (host === 'remoteok.com' && /^\/remote-jobs\/[\w-]+-\d+\/?$/.test(path)) ||
        (host === 'dynamitejobs.com' && /^\/company\/[\w-]+\/remote-jobs\/[\w-]+\/?$/.test(path)) ||
        (host === 'www.workingnomads.com' && /^\/jobs\/[\w-]+\/?$/.test(path))) return url.origin + path;
  } catch { return; }
}

export function scheduledEmployerUrl(item: Listing): string | undefined {
  if (!item.company || typeof item.applyUrl !== 'string') return;
  if (item.source !== 'LinkedIn alert') {
    if (!item.id || !item.title?.trim() || !item.source || !item.url || item.id.startsWith('linkedin:')) return;
    if (['UX Jobs','Himalayas','Jobicy','We Work Remotely'].includes(item.source) && !publicBoardPage(item)) return;
    try {
      const source = new URL(item.url);
      if (source.protocol !== 'https:' || source.username || source.password || source.port ||
          source.hostname === 'www.linkedin.com' || source.hostname === 'linkedin.com') return;
    } catch { return; }
    const form = canonicalEmployerForm(item, item.applyUrl);
    return form && item.applyUrl === form ? form : undefined;
  }
  const id = /^https:\/\/www\.linkedin\.com\/jobs\/view\/(\d{6,16})\/?$/.exec(item.url ?? '')?.[1];
  if (!id || item.id !== 'linkedin:' + id) return;
  try {
    const target = new URL(item.applyUrl);
    const site = canonicalAtsSite(target);
    if (!site) {
      // Additional employer portals must be tied to the exact canonical
      // listing. Do not accept custom wrappers, trackers or redirects.
      const form = item.title && canonicalEmployerForm(item, item.applyUrl);
      if (form && form === item.applyUrl && publicBoardPage(item) &&
          (applicationPortalKey(form) || posting(form)?.site === 'bamboohr')) return form;
      return;
    }
    if (target.href !== item.applyUrl || !slugMatchesCompany(target,item.company)) return;
    if (site === 'ashby' && !/\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}(?:\/application)?$/i.test(target.pathname)) return;
    return target.href;
  } catch { return; }
}

interface LinkContext {
  url: string;
  /**
   * Text attributable to this exact link, one segment per sentence/label (the sentence before,
   * the anchor label, the sentence after). A title must fit inside ONE segment: joining them
   * would let a word from the previous sentence pose as the neighbour of the link's own title.
   */
  segments: string[];
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  quot: '"',
  apos: "'",
  lt: '<',
  gt: '>',
  nbsp: ' '
};

function stripTags(value: string): string {
  return value
    .replace(/<[^>]*>/g, ' ')
    .replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (entity, body: string) => {
      if (body[0] === '#') {
        const code = body[1]?.toLowerCase() === 'x' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
        return Number.isFinite(code) && code > 31 && code < 0x3000 ? String.fromCodePoint(code) : ' ';
      }
      return NAMED_ENTITIES[body.toLowerCase()] ?? entity;
    })
    .replace(/\s+/g, ' ')
    .trim();
}

function resolveHttps(raw: string, base?: string): string | undefined {
  const value = raw.trim().replace(/&amp;/gi, '&');
  if (!value) return undefined;
  try {
    const parsed = new URL(value, base);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port) return undefined;
    return parsed.href;
  } catch {
    return undefined;
  }
}

function lastSentence(text: string): string {
  return text.replace(/<[^>]*$/, '').split(/(?<=[.!?])\s+|\n+/).pop()?.trim() ?? '';
}

function firstSentence(text: string): string {
  return text.split(/(?<=[.!?])(?:\s+|$)|\n+/)[0]?.trim() ?? '';
}

function contextsFromHtml(html: string, base?: string): LinkContext[] {
  const out: LinkContext[] = [];
  const anchor = /<a\b[^>]*\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))[^>]*>([\s\S]*?)<\/a>/gi;
  let match: RegExpExecArray | null;
  while ((match = anchor.exec(html))) {
    const href = match[1] ?? match[2] ?? match[3] ?? '';
    const url = resolveHttps(href, base);
    if (!url) continue;
    // Only the anchor's own label and the sentence immediately before/after it can attribute
    // the job title to this link. A title elsewhere in the description (an earlier sentence or
    // another posting's caption) is not evidence about this URL.
    const before = lastSentence(stripTags(html.slice(Math.max(0, match.index - 240), match.index)));
    const after = firstSentence(stripTags(html.slice(anchor.lastIndex, anchor.lastIndex + 240)));
    const label = stripTags(match[4] ?? '');
    out.push({ url, segments: [before, label, after] });
  }
  const plain = stripTags(html);
  out.push(...contextsFromPlainText(plain, base));
  return out;
}

function contextsFromPlainText(text: string, base?: string): LinkContext[] {
  const out: LinkContext[] = [];
  const urlPattern = /https?:\/\/[^\s<>"'`]+/gi;
  let match: RegExpExecArray | null;
  while ((match = urlPattern.exec(text))) {
    const cleaned = match[0].replace(/[),.;:!?]+$/, '');
    const url = resolveHttps(cleaned, base);
    if (!url) continue;
    const before = lastSentence(text.slice(Math.max(0, match.index - 240), match.index));
    const after = firstSentence(text.slice(match.index + match[0].length, match.index + match[0].length + 240));
    out.push({ url, segments: [before, after] });
  }
  return out;
}

const TITLE_BEFORE = new Set(['for', 'the', 'a', 'an', 'as', 'role', 'job', 'position', 'opening', 'hiring', 'seeking', 'apply', 'view', 'and']);
const TITLE_AFTER = new Set(['at', 'role', 'job', 'position', 'opening', 'application', 'apply', 'and', 'or', 'with', 'in', 'is', 'for']);

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * The exact title must appear as a complete phrase attributable to the link — not as a substring
 * of a longer role ("Designer" inside "Product Designer") and not as an unrelated word nearby.
 * Each segment (sentence before, anchor label, sentence after) is judged on its own.
 */
function titleAttributed(segments: string[], title: string): boolean {
  const titleKey = normWords(title);
  if (!titleKey) return false;
  return segments.some((segment) => {
    const hay = normWords(segment);
    if (!hay) return false;
    const pattern = new RegExp(`(?<![a-z0-9])${escapeRegExp(titleKey)}(?![a-z0-9])`, 'g');
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(hay))) {
      const before = hay.slice(0, match.index).trim().split(/\s+/).pop() ?? '';
      const after = hay.slice(match.index + titleKey.length).trim().split(/\s+/)[0] ?? '';
      if (before && !TITLE_BEFORE.has(before)) continue;
      if (after && !TITLE_AFTER.has(after)) continue;
      return true;
    }
    return false;
  });
}

export interface DiscoveredEmployerLink {
  url: string;
  key: string;
  verified: boolean;
  reason: string;
}

export interface EmployerLinkDiscovery {
  url?: string;
  candidates: DiscoveredEmployerLink[];
  reason: string;
}

/**
 * Conservative employer-link discovery from the job's own description (or supplied source HTML).
 *
 * Accepted only when ALL of these hold:
 * - the URL is absolute HTTPS with no credentials/port and passes the canonical ATS allowlist;
 * - its first path segment is the employer's own ATS slug (never a guessed or generic slug);
 * - the link's own anchor text or nearby description text names the exact job title.
 *
 * If zero or more than one distinct posting survives, nothing is returned: the owner supplies the
 * direct URL instead of the app guessing.
 */
export function discoverEmployerApplicationUrl(
  job: Pick<Job, 'id' | 'source' | 'url' | 'title' | 'company' | 'externalId' | 'description'>,
  source?: { html?: string; text?: string }
): EmployerLinkDiscovery {
  const base = resolveHttps(job.url);
  const contexts: LinkContext[] = [];
  if (source?.html) contexts.push(...contextsFromHtml(source.html, base));
  else if (source?.text) contexts.push(...contextsFromPlainText(source.text, base));
  else if (job.description) {
    if (/<[a-z][\s\S]*>/i.test(job.description)) contexts.push(...contextsFromHtml(job.description, base));
    else contexts.push(...contextsFromPlainText(job.description, base));
  }

  const byKey = new Map<string, DiscoveredEmployerLink>();
  for (const { url, segments } of contexts) {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      continue;
    }
    const site = canonicalAtsSite(parsed);
    if (!site) continue;
    const key = posting(url)?.key;
    if (!key) continue;
    if (key === posting(job.url)?.key) continue;
    const slugOk = slugMatchesCompany(parsed, job.company);
    const titleOk = titleAttributed(segments, job.title);
    const existing = byKey.get(key);
    const verified = slugOk && titleOk;
    const reason = !slugOk
      ? `ATS slug does not match employer “${job.company}”.`
      : !titleOk
        ? 'Link text or nearby description does not name this job title.'
        : 'Canonical ATS link matches employer slug and job title.';
    if (!existing || (verified && !existing.verified)) {
      byKey.set(key, { url, key, verified, reason });
    }
  }
  const candidates = [...byKey.values()];
  const verified = candidates.filter((item) => item.verified);
  if (verified.length === 1) {
    return { url: verified[0].url, candidates, reason: verified[0].reason };
  }
  if (verified.length > 1) {
    return {
      candidates,
      reason: 'Several employer application links matched; open the listing and save the exact one instead of guessing.'
    };
  }
  return {
    candidates,
    reason: candidates.length === 1
      ? candidates[0].reason
      : candidates.length
        ? 'An ATS link was present but could not be verified against this employer and job title.'
        : 'No verified direct employer application link was found in the listing text.'
  };
}

/** Discovery applied to the job's own description only. */
export function discoveredEmployerApplicationUrl(
  job: Pick<Job, 'id' | 'source' | 'url' | 'title' | 'company' | 'externalId' | 'description'>
): string | undefined {
  return discoverEmployerApplicationUrl(job).url;
}

/**
 * Resolve the destination Apply uses for a job: owner-supplied URL first, then the exact verified
 * registry, then safe discovery from the listing description, then the original source URL.
 * The original listing URL (`job.url`) is never rewritten.
 */
export function employerApplicationTargetUrl(
  job: Pick<Job, 'id' | 'source' | 'url' | 'title' | 'company' | 'applyUrl' | 'externalId' | 'description'>
): string {
  return (
    job.applyUrl?.trim() ||
    verifiedEmployerApplicationUrl(job) ||
    discoveredEmployerApplicationUrl(job) ||
    job.url
  );
}


// Allow public Workday requisitions for the contact extension only. Keep the
// runner's supported posting types and submission checks independent.
export function isWorkdayContactLink(raw: string): boolean {
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' && !url.username && !url.password && !url.port && !url.hash &&
      /^[a-z0-9-]+\.wd\d+\.myworkdayjobs\.com$/i.test(url.hostname) &&
      /^\/(?:[a-z]{2}-[a-z]{2}\/)?[\w.-]+\/job\/(?:[^/]+\/)?[^/]+_[\w-]+(?:\/apply(?:\/(?:autofillWithResume|applyManually|useMyLastApplication))?)?\/?$/i.test(url.pathname) &&
      (!url.search || /^\?source=[\w.-]+$/i.test(url.search));
  } catch { return false; }
}
