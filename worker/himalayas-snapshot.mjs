// Only the scheduled scanner contacts Himalayas. The published snapshot is
// already limited to the supported role families and eligible locations.
// Caller-supplied terms never affect the URL, cache key or upstream activity.
const endpoint = 'https://gmphub.github.io/jobpilot/automation/himalayas.json';
const minute = 60_000;
const staleAfter = 180 * minute;
const reasons = ['rate-limit', 'unavailable', 'invalid'];
let cached, refreshing, nextCheck = 0;

function iso(value) {
  return typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(value) &&
    Number.isFinite(Date.parse(value));
}

function validJob(job) {
  if (![job?.title, job?.description, job?.guid].every(x => typeof x === 'string' && x.trim())) return false;
  const target = job.applicationLink || job.guid;
  if (typeof target !== 'string') return false;
  try {
    const url = new URL(target);
    if (url.protocol !== 'https:' || url.username || url.password) return false;
  } catch { return false; }
  // The upstream schema uses Unix seconds, including for expiryDate.
  for (const value of [job.pubDate, job.expiryDate]) {
    if (value != null && (!Number.isSafeInteger(value) || value < 0 || value >= 1e11)) return false;
  }
  for (const list of [job.locationRestrictions, job.categories, job.parentCategories, job.seniority]) {
    if (list != null && !(Array.isArray(list) && list.every(x => typeof x === 'string'))) return false;
  }
  return true;
}

function parse(snapshot, now) {
  if (snapshot?.version !== 1 || snapshot.source !== 'Himalayas' ||
      !['ok', 'partial'].includes(snapshot.status) ||
      !iso(snapshot.checkedAt) || Date.parse(snapshot.checkedAt) > now + 5 * minute ||
      !(iso(snapshot.fetchedAt) || (snapshot.fetchedAt === null && snapshot.status === 'partial')) ||
      Date.parse(snapshot.fetchedAt) > Date.parse(snapshot.checkedAt) + 5 * minute ||
      (snapshot.reason !== undefined && !reasons.includes(snapshot.reason)) ||
      (snapshot.retryAt !== undefined && !iso(snapshot.retryAt)) ||
      !Number.isSafeInteger(snapshot.nextPage) || snapshot.nextPage < 1 ||
      !Array.isArray(snapshot.jobs)) throw Error('Invalid snapshot');
  const jobs = snapshot.jobs.filter(validJob);
  if (jobs.length !== snapshot.jobs.length) {
    if (!jobs.length) throw Error('Invalid listings');
    return {...snapshot, jobs, status: 'partial', reason: 'invalid'};
  }
  return snapshot;
}

function visible(snapshot, now) {
  const {source, fetchedAt, checkedAt, retryAt} = snapshot;
  const stale = now - Date.parse(checkedAt) > staleAfter || now - Date.parse(fetchedAt) > staleAfter;
  const partial = stale || snapshot.status === 'partial';
  return {
    source, fetchedAt, checkedAt, status: partial ? 'partial' : 'ok',
    ...(partial ? {reason: snapshot.reason || 'unavailable'} : {}),
    ...(partial && Date.parse(retryAt) > now ? {retryAt} : {}),
    jobs: snapshot.jobs.filter(job => job.expiryDate == null || job.expiryDate * 1000 > now)
  };
}

async function refresh() {
  let reason = 'unavailable';
  try {
    const response = await fetch(endpoint, {
      // The pinned Workers runtime rejects redirect: 'error' before making a request.
      // A manual redirect yields a non-OK response, so we never follow another host.
      headers: {Accept: 'application/json'}, redirect: 'manual', signal: AbortSignal.timeout(10_000)
    });
    if (response.status === 429) reason = 'rate-limit';
    if (!response.ok) throw Error('Missing publication');
    reason = 'invalid';
    const data = parse(await response.json(), Date.now());
    if (cached && Date.parse(data.checkedAt) < Date.parse(cached.checkedAt)) {
      reason = 'unavailable';
      throw Error('Older publication');
    }
    // A degraded empty response is no evidence that earlier roles closed.
    if (data.status === 'partial' && !data.jobs.length && cached?.jobs.length) {
      cached = {...data, fetchedAt: cached.fetchedAt, jobs: cached.jobs};
    } else {
      cached = data;
    }
  } catch {
    if (cached) cached = {...cached, status: 'partial', reason};
  }
  const now = Date.now();
  const result = cached && visible(cached, now);
  nextCheck = now + (result?.status === 'ok' && result.jobs.length ? 3 : 1) * minute;
}

export async function fetchHimalayasSnapshot() {
  if (Date.now() >= nextCheck) {
    refreshing ??= refresh().finally(() => { refreshing = undefined; });
    await refreshing;
  }
  if (!cached) throw Error('Himalayas snapshot unavailable or invalid.');
  return visible(cached, Date.now());
}
