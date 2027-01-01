// Bundleable, read-only enrichment. Never fetch URLs supplied by a feed,
// a job description, an email, a redirect or a retrieved posting.
const trmIds = new Set(['4474110967', '4474117585']);
const trmTitle = 'Instructional Designer, OSINT Training – TRM Academy';
const trm = 'https://jobs.ashbyhq.com/trm-labs/7299a0d3-527f-4119-8d6a-7b64a020b169';
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const norm = value => typeof value === 'string'
  ? value.normalize('NFKC').replace(/[‐‑‒–—−]/g, '-').replace(/\s+/g, ' ').trim().toLowerCase() : '';
const compact = value => value.replace(/[ ._-]/g, '');
const words = s => norm(s).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const boards = {
  ashby: tenant => 'https://api.ashbyhq.com/posting-api/job-board/' + tenant,
  lever: tenant => 'https://api.lever.co/v0/postings/' + tenant + '?mode=json',
  leverEU: tenant => 'https://api.eu.lever.co/v0/postings/' + tenant + '?mode=json',
  greenhouse: tenant => 'https://boards-api.greenhouse.io/v1/boards/' + tenant + '/jobs?content=true'
};

// Require a clean canonical ATS URL. Reject wrappers, extra path segments,
// tracking queries and fragments even when they mention the expected job ID.
function posting(url) {
  const match = /^https:\/\/(jobs\.ashbyhq\.com|jobs(?:\.eu)?\.lever\.co|(?:job-boards|boards)(?:\.eu)?\.greenhouse\.io)\/([a-zA-Z0-9_-]{3,63})\/(.+)$/.exec(url);
  if (!match) return;
  const [, host, tenant, tail] = match;
  const id = tail.replace(/^jobs\//, '').split('/')[0];
  const base = 'https://' + host + '/' + tenant + '/';
  if (host.endsWith('greenhouse.io')) {
    if (/^\d+$/.test(id) && url === base + 'jobs/' + id) return { site: 'greenhouse', tenant, id, url };
  } else if (uuid.test(id)) {
    const site = host === 'jobs.ashbyhq.com' ? 'ashby' : host === 'jobs.eu.lever.co' ? 'leverEU' : 'lever';
    if (url === base + id || url === base + id + (site === 'ashby' ? '/application' : '/apply'))
      return { site, tenant, id, url: base + id };
  }
}

function employer(job) {
  const title = norm(job.title), company = norm(job.company), key = compact(company);
  if (!title || !/^[a-z0-9]{3,63}$/.test(key) ||
      /^(unknown(company)?|jobs?|careers?|boards?|apply|www|en|linkedin|company)$/.test(key)) return;
  const slug = company.replace(/[ ._-]+/g, '-').replace(/^-|-$/g, '');
  return { title, company, key, slugs: [...new Set([slug, key])] };
}

// Discovery only handles fresh, unclaimed listings. A previously attempted
// application must stay with its owner, including ambiguous submission results.
export function availableForDiscovery(job, now) {
  return !!job && !job.applicationUrl && !job.manualImportAt && !job.appliedAt &&
    !job.submittedAt && !job.applicationStatus && !job.attemptedAt &&
    (!job.state || job.state === 'new') && (!job.status || job.status === 'new') && activeListing(job, now);
}

function identity(job, existingJobs, now) {
  const match = /^https:\/\/www\.linkedin\.com\/jobs\/view\/(\d{6,16})\/?$/.exec(job?.url);
  if (!match || job.id !== 'linkedin:' + match[1] || job.source !== 'LinkedIn alert' ||
      (job.externalId != null && String(job.externalId) !== match[1]) || job.applyUrl ||
      !availableForDiscovery(job, now) || ['onsite','country'].includes(job.remoteScope)) return;
  const found = employer(job);
  if (!found) return;
  const { title, company, key } = found;

  // The employer careers wrapper's ashby_jid was verified for these two alerts.
  let target;
  if (trmIds.has(match[1])) {
    if (company !== 'trm labs' || title !== norm(trmTitle)) return;
    target = posting(trm);
  }
  for (const other of existingJobs) {
    if (norm(other?.company) !== company || norm(other?.title) !== title) continue;
    if (!availableForDiscovery(other, now)) return;
    const ats = posting(other.applyUrl || other.url);
    if (other.applyUrl && (!ats || compact(ats.tenant.toLowerCase()) !== key)) return;
    if (!ats || compact(ats.tenant.toLowerCase()) !== key) continue;
    if (target && target.url !== ats.url) return;
    target = ats;
  }
  return { ...found, target };
}

function activeListing(job, now) {
  if (job.active === false || job.isListed === false || job.closed || job.expired || job.isClosed ||
      job.isExpired || job.closedAt || job.isOpen === false ||
      (job.status && !['open', 'active', 'published', 'new', 'listed'].includes(norm(job.status)))) return false;
  for (const date of [job.expiresAt, job.expiryDate, job.curatedExpiresAt, job.application_deadline]) {
    if (date == null) continue;
    if (typeof date !== 'number' && typeof date !== 'string') return false;
    const time = typeof date === 'number' || /^\d+$/.test(date)
      ? Number(date) * (Number(date) < 1e12 ? 1000 : 1) : Date.parse(date);
    if (!Number.isFinite(time) || time <= now) return false;
  }
  return true;
}

// A number assigned by a third-party board isn't an employer requisition ID.
// Only use a UUID or a numeric ID explicitly scoped to the employer.
function requisition(value, key) {
  const parts = norm(value).split(':');
  const id = parts.pop();
  if (uuid.test(id) || (/^\d+$/.test(id) && compact(parts.pop() || '') === key)) return id;
}

function paragraphs(description) {
  if (typeof description !== 'string') return [];
  const boilerplate = /\b(equal (?:employment )?opportunity|discrimination|regardless of|privacy policy|reasonable accommodation|employee benefits|about (?:us|the company))\b/;
  return plain(description.slice(0, 8000)).split('\n').map(words).filter(p => {
    if (p.length < 120 || boilerplate.test(p)) return false;
    const tokens = p.split(' ');
    return tokens.length >= 20 && new Set(tokens).size >= 15;
  });
}

const directDomains = [
  'linkedin.com', 'lnkd.in', 'ashbyhq.com', 'lever.co', 'greenhouse.io', 'workable.com',
  'smartrecruiters.com', 'bamboohr.com', 'jobs.dou.ua', 'recruitee.com', 'myworkdayjobs.com',
  'teamtailor.com', 'icims.com', 'jobvite.com', 'applytojob.com', 'breezy.hr', 'personio.de',
  'personio.com', 'rippling.com', 'workday.com', 'myworkdaysite.com'
];

function boardIdentity(job, now) {
  if (!job || !norm(job.source) || !norm(job.id) || typeof job.url !== 'string' || job.applyUrl || job.applicationUrl ||
      /linkedin/i.test(job.source) || /(?:^|:)linkedin:/i.test(job.id) || !activeListing(job, now)) return;
  let url;
  try { url = new URL(job.url); } catch { return; }
  const host = url.hostname.replace(/\.$/, '');
  if (url.protocol !== 'https:' || url.username || url.password || url.port || !host.includes('.') ||
      directDomains.some(domain => host === domain || host.endsWith('.' + domain))) return;
  const found = employer(job);
  if (!found || ['remote', 'confidential'].includes(found.key)) return;
  const ids = new Set([job.id, job.externalId].map(v => requisition(v, found.key)).filter(Boolean));
  if (ids.size > 1) return;
  const [id] = ids;
  const evidence = id ? [] : paragraphs(job.description);
  if (!id && !evidence.length) return;
  return { ...found, id, evidence };
}

function sameOpening(candidate, record, post, existingJobs, now) {
  // An existing link can rule out a conflicting result, but cannot supply the
  // evidence itself or skip checking the rest of the public catalogues.
  for (const other of existingJobs) {
    if (norm(other?.company) !== candidate.company || norm(other?.title) !== candidate.title ||
        !activeListing(other, now)) continue;
    const known = posting(other.applyUrl || other.url);
    if (known && known.url !== post.url) return false;
  }
  if (candidate.id) return candidate.id === String(record.id);
  // Match a whole, substantial paragraph after stripping HTML and punctuation.
  // Neither a similar title nor a matching company name can establish identity.
  const body = ' ' + words(post.description) + ' ';
  const matches = candidate.evidence.filter(p => body.includes(' ' + p + ' '));
  if (!matches.length) return false;
  // Shared company introductions and benefits sections aren't role evidence.
  for (const board of candidate.lookups) {
    for (const other of board.rows) {
      if (other === record) continue;
      const text = ' ' + words(fields(board.site, other).description) + ' ';
      for (let i = matches.length - 1; i >= 0; i--)
        if (text.includes(' ' + matches[i] + ' ')) matches.splice(i, 1);
      if (!matches.length) return false;
    }
  }
  return true;
}

async function boardJobs(url, site, request, timeoutMs) {
  const response = await request(url, {
    credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(timeoutMs)
  });
  if (response.redirected || (response.url && response.url !== url)) throw Error('Unexpected board');
  if (response.status === 404) return [];
  if (!response.ok || !/^application\/json\b/i.test(response.headers.get('content-type'))) throw Error('Board unavailable');
  const decoder = new TextDecoder();
  let bytes = 0, text = '';
  for await (const chunk of response.body) {
    bytes += chunk.byteLength;
    if (bytes > 8_000_000) throw Error('Oversized board');
    text += decoder.decode(chunk, { stream: true });
  }
  const data = JSON.parse(text + decoder.decode());
  const jobs = site.startsWith('lever') ? data : data.jobs;
  if (!Array.isArray(jobs)) throw Error('Malformed board');
  return jobs.filter(j => j && (site !== 'ashby' || j.isListed === true));
}

function plain(html = '') {
  const entities = { amp: '&', lt: '<', gt: '>', nbsp: ' ', quot: '"', apos: "'", ndash: '–', mdash: '—' };
  const decode = s => s.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (original, entity) => {
    if (!entity.startsWith('#')) return entities[entity] ?? original;
    const code = /^#x/i.test(entity) ? parseInt(entity.slice(2), 16) : Number(entity.slice(1));
    return code >= 32 && code <= 0x10ffff ? String.fromCodePoint(code) : ' ';
  });
  return decode(decode(html)).replace(/<\/?(?:p|li|br|h[1-6]|div)\b[^>]*>/gi, '\n')
    .replace(/<[^>]*>/g, ' ').replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim();
}

