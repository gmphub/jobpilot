/**
 * JobPilot source relay — Cloudflare Worker edition.
 *
 * Re-implements server/index.cjs /api/relay/* so browsers (CORS-blocked on
 * upstream job boards) can fetch Himalayas / eLearning Industry / HigherEdJobs /
 * TES through this edge service. Serves ONLY relay endpoints;
 * the app itself is hosted on GitHub Pages.
 *
 * Deploy:  npx wrangler deploy
 * Health:  curl https://<name>.<subdomain>.workers.dev/api/health
 * Relay:   curl "https://<name>.<subdomain>.workers.dev/api/relay/himalayas?terms=instructional%20design"
 */

const REQUEST_TIMEOUT_MS = 20_000;
const CACHE_TTL_MS = 15 * 60 * 1000;
const DEFAULT_TERMS = [
  'instructional designer',
  'learning experience designer',
  'learning designer',
  'e-learning designer'
];

const cache = new Map();
// Browser-like UA: Himalayas rate-limits obvious non-browser agents.
const UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/152.0.0.0 Safari/537.36';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type'
};

function json(status, payload) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...corsHeaders }
  });
}

function termsFrom(url) {
  const requested = url.searchParams
    .getAll('term')
    .concat((url.searchParams.get('terms') || '').split(','))
    .map((term) => term.trim())
    .filter(Boolean)
    .slice(0, 6);
  return [...new Set(requested.length ? requested : DEFAULT_TERMS)];
}

async function fetchJson(url) {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    headers: { Accept: 'application/json', 'User-Agent': UA },
    redirect: 'follow'
  });
  if (!response.ok) throw new Error(`Upstream HTTP ${response.status}`);
  return response.json();
}

async function fetchText(url, accept = 'text/html, application/xml, text/xml', timeoutMs = REQUEST_TIMEOUT_MS, attempts = 1) {
  let lastError;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      const response = await fetch(url, {
        signal: AbortSignal.timeout(timeoutMs),
        headers: { Accept: accept, 'User-Agent': UA },
        redirect: 'follow'
      });
      if (!response.ok) throw new Error(`Upstream HTTP ${response.status}`);
      return await response.text();
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError || new Error('Upstream request failed');
}

async function fetchTextRetry(urls, accept, timeoutMs, attempts = 2) {
  let lastError;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    for (const url of urls) {
      try {
        return await fetchText(url, accept, timeoutMs, 1);
      } catch (error) {
        lastError = error;
      }
    }
  }
  throw lastError || new Error('Upstream request failed');
}

async function cached(key, loader) {
  const hit = cache.get(key);
  if (hit && hit.expiresAt > Date.now()) return hit.value;
  const value = await loader();
  // Never cache empty/partial results — a transient upstream limit should not
  // pin the source at zero for a whole TTL window.
  const ok = value && (!Array.isArray(value.jobs) || value.jobs.length > 0) && value.status !== 'partial' && !value.incompleteCount;
  if (ok) cache.set(key, { value, expiresAt: Date.now() + CACHE_TTL_MS });
  return value;
}

function uniqueById(items) {
  const seen = new Map();
  for (const item of items) {
    const key = String(item.guid || item.id || item.uid || item.url || item.slug || '');
    if (key && !seen.has(key)) seen.set(key, item);
  }
  return [...seen.values()];
}

function elearningQuery(term, page) {
  return new URLSearchParams({
    company: 'all',
    jobtype: '[]',
    category: '[]',
    secondary_category: '[]',
    tags: '[]',
    city: '[]',
    state: '[]',
    country: '[]',
    remote_ok: 'false',
    remote_only: 'true',
    salary_timeframe: '',
    salary_min: '',
    salary_max: '',
    keyword: term,
    custom_fields: '{}',
    limit: '30',
    page: String(page),
    sortby: 'newest'
  });
}

function htmlDecode(value) {
  return value.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');
}

function plainText(value) {
  return htmlDecode(value.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
}

function sitemapEntries(xml) {
  const entries = [];
  const pattern = /<url>[\s\S]*?<loc>([^<]+)<\/loc>[\s\S]*?(?:<lastmod>([^<]+)<\/lastmod>)?[\s\S]*?<\/url>/gi;
  for (const match of xml.matchAll(pattern)) entries.push({ url: htmlDecode(match[1]), lastmod: match[2] });
  return entries;
}

function matchingEntries(entries, terms) {
  const needles = terms.flatMap((term) => term.toLowerCase().split(/\s+/).filter((word) => word.length > 3));
  return entries.filter((entry) => needles.some((needle) => entry.url.toLowerCase().includes(needle))).slice(0, 12);
}

function meta(html, name) {
  const pattern = new RegExp(`<meta[^>]+(?:name|property)=["']${name}["'][^>]+content=["']([^"']*)["']`, 'i');
  return htmlDecode(html.match(pattern)?.[1] || '');
}

function jsonLd(html) {
  const scripts = [...html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)];
  for (const match of scripts) {
    try {
      const parsed = JSON.parse(match[1].trim());
      const values = Array.isArray(parsed) ? parsed : parsed['@graph'] || [parsed];
      const job = values.find((value) => value && (value['@type'] === 'JobPosting' || (Array.isArray(value['@type']) && value['@type'].includes('JobPosting'))));
      if (job) return job;
    } catch {
      // Ignore malformed analytics JSON.
    }
  }
  return {};
}

function scopeFor(text, location = '') {
  const haystack = `${text} ${location}`.toLowerCase();
  if (/worldwide|anywhere|global|international|location independent/.test(haystack)) return ['worldwide', 'Explicit worldwide/international wording.'];
  if (/europe|emea|european union/.test(haystack)) return ['region', 'Europe/EMEA wording found on the listing.'];
  if (/hybrid|on-site|onsite|in office/.test(haystack)) return ['onsite', 'On-site or hybrid wording found on the listing.'];
  if (/remote|work from home|distributed/.test(haystack)) return ['unknown', 'The listing is remote but its eligible geography needs review.'];
  return ['unknown', 'No explicit remote geography found on the listing.'];
}

async function scrapeSitemapSource(source, sitemapUrls, terms, timeoutMs = 20_000, attempts = 1) {
  const urls = Array.isArray(sitemapUrls) ? sitemapUrls : [sitemapUrls];
  const xml = await fetchTextRetry(urls, 'application/xml, text/xml', timeoutMs, attempts);
  const entries = matchingEntries(sitemapEntries(xml), terms);
  const jobs = [];
  for (let index = 0; index < entries.length; index += 5) {
    const batch = await Promise.all(
      entries.slice(index, index + 5).map(async (entry) => {
        try {
          const html = await fetchText(entry.url);
          const data = jsonLd(html);
          const title = data.title || meta(html, 'og:title') || html.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1] || '';
          const description = plainText(data.description || meta(html, 'description') || '');
          const location =
            typeof data.jobLocation === 'string'
              ? data.jobLocation
              : data.jobLocation?.address?.addressLocality || data.jobLocation?.address?.addressCountry || 'Remote';
          const [remoteScope, remoteEvidence] = scopeFor(`${title} ${description}`, location);
          if (!title || !description) return null;
          return {
            id: `${source}:${entry.url}`,
            externalId: entry.url,
            source,
            title: plainText(title),
            company: data.hiringOrganization?.name || source,
            location,
            description: description.slice(0, 5000),
            url: entry.url,
            postedAt: data.datePosted || entry.lastmod,
            active: !data.validThrough || new Date(data.validThrough).getTime() > Date.now(),
            remoteScope,
            remoteEvidence,
            salary:
              data.baseSalary?.value?.minValue && data.baseSalary?.value?.maxValue
                ? `${data.baseSalary.currency || ''} ${data.baseSalary.value.minValue}–${data.baseSalary.value.maxValue}`.trim()
                : undefined
          };
        } catch {
          return null;
        }
      })
    );
    jobs.push(...batch.filter(Boolean));
  }
  return { source, fetchedAt: new Date().toISOString(), jobs: uniqueById(jobs) };
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function fetchHimalayas(terms) {
  const cacheKey = `himalayas:${terms.join('|')}`;
  return cached(cacheKey, async () => {
    const jobs = [];
    let rateLimited = false;
    // Country=IT returns roles explicitly open to Italy plus worldwide roles;
    // this prevents country-locked US/Canada listings entering the Italy feed.
    // A 429 downgrades to partial results instead of failing the whole source.
    for (const term of terms) {
      const query = new URLSearchParams({ q: term, country: 'IT', page: '1' });
      let data = null;
      for (let attempt = 0; attempt < 3; attempt += 1) {
        try {
          data = await fetchJson(`https://himalayas.app/jobs/api/search?${query}`);
          break;
        } catch (error) {
          const message = String(error?.message || error);
          if (!message.includes('429')) throw error;
          rateLimited = true;
          if (attempt < 2) await sleep(900 * (attempt + 1));
        }
      }
      if (data) {
        const pageJobs = Array.isArray(data.jobs) ? data.jobs : [];
        jobs.push(...pageJobs);
      }
      await sleep(600);
    }
    return {
      source: 'Himalayas',
      fetchedAt: new Date().toISOString(),
      ...(rateLimited ? { status: 'partial', note: 'upstream rate limit reached; showing partial results' } : {}),
      jobs: uniqueById(jobs).slice(0, 180)
    };
  });
}

