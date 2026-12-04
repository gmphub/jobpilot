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
