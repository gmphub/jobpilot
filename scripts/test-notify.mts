import assert from 'node:assert/strict';
// @ts-expect-error — plain ESM script without type declarations.
import * as n from '../public/automation/notify.mjs';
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
assert.equal(n.eligibleForDigest(li('Worldwide')), false, 'a bare worldwide label without a remote signal is not enough');
assert.equal(n.eligibleForDigest(li('Remote, Worldwide')), true, 'explicit remote worldwide location is eligible');
assert.equal(n.eligibleForDigest(li('Remote, United States only')), false);
assert.equal(n.eligibleForDigest(job('w', 80, { remoteScope: 'worldwide', location: 'Anywhere', description: 'Fully remote.', remoteEvidence: '' })), true);
assert.equal(n.eligibleForDigest(job('c', 80, { remoteScope: 'country', location: 'Germany', description: 'x', remoteEvidence: '' })), false);

// --- country-lock and on-site mirror of the hardened app rules --------------
const lock = (over: Record<string, unknown>) => job('lock', 80, { remoteScope: 'unknown', location: 'Remote', description: 'Remote role.', remoteEvidence: '', ...over });
assert.equal(n.eligibleForDigest(lock({ location: 'São Paulo, Brazil' })), false, 'non-European location is country-limited');
assert.equal(n.eligibleForDigest(lock({ location: 'US' })), false, 'a bare US location counts');
assert.equal(n.eligibleForDigest(lock({ location: 'Columbus, Ohio', description: 'Remote role open to candidates across Europe.', remoteEvidence: 'Remote across Europe.' })), true, 'a city containing "us" is not a US abbreviation when Europe eligibility is explicit');
assert.equal(n.eligibleForDigest(lock({ description: 'You are US-based.' })), false, '"US-based" is a country lock');
assert.equal(n.eligibleForDigest(lock({ description: 'Must be authorized to work in Canada.' })), false);
assert.equal(n.eligibleForDigest(lock({ description: 'Remote role at a global company serving users worldwide.' })), false, 'worldwide customers do not prove worldwide work eligibility');
assert.equal(n.eligibleForDigest(lock({ description: 'Remote role open to candidates across Europe.' })), true, 'explicit Europe remote eligibility is allowed');
assert.equal(n.eligibleForDigest(lock({ description: 'Remote within the United States.' })), false);
assert.equal(n.eligibleForDigest(lock({ title: 'Learning Designer (Remote - Canada)' })), false, 'country lock in the title');
assert.equal(n.eligibleForDigest(lock({ description: 'Hybrid role, remote across Europe.' })), false, 'on-site evidence vetoes a region');
assert.equal(n.eligibleForDigest(lock({ description: 'Office based in Milan.' })), false);
assert.equal(n.eligibleForDigest(lock({ location: 'Remote, Europe' })), true, 'Europe stays eligible');
assert.equal(n.eligibleForDigest(job('trm', 80, { title: 'Instructional Designer, OSINT Training – TRM Academy', remoteScope: 'region', location: 'EMEA, Argentina, Brazil, Canada, USA', description: 'This is a distributed role with no onsite requirement. Work business hours with overlap across US time zones.', remoteEvidence: 'Jobicy remote listing explicitly includes Europe/EMEA: EMEA, Argentina, Brazil, Canada, USA.' })), true, 'no onsite requirement must not suppress an explicitly EMEA-eligible remote role');
assert.equal(n.eligibleForDigest(lock({ location: 'Worldwide' })), true);

const asApp = (j: any) => ({ remoteScope: 'unknown', location: '', description: '', remoteEvidence: '', ...j });
// Inline fixtures only: a live-feed dependency once reddened CI whenever the feed briefly
// contained no LinkedIn entries (e.g. during a token-expiry week).
const fixtures = [
  li('Austin, TX'), li('Remote, Europe'), li('Milan, Italy'), li('Worldwide'), li('Remote, United States only'),
  job('x1', 80, { remoteScope: 'region', location: 'EMEA', description: 'Remote across EMEA', remoteEvidence: 'EMEA' }),
  job('x2', 80, { remoteScope: 'region', location: 'APAC', description: 'Remote across APAC', remoteEvidence: '' }),
  job('x3', 80, { remoteScope: 'unknown', location: 'Berlin', description: 'Office based', remoteEvidence: '' }),
  job('x4', 80, { remoteScope: 'unknown', location: 'Anywhere', description: 'Remote, US only', remoteEvidence: '' }),
  job('x5', 80, { remoteScope: 'worldwide', location: 'Anywhere', description: 'Fully distributed.', remoteEvidence: '' }),
  job('x6', 80, { remoteScope: 'region', location: 'Remote, EU', description: 'European team', remoteEvidence: 'EU' })
];
let digestOnly = 0;
for (const j of fixtures) {
  if (n.eligibleForDigest(j) && !isItalyEligibleRemote(asApp(j))) digestOnly += 1;
}
assert.equal(digestOnly, 0, 'digest eligibility must be a subset of the app rule (no job the app hides may be announced)');
assert.ok(fixtures.some((j) => n.eligibleForDigest(j)), 'some fixtures pass the gate');
assert.ok(fixtures.some((j) => !n.eligibleForDigest(j)), 'some fixtures are held back');