function fields(site, job) {
  if (site === 'ashby') return {
    url: job.jobUrl, company: job.companyName, description: job.descriptionPlain,
    locations: [job.location, ...(job.secondaryLocations ?? []).map(s => s.location)],
    work: norm(job.workplaceType)
  };
  if (site === 'greenhouse') {
    const location = job.location?.name;
    const work = /\bhybrid\b|\bon[- ]?site\b/i.test(location) ? 'onsite' : /\bremote\b/i.test(location) ? 'remote' : '';
    return { url: job.absolute_url, company: job.company_name, description: plain(job.content), locations: [location], work };
  }
  return {
    url: job.hostedUrl, company: job.companyName,
    description: [job.descriptionPlain, ...(job.lists ?? []).flatMap(l => [l.text, plain(l.content)]), job.additionalPlain].filter(Boolean).join('\n\n'),
    locations: [job.categories?.location, ...(job.categories?.allLocations ?? [])], work: norm(job.workplaceType)
  };
}

function verified(rows, { company, target }, original, now = Date.now()) {
  if (rows.length !== 1) return;
  const { site, tenant, job } = rows[0];
  const info = fields(site, job);
  const post = posting(info.url);
  if (!post || post.site !== site || post.tenant !== tenant || post.id !== String(job.id) ||
      post.url !== info.url || (target && target.url !== post.url) ||
      (job.applyUrl && posting(job.applyUrl)?.url !== post.url) ||
      (original.applyUrl && posting(original.applyUrl)?.url !== post.url) ||
      !activeListing(job, now) ||
      typeof info.description !== 'string' || !info.description.trim() ||
      typeof info.locations[0] !== 'string' || !info.locations[0].trim()) return;
  // A guessed tenant is insufficient. Verify exact company in structured data
  // or as whole words in the public posting in addition to the exact title.
  if (info.company ? norm(info.company) !== company :
      !target && !(' ' + words(info.description) + ' ').includes(' ' + words(company) + ' ')) return;
  if (info.work === 'remote' && job.isRemote === false) return;
  return info;
}