function elearningScope(job) {
  const allowed = String(job.remote_required_location || '').trim();
  const place = /^(remote|remote only|work from home)$/i.test(allowed) ? '' : allowed.toLowerCase();
  if (job.is_remote !== true || job.remote_only !== true) return ['unknown', 'eLearning Industry does not confirm a fully remote role.'];
  if (/exclud(?:e|es|ed|ing)\s+italy|italy\s+(?:excluded|not eligible)/i.test(place)) return ['country', 'eLearning Industry explicitly excludes Italy: ' + allowed + '.'];
  if (/\bitaly\b|\bitalia\b/.test(place)) return ['region', 'eLearning Industry explicitly lists Italy: ' + allowed + '.'];
  if (/worldwide|anywhere in the world|work from anywhere|global remote|location independent/.test(place)) return ['worldwide', 'eLearning Industry explicitly lists worldwide remote eligibility.'];
  if (/europe|european union|\bemea\b/.test(place)) return ['region', 'eLearning Industry explicitly lists Europe/EMEA: ' + allowed + '.'];
  if (place) return ['country', 'eLearning Industry restricts remote eligibility to: ' + allowed + '.'];
  const description = plainText(String(job.description_html || '')).toLowerCase();
  if (/work from anywhere|anywhere in the world|open to (?:candidates|applicants) worldwide|worldwide remote|remote globally|location independent/.test(description)) return ['worldwide', 'Description explicitly confirms worldwide remote eligibility.'];
  if (/remote (?:role|work|position) (?:in|across|throughout) europe|europe[- ]wide remote|remote across europe|open to (?:candidates|applicants) (?:in )?europe|emea remote/.test(description)) return ['region', 'Description explicitly confirms Europe/EMEA remote eligibility.'];
  return ['unknown', 'Remote role; eligible countries are not stated.'];
}

function elearningJobUrl(job) {
  const id = String(job.id || '').trim(), slug = String(job.slug || '').trim(), companySlug = String(job.company?.slug || '').trim();
  if (!/^\d+$/.test(id) || !/^[a-z0-9-]+$/i.test(slug) || !/^[a-z0-9-]+$/i.test(companySlug)) return '';
  return new URL('/job/' + id + '-' + slug + '-' + companySlug, 'https://jobs.elearningindustry.com').toString();
}

function elearningSalary(job) {
  if (job.show_salary === false || (job.salary_min == null && job.salary_max == null)) return undefined;
  const amount = [job.salary_min, job.salary_max].filter(value => value != null && value !== '').join('–');
  return [String(job.salary_currency || '').trim(), amount, String(job.salary_timeframe || '').trim()].filter(Boolean).join(' ').trim() || undefined;
}
async function fetchElearningIndustry(terms) {
  const cacheKey = `elearning-industry:normalized-v1:${terms.join('|')}`;
  return cached(cacheKey, async () => {
    const rows = [];
    for (const term of terms) {
      const data = await fetchJson(`https://jobs.elearningindustry.com/api/jobs?${elearningQuery(term, 1)}`);
      rows.push(...(Array.isArray(data.jobs) ? data.jobs : []));
    }
    const now = Date.now();
    const jobs = uniqueById(rows).flatMap((item) => {
      if (!item || item.is_published !== true || item.is_draft === true || item.is_filled === true) return [];
      const expiresAt = item.expires_on ? new Date(item.expires_on).getTime() : NaN;
      if (Number.isFinite(expiresAt) && expiresAt <= now) return [];
      const title = String(item.title || '').trim();
      const description = plainText(String(item.description_html || ''));
      const detailUrl = elearningJobUrl(item);
      if (!title || !description || !detailUrl) return [];
      let applicationUrl = detailUrl;
      if (item.apply_url) { try { const candidate = new URL(item.apply_url); if (candidate.protocol === 'https:') applicationUrl = candidate.toString(); } catch { /* use publisher detail URL */ } }
      const company = typeof item.company === 'string' ? item.company : String(item.company?.name || 'eLearning Industry listing').trim();
      const [remoteScope, remoteEvidence] = elearningScope(item);
      const tags = [item.category?.name, item.secondary_category?.name, ...(Array.isArray(item.tags) ? item.tags.map(tag => tag?.name) : [])].filter(Boolean);
      return [{ id: 'eLearningIndustry:' + String(item.id), externalId: String(item.id), source: 'eLearning Industry', sourceUrl: 'https://jobs.elearningindustry.com/', title, company, location: String(item.remote_required_location || item.location_name || '').trim() || 'Remote — eligible countries not stated', description: description.slice(0, 7000), url: applicationUrl, postedAt: item.published_at || undefined, active: true, remoteScope, remoteEvidence, employmentType: item.jobtype?.name || undefined, salary: elearningSalary(item), tags: [...new Set(['eLearning Industry', ...tags])] }];
    });
    return { source: 'eLearning Industry', fetchedAt: new Date().toISOString(), jobs: jobs.slice(0, 180) };
  });
}
async function fetchHigherEdJobs() {
  const xml = await fetchTextRetry(
    [
      'https://www.higheredjobs.com/rss/categoryFeed.cfm?catID=69',
      'https://www.higheredjobs.com/rss/categoryFeed.cfm?catID=218',
      'https://www.higheredjobs.com/search/rss.cfm?JobCat=69'
    ],
    'application/rss+xml, application/xml, text/xml',
    10_000
  );
  if (/incapsula|noindex\s*,\s*nofollow|_Incapsula_Resource|<html/i.test(xml) || !/^\s*(?:<\?xml[^>]*>\s*)?<rss\b/i.test(xml)) {
    return { source: 'HigherEdJobs', status: 'needs-re-authentication', jobs: [] };
  }
  const text = (block, tag) => plainText(block.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, 'i'))?.[1] || '');
  const jobs = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/gi)]
    .map((match, index) => {
      const block = match[1];
      const title = text(block, 'title');
      const url = text(block, 'link');
      const description = text(block, 'description');
      const location = text(block, 'location') || 'Remote';
      if (!title || !url) return null;
      const [remoteScope, remoteEvidence] = scopeFor(`${title} ${description}`, location);
      return {
        id: `HigherEdJobs:${url || index}`,
        externalId: url,
        source: 'HigherEdJobs',
        title,
        company: 'HigherEdJobs',
        location,
        description,
        url,
        postedAt: text(block, 'pubDate'),
        active: true,
        remoteScope,
        remoteEvidence
      };
    })
    .filter(Boolean);
  return jobs.length
    ? { source: 'HigherEdJobs', status: 'live', jobs }
    : { source: 'HigherEdJobs', status: 'needs-re-authentication', jobs: [] };
}

async function fetchTes(terms) {
  return cached(`tes:${terms.join('|')}`, () =>
    scrapeSitemapSource('TES', 'https://www.tes.com/aws-sitemap-jobs-active.xml', terms)
  );
}


// Remote Leaf only publishes job URLs in its sitemaps; each job page carries a
// schema.org JobPosting JSON-LD block with the real title, company, location,
// description, salary and posting date. Enrich a bounded number of matches
// (Workers allow 50 subrequests per invocation: 2 sitemaps + 36 pages + slack).
const REMOTE_LEAF_ENRICH_LIMIT = 36;
const REMOTE_LEAF_ENRICH_CONCURRENCY = 6;

function parseJsonLdJobPosting(html) {
  const postings = [];
  for (const match of String(html || '').matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    let data;
    try {
      data = JSON.parse(match[1]);
    } catch {
      continue;
    }
    const queue = [data];
    while (queue.length) {
      const node = queue.shift();
      if (Array.isArray(node)) {
        queue.push(...node);
        continue;
      }
      if (!node || typeof node !== 'object') continue;
      if (Array.isArray(node['@graph'])) queue.push(...node['@graph']);
      const type = node['@type'];
      if (type === 'JobPosting' || (Array.isArray(type) && type.includes('JobPosting'))) postings.push(node);
    }
  }
  return postings[0];
}

function remoteLeafLocation(posting) {
  const nodes = [posting.applicantLocationRequirements, posting.jobLocation].flat(3).filter(Boolean);
  const names = [];
  for (const node of nodes) {
    if (typeof node === 'string') names.push(node);
    else if (node.name) names.push(node.name);
    else if (node.address) {
      const address = node.address;
      const parts = [address.addressLocality, address.addressRegion, address.addressCountry].filter(Boolean);
      if (parts.length) names.push(parts.join(', '));
    }
  }
  return [...new Set(names)].join(' · ') || undefined;
}