// the digest itself applies it
const gated = await n.runNotify({ current: { jobs: [li('Austin, TX', { id: 'a', score: 90 }), li('Remote, Europe', { id: 'b', score: 80 })] }, previous: null, env: { NTFY_TOPIC: 't' }, force: true, fetchImpl: async () => ({ ok: true, status: 200 }), log: () => {} });
assert.equal(gated.newCount, 1);
assert.match(gated.digestText, /Remote, Europe/);
assert.doesNotMatch(gated.digestText, /Austin/);

// An existing but EMPTY snapshot is not a first run: it usually means every source was down
// while the feed still committed, and diffing against it would re-announce the whole feed.
const emptyPrev = await n.runNotify({ current: { jobs: [li('Remote, Europe', { id: 'b', score: 80 })] }, previous: { jobs: [] }, env: { NTFY_TOPIC: 't' }, force: true, fetchImpl: async () => ({ ok: true, status: 200 }), log: () => {} });
assert.equal(emptyPrev.newCount, 0, 'an empty previous snapshot re-announces nothing');
assert.equal(emptyPrev.digestText, '');

// --- schedule ------------------------------------------------------------
assert.equal(n.digestDue(new Date('2026-12-15T07:20:00Z'), 7, false), true, 'the configured hour is due');
assert.equal(n.digestDue(new Date('2026-12-15T06:20:00Z'), 7, false), false, 'before the hour: not due');
assert.equal(n.digestDue(new Date('2026-12-15T08:20:00Z'), 7, false), true, 'a run delayed by GitHub still sends (>= the hour, no digest today yet)');
assert.equal(n.digestDue(new Date('2026-12-15T08:20:00Z'), 7, false, '2026-12-15'), false, 'a delayed run does not send twice on the same day');
assert.equal(n.digestDue(new Date('2026-12-16T08:20:00Z'), 7, false, '2026-12-15'), true, 'the next day is a new digest');
assert.equal(n.digestDue(new Date('2026-12-15T13:00:00Z'), 7, true), true, '--force overrides');
assert.equal(n.digestHourUtc({ DIGEST_HOUR_UTC: '9' }), 9);
assert.equal(n.digestHourUtc({ DIGEST_HOUR_UTC: '07:00' }), 7, 'a malformed hour falls back to 07 instead of disabling the digest');
assert.equal(n.digestHourUtc({ DIGEST_HOUR_UTC: '25' }), 7);
assert.equal(n.digestHourUtc({}), 7);
assert.equal(n.digestHourUtc({ DIGEST_HOUR_UTC: '' }), 7, 'GitHub Actions passes unset variables as empty strings');
assert.equal(n.digestHourUtc({ DIGEST_HOUR_UTC: '  ' }), 7);
assert.equal(n.digestHourUtc({ DIGEST_HOUR_UTC: '0' }), 0, 'an explicit midnight remains valid');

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
assert.equal(n.tokenHealth({ mintedOn: '2026-12-14', now: at('2026-12-25'), linkedInStatus: 'ok' }).level, 'ok', 'past the 7-day expectation but Google still accepts it (app is in Production)');
assert.equal(n.tokenHealth({ mintedOn: '2026-12-01', now: at('2026-12-15'), linkedInStatus: 'ok' }).level, 'ok');
assert.equal(n.tokenHealth({ mintedOn: '2026-12-01', now: at('2026-12-15') }).level, 'expired', 'no live evidence: the calendar still rules');
assert.equal(n.tokenHealth({ now: at('2026-12-15'), linkedInStatus: 'error' }).level, 'error', 'importer failures are surfaced');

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
assert.match(n.formatDigest([{ ...job('a', 80), url: undefined }]), /no direct link/, 'a job without a URL never renders undefined');
// Id-less or company-less jobs must not collapse into one "|" role key and hide each other
assert.equal(n.newJobsSince([{ ...job('n1', 80), company: undefined }, { ...job('n2', 80), title: undefined }], [], 60).length, 2);

