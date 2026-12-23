import assert from 'node:assert/strict';
import {
  ADZUNA_CREDENTIALS_KEY,
  ADZUNA_LAST_FETCH_KEY,
  adzunaJobToJob,
  fetchAdzuna,
  readAdzunaCredentials,
  saveAdzunaCredentials
} from '../src/lib/sources.ts';
import { italyRemoteEligibility } from '../src/lib/scoring.ts';

// Minimal browser storage so the credential and rate-limit paths run under Node.
const storage = new Map<string, string>();
(globalThis as unknown as { window: unknown }).window = {
  localStorage: {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, String(value)),
    removeItem: (key: string) => storage.delete(key)
  }
};

// --- Missing and invalid credentials -------------------------------------
assert.equal(readAdzunaCredentials(), undefined, 'no credentials are read from an empty browser');
assert.deepEqual(await fetchAdzuna(['instructional designer']), [], 'the source is skipped without credentials');
saveAdzunaCredentials({ appId: 'id-only' });
assert.equal(readAdzunaCredentials(), undefined, 'half a credential pair is treated as missing');
assert.equal(storage.has(ADZUNA_CREDENTIALS_KEY), false, 'an incomplete pair is cleared, never stored');

// --- Credentials stay out of the request URL -----------------------------
saveAdzunaCredentials({ appId: 'my-app-id', appKey: 'my-app-key' });
assert.deepEqual(readAdzunaCredentials(), { appId: 'my-app-id', appKey: 'my-app-key' });

const originalFetch = globalThis.fetch;
let requestedUrl = '';
let requestedBody: Record<string, unknown> = {};
globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
  requestedUrl = String(url);
  requestedBody = JSON.parse(String(init?.body ?? '{}'));
  return new Response(JSON.stringify({
    jobs: [
      { id: 'a', title: 'Instructional Designer', company: 'Co', location: 'Milan', market: 'Italy', url: 'https://www.adzuna.it/land/ad/a', description: 'Remote.' },
      { id: 'a-dup', title: 'Instructional Designer (repeat)', company: 'Co', location: 'Milan', market: 'Italy', url: 'https://www.adzuna.it/land/ad/a', description: 'Remote.' },
      { id: 'b', title: 'Learning Designer', company: 'Co2', location: 'Rome', market: 'Italy', url: 'https://www.adzuna.it/land/ad/b', description: 'Remote.' }
    ]
  }), { status: 200 });
}) as typeof fetch;
storage.delete(ADZUNA_LAST_FETCH_KEY);
const fetched = await fetchAdzuna(['instructional designer', 'learning designer']);
globalThis.fetch = originalFetch;

assert.equal(requestedUrl.includes('my-app-key'), false, 'the app key never appears in a URL');
assert.equal(requestedUrl.includes('my-app-id'), false, 'the app id never appears in a URL');
assert.equal(requestedBody.appKey, 'my-app-key', 'the key travels in the POST body');
assert.equal(requestedBody.appId, 'my-app-id', 'the id travels in the POST body');
assert.equal(fetched.length, 2, 'ads with the same redirect URL are collapsed');
assert.ok(storage.get(ADZUNA_LAST_FETCH_KEY), 'the refresh time is recorded for rate limiting');
assert.deepEqual(await fetchAdzuna(['instructional designer']), [], 'a second refresh inside the interval is skipped');

// --- Country separation ---------------------------------------------------
const base = {
  id: 'x1', title: 'Instructional Designer', company: 'Co',
  description: 'This role is fully remote.', url: 'https://www.adzuna.com/land/ad/x1'
};
const us = adzunaJobToJob({ ...base, location: 'Austin', market: 'United States', marketDomain: 'https://www.adzuna.com/' });
const uk = adzunaJobToJob({ ...base, id: 'x2', url: 'https://www.adzuna.co.uk/land/ad/x2', location: 'London', market: 'United Kingdom', marketDomain: 'https://www.adzuna.co.uk/' });
const ca = adzunaJobToJob({ ...base, id: 'x3', url: 'https://www.adzuna.ca/land/ad/x3', location: 'Toronto', market: 'Canada', marketDomain: 'https://www.adzuna.ca/' });
const it = adzunaJobToJob({ ...base, id: 'x4', url: 'https://www.adzuna.it/land/ad/x4', location: 'Milano', market: 'Italy', marketDomain: 'https://www.adzuna.it/', description: 'Fully remote, work from anywhere.' });

assert.ok(us && uk && ca && it, 'every ad with a title and an http(s) URL is kept');
assert.equal(italyRemoteEligibility(us).eligible, false, 'a US-market ad is not Italy eligible');
assert.equal(italyRemoteEligibility(uk).eligible, false, 'a UK-market ad is not Italy eligible');
assert.equal(italyRemoteEligibility(ca).eligible, false, 'a Canada-market ad is not Italy eligible');
assert.equal(italyRemoteEligibility(it).eligible, true, 'an Italy-market worldwide-remote ad is eligible');

// --- Attribution, salary, contract and dates ------------------------------
assert.equal(us.source, 'Adzuna');
assert.equal(us.sourceUrl, 'https://www.adzuna.com/', 'the market domain is the attribution link');
assert.equal(it.sourceUrl, 'https://www.adzuna.it/');
const rich = adzunaJobToJob({
  ...base, id: 'rich', location: 'Roma', market: 'Italy', marketDomain: 'https://www.adzuna.it/',
  salary: '32000 – 38000', contractType: 'permanent', contractTime: 'full_time', category: 'Teaching Jobs',
  postedAt: '2024-01-05T10:00:00Z'
});
assert.ok(rich);
assert.equal(rich.salary, '32000 – 38000', 'the salary range is preserved');
assert.equal(rich.postedAt, '2024-01-05T10:00:00Z', 'an old ad keeps its date so recency scoring applies');
assert.ok(rich.tags.includes('permanent') && rich.tags.includes('Teaching Jobs'), 'contract and category become tags');

// --- Redirect safety ------------------------------------------------------
assert.equal(adzunaJobToJob({ ...base, url: 'javascript:alert(1)' }), undefined, 'a non-http URL is dropped');
assert.equal(adzunaJobToJob({ ...base, url: '' }), undefined, 'an ad without a URL is dropped rather than given an invented one');
assert.equal(adzunaJobToJob({ ...base, title: '' }), undefined, 'an ad without a title is dropped');

console.log('adzuna checks passed');