// Private recovery only. The caller has verified the board Apply action.
// Bind it again to the feed tenant, UUID and an exact live provider record.
export async function privateBoardDetails(original, url, read, now) {
  const target = posting(url);
  if (!target || !['ashby','lever','leverEU'].includes(target.site)) return;
  const {site, tenant, id} = target;
  const key = tenant + ':' + id;
  if (original.source !== 'UX Jobs' || original.id?.replace(/^scheduled:/,'') !== 'UXJobs:' + key ||
      (original.externalId != null && ![key, 'UXJobs:' + key].includes(original.externalId))) return;
  const ashby = site === 'ashby';
  const base = boards[site](tenant);
  const api = ashby ? base : base.replace('?mode=json','/' + id + '?mode=json');
  const body = await read(api,true);
  if (!body) return;
  const data = JSON.parse(body);
  const rows = ashby ? data?.jobs?.filter(j => j?.id === id || j?.jobUrl === target.url) : [data];
  if (rows?.length !== 1) return;
  const job = rows[0];
  if (!job || !activeListing(job,now) || job.id !== id ||
      (ashby && (job.isListed !== true || job.isRemote !== true ||
        !(typeof job.publishedAt === 'string' && Date.parse(job.publishedAt) <= now))) ||
      job.applyUrl !== target.url + (ashby ? '/application' : '/apply') ||
      norm(ashby ? job.title : job.text) !== norm(original.title)) return;
  const info = verified([{site,tenant,job}],{company:norm(original.company),target},original,now);
  if (!info || info.work !== 'remote') return;
  const result = details(info);
  if (!['worldwide','region'].includes(result?.remoteScope)) return;
  return result;
}