// --- channels + orchestration (mocked network) -----------------------------
const calls: { url: string; init: any }[] = [];
const ok = async (url: any, init: any) => { calls.push({ url: String(url), init }); return { ok: true, status: 200 }; };
const quiet = () => {};
const env = { TELEGRAM_BOT_TOKEN: 'SECRETTOKEN', TELEGRAM_CHAT_ID: '42', NTFY_TOPIC: 'topic-xyz', GMAIL_TOKEN_MINTED_ON: '2026-12-14' };
const feed = { jobs: [job('new1', 85, { remoteScope: 'worldwide', location: 'Remote, Worldwide', description: 'Work from anywhere in the world.', remoteEvidence: 'Worldwide' }), job('low', 10)], sources: [{ name: 'LinkedIn alert', status: 'ok' }] };
assert.equal(n.eligibleForDigest(feed.jobs[0]), true, 'explicit worldwide feed record must pass the digest gate');

// An unset workflow variable must not consume the daily digest before 07 UTC.
const early = await n.runNotify({ current: feed, previous: null, env: { ...env, DIGEST_HOUR_UTC: '' }, now: new Date('2026-12-19T02:25:00Z'), fetchImpl: ok, log: quiet });
assert.equal(early.due, false);
assert.equal(calls.length, 0);

// Digest already sent today: nothing is sent again, but the alert state is still reported
let r = await n.runNotify({ current: feed, previous: { jobs: [] }, lastDigestDate: '2026-12-19', env, now: new Date('2026-12-19T12:00:00Z'), fetchImpl: ok, log: quiet });
assert.equal(r.due, false);
assert.equal(calls.length, 0, 'no hourly noise');
assert.equal(r.alert.level, 'warn');

// LinkedIn not configured at all: the calendar never produces token alerts
const unconfigured = await n.runNotify({ current: { jobs: [job('z', 80)], sources: [{ name: 'Jobicy', status: 'ok' }] }, previous: { jobs: [] }, env, now: new Date('2026-12-19T12:00:00Z'), fetchImpl: ok, log: quiet });
assert.equal(unconfigured.alert, null, 'no importer, no token reminders');

// Digest hour with new jobs: both channels, alert added (previous holds real jobs, so the
// new-vs-previous diff finds the one job that is genuinely new)
calls.length = 0;
r = await n.runNotify({ current: feed, previous: { jobs: [job('old', 50)] }, env, now: new Date('2026-12-19T07:10:00Z'), fetchImpl: ok, log: quiet });
assert.deepEqual(r.sent.sort(), ['ntfy', 'ntfy:alert', 'telegram', 'telegram:alert']);
assert.equal(r.newCount, 1);
const tg = calls.filter((c) => c.url.startsWith('https://api.telegram.org/botSECRETTOKEN/sendMessage'));
assert.equal(tg.length, 2);
assert.equal(JSON.parse(tg[0].init.body).chat_id, '42');
assert.equal(JSON.parse(tg[0].init.body).disable_web_page_preview, true);
assert.ok(calls.some((c) => c.url === 'https://ntfy.sh/topic-xyz'));

