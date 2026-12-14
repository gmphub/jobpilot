import assert from 'node:assert/strict';
// @ts-expect-error — plain ESM script without type declarations.
import * as n from '../public/automation/notify.mjs';
import { readFileSync } from 'node:fs';
import { isItalyEligibleRemote } from '../src/lib/scoring.ts';

const job = (id: string, score: number, over: Record<string, unknown> = {}) => ({
  id, score, title: `Role ${id}`, company: `Company ${id}`, location: 'Remote', url: `https://example.test/${id}`, source: 'Test', ...over
});

// --- new-job detection --------------------------------------------------
const previous = [job('old1', 80), job('old2', 70, { company: 'Acme Corp', title: 'Learning Designer' })];
const current = [
  job('old1', 90),                                                    // seen by id -> not new
  job('renamed', 75, { company: 'ACME corp', title: 'Learning  Designer!' }), // same role, new id -> not new
  job('new1', 85), job('new2', 61), job('low', 59), job('edge', 60)
];
assert.deepEqual(n.newJobsSince(current, previous, 60).map((j: any) => j.id), ['new1', 'new2', 'edge'], 'only new + >= threshold, best first');
assert.equal(n.newJobsSince(current, current, 0).length, 0, 'identical snapshots -> nothing new');
assert.equal(n.newJobsSince([{ ...job('o', 0), score: { total: 70 } }], [], 60).length, 1, 'object-shaped scores are understood');

// --- eligibility: never looser than the app --------------------------------
const li = (location: string, over: Record<string, unknown> = {}) => job('li', 80, { source: 'LinkedIn alert', location, remoteScope: 'unknown', description: 'LinkedIn job alert match.', remoteEvidence: '', ...over });
assert.equal(n.eligibleForDigest(li('Austin, TX')), false, 'US city, no remote-for-Italy evidence');
assert.equal(n.eligibleForDigest(li('San Diego, CA (On-site)', { remoteScope: 'onsite' })), false);
assert.equal(n.eligibleForDigest(li('United States')), false);
assert.equal(n.eligibleForDigest(li('Trumbull, CT (Remote)')), false, '"(Remote)" alone is not Italy-eligible');
assert.equal(n.eligibleForDigest(li('Remote, Europe')), true);
assert.equal(n.eligibleForDigest(li('Milan, Lombardy, Italy')), false, 'an on-site Milan role is not remote-eligible');
assert.equal(n.eligibleForDigest(li('Remote, Italy')), true);
assert.equal(n.eligibleForDigest(li('Worldwide')), true);
assert.equal(n.eligibleForDigest(li('Remote, United States only')), false);
assert.equal(n.eligibleForDigest(job('w', 80, { remoteScope: 'worldwide', location: 'Anywhere', description: 'Fully remote.', remoteEvidence: '' })), true);
assert.equal(n.eligibleForDigest(job('c', 80, { remoteScope: 'country', location: 'Germany', description: 'x', remoteEvidence: '' })), false);

const asApp = (j: any) => ({ remoteScope: 'unknown', location: '', description: '', remoteEvidence: '', ...j });
const live = JSON.parse(readFileSync(new URL('../public/automation/jobs.json', import.meta.url), 'utf8')).jobs as any[];
const fixtures = [
  ...live,
  li('Austin, TX'), li('Remote, Europe'), li('Milan, Italy'), li('Worldwide'), li('Remote, United States only'),
  job('x1', 80, { remoteScope: 'region', location: 'EMEA', description: 'Remote across EMEA', remoteEvidence: 'EMEA' }),
  job('x2', 80, { remoteScope: 'region', location: 'APAC', description: 'Remote across APAC', remoteEvidence: '' }),
  job('x3', 80, { remoteScope: 'unknown', location: 'Berlin', description: 'Office based', remoteEvidence: '' }),
  job('x4', 80, { remoteScope: 'unknown', location: 'Anywhere', description: 'Remote, US only', remoteEvidence: '' })
];
let digestOnly = 0;
for (const j of fixtures) {
  if (n.eligibleForDigest(j) && !isItalyEligibleRemote(asApp(j))) digestOnly += 1;
}
assert.equal(digestOnly, 0, 'digest eligibility must be a subset of the app rule (no job the app hides may be announced)');
assert.ok(live.some((j) => j.source === 'LinkedIn alert' && !n.eligibleForDigest(j)), 'live feed: some LinkedIn alert jobs are correctly held back');

