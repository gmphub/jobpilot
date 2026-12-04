const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { URL } = require('node:url');

const PORT = Number(process.env.PORT || 3000);
const DIST_DIR = path.join(__dirname, '..', 'dist');
const REQUEST_TIMEOUT_MS = 20_000;
const CACHE_TTL_MS = 15 * 60 * 1000;
const DEFAULT_TERMS = [
  'instructional designer',
  'learning experience designer',
  'learning designer',
  'e-learning designer'
];
const cache = new Map();

function json(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type'
  });
  res.end(body);
}

function termsFrom(requestUrl) {
  const requested = requestUrl.searchParams
    .getAll('term')
    .concat((requestUrl.searchParams.get('terms') || '').split(','))
    .map((term) => term.trim())
    .filter(Boolean)
    .slice(0, 6);
  return [...new Set(requested.length ? requested : DEFAULT_TERMS)];
}

async function fetchJson(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'User-Agent': 'gmp-jobpilot-relay/1.0 (+https://jobpilot-uks6zzfp.manus.space)'
      }
    });
    if (!response.ok) throw new Error(`Upstream HTTP ${response.status}`);
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

async function fetchText(url, accept = 'text/html, application/xml, text/xml', timeoutMs = REQUEST_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: accept, 'User-Agent': 'gmp-jobpilot-relay/1.0 (+https://jobpilot-uks6zzfp.manus.space)' }
    });
    if (!response.ok) throw new Error(`Upstream HTTP ${response.status}`);
    return await response.text();
  } finally {
    clearTimeout(timer);
  }
}

async function fetchTextRetry(urls, accept, timeoutMs, attempts = 2) {
  let lastError;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    for (const url of urls) {
      try {
        return await fetchText(url, accept, timeoutMs);
      } catch (error) {
        lastError = error;
      }
    }
  }
  throw lastError || new Error('Upstream request failed');
}