function remoteLeafSalary(posting) {
  const salary = posting.baseSalary;
  const value = salary?.value;
  if (!value) return '';
  const amount = typeof value === 'object' ? value : { value };
  const min = amount.minValue ?? amount.value;
  const max = amount.maxValue;
  if (min == null) return '';
  const currency = salary.currency || amount.currency || '';
  const unit = amount.unitText ? `/${String(amount.unitText).toLowerCase()}` : '';
  const range = max != null && max !== min ? `${min}–${max}` : String(min);
  return `Salary: ${currency} ${range}${unit}`.replace(/\s+/g, ' ').trim();
}

function remoteLeafDetail(posting) {
  const title = typeof posting.title === 'string' ? posting.title.trim() : '';
  const company = typeof posting.hiringOrganization?.name === 'string' ? posting.hiringOrganization.name.trim() : '';
  const description = [plainText(String(posting.description || '')).slice(0, 2000), remoteLeafSalary(posting)].filter(Boolean).join(' ');
  const tags = [posting.employmentType]
    .flat()
    .filter((type) => typeof type === 'string')
    .map((type) => type.replace(/_/g, ' '));
  return {
    title,
    company,
    location: remoteLeafLocation(posting),
    description,
    postedAt: typeof posting.datePosted === 'string' ? posting.datePosted : undefined,
    tags
  };
}

function relativeToIso(text) {
  const match = String(text || '').match(/(\d+)\s+(day|hour|minute)/i);
  if (!match) return undefined;
  const amount = Number(match[1]);
  const unit = match[2].toLowerCase();
  const ms = unit === 'day' ? amount * 86_400_000 : unit === 'hour' ? amount * 3_600_000 : amount * 60_000;
  return new Date(Date.now() - ms).toISOString();
}