// the digest itself applies it
const gated = await n.runNotify({ current: { jobs: [li('Austin, TX', { id: 'a', score: 90 }), li('Remote, Europe', { id: 'b', score: 80 })] }, previous: { jobs: [] }, env: { NTFY_TOPIC: 't' }, force: true, fetchImpl: async () => ({ ok: true, status: 200 }), log: () => {} });
assert.equal(gated.newCount, 1);
assert.match(gated.digestText, /Remote, Europe/);
assert.doesNotMatch(gated.digestText, /Austin/);

// --- schedule ------------------------------------------------------------
assert.equal(n.digestDue(new Date('2026-12-15T07:20:00Z'), 7, false), true);
assert.equal(n.digestDue(new Date('2026-12-15T08:20:00Z'), 7, false), false);
assert.equal(n.digestDue(new Date('2026-12-15T13:00:00Z'), 7, true), true, '--force overrides');

// --- token health --------------------------------------------------------
const at = (d: string) => new Date(`${d}T12:00:00Z`);
assert.equal(n.tokenHealth({ mintedOn: '2026-12-14', now: at('2026-12-15') }).level, 'ok');
assert.equal(n.tokenHealth({ mintedOn: '2026-12-14', now: at('2026-12-18') }).level, 'ok', 'day 4: still fine (3 days left)');
const warn = n.tokenHealth({ mintedOn: '2026-12-14', now: at('2026-12-19') });
assert.equal(warn.level, 'warn', 'day 5: warn (2 days left)');
assert.equal(warn.daysLeft, 2);
assert.equal(warn.expiresOn, '2026-12-21');
assert.match(warn.message, /gmail-refresh-token\.mjs/);
assert.match(warn.message, /GMAIL_TOKEN_MINTED_ON/);
assert.equal(n.tokenHealth({ mintedOn: '2026-12-14', now: at('2026-12-20') }).daysLeft, 1);
assert.equal(n.tokenHealth({ mintedOn: '2026-12-14', now: at('2026-12-21') }).level, 'expired', 'expiry day: treat as expired');
assert.equal(n.tokenHealth({ mintedOn: '2026-12-14', now: at('2026-12-30') }).level, 'expired');
assert.equal(n.tokenHealth({ now: at('2026-12-15') }).level, 'unknown', 'no minted date -> no false alarms');
assert.equal(n.tokenHealth({ mintedOn: 'garbage', now: at('2026-12-15') }).level, 'unknown');
assert.equal(n.tokenHealth({ mintedOn: '2026-12-14', now: at('2026-12-15'), linkedInStatus: 'token-expired' }).level, 'expired', 'Google rejection beats the calendar');
assert.equal(n.tokenHealth({ linkedInStatus: 'not-configured', now: at('2026-12-15') }).level, 'unknown');

// --- LinkedIn state from the published feed health -------------------------
assert.equal(n.linkedInStatusFromFeed({ sources: [{ name: 'LinkedIn alert', status: 'ok' }] }), 'ok');
assert.equal(n.linkedInStatusFromFeed({ sources: [{ name: 'LinkedIn alert', status: 'error', message: 'Gmail token refresh failed: invalid_grant' }] }), 'token-expired');
assert.equal(n.linkedInStatusFromFeed({ sources: [{ name: 'LinkedIn alert', status: 'error', message: 'Gmail API /messages failed: HTTP 500' }] }), 'error');
assert.equal(n.linkedInStatusFromFeed({ sources: [{ name: 'Jobicy', status: 'ok' }] }), 'not-configured');
assert.equal(n.linkedInStatusFromFeed({ jobs: [] }), 'not-configured', 'older feeds without a sources block');
assert.equal(n.linkedInStatusFromFeed(null), 'not-configured');