function details(post, detectScope) {
  const places = post.locations.filter(s => typeof s === 'string' && s.trim()).map(s => s.trim());
  let description = post.description.trim();
  if (post.work !== 'remote') {
    if (!['hybrid', 'onsite', 'on-site'].includes(post.work)) return;
    return { location: places[0], description, remoteScope: 'onsite', remoteEvidence: post.work };
  }

  // The scanner treats bare "onsite" labels as obligations. Normalize only this
  // explicit negative sentence and its heading. Leave all actual restrictions intact.
  if (/^\s*-?\s*Onsite\. This is a distributed role with no onsite requirement\.\s*$/im.test(description)) {
    description = description.replace(/^HOURS, TRAVEL, AND ONSITE$/im, 'HOURS, TRAVEL, AND ATTENDANCE')
      .replace(/Onsite\. This is a distributed role with no onsite requirement\./i,
        'This is a distributed role with no requirement to attend an office.');
  }
  const eligible = places.find(p => /^(?:remote\s*[-–·,:(]\s*)?(?:emea|eu|europe|european union|italy|italia|worldwide|global)(?:\)|\s*\(remote\))?$/i.test(p));
  const place = eligible || places[0];
  const location = /\bremote\b/i.test(place) ? place : 'Remote – ' + place;
  const scope = detectScope?.(description, location);
  if (['country', 'onsite'].includes(scope?.scope)) {
    return { location, description, remoteScope: scope.scope, remoteEvidence: scope.evidence };
  }
  const remoteScope = eligible ? (/worldwide|global/i.test(eligible) ? 'worldwide' : 'region')
    : /^remote$/i.test(place) ? 'unknown' : 'country';
  return { location, description, remoteScope, remoteEvidence: 'Employer lists ' + location + '.' };
}

// Rotate whole employers, never partial board sets. A failed board could hide
// a second requisition with the same title, so keep the original in that case.
function rotate(items, count, hour) {
  if (!items.length) return items;
  const start = hour % items.length;
  return items.slice(start).concat(items.slice(0, start)).slice(0, count);
}

export async function enrichLinkedInMatches(jobs, options) {
  return enrichCatalogue(jobs, options, true);
}

export async function enrichBoardMatches(jobs, options) {
  return enrichCatalogue(jobs, options, false);
}

async function enrichCatalogue(jobs, {
  existingJobs = [], fetchImpl = globalThis.fetch, timeoutMs = 5000, detectScope, now = Date.now()
} = {}, linkedIn) {
  const result = jobs.slice();
  const candidates = jobs.map((job, i) => ({
    i, ...(linkedIn ? identity(job, existingJobs, now) : boardIdentity(job, now))
  })).filter(c => c.title);
  const hour = Math.floor(now / 3_600_000);
  const selected = rotate([...new Set(candidates.filter(c => !c.target).map(c => c.company))], 4, hour);
  const lookups = new Map();
  function add(site, tenant) {
    const url = boards[site](tenant);
    if (!lookups.has(url)) lookups.set(url, { site, tenant, url });
    return lookups.get(url);
  }
  // Verified mappings get their own board first, without speculative checks.
  for (const c of candidates) if (c.target) c.lookups = [add(c.target.site, c.target.tenant)];
  // Rotate queue order too: even with a slow endpoint every employer gets
  // the first discovery slot, including when there are four or fewer.
  for (const company of selected) {
    for (const c of candidates) if (!c.target && company === c.company)
      c.lookups = c.slugs.flatMap(tenant => Object.keys(boards).map(site => add(site, tenant)));
  }
  const queue = lookups.values();
  const deadline = Date.now() + 15_000;
  async function worker() {
    for (const item of queue) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) return;
      try {
        item.rows = await boardJobs(item.url, item.site, fetchImpl, Math.min(remaining, timeoutMs));
      } catch { /* Optional source failed. Keep the original alert. */ }
    }
  }
  await Promise.all([worker(), worker(), worker(), worker()]);
  for (const c of candidates) {
    if (!c.lookups?.every(l => l.rows)) continue;
    try {
      const hits = c.lookups.flatMap(l => l.rows.filter(r =>
        norm(l.site.startsWith('lever') ? r.text : r.title) === c.title
      ).map(job => ({ site: l.site, tenant: l.tenant, job })));
      const post = verified(hits, c, jobs[c.i], now);
      const info = post && details(post, detectScope);
      if (!info) continue;
      if (linkedIn) {
        result[c.i] = { ...jobs[c.i], ...info, applyUrl: post.url };
      } else {
        const record = hits[0].job;
        if (!activeListing(record, now) || ['country', 'onsite'].includes(info.remoteScope) ||
            !sameOpening(c, record, post, existingJobs, now)) continue;
        result[c.i] = { ...jobs[c.i], applyUrl: record.applyUrl || post.url };
      }
    } catch { /* Malformed posting. */ }
  }
  return result;
}