async function cached(key, loader) {
  const existing = cache.get(key);
  if (existing && existing.expiresAt > Date.now()) return existing.value;
  const value = await loader();
  cache.set(key, { value, expiresAt: Date.now() + CACHE_TTL_MS });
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

async function fetchHimalayas(terms) {
  const cacheKey = `himalayas:${terms.join('|')}`;
  return cached(cacheKey, async () => {
    const jobs = [];
    for (const term of terms) {
      // Himalayas exposes explicit filters for worldwide jobs and jobs that
      // permit a given country. Query both so the client does not need to
      // discard a broad corpus dominated by country-locked listings.
      for (const filter of [{ worldwide: 'true' }, { country: 'it' }]) {
        for (let page = 1; page <= 3; page += 1) {
          const query = new URLSearchParams({ q: term, ...filter, page: String(page) });
          const data = await fetchJson(`https://himalayas.app/jobs/api/search?${query}`);
          const pageJobs = Array.isArray(data.jobs) ? data.jobs : [];
          jobs.push(...pageJobs);
          if (!pageJobs.length || pageJobs.length < 20) break;
        }
      }
    }
    return {
      source: 'Himalayas',
      fetchedAt: new Date().toISOString(),
      jobs: uniqueById(jobs).slice(0, 180)
    };
  });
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

async function fetchElearningIndustry(terms) {
  const cacheKey = `elearning-industry:${terms.join('|')}`;
  return cached(cacheKey, async () => {
    const jobs = [];
    for (const term of terms) {
      const data = await fetchJson(`https://jobs.elearningindustry.com/api/jobs?${elearningQuery(term, 1)}`);
      jobs.push(...(Array.isArray(data.jobs) ? data.jobs : []));
    }
    return {
      source: 'eLearning Industry',
      fetchedAt: new Date().toISOString(),
      jobs: uniqueById(jobs).slice(0, 180)
    };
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
    } catch (_) {
      // Ignore malformed analytics JSON and continue with page metadata.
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

async function scrapeSitemapSource(source, sitemapUrls, terms, sitemapTimeoutMs = 20_000, sitemapAttempts = 2) {
  const urls = Array.isArray(sitemapUrls) ? sitemapUrls : [sitemapUrls];
  const xml = await fetchTextRetry(urls, 'application/xml, text/xml', sitemapTimeoutMs, sitemapAttempts);
  const entries = matchingEntries(sitemapEntries(xml), terms);
  const jobs = [];
  for (let index = 0; index < entries.length; index += 5) {
    const batch = await Promise.all(entries.slice(index, index + 5).map(async (entry) => {
      try {
        const html = await fetchText(entry.url);
        const data = jsonLd(html);
        const title = data.title || meta(html, 'og:title') || html.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1] || '';
        const description = plainText(data.description || meta(html, 'description') || '');
        const location = typeof data.jobLocation === 'string' ? data.jobLocation : data.jobLocation?.address?.addressLocality || data.jobLocation?.address?.addressCountry || 'Remote';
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
          salary: data.baseSalary?.value?.minValue && data.baseSalary?.value?.maxValue
            ? `${data.baseSalary.currency || ''} ${data.baseSalary.value.minValue}–${data.baseSalary.value.maxValue}`.trim()
            : undefined
        };
      } catch (_) {
        return null;
      }
    }));
    jobs.push(...batch.filter(Boolean));
  }
  return { source, fetchedAt: new Date().toISOString(), jobs: uniqueById(jobs) };
}

async function fetchHigherEdJobs() {
  const xml = await fetchTextRetry([
    'https://www.higheredjobs.com/rss/categoryFeed.cfm?catID=69',
    'https://www.higheredjobs.com/rss/categoryFeed.cfm?catID=218',
    'https://www.higheredjobs.com/search/rss.cfm?JobCat=69'
  ], 'application/rss+xml, application/xml, text/xml', 10_000);
  if (/incapsula|noindex\s*,\s*nofollow|_Incapsula_Resource|<html/i.test(xml) || !/^\s*(?:<\?xml[^>]*>\s*)?<rss\b/i.test(xml)) {
    return { source: 'HigherEdJobs', status: 'needs-re-authentication', jobs: [] };
  }
  const text = (block, tag) => plainText(block.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, 'i'))?.[1] || '');
  const jobs = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/gi)].map((match, index) => {
    const block = match[1];
    const title = text(block, 'title');
    const url = text(block, 'link');
    const description = text(block, 'description');
    const location = text(block, 'location') || 'Remote';
    if (!title || !url) return null;
    const [remoteScope, remoteEvidence] = scopeFor(`${title} ${description}`, location);
    return { id: `HigherEdJobs:${url || index}`, externalId: url, source: 'HigherEdJobs', title, company: 'HigherEdJobs', location, description, url, postedAt: text(block, 'pubDate'), active: true, remoteScope, remoteEvidence };
  }).filter(Boolean);
  return jobs.length ? { source: 'HigherEdJobs', status: 'live', jobs } : { source: 'HigherEdJobs', status: 'needs-re-authentication', jobs: [] };
}

async function fetchTes(terms) {
  return cached(`tes:${terms.join('|')}`, () => scrapeSitemapSource('TES', 'https://www.tes.com/aws-sitemap-jobs-active.xml', terms));
}

async function scrapeRemoteCoBoard(terms) {
  const html = await fetchTextRetry(['https://remote.co/remote-jobs/', 'https://www.remote.co/remote-jobs/'], 'text/html', 8_000, 1);
  const needles = terms.flatMap((term) => term.toLowerCase().split(/\s+/).filter((word) => word.length > 3));
  const jobs = [];
  const linkPattern = /<a[^>]+href=["'](\/job-details\/[^"']+)["'][^>]*>([^<]+)<\/a>/gi;
  for (const match of html.matchAll(linkPattern)) {
    const title = plainText(match[2]);
    if (!needles.some((needle) => title.toLowerCase().includes(needle))) continue;
    const url = `https://remote.co${match[1]}`;
    const context = html.slice(match.index || 0, (match.index || 0) + 1800);
    const location = plainText(context.match(/location information[\s\S]*?<div[^>]*>([\s\S]*?)<\/div>/i)?.[1] || 'Remote');
    const company = context.match(/-company[^>]*aria-label=["']([^"']+)["']/i)?.[1] || 'Remote.co listing';
    const [remoteScope, remoteEvidence] = scopeFor(`${title} ${location}`, location);
    jobs.push({
      id: `Remote.co:${url}`,
      externalId: url,
      source: 'Remote.co',
      title,
      company,
      location,
      description: `${title} at ${company}. Remote.co lists this as a current remote opening; review the location policy before applying.`,
      url,
      postedAt: new Date().toISOString(),
      active: true,
      remoteScope,
      remoteEvidence
    });
    if (jobs.length >= 40) break;
  }
  return { source: 'Remote.co', fetchedAt: new Date().toISOString(), jobs: uniqueById(jobs) };
}