// Instant LinkedIn alerts replace only the LinkedIn portion of ntfy's job digest.
const instantEnv = { ...env, NTFY_LINKEDIN_INSTANT: 'true' };
const instantJobs = [
  li('Remote, Europe'),
  job('linkedin:1234567', 79, { remoteScope: 'worldwide' }),
  job('by-url', 78, { remoteScope: 'worldwide', url: 'https://www.linkedin.com/jobs/view/2345678/?trk=email' }),
  job('by-slug', 77, { remoteScope: 'worldwide', url: 'https://it.linkedin.com/comm/jobs/view/designer-3456789' })
];
const otherJob = job('other', 70, { remoteScope: 'worldwide', url: 'https://example.test/?ref=https://www.linkedin.com/jobs/view/4567890' });
const mixedJobs = [...instantJobs, otherJob];
const digestTime = new Date('2026-12-15T07:10:00Z');
const mixed = { current: { ...feed, jobs: mixedJobs }, previous: { jobs: previous }, now: digestTime, fetchImpl: ok, log: quiet };
calls.length = 0;
r = await n.runNotify({ ...mixed, env: instantEnv });
assert.deepEqual(r.sent, ['telegram', 'ntfy']);
assert.equal(r.newCount, mixedJobs.length);
assert.equal(r.digestText, n.formatDigest(mixedJobs, { now: digestTime }));
assert.equal(r.markdown, n.digestMarkdown(mixedJobs, { now: digestTime }), 'email still includes all jobs');
assert.equal(JSON.parse(calls[0].init.body).text, 'JobPilot digest\n\n' + r.digestText);
assert.equal(calls[1].init.body, n.formatDigest([otherJob], { now: digestTime }), 'ntfy count and numbering reflect only the remaining jobs');

for (const normalEnv of [env, { ...env, NTFY_LINKEDIN_INSTANT: 'false' }]) {
  calls.length = 0;
  r = await n.runNotify({ ...mixed, env: normalEnv });
  assert.equal(calls[1].init.body, r.digestText, 'without instant alerts ntfy receives the full digest');
}

// Even a forced run suppresses an empty ntfy job digest, while preserving token warnings.
calls.length = 0;
r = await n.runNotify({ ...mixed, current: { ...feed, jobs: instantJobs }, env: instantEnv, force: true, now: new Date('2026-12-19T02:25:00Z') });
assert.equal(r.due, true);
assert.equal(r.newCount, instantJobs.length);
assert.match(r.markdown, /4 new matches/);
assert.deepEqual(r.sent, ['telegram', 'telegram:alert', 'ntfy:alert']);
assert.equal(calls.length, 3);
assert.equal(calls[2].init.headers.Title, 'JobPilot: LinkedIn token expiring');

calls.length = 0;
r = await n.runNotify({ ...mixed, current: { jobs: instantJobs }, env: { NTFY_TOPIC: 't', NTFY_LINKEDIN_INSTANT: 'true' } });
assert.equal(r.newCount, instantJobs.length);
assert.deepEqual(r.sent, []);
assert.equal(calls.length, 0, 'no empty ntfy notification for a LinkedIn-only digest');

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

// An unreadable previous snapshot must not become a "first digest" re-announcement
calls.length = 0;
r = await n.runNotify({ current: feed, previous: null, previousUnreadable: true, env: { NTFY_TOPIC: 't' }, force: true, fetchImpl: ok, log: quiet });
assert.equal(r.newCount, 0);
assert.equal(calls.length, 0, 'a truncated snapshot skips the digest instead of re-announcing');

// Half-configured channels are warned about instead of failing silently
const warnLogs: string[] = [];
await n.runNotify({ current: feed, previous: null, env: { TELEGRAM_BOT_TOKEN: 'x' }, force: true, fetchImpl: ok, dryRun: true, log: (m: string) => warnLogs.push(m) });
assert.ok(warnLogs.some((m) => /TELEGRAM_CHAT_ID is not/.test(m)));

// A daily digest already sent today is not repeated, even when the run is delayed
calls.length = 0;
r = await n.runNotify({ current: feed, previous: { jobs: [] }, lastDigestDate: new Date().toISOString().slice(0, 10), env: { NTFY_TOPIC: 't' }, force: false, fetchImpl: ok, log: quiet });
assert.equal(r.due, false);
assert.equal(calls.length, 0);

console.log('notify checks passed');

for (const [status, level] of [['ok', 'ok'], ['token-expired', 'expired'], ['error', 'error'], ['not-configured','unknown']] as const) {
  const result = n.tokenHealth({ production:true, mintedOn:'2026-12-14', now:at('2026-12-20'), linkedInStatus:status });
  assert.equal(result.level,level);
  assert.equal(result.expiresOn,undefined);
}

const clientFailure = n.linkedInStatusFromFeed({sources:[{name:'LinkedIn alert',status:'error',message:'Gmail token refresh failed: invalid_client'}]});
assert.equal(clientFailure,'invalid-client');
const clientHealth = n.tokenHealth({linkedInStatus:clientFailure,production:true});
assert.equal(clientHealth.level, 'error');
assert.match(clientHealth.message, /OAuth client/i);
assert.doesNotMatch(clientHealth.message,/expired|re-mint/i);