// Remote Leaf pages are server-rendered even without JSON-LD: h1 title, a
// "X ago" published time, a /jobs/in-<location>/ link and the full description.
function remoteLeafHtmlDetail(html) {
  const source = String(html || '');
  const metaTitle =
    (source.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i) || [])[1] ||
    (source.match(/<title[^>]*>([^<]+)<\/title>/i) || [])[1] ||
    '';
  const headed = plainText(metaTitle).match(/^(.*?)\s+at\s+(.+?)\s+-\s+Remote$/i);
  const title = plainText((source.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i) || [])[1] || (headed ? headed[1] : ''));
  const company = headed ? headed[2].trim() : '';
  const locationSlug = (source.match(/\/jobs\/in-([a-z0-9-]+)\//i) || [])[1];
  const location = locationSlug
    ? locationSlug.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
    : undefined;
  const postedAt = relativeToIso((source.match(/(\d+)\s+(day|hour|minute)s?[^<]*ago/i) || [])[0]);
  const text = plainText(source);
  const marker = text.indexOf(' Description ');
  const description = (marker >= 0 ? text.slice(marker + ' Description '.length) : text).slice(0, 2000);
  return { title: title || undefined, company: company || undefined, location, description: description || undefined, postedAt, tags: [] };
}

async function enrichRemoteLeafJob(job) {
  try {
    const html = await fetchText(job.url, 'text/html, application/xhtml+xml', REQUEST_TIMEOUT_MS, 1);
    const posting = parseJsonLdJobPosting(html);
    const detail = posting ? remoteLeafDetail(posting) : remoteLeafHtmlDetail(html);
    return {
      ...job,
      ...(detail.title ? { title: detail.title } : {}),
      ...(detail.company ? { company: detail.company } : {}),
      ...(detail.location ? { location: detail.location } : {}),
      ...(detail.description ? { description: detail.description } : {}),
      ...(detail.postedAt ? { postedAt: detail.postedAt } : {}),
      ...(detail.tags.length ? { tags: detail.tags } : {})
    };
  } catch {
    return job;
  }
}

async function fetchRemoteLeaf() {
  const interest = /(learning|instructional|design|curriculum|course|training|education|coach|faculty|customer|support|success|service|onboarding|trainer|facilitator|enablement)/i;
  const seen = new Set();
  const jobs = [];
  for (const sitemap of [
    'https://remoteleaf.com/sitemap-jobs-worldwide.xml',
    'https://remoteleaf.com/sitemap-jobs-europe.xml'
  ]) {
    let xml;
    try {
      xml = await fetchText(sitemap, 'application/xml, text/xml', 20_000, 1);
    } catch {
      continue;
    }
    for (const match of xml.matchAll(/<loc>([^<]+)<\/loc>/g)) {
      const url = match[1].trim();
      if (seen.has(url)) continue;
      const slug = url.replace(/\/$/, '').split('/').pop() ?? '';
      if (!interest.test(slug)) continue;
      seen.add(url);
      const words = slug.replace(/-anywhere$|-remote$/i, '').replace(/-/g, ' ').trim();
      if (!words) continue;
      const title = words.replace(/\s+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
      jobs.push({
        id: `remoteleaf:${url}`,
        externalId: url,
        source: 'Remote Leaf',
        title,
        company: 'Remote Leaf listing',
        location: 'Remote',
        description: `${title}. Remote-first role listed on Remote Leaf; employment terms and exact eligibility are stated on the original posting.`,
        url,
        postedAt: undefined,
        active: true,
        remoteScope: 'worldwide',
        remoteEvidence: 'Listed in the Remote Leaf worldwide/Europe sitemap; remote by definition.'
      });
      if (jobs.length >= 200) break;
    }
  }
  const unique = uniqueById(jobs);
  const enrichCount = Math.min(unique.length, REMOTE_LEAF_ENRICH_LIMIT);
  const enriched = [];
  for (let index = 0; index < enrichCount; index += REMOTE_LEAF_ENRICH_CONCURRENCY) {
    const chunk = unique.slice(index, index + REMOTE_LEAF_ENRICH_CONCURRENCY);
    enriched.push(...(await Promise.all(chunk.map(enrichRemoteLeafJob))));
  }
  enriched.push(...unique.slice(enrichCount));
  return { source: 'Remote Leaf', fetchedAt: new Date().toISOString(), jobs: enriched };
}

// Teamed is an L&D-specialist recruiter and job board. Its public job detail
// pages expose schema.org JobPosting JSON-LD; list pages are public and no account
// is needed to browse/apply. Bound the number of detail-page requests per Worker run.
const TEAMED_QUERY_TERMS = [
  'instructional designer',
  'learning experience designer',
  'eLearning developer',
  'curriculum designer'
];
const TEAMED_MAX_DETAILS = 32;

function teamedJobLinks(html) {
  const links = new Set();
  for (const match of String(html || '').matchAll(/href=["']([^"'#]+)["']/gi)) {
    let href = htmlDecode(match[1]);
    try {
      href = new URL(href, 'https://www.teamedforlearning.com').toString();
      const url = new URL(href);
      if (url.hostname === 'www.teamedforlearning.com' && /^\/job-v2\/[^/]+\/?$/.test(url.pathname)) {
        links.add(url.toString());
      }
    } catch { /* Ignore malformed listing links. */ }
  }
  return [...links];
}

function teamedLocation(posting) {
  const nodes = [posting.jobLocation, posting.applicantLocationRequirements].flat(3).filter(Boolean);
  const values = [];
  for (const node of nodes) {
    if (typeof node === 'string') values.push(node);
    else if (node.name) values.push(node.name);
    else if (node.address) {
      const address = node.address;
      values.push([address.addressLocality, address.addressRegion, address.addressCountry?.name || address.addressCountry].filter(Boolean).join(', '));
    }
  }
  return [...new Set(values.filter(Boolean))].join(' · ') || 'Remote — geographic eligibility not stated';
}

function lxdGuildWorkMode(posting, html) {
  const structured = [
    posting.workMode,
    posting.workplaceType,
    posting.workplace,
    posting.jobWorkplaceType
  ].filter(Boolean).join(' ');
  const pageText = plainText(String(html || ''));
  const labelled = pageText.match(/work\s*mode\s*:?\s*(on[ -]?site|hybrid|remote)/i);
  const badge = pageText.match(/\b(on[ -]?site|hybrid|remote)\s+(?:full[ -]?time|part[ -]?time|contract|temporary|internship)\b/i);
  const explicit = String(labelled?.[1] || badge?.[1] || structured).toLowerCase();
  if (/on[ -]?site|onsite|hybrid|in[ -]?office/.test(explicit)) return 'onsite';
  if (/remote|telecommute|work[ -]?from[ -]?home/.test(explicit) || String(posting.jobLocationType || '').toUpperCase() === 'TELECOMMUTE') return 'remote';
  return 'unknown';
}

function teamedScope(location, description, workMode = 'unknown') {
  const place = String(location || '').toLowerCase();
  const details = String(description || '').toLowerCase();
  const text = place + ' ' + details;

  // The explicit work-mode badge on the employer page is authoritative.
  // Some LXD Guild pages say "Remote" in the project description while the
  // structured role metadata says "On-site" or "Hybrid".
  if (workMode === 'onsite' || /on.site|onsite|in.office|hybrid/.test(place) ||
      /\blocal candidates only\b|\bhybrid\b|\bon[ -]?site\b|\bin[ -]?office\b/.test(details)) {
    return ['onsite', 'LXD Guild explicitly labels this role on-site/hybrid or limits it to local candidates; excluded from remote-only results.'];
  }
  if (/united states|\busa\b|\bu\.s\.\b|canada/.test(place)) {
    return ['country', 'Teamed listing is restricted to a named country/market: ' + location + '.'];
  }
  if (/\bitaly\b|\bitalia\b/.test(place)) {
    return ['region', 'Teamed listing explicitly identifies Italy as an eligible remote location: ' + location + '.'];
  }
  const countryNames = [...new Set(Object.values(AQUENT_COUNTRY_NAMES).filter(name => name !== 'Italy'))];
  const namedCountry = countryNames.find(name => new RegExp('\\b' + name + '\\b', 'i').test(place));
  if (namedCountry || /\b(?:uk|u\.k\.)\b/.test(place)) {
    return ['country', 'Teamed listing is restricted to ' + (namedCountry || 'the United Kingdom') + '; Italy eligibility is not established.'];
  }
  if (/europe|european union|\bemea\b|\beu\b/.test(place)) {
    return ['region', 'Teamed location explicitly indicates Europe/EMEA eligibility: ' + location + '.'];
  }
  const explicitWorldwide = /(?:remote|work)\s+(?:from\s+)?anywhere(?:\s+in\s+the\s+world)?|open\s+to\s+(?:candidates|applicants)\s+worldwide|worldwide\s+(?:remote|candidates|applicants)|remote\s+globally|global\s+remote|location\s+independent/i.test(place + ' ' + String(description || ''));
  if (explicitWorldwide) return ['worldwide', 'Teamed description explicitly confirms worldwide remote eligibility.'];
  if (/europe|european union|\bemea\b|\beu\b/.test(description)) return ['region', 'Teamed description explicitly indicates European/EMEA eligibility.'];
  if (/remote/.test(text)) return ['unknown', 'Teamed listing says remote but does not state whether Italy is eligible: ' + location + '.'];
  return ['unknown', 'Teamed listing does not establish remote eligibility.'];
}

function teamedApplyUrl(html, jobUrl) {
  const anchors = [...String(html || '').matchAll(/<a\b([^>]*?)href=["']([^"']+)["']([^>]*)>([\s\S]*?)<\/a>/gi)];
  for (const match of anchors) {
    const label = plainText(match[4]);
    const href = htmlDecode(match[2]);
    if (!/\bapply\b/i.test(label) && !/apply/i.test(href)) continue;
    try {
      const url = new URL(href, jobUrl);
      if (url.protocol === 'https:' && url.hostname !== 'www.teamedforlearning.com') return url.toString();
    } catch { /* Use the Teamed job detail URL if no safe employer URL is present. */ }
  }
  return jobUrl;
}

async function fetchTeamed(terms) {
  return cached(`teamed:attribution-geo-v2:${terms.join('|')}`, async () => {
    const queries = [...new Set((terms.length ? terms : TEAMED_QUERY_TERMS).map(term => term.trim()).filter(Boolean))].slice(0, 4);
    const pages = await Promise.all(queries.map(async term => {
      const url = new URL('https://www.teamedforlearning.com/job-board/');
      url.searchParams.set('q', term);
      const html = await fetchText(url.toString(), 'text/html, application/xhtml+xml', 12000, 1);
      return teamedJobLinks(html);
    }));
    const urls = [...new Set(pages.flat())].slice(0, TEAMED_MAX_DETAILS);
    const jobs = [];
    for (let offset = 0; offset < urls.length; offset += 6) {
      const batch = await Promise.all(urls.slice(offset, offset + 6).map(async url => {
        try {
          const html = await fetchText(url, 'text/html, application/xhtml+xml', 12000, 1);
          const posting = jsonLd(html);
          const title = plainText(posting.title || meta(html, 'og:title') || '');
          const description = plainText(posting.description || meta(html, 'description') || '');
          if (!title || !description) return null;
          const company = posting.hiringOrganization?.name || 'Teamed listing';
          const location = teamedLocation(posting);
          const [remoteScope, remoteEvidence] = teamedScope(location, description);
          const salaryValue = posting.baseSalary?.value;
          const salary = salaryValue
            ? `${posting.baseSalary.currency || ''} ${salaryValue.minValue ?? salaryValue.value ?? ''}${salaryValue.maxValue ? `–${salaryValue.maxValue}` : ''}`.trim()
            : undefined;
          const type = Array.isArray(posting.employmentType) ? posting.employmentType.join(', ') : posting.employmentType;
          const validThrough = posting.validThrough ? new Date(posting.validThrough).getTime() : undefined;
          if (validThrough && validThrough <= Date.now()) return null;
          return {
            id: `Teamed:${url}`,
            externalId: url,
            source: 'Teamed for Learning',
            sourceUrl: 'https://www.teamedforlearning.com/job-board/',
            title,
            company,
            location,
            description: description.slice(0, 7000),
            url: teamedApplyUrl(html, url),
            postedAt: posting.datePosted,
            active: true,
            remoteScope,
            remoteEvidence,
            salary,
            employmentType: type,
            tags: ['Instructional Design', 'Learning & Development', ...(Array.isArray(posting.skills) ? posting.skills : [])]
          };
        } catch { return null; }
      }));
      jobs.push(...batch.filter(Boolean));
    }
    return { source: 'Teamed for Learning', fetchedAt: new Date().toISOString(), jobs: uniqueById(jobs) };
  });
}

function xmlField(block, names) {
  for (const name of names) {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const match = String(block || '').match(new RegExp(`<${escaped}\\b[^>]*>([\\s\\S]*?)</${escaped}>`, 'i'));
    if (match) return htmlDecode(match[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')).replace(/<!\[CDATA\[|\]\]>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  }
  return '';
}

const AQUENT_EUROPE_COUNTRIES = new Set([
  'AL','AD','AT','BY','BE','BA','BG','HR','CY','CZ','DK','EE','FI','FR','DE','GR','HU','IS','IE','IT',
  'XK','LV','LI','LT','LU','MT','MD','MC','ME','NL','MK','NO','PL','PT','RO','SM','RS','SK','SI','ES',
  'SE','CH','UA','GB','VA'
]);

const AQUENT_COUNTRY_NAMES = {
  US:'United States', CA:'Canada', GB:'United Kingdom', IT:'Italy', DE:'Germany', FR:'France',
  ES:'Spain', NL:'Netherlands', PL:'Poland', SE:'Sweden', CH:'Switzerland', NO:'Norway',
  DK:'Denmark', IE:'Ireland', PT:'Portugal', AU:'Australia', IN:'India', SG:'Singapore',
  JP:'Japan', NZ:'New Zealand', BE:'Belgium', AT:'Austria', FI:'Finland', CZ:'Czechia',
  HU:'Hungary', RO:'Romania', GR:'Greece', IL:'Israel'
};

function fetchAquentScope(location, description, workplace = '', country = '') {
  const place = String(location || '').toLowerCase();
  const workplaceText = String(workplace || '').toLowerCase();
  const text = (place + ' ' + String(description || '') + ' ' + workplaceText).toLowerCase();
  const code = String(country || '').trim().toUpperCase();
  const countryName = AQUENT_COUNTRY_NAMES[code] || country || location || 'country not stated';
  const remoteSignal = /remote|work from home|telecommut/.test(text);

  // An explicit hybrid/onsite workplace overrides generic remote wording.
  if (/hybrid|on.site|onsite|in.office/.test(workplaceText)) {
    return ['onsite', 'Aquent workplace is ' + workplace + '; this is not fully remote.'];
  }
  const explicitWorldwide = /(?:remote|work)\s+(?:from\s+)?anywhere(?:\s+in\s+the\s+world)?|open\s+to\s+(?:candidates|applicants)\s+worldwide|worldwide\s+(?:remote|candidates|applicants)|remote\s+globally|global\s+remote|location\s+independent/i.test(text);
  if (explicitWorldwide && remoteSignal) {
    return ['worldwide', 'Aquent listing explicitly states worldwide/global remote eligibility.'];
  }
  if (code === 'IT') {
    return remoteSignal
      ? ['region', 'Aquent explicitly lists Italy as an eligible remote location.']
      : ['unknown', 'Aquent lists Italy but does not confirm that the role is remote.'];
  }
  if (code && AQUENT_EUROPE_COUNTRIES.has(code)) {
    return remoteSignal
      ? ['country', 'Aquent lists a remote role restricted to ' + countryName + '; Europe-wide/Italy eligibility is not established.']
      : ['unknown', 'Aquent lists ' + countryName + ' but does not confirm that the role is remote.'];
  }
  if (code) {
    return remoteSignal
      ? ['country', 'Aquent lists a remote role in ' + countryName + '; Italy eligibility is not established.']
      : ['unknown', 'Aquent lists ' + countryName + ' but does not confirm that the role is remote.'];
  }
  if (/united states|\busa\b|\bu\.s\.\b|canada/.test(place)) {
    return remoteSignal
      ? ['country', 'Aquent feed is limited to a named country/market: ' + location + '.']
      : ['unknown', 'Aquent location is ' + location + '; remote status is not confirmed.'];
  }
  if (/\bitaly\b|\bitalia\b/.test(place)) {
    return remoteSignal
      ? ['region', 'Aquent feed location: ' + location + '.']
      : ['unknown', 'Aquent location is ' + location + '; remote status is not confirmed.'];
  }
  if (/europe|emea|european union/.test(place) && remoteSignal) {
    return ['region', 'Aquent description indicates European/EMEA remote eligibility.'];
  }
  if (remoteSignal) return ['unknown', 'Aquent says remote but does not state whether Italy is eligible: ' + location + '.'];
  return ['unknown', 'Aquent feed location needs eligibility review: ' + (location || 'not stated') + '.'];
}

function extractAquentJobBlocks(xml) {
  // Aquent's production feed is RSS 2.0: job records are direct <item> children
  // of <channel>. Prioritize these boundaries before generic XML fallback so
  // channel-level title/description/link metadata can never become a fake job.
  const source = String(xml || '');
  const isRssChannel = /<rss\b/i.test(source) && /<channel\b/i.test(source);
  const rssItems = [...source.matchAll(/<item(?:\s[^>]*)?>([\s\S]*?)<\/item\s*>/gi)]
    .map((match) => match[1]);
  // Never fall back to the RSS <channel> metadata as if it were a vacancy.
  // If the upstream RSS response contains no <item> records, surface a source
  // error instead of publishing a fake "Aquent Job Opportunities" job.
  if (isRssChannel) return rssItems;

  const valid = (block) =>
    Boolean(
      xmlField(block, ['title','jobTitle','job_title','name']) &&
      xmlField(block, ['description','jobDescription','job_description','summary']) &&
      xmlField(block, ['url','jobUrl','job_url','link','applyUrl','apply_url'])
    );

  const wrappers = /<(?:[A-Za-z_][\w.-]*:)?(?:job|JobPosting|posting|item|JobListing|JobOpportunity|vacancy|position)\b[^>]*>([\s\S]*?)<\/(?:[A-Za-z_][\w.-]*:)?(?:job|JobPosting|posting|item|JobListing|JobOpportunity|vacancy|position)>/gi;
  const known = [...String(xml || '').matchAll(wrappers)]
    .map((match) => ({ block: match[1], index: match.index ?? 0, end: (match.index ?? 0) + match[0].length }))
    .filter((entry) => valid(entry.block));
  if (known.length) return known.map((entry) => entry.block);

  // Aquent may change the wrapper element while keeping the job fields stable.
  // Find the smallest XML elements that contain the required title/description/URL
  // triple; discard outer containers when a nested valid job record exists.
  const candidates = [];
  const elements = /<([A-Za-z_][\w:.-]*)\b[^>]*>([\s\S]*?)<\/\1>/gi;
  for (const match of String(xml || '').matchAll(elements)) {
    const index = match.index ?? 0;
    const end = index + match[0].length;
    if (valid(match[2])) candidates.push({ block: match[2], index, end });
  }
  return candidates
    .filter((candidate) => !candidates.some((other) =>
      other !== candidate && other.index > candidate.index && other.end < candidate.end
    ))
    .map((candidate) => candidate.block);
}

const AQUENT_MCP_ENDPOINT = 'https://jobs.mcp.skill.com/mcp';

function parseMcpBody(raw, contentType = '') {
  const source = String(raw || '').trim();
  if (!source) return null;
  if (contentType.includes('text/event-stream') || source.startsWith('event:') || source.startsWith('data:')) {
    const data = [...source.matchAll(/^data:\s*(.+)$/gm)].map((match) => match[1]);
    for (const item of data.reverse()) {
      try { return JSON.parse(item); } catch { /* Continue to the preceding event. */ }
    }
    throw new Error('Aquent MCP returned an unparseable event stream.');
  }
  try { return JSON.parse(source); } catch {
    throw new Error('Aquent MCP returned an unparseable response.');
  }
}

async function aquentMcpRequest(method, params, sessionId, id) {
  const response = await fetch(AQUENT_MCP_ENDPOINT, {
    method: 'POST',
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    headers: {
      Accept: 'application/json, text/event-stream',
      'Content-Type': 'application/json',
      'MCP-Protocol-Version': '2025-03-26',
      ...(sessionId ? { 'mcp-session-id': sessionId } : {})
    },
    body: JSON.stringify({ jsonrpc: '2.0', ...(id ? { id } : {}), method, ...(params ? { params } : {}) })
  });
  const nextSession = response.headers.get('mcp-session-id') || sessionId;
  if (!response.ok) throw new Error('Aquent MCP ' + method + ' HTTP ' + response.status);
  if (response.status === 202 || method === 'notifications/initialized') return { result: null, sessionId: nextSession };
  const raw = await response.text();
  const payload = parseMcpBody(raw, response.headers.get('content-type') || '');
  if (payload?.error) throw new Error('Aquent MCP ' + method + ': ' + (payload.error.message || 'JSON-RPC error'));
  return { result: payload?.result ?? payload, sessionId: nextSession };
}

function aquentMcpValue(result) {
  if (result?.structuredContent) return result.structuredContent;
  for (const item of result?.content || []) {
    if (item.type !== 'text' || !item.text) continue;
    try { return JSON.parse(item.text); } catch { /* Some MCP servers return explanatory text alongside structured data. */ }
  }
  return result;
}

function aquentMcpRecords(value) {
  if (Array.isArray(value)) return value;
  if (!value || typeof value !== 'object') return [];
  for (const key of ['jobs', 'postings', 'jobPostings', 'results', 'items', 'records', 'data', 'result']) {
    if (Array.isArray(value[key])) return value[key];
    if (value[key] && typeof value[key] === 'object') {
      const nested = aquentMcpRecords(value[key]);
      if (nested.length) return nested;
    }
  }
  return [];
}

function aquentMcpDetail(value) {
  if (!value || typeof value !== 'object') return {};
  for (const key of ['job', 'posting', 'jobPosting', 'details', 'data', 'result']) {
    if (value[key] && typeof value[key] === 'object' && !Array.isArray(value[key])) return aquentMcpDetail(value[key]);
  }
  // The live API stores title and description inside one translation.
  // Its language/country pair is a locale, not applicant eligibility.
  const translations = Array.isArray(value.localizedPostings)
    ? value.localizedPostings.filter(row => row && typeof row.jobDescription === 'string'
      && row.jobDescription.trim() && (row.jobPostingId == null || String(row.jobPostingId) === String(value.jobPostingId)))
    : [];
  const localized = translations.find(row => /^en(?:[-_]|$)/i.test(row.langCode)) || translations[0];
  if (!localized) return value;
  return {
    ...value,
    ...(localized.jobTitle ? { jobTitle: localized.jobTitle } : {}),
    jobDescription: [localized.jobDescription, localized.otherReqs].filter(v => typeof v === 'string' && v.trim()).join(' '),
    ...(localized.salary ? { salary: localized.salary } : {}),
    ...(!value.location && localized.location ? { location: localized.location } : {})
  };
}

function aquentMcpField(value, keys) {
  for (const key of keys) {
    const item = value?.[key];
    if (typeof item === 'string' && item.trim()) return item.trim();
    if (typeof item === 'number') return String(item);
    if (item && typeof item === 'object') {
      const nested = item.name || item.label || item.value;
      if (typeof nested === 'string' && nested.trim()) return nested.trim();
    }
  }
  return '';
}

function normalizeAquentMcpPosting(item) {
  const id = aquentMcpField(item, ['jobPostingId', 'postingId', 'id', 'jobId', 'job_id']);
  const title = aquentMcpField(item, ['title', 'jobTitle', 'job_title', 'name']);
  const company = aquentMcpField(item, ['company', 'companyName', 'clientName', 'employer', 'hiringOrganization']) || 'Aquent client';
  const description = plainText(aquentMcpField(item, ['description', 'jobDescription', 'job_description', 'text', 'summary']));
  const rawUrl = aquentMcpField(item, ['applyUrl', 'applicationUrl', 'jobUrl', 'postingUrl', 'url', 'externalUrl', 'link']);
  if (!id || !title || !rawUrl) return null;
  let url;
  try {
    url = new URL(rawUrl);
    if (url.protocol !== 'https:') return null;
  } catch { return null; }
  const location = aquentMcpField(item, ['location', 'locations', 'eligibleLocations', 'workLocation']);
  const country = aquentMcpField(item, ['countryCode', 'country_code', 'country']);
  const workplace = aquentMcpField(item, ['offSitePreference', 'workplaceType', 'workplace', 'workArrangement']);
  const scope = fetchAquentScope(location, description, workplace, country);
  const postedAt = aquentMcpField(item, ['postedAt', 'posted_at', 'datePosted', 'createdAt', 'postingDate']);
  const employmentType = aquentMcpField(item, ['placementType', 'employmentType', 'jobType', 'type']);
  const salary = aquentMcpField(item, ['salary', 'salaryRange', 'compensation']);
  return {
    id: 'Aquent:' + id,
    externalId: id,
    source: 'Aquent',
    sourceUrl: 'https://aquent.com/',
    title,
    company,
    location: location || 'Geographic eligibility not stated',
    description: description.slice(0, 7000),
    url: url.toString(),
    postedAt: postedAt || undefined,
    active: true,
    remoteScope: scope[0],
    remoteEvidence: scope[1],
    employmentType: employmentType || undefined,
    salary: salary || undefined,
    tags: ['Aquent', 'Creative & Digital Staffing', workplace].filter(Boolean)
  };
}

async function fetchAquentMcp(terms) {
  let sessionId;
  const initialized = await aquentMcpRequest('initialize', {
    protocolVersion: '2025-03-26',
    capabilities: {},
    clientInfo: { name: 'jobpilot-relay', version: '1.0.0' }
  }, undefined, 1);
  sessionId = initialized.sessionId;
  await aquentMcpRequest('notifications/initialized', undefined, sessionId, undefined);
  const byId = new Map();
  const rawById = new Map();
  let requestId = 2;
  const queries = [...new Set((terms?.length ? terms : DEFAULT_TERMS).map((term) => term.trim()).filter(Boolean))].slice(0, 6);
  for (const keyword of queries) {
    const response = await aquentMcpRequest('tools/call', {
      name: 'jobs_search_postings',
      arguments: { keyword, offSitePreference: 'remote', limit: 100, offset: 0 }
    }, sessionId, requestId++);
    sessionId = response.sessionId;
    const payload = aquentMcpValue(response.result);
    for (const item of aquentMcpRecords(payload)) {
      const id = aquentMcpField(item, ['jobPostingId', 'postingId', 'id', 'jobId', 'job_id']);
      if (!id) continue;
      const previous = rawById.get(id);
      if (!previous || (!normalizeAquentMcpPosting(previous)?.description && normalizeAquentMcpPosting(item)?.description)) {
        rawById.set(id, item);
      }
    }
  }
  // Preserve complete search hits even when a different posting expires.
  // Reserve subrequests for initialization, search and the RSS fallback.
  let remainingDetails = 36;
  let incompleteCount = 0;
  for (const [id, summary] of rawById) {
    let job = normalizeAquentMcpPosting(summary);
    if (!job?.description && /^\d+$/.test(id) && Number.isSafeInteger(Number(id)) && remainingDetails > 0) {
      remainingDetails--;
      try {
        const detailResponse = await aquentMcpRequest('tools/call', {
          name: 'jobs_get_details',
          arguments: { jobPostingId: Number(id) }
        }, sessionId, requestId++);
        sessionId = detailResponse.sessionId;
        if (!detailResponse.result?.isError) {
          const detail = aquentMcpDetail(aquentMcpValue(detailResponse.result));
          const detailId = aquentMcpField(detail, ['jobPostingId', 'postingId', 'id', 'jobId', 'job_id']);
          if (!detailId || detailId === id) job = normalizeAquentMcpPosting({ ...summary, ...detail });
        }
      } catch (error) {
        // Do not keep requesting details after throttling or a timeout.
        if (/HTTP 429|timeout|timed out/i.test(String(error))) remainingDetails = 0;
      }
    }
    if (job?.description) byId.set(job.id, job);
    else incompleteCount++;
  }
  // Aquent exposes a separate document index. Its opaque IDs are valid only
  // with fetch, never with jobs_get_details. Require explicit remote evidence.
  if (!byId.size && remainingDetails > 0) {
    const seenDocuments = new Set();
    let budget = Math.min(remainingDetails, 12);
    for (const keyword of queries) {
      if (budget < 2) break;
      budget--;
      const search = await aquentMcpRequest('tools/call', {
        name: 'search', arguments: { query: keyword + ' remote' }
      }, sessionId, requestId++);
      sessionId = search.sessionId;
      if (search.result?.isError) continue;
      const index = aquentMcpValue(search.result);
      const hits = Array.isArray(index?.ids) ? index.ids.map(id => ({ id })) : aquentMcpRecords(index);
      for (const hit of hits) {
        if (budget <= 0) break;
        const id = aquentMcpField(hit, ['id']);
        if (!id || seenDocuments.has(id)) continue;
        seenDocuments.add(id);
        budget--;
        try {
          const doc = await aquentMcpRequest('tools/call', {
            name: 'fetch', arguments: { id }
          }, sessionId, requestId++);
          sessionId = doc.sessionId;
          if (doc.result?.isError) continue;
          const detail = aquentMcpDetail(aquentMcpValue(doc.result));
          if (detail.id != null && String(detail.id) !== id) continue;
          const description = aquentMcpField(detail, ['description', 'jobDescription', 'text']);
          if (!description) continue;
          const job = normalizeAquentMcpPosting({ ...hit, ...detail, id, description });
          if (!job?.description || job.remoteScope === 'onsite') continue;
          const evidence = [job.location, detail.offSitePreference, job.description].join(' ');
          if (!/\bremote\b|work from home|telecommut/i.test(evidence)
              || /\b(?:not remote|no remote|hybrid|on[- ]?site only)\b/i.test(evidence)) continue;
          byId.set(job.id, job);
        } catch (error) {
          incompleteCount++;
          if (/HTTP 429|timeout|timed out/i.test(String(error))) budget = 0;
        }
      }
      if (byId.size) break;
    }
  }
  const jobs = [...byId.values()];
  if (!jobs.length) throw new Error('Aquent public MCP returned no complete remote job records (' + rawById.size + ' primary IDs, ' + incompleteCount + ' incomplete).');
  return { source: 'Aquent', fetchedAt: new Date().toISOString(), jobs: jobs.slice(0, 180), ...(incompleteCount ? { incompleteCount } : {}) };
}

async function fetchAquent(terms) {
  return cached('aquent:public-mcp-v1:' + (terms || []).join('|'), async () => {
    try { return await fetchAquentMcp(terms); }
    catch (mcpError) {
      // Keep RSS as a secondary route for future upstream recovery; MCP is the
      // primary source because the public RSS endpoints currently contain no jobs.
      try { return await fetchAquentRssFallback(); }
      catch (rssError) {
        throw new Error('Aquent public MCP unavailable: ' + String(mcpError?.message || mcpError) + '; RSS fallback unavailable: ' + String(rssError?.message || rssError));
      }
    }
  });
}

async function fetchAquentRssFallback() {
  return cached('aquent:rss-v2', async () => {
    const feedUrls = [
      'https://www.aquent.com/feeds/jobs.xml',
      'https://aquent.com/feeds/jobs.xml'
    ];
    let xml = '';
    let blocks = [];
    let lastFeedError;
    for (const feedUrl of feedUrls) {
      try {
        const candidate = await fetchText(feedUrl, 'application/xml, text/xml', 45000, 2);
        const candidateBlocks = extractAquentJobBlocks(candidate);
        if (candidateBlocks.length) {
          xml = candidate;
          blocks = candidateBlocks;
          break;
        }
        lastFeedError = new Error('Aquent RSS host returned channel metadata but no <item> job records.');
      } catch (error) {
        lastFeedError = error;
      }
    }
    if (!blocks.length) {
      throw new Error('Aquent feed unavailable: neither www nor apex RSS endpoint returned parseable <item> records. ' + String(lastFeedError?.message || 'Empty response.'));
    }
    const jobs = blocks.flatMap((block) => {
      const title = xmlField(block, ['title','jobTitle','job_title','name']);
      const company = xmlField(block, ['company','companyName','hiringOrganization','employer']) || 'Aquent client';
      const description = plainText(xmlField(block, ['description','jobDescription','job_description','summary']));
      const url = xmlField(block, ['url','jobUrl','job_url','link','applyUrl','apply_url']);
      if (!title || !description || !url) return [];
      let safeUrl;
      try {
        const parsed = new URL(url, 'https://aquent.com');
        if (parsed.protocol !== 'https:') return [];
        safeUrl = parsed.toString();
      } catch { return []; }

      // The live Aquent XML feed uses city/state/country/workplace fields.
      const legacyLocation = xmlField(block, ['location','jobLocation','job_location','workLocation']);
      const city = xmlField(block, ['city']);
      const state = xmlField(block, ['state','region']);
      const country = xmlField(block, ['country','countryCode','country_code']);
      const countryName = xmlField(block, ['countryName','country_name']) || AQUENT_COUNTRY_NAMES[String(country).toUpperCase()] || country;
      const workplace = xmlField(block, ['workplace','workplaceType','workLocationType','locationType','remotetype','remoteType']);
      const location = [...new Set([legacyLocation, city, state, countryName, workplace].filter(Boolean))].join(', ') || 'Remote — geographic eligibility not stated';
      const scope = fetchAquentScope(location, description, workplace, country);
      const postedAt = xmlField(block, ['datePosted','date_posted','postedAt','createdAt','date','pubDate','pubdate','updated','moddate']);
      const employmentType = xmlField(block, ['employmentType','employment_type','jobType','job_type','jobtype','placement_type','placementType','type']);
      const salary = xmlField(block, ['salary','salaryRange','salary_range','compensation']);
      const externalId = xmlField(block, ['id','jobId','job_id','requisitionId','requisition_id','referenceNumber']) || safeUrl;
      const category = xmlField(block, ['category','jobCategory']);
      return [{
        id: 'Aquent:' + externalId,
        externalId,
        source: 'Aquent',
        sourceUrl: 'https://aquent.com/ai-resources',
        title,
        company,
        location,
        description: description.slice(0, 7000),
        url: safeUrl,
        postedAt: postedAt || undefined,
        active: true,
        remoteScope: scope[0],
        remoteEvidence: scope[1],
        employmentType: employmentType || undefined,
        salary: salary || undefined,
        tags: ['Aquent', 'Creative & Digital Staffing', workplace, countryName, category].filter(Boolean)
      }];
    });
    return { source: 'Aquent', fetchedAt: new Date().toISOString(), jobs: uniqueById(jobs) };
  });
}

const UXJOBS_FEEDS = [
  { key: 'remote', url: 'https://jobs.uxjobs.io/api/export/partner/remote.json' },
  { key: 'senior-remote', url: 'https://jobs.uxjobs.io/api/export/partner/senior-remote.json' },
  { key: 'latest', url: 'https://jobs.uxjobs.io/api/export/partner/latest.json' }
];

function uxJobsScope(item, countryName, location) {
  const workplace = String(item.workplace || '').toLowerCase();
  const country = String(item.country || '').trim().toUpperCase();
  const text = (String(location || '') + ' ' + workplace).toLowerCase();
  if (/hybrid|onsite|on-site/.test(workplace)) {
    return ['onsite', 'UX Jobs lists this role as ' + workplace + '; it is not fully remote.'];
  }
  if (item.remote !== true) {
    return ['unknown', 'UX Jobs does not confirm this role as fully remote.'];
  }
  if (/worldwide|global|anywhere in the world/.test(text)) {
    return ['worldwide', 'UX Jobs explicitly lists worldwide/global remote eligibility.'];
  }
  if (country === 'IT') {
    return ['region', 'UX Jobs explicitly lists Italy as an eligible remote location.'];
  }
  if (country && AQUENT_EUROPE_COUNTRIES.has(country)) {
    return ['country', 'UX Jobs lists a remote role restricted to ' + countryName + '; Italy eligibility is not established.'];
  }
  if (country) {
    return ['country', 'UX Jobs lists a remote role in ' + countryName + '; Italy eligibility is not established.'];
  }
  if (/europe|emea|european union/.test(text)) {
    return ['region', 'UX Jobs lists the role as remote in Europe/EMEA.'];
  }
  return ['unknown', 'UX Jobs marks the role remote but does not publish eligible countries.'];
}

async function fetchUxJobs() {
  return cached('uxjobs:partner-geo-v2', async () => {
    const feeds = await Promise.all(UXJOBS_FEEDS.map(async (feed) => {
      const data = await fetchJson(feed.url);
      if (data.source !== 'UX Jobs' || !Array.isArray(data.jobs) || !data.source_url) {
        throw new Error('UX Jobs ' + feed.key + ' feed returned an unexpected schema.');
      }
      const sourceUrl = new URL(data.source_url);
      if (sourceUrl.protocol !== 'https:' || sourceUrl.hostname !== 'jobs.uxjobs.io') {
        throw new Error('UX Jobs returned an invalid source attribution URL.');
      }
      return { data, sourceUrl: sourceUrl.toString() };
    }));

    const jobsById = new Map();
    for (const feed of feeds) {
      for (const item of feed.data.jobs) {
        if (!item || !item.id || !item.title || item.on_board === false) continue;
        let roleUrl;
        try {
          roleUrl = new URL(item.url);
          if (roleUrl.protocol !== 'https:' || roleUrl.hostname !== 'jobs.uxjobs.io' || !roleUrl.pathname.startsWith('/jobs/')) continue;
        } catch { continue; }

        const country = String(item.country || '').trim().toUpperCase();
        const countryName = item.country_name || AQUENT_COUNTRY_NAMES[country] || country;
        const location = [...new Set([item.location, countryName].filter(Boolean))].join(' · ') || 'Remote — country not stated';
        const scope = uxJobsScope(item, countryName, location);
        let companyLogo;
        if (item.logo) {
          try {
            const logo = new URL(item.logo);
            if (logo.protocol === 'https:') companyLogo = logo.toString();
          } catch { /* Ignore malformed logo URLs. */ }
        }
        const id = String(item.id);
        if (jobsById.has(id)) continue;
        jobsById.set(id, {
          id: 'UXJobs:' + id,
          externalId: id,
          source: 'UX Jobs',
          title: String(item.title).trim(),
          company: String(item.company || 'UX Jobs listing').trim(),
          companyLogo,
          location,
          description: 'Metadata-only listing. Open the UX Jobs role page for the full description.',
          url: roleUrl.toString(),
          sourceUrl: feed.sourceUrl,
          postedAt: item.posted_at || undefined,
          active: true,
          remoteScope: scope[0],
          remoteEvidence: scope[1],
          salary: item.salary || undefined,
          tags: [...new Set([item.workplace, countryName].filter(Boolean))]
        });
      }
    }
    const generatedAt = feeds.map((feed) => feed.data.generated_at).filter(Boolean).sort().at(-1);
    return { source: 'UX Jobs', fetchedAt: new Date().toISOString(), generatedAt, jobs: [...jobsById.values()] };
  });
}
// Foundever's job board sends no CORS headers, so the browser can never read it
// directly. This route fetches the RSS server-side and hands the XML back verbatim,
// keeping the item parsing in one place (src/lib/sources.ts).
// LXD Guild is an L&D-focused marketplace. Its public remote-L&D page
// links to individual job pages with structured JobPosting metadata.
function lxdGuildJobLinks(html) {
  const links = new Set();
  for (const match of String(html || '').matchAll(/href=["']([^"'#]+)["']/gi)) {
    try {
      const url = new URL(htmlDecode(match[1]), 'https://lxdmarketplace.lxdguild.com');
      if (url.hostname === 'lxdmarketplace.lxdguild.com' && /^\/jobs\/[a-z0-9-]+-[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(url.pathname)) links.add(url.toString());
    } catch { /* ignore malformed links */ }
  }
  return [...links];
}
async function fetchLxdGuild() {
  return cached('lxd-guild:remote-ld-v1', async () => {
    const page = await fetchText('https://lxdmarketplace.lxdguild.com/jobs/remote-ld', 'text/html, application/xhtml+xml', 15000, 1);
    const urls = lxdGuildJobLinks(page).slice(0, 40);
    const jobs = [];
    for (let offset = 0; offset < urls.length; offset += 5) {
      const batch = await Promise.all(urls.slice(offset, offset + 5).map(async url => {
        try {
          const html = await fetchText(url, 'text/html, application/xhtml+xml', 12000, 1);
          const posting = jsonLd(html);
          const title = plainText(posting.title || meta(html, 'og:title') || '');
          const description = plainText(posting.description || meta(html, 'description') || '');
          if (!title || !description) return null;
          const company = posting.hiringOrganization?.name || 'LXD Guild listing';
          const location = teamedLocation(posting) || 'Remote — eligibility not stated';
          const workMode = lxdGuildWorkMode(posting, html);
          const [remoteScope, remoteEvidence] = teamedScope(location, description, workMode);
          const validThrough = posting.validThrough ? new Date(posting.validThrough).getTime() : undefined;
          if (validThrough && validThrough <= Date.now()) return null;
          return {
            id: 'LXDGuild:' + url.split('/').pop(),
            externalId: url,
            source: 'LXD Guild',
            sourceUrl: 'https://lxdmarketplace.lxdguild.com/jobs/remote-ld',
            title, company, location, description: description.slice(0, 7000),
            url, postedAt: posting.datePosted, active: true, remoteScope, remoteEvidence,
            employmentType: Array.isArray(posting.employmentType) ? posting.employmentType.join(', ') : posting.employmentType,
            tags: ['Instructional Design', 'Learning Experience Design', 'eLearning']
          };
        } catch { return null; }
      }));
      jobs.push(...batch.filter(Boolean));
    }
    if (!jobs.length) throw new Error('LXD Guild returned no parseable public JobPosting records.');
    return { source: 'LXD Guild', fetchedAt: new Date().toISOString(), jobs: uniqueById(jobs) };
  });
}

// Working Nomads exposes a public JSON feed. Keep only LXD/ID titles and
// require explicit Europe/Italy/worldwide eligibility in the shared app selector.
async function fetchWorkingNomads() {
  return cached('working-nomads:lxd-europe-v1', async () => {
    const response = await fetch('https://www.workingnomads.com/api/exposed_jobs/', {
      headers: { Accept: 'application/json', 'User-Agent': 'JobPilot/1.0 job feed reader' }
    });
    if (!response.ok) throw new Error('Working Nomads API HTTP ' + response.status);
    const payload = await response.json();
    if (!Array.isArray(payload)) throw new Error('Working Nomads API returned an unexpected payload.');
    const jobs = [];
    for (const item of payload) {
      const title = plainText(item.title || '');
      if (!/instructional designer|learning experience designer|learning designer|e-?learning|curriculum designer|learning architect|digital learning|training designer/i.test(title)) continue;
      const description = plainText(item.description || '');
      const location = plainText(item.location || '');
      const text = location + ' ' + description;
      let remoteScope = 'unknown', remoteEvidence = 'Working Nomads remote feed; candidate country eligibility not explicit.';
      if (/worldwide|anywhere in the world|work from anywhere|global remote/i.test(text)) {
        remoteScope = 'worldwide'; remoteEvidence = 'Posting explicitly states worldwide / work-from-anywhere eligibility.';
      } else if (/\b(europe|european union|\beu\b|emea|italy|italia)\b/i.test(text)) {
        remoteScope = 'region'; remoteEvidence = 'Posting explicitly names Europe/EMEA/Italy as eligible.';
      } else if (/\b(united states|\busa\b|canada|india|australia|united kingdom|\buk\b)\b/i.test(location)) {
        remoteScope = 'country'; remoteEvidence = 'Posting names a country/region restriction: ' + location;
      }
      const url = item.url;
      if (!url || !/^https:\/\//i.test(url)) continue;
      jobs.push({
        id: 'WorkingNomads:' + url, externalId: url, source: 'Working Nomads',
        sourceUrl: 'https://www.workingnomads.com/remote-instructional-design-jobs-europe',
        title, company: plainText(item.company_name || 'Working Nomads listing'),
        location: location || 'Remote — eligibility not stated',
        description: item.description || '', url, postedAt: item.pub_date,
        active: true, remoteScope, remoteEvidence, tags: ['Instructional Design','Learning Experience Design']
      });
    }
    return { source: 'Working Nomads', fetchedAt: new Date().toISOString(), jobs: uniqueById(jobs) };
  });
}
async function fetchFoundever() {
  return cached('foundever:rss-v1', async () => {
    const response = await fetch('https://jobs.foundever.com/services/rss/category/?catid=9234100', {
      headers: { Accept: 'application/rss+xml, application/xml, text/xml' }
    });
    if (!response.ok) throw new Error('Foundever RSS HTTP ' + response.status);
    const xml = await response.text();
    const items = (xml.match(/<item[ >]/g) || []).length;
    if (!items) throw new Error('Foundever RSS returned no <item> records.');
    return { source: 'Foundever', fetchedAt: new Date().toISOString(), items, xml };
  });
}

// Adzuna requires an app_id/app_key that belong to the person searching. They are
// sent by the app in a POST body (never a query string), used only for the upstream
// call, and never logged or echoed back in the response.
const ADZUNA_MARKETS = {
  it: { domain: 'https://www.adzuna.it/', label: 'Italy' },
  gb: { domain: 'https://www.adzuna.co.uk/', label: 'United Kingdom' },
  us: { domain: 'https://www.adzuna.com/', label: 'United States' },
  ca: { domain: 'https://www.adzuna.ca/', label: 'Canada' }
};

async function fetchAdzuna({ appId, appKey, what, countries }) {
  const requested = Array.isArray(countries) && countries.length ? countries : Object.keys(ADZUNA_MARKETS);
  const markets = requested.filter((country) => ADZUNA_MARKETS[country]);
  if (!markets.length) throw new Error('No supported Adzuna market requested.');
  const jobs = [];
  for (const country of markets) {
    const params = new URLSearchParams({
      app_id: appId,
      app_key: appKey,
      results_per_page: '50',
      what: what || 'job',
      'content-type': 'application/json'
    });
    const response = await fetch('https://api.adzuna.com/v1/api/jobs/' + country + '/search/1?' + params);
    // Never include the URL (it carries the credentials) in the error message.
    if (!response.ok) throw new Error('Adzuna ' + country + ' returned HTTP ' + response.status);
    const data = await response.json();
    for (const item of data.results ?? []) {
      if (!item?.title || !item?.redirect_url) continue;
      const area = Array.isArray(item.location?.area) ? item.location.area.filter(Boolean) : [];
      const location = [item.location?.display_name, area.join(', ')].filter(Boolean).join(' · ');
      const salary = item.salary_min || item.salary_max
        ? [item.salary_min, item.salary_max].filter(Boolean).join(' – ')
        : undefined;
      jobs.push({
        id: country + ':' + item.id,
        country,
        market: ADZUNA_MARKETS[country].label,
        marketDomain: ADZUNA_MARKETS[country].domain,
        title: item.title,
        company: item.company?.display_name || 'Adzuna listing',
        location: location || ADZUNA_MARKETS[country].label,
        description: item.description || '',
        url: item.redirect_url,
        postedAt: item.created,
        salary,
        contractType: item.contract_type || undefined,
        contractTime: item.contract_time || undefined,
        category: item.category?.label || undefined
      });
    }
  }
  return { source: 'Adzuna', fetchedAt: new Date().toISOString(), jobs };
}

const ROUTES = {
  '/api/relay/himalayas': fetchHimalayas,
  '/api/relay/elearning-industry': fetchElearningIndustry,
  '/api/relay/tes': fetchTes,
  '/api/relay/teamed': fetchTeamed,
  '/api/relay/working-nomads': fetchWorkingNomads,
  '/api/relay/lxd-guild': fetchLxdGuild,
  '/api/relay/aquent': (terms) => fetchAquent(terms),
  '/api/relay/uxjobs': () => fetchUxJobs(),
  '/api/relay/remote-leaf': () => cached('remote-leaf', fetchRemoteLeaf),
  '/api/relay/foundever': fetchFoundever
};

export default {
  async fetch(request) {
    const url = new URL(request.url);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders });
    }
    if (request.method === 'POST') {
      if (url.pathname !== '/api/relay/adzuna') return json(405, { error: 'Method not allowed' });
      let payload;
      try {
        payload = await request.json();
      } catch {
        return json(400, { source: 'Adzuna', status: 'error', message: 'Invalid JSON body.', jobs: [] });
      }
      const appId = String(payload?.appId ?? '').trim();
      const appKey = String(payload?.appKey ?? '').trim();
      if (!appId || !appKey) {
        return json(400, { source: 'Adzuna', status: 'error', message: 'Missing Adzuna app_id/app_key.', jobs: [] });
      }
      try {
        const result = await fetchAdzuna({
          appId,
          appKey,
          what: typeof payload?.what === 'string' ? payload.what.slice(0, 200) : '',
          countries: payload?.countries
        });
        return json(200, result);
      } catch (error) {
        return json(502, { source: 'Adzuna', status: 'error', message: String(error?.message || error), jobs: [] });
      }
    }
    if (request.method !== 'GET') {
      return json(405, { error: 'Method not allowed' });
    }
    if (url.pathname === '/' || url.pathname === '/api/health') {
      return json(200, { ok: true, service: 'gmp-jobpilot-relay', time: new Date().toISOString() });
    }
    if (url.pathname === '/api/relay/higheredjobs') {
      try {
        const result = await fetchHigherEdJobs();
        return json(200, result);
      } catch (error) {
        return json(502, { source: 'HigherEdJobs', status: 'error', message: String(error?.message || error), jobs: [] });
      }
    }
    const handler = ROUTES[url.pathname];
    if (!handler) return json(404, { error: 'Unknown relay endpoint' });
    const terms = termsFrom(url);
    try {
      const result = await handler(terms);
      return json(200, result);
    } catch (error) {
      return json(502, { source: url.pathname.split('/').pop(), status: 'error', message: String(error?.message || error), jobs: [] });
    }
  }
};