async function fetchRemoteCo(terms) {
  return cached(
    `remote-co:${terms.join('|')}`,
    () => scrapeRemoteCoBoard(terms).catch(() => scrapeSitemapSource('Remote.co', ['https://remote.co/latest-jobs-sitemap.xml', 'https://www.remote.co/latest-jobs-sitemap.xml'], terms, 5_000, 1))
  );
}

function safeFilePath(urlPath) {
  const requested = decodeURIComponent(urlPath === '/' ? '/index.html' : urlPath);
  const candidate = path.normalize(path.join(DIST_DIR, requested));
  return candidate.startsWith(DIST_DIR) ? candidate : path.join(DIST_DIR, 'index.html');
}

function serveStatic(req, res) {
  const filePath = safeFilePath(new URL(req.url, `http://${req.headers.host || 'localhost'}`).pathname);
  fs.stat(filePath, (statError, stat) => {
    const fallback = path.join(DIST_DIR, 'index.html');
    const actualPath = !statError && stat.isFile() ? filePath : fallback;
    fs.readFile(actualPath, (readError, data) => {
      if (readError) {
        res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('JobPilot build is not available');
        return;
      }
      const extension = path.extname(actualPath);
      const contentTypes = {
        '.html': 'text/html; charset=utf-8',
        '.js': 'text/javascript; charset=utf-8',
        '.css': 'text/css; charset=utf-8',
        '.json': 'application/json; charset=utf-8',
        '.svg': 'image/svg+xml',
        '.png': 'image/png',
        '.woff2': 'font/woff2'
      };
      res.writeHead(200, { 'Content-Type': contentTypes[extension] || 'application/octet-stream' });
      res.end(data);
    });
  });
}

async function handleRelay(requestUrl) {
  if (requestUrl.pathname === '/api/relay/himalayas') return fetchHimalayas(termsFrom(requestUrl));
  if (requestUrl.pathname === '/api/relay/elearning-industry') return fetchElearningIndustry(termsFrom(requestUrl));
  if (requestUrl.pathname === '/api/relay/higheredjobs') return fetchHigherEdJobs();
  if (requestUrl.pathname === '/api/relay/tes') return fetchTes(termsFrom(requestUrl));
  if (requestUrl.pathname === '/api/relay/remote-co') return fetchRemoteCo(termsFrom(requestUrl));
  return null;
}

const server = http.createServer(async (req, res) => {
  const requestUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type'
    });
    res.end();
    return;
  }

  if (requestUrl.pathname === '/api/health') {
    json(res, 200, { ok: true, service: 'gmp-jobpilot-relay', time: new Date().toISOString() });
    return;
  }

  try {
    if (req.method === 'GET' && requestUrl.pathname.startsWith('/api/relay/')) {
      const payload = await handleRelay(requestUrl);
      if (!payload) {
        json(res, 404, { error: 'Unknown relay source' });
        return;
      }
      json(res, 200, payload);
      return;
    }
    if (req.method === 'GET') {
      serveStatic(req, res);
      return;
    }
    json(res, 405, { error: 'Method not allowed' });
  } catch (error) {
    json(res, 502, { error: error instanceof Error ? error.message : 'Upstream relay failed' });
  }
});

if (require.main === module) {
  server.listen(PORT, '0.0.0.0', () => {
    console.log(`gmp JobPilot server listening on ${PORT}`);
  });
}

module.exports = { handleRelay };