// --- formatting ----------------------------------------------------------
const many = Array.from({ length: 25 }, (_, i) => job(`j${i}`, 90 - i, { title: 'T'.repeat(300), company: 'C'.repeat(300), location: 'L'.repeat(300) }));
const text = n.formatDigest(many, { minScore: 60 });
assert.ok(text.length <= 3800, 'fits a Telegram message');
assert.match(text, /25 new matches/);
assert.match(text, /\+15 more in the app/);
assert.match(n.formatDigest([job('a', 80)], { firstRun: true }), /first digest/);
assert.match(n.formatDigest([job('a', 80)]), /1 new match \(/);
assert.match(n.digestMarkdown([job('a', 80)]), /<https:\/\/example\.test\/a>/);

// --- channels + orchestration (mocked network) -----------------------------
const calls: { url: string; init: any }[] = [];
const ok = async (url: any, init: any) => { calls.push({ url: String(url), init }); return { ok: true, status: 200 }; };
const quiet = () => {};
const env = { TELEGRAM_BOT_TOKEN: 'SECRETTOKEN', TELEGRAM_CHAT_ID: '42', NTFY_TOPIC: 'topic-xyz', GMAIL_TOKEN_MINTED_ON: '2026-12-14' };
const feed = { jobs: [job('new1', 85), job('low', 10)], sources: [{ name: 'LinkedIn alert', status: 'ok' }] };

// Not the digest hour: nothing is sent, but the alert state is still reported
let r = await n.runNotify({ current: feed, previous: { jobs: [] }, env, now: new Date('2026-12-19T12:00:00Z'), fetchImpl: ok, log: quiet });
assert.equal(r.due, false);
assert.equal(calls.length, 0, 'no hourly noise');
assert.equal(r.alert.level, 'warn');

// LinkedIn not configured at all: the calendar never produces token alerts
const unconfigured = await n.runNotify({ current: { jobs: [job('z', 80)], sources: [{ name: 'Jobicy', status: 'ok' }] }, previous: { jobs: [] }, env, now: new Date('2026-12-19T12:00:00Z'), fetchImpl: ok, log: quiet });
assert.equal(unconfigured.alert, null, 'no importer, no token reminders');

// Digest hour with new jobs: both channels, alert added
r = await n.runNotify({ current: feed, previous: { jobs: [] }, env, now: new Date('2026-12-19T07:10:00Z'), fetchImpl: ok, log: quiet });
assert.deepEqual(r.sent.sort(), ['ntfy', 'ntfy:alert', 'telegram', 'telegram:alert']);
assert.equal(r.newCount, 1);
const tg = calls.filter((c) => c.url.startsWith('https://api.telegram.org/botSECRETTOKEN/sendMessage'));
assert.equal(tg.length, 2);
assert.equal(JSON.parse(tg[0].init.body).chat_id, '42');
assert.equal(JSON.parse(tg[0].init.body).disable_web_page_preview, true);
assert.ok(calls.some((c) => c.url === 'https://ntfy.sh/topic-xyz'));

// Nothing new: no digest, no spam; alert still goes (it is separately conditional)
calls.length = 0;
r = await n.runNotify({ current: feed, previous: feed, env, now: new Date('2026-12-15T07:10:00Z'), fetchImpl: ok, log: quiet });
assert.equal(r.newCount, 0);
assert.equal(r.sent.length, 0, 'token fine on 12-15 and nothing new -> silence');
assert.equal(calls.length, 0);

// First run (no previous snapshot) flags it as a first digest
r = await n.runNotify({ current: feed, previous: null, env: { NTFY_TOPIC: 't' }, now: new Date('2026-12-15T07:10:00Z'), fetchImpl: ok, log: quiet });
assert.match(r.digestText, /first digest/);

// Dry run sends nothing; no channels configured sends nothing and does not crash
calls.length = 0;
r = await n.runNotify({ current: feed, previous: null, env, force: true, dryRun: true, fetchImpl: ok, log: quiet });
assert.equal(calls.length, 0);
r = await n.runNotify({ current: feed, previous: null, env: {}, force: true, fetchImpl: ok, log: quiet });
assert.deepEqual(r.sent, []);

// A failing channel is logged without leaking the bot token, and does not block the other channel
const logs: string[] = [];
const flaky = async (url: any) => (String(url).includes('telegram') ? { ok: false, status: 401 } : { ok: true, status: 200 });
r = await n.runNotify({ current: feed, previous: null, env, force: true, fetchImpl: flaky, log: (m: string) => logs.push(m) });
assert.ok(r.sent.includes('ntfy'));
assert.ok(!r.sent.includes('telegram'));
assert.ok(logs.some((m) => /Telegram send failed: HTTP 401/.test(m)));
assert.ok(!logs.join('\n').includes('SECRETTOKEN'), 'bot token must never reach logs');

// Expired token produces a high-priority ntfy alert
calls.length = 0;
const expiredFeed = { jobs: [], sources: [{ name: 'LinkedIn alert', status: 'error', message: 'Gmail token refresh failed: invalid_grant (refresh token revoked or expired)' }] };
r = await n.runNotify({ current: expiredFeed, previous: { jobs: [] }, env: { NTFY_TOPIC: 't' }, force: true, fetchImpl: ok, log: quiet });
assert.equal(r.alert.level, 'expired');
assert.equal(calls[0].init.headers.Priority, 'high');

console.log('notify checks passed');
