import assert from 'node:assert/strict';

const originalFetch = globalThis.fetch;
const originalNow = Date.now;
let now = Date.parse('2026-01-08T12:00:00Z');
const iso = (offset = 0) => new Date(now + offset).toISOString();
const minute = 60_000;
const advance = (minutes = 1) => { now += minutes * minute; };
const endpoint = 'https://gmphub.github.io/jobpilot/automation/himalayas.json';
const jobs = [{
  guid: 'it',
  title: 'Learning Experience Designer',
  companyName: 'Sample Co',
  description: 'Remote role.',
  applicationLink: 'https://example.test/role?a=1&b=2#apply',
  locationRestrictions: ['Italy'],
  pubDate: now / 1000 - 7200,
  expiryDate: now / 1000 + 86400
}, {
  guid: 'https://example.test/worldwide',
  title: 'Instructional Designer',
  description: 'Worldwide role.',
  locationRestrictions: []
}];
const snapshot = (patch = {}) => ({
  version: 1, source: 'Himalayas', fetchedAt: iso(), checkedAt: iso(),
  status: 'ok', nextPage: 2, jobs, ...patch
});
let respond = () => new Response(null, {status: 404});
const requests = [];
Date.now = () => now;
globalThis.fetch = async (input, options) => {
  requests.push(String(input));
  assert.equal(String(input), endpoint);
  assert.equal(options.redirect, 'manual');
  return respond();
};

try {
  const worker = (await import('../worker/relay.mjs')).default;
  const {handleRelay} = await import('../server/index.cjs');
  const route = query => new URL('https://relay.test/api/relay/himalayas?' + query);
  const local = () => handleRelay(route('term=product&term=design&country=US&url=https://invalid.test'));
  const cloud = async (query = 'terms=learning,training', expected = 200) => {
    const response = await worker.fetch(new Request(route(query)));
    assert.equal(response.status, expected);
    return response.json();
  };

  // No usable publication yet. Do not retry per term or fall back to the provider.
  const missing = await cloud('term=one', 502);
  assert.equal(missing.status, 'error');
  await assert.rejects(local(), /Himalayas snapshot/);
  assert.equal(requests.length, 1);
  advance();
  respond = () => Response.redirect('https://invalid.test/other');
  await cloud('term=redirected', 502);
  assert.equal(requests.length, 2);
  for (const bad of [
    {source: 'Other'}, {version: 2}, {nextPage: -1}, {status: 'live'}, {jobs: {}},
    {checkedAt: 'bad'}, {fetchedAt: null}, {retryAt: 'tomorrow'},
    {jobs: [{...jobs[0], applicationLink: 'javascript:alert(1)'}]},
    {jobs: [{...jobs[0], expiryDate: now}]}
  ]) {
    advance();
    respond = () => Response.json(snapshot(bad));
    await assert.rejects(local(), /Himalayas snapshot/);
  }

  advance();
  respond = () => Response.json(snapshot({checkedAt: iso(3600000)}));
  await cloud('term=future-clock', 502);
  advance();
  const expiring = {...jobs[0], guid: 'soon', expiryDate: now / 1000 + 60};
  const expired = {...jobs[0], guid: 'expired', expiryDate: now / 1000};
  const published = snapshot({jobs: [...jobs, expiring, expired]});
  const before = requests.length;
  let release;
  respond = () => new Promise(resolve => { release = () => resolve(Response.json(published)); });
  const readers = [cloud('term=one'), cloud('term=two'), local(), local()];
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(requests.length, before + 1);
  release();
  for (const value of await Promise.all(readers)) {
    assert.equal(value.source, 'Himalayas');
    assert.equal(value.status, 'ok');
    assert.equal(value.fetchedAt, published.fetchedAt);
    assert.deepEqual(value.jobs, [...jobs, expiring]);
  }
  advance();
  assert.deepEqual((await local()).jobs, jobs, 'expiry is rechecked even on a cache hit');
  assert.equal(requests.length, before + 1);

  advance(2);
  for (const [failure, reason] of [
    [() => { throw Error('offline'); }, 'unavailable'],
    [() => new Response(null, {status: 429}), 'rate-limit'],
    [() => new Response('<html>missing</html>'), 'invalid'],
    [() => Response.json(snapshot({source: 'Other'})), 'invalid'],
    [() => Response.json(snapshot({checkedAt: iso(-5 * 3600000), fetchedAt: iso(-5 * 3600000)})), 'unavailable']
  ]) {
    respond = failure;
    const value = await cloud();
    assert.equal(value.status, 'partial');
    assert.equal(value.reason, reason);
    assert.deepEqual(value.jobs, jobs);
    assert.equal(value.fetchedAt, published.fetchedAt);
    advance();
  }

  const retryAt = iso(20 * minute);
  respond = () => Response.json(snapshot({status: 'partial', reason: 'rate-limit', fetchedAt: null, retryAt, jobs: []}));
  const partial = await local();
  assert.equal(partial.reason, 'rate-limit');
  assert.equal(partial.retryAt, retryAt);
  assert.deepEqual(partial.jobs, jobs);
  advance();
  respond = () => Response.json(snapshot({fetchedAt: iso(-4 * 3600000)}));
  assert.equal((await cloud()).status, 'partial', 'stale head is not a healthy scan');
  advance();
  respond = () => Response.json(snapshot({jobs: [jobs[0], {...jobs[1], locationRestrictions: 'bad'}]}));
  const usable = await local();
  assert.equal(usable.status, 'partial');
  assert.equal(usable.reason, 'invalid');
  assert.deepEqual(usable.jobs, [jobs[0]]);

  advance();
  respond = () => Response.json(snapshot({jobs: []}));
  const empty = await local();
  assert.equal(empty.status, 'ok');
  assert.deepEqual(empty.jobs, []);
  advance();
  respond = () => Response.json(snapshot());
  assert.deepEqual((await cloud()).jobs, jobs, 'an empty result does not pin the relay');
  assert.deepEqual([...new Set(requests)], [endpoint]);
  console.log('Both Himalayas relays passed snapshot, cache sharing, expiry, partial failure and recovery tests.');
} finally {
  Date.now = originalNow;
  globalThis.fetch = originalFetch;
}
