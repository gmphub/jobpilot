/**
 * GMP JobPilot — smart notifier (runs after the scan, in CI)
 *
 *   node public/automation/notify.mjs --current data/jobs.json [--previous prev.json]
 *        [--out data] [--force] [--dry-run]
 *
 * 1. Daily digest: ONLY jobs that are new since the exact snapshot the previous digest used
 *    (public/automation/last-digest-jobs.json, passed as --previous) and at or above
 *    NOTIFY_MIN_SCORE (default 60). Sends once a day at/after DIGEST_HOUR_UTC (default 07),
 *    tracked by data/last-digest.json so a late-scheduled run still sends exactly once;
 *    --force always sends. Nothing new = nothing sent.
 * 2. LinkedIn Gmail token health: warns 2 days before the 7-day "Testing" refresh token
 *    expires (needs GMAIL_TOKEN_MINTED_ON=YYYY-MM-DD), alerts when Google rejects it
 *    (invalid_grant), and reports any other LinkedIn importer source error.
 *
 * Channels (all optional, silently skipped when unset):
 *   Telegram  TELEGRAM_BOT_TOKEN + TELEGRAM_CHAT_ID
 *   ntfy      NTFY_TOPIC            (use a long random topic; ntfy topics are not authenticated)
 *             NTFY_LINKEDIN_INSTANT=true omits LinkedIn jobs from this channel's daily digest.
 *
 * Writes data/notify.md (digest body for the optional email step) and, when a token
 * alert is active, data/alert.json. Prints GITHUB_OUTPUT-style lines when GITHUB_OUTPUT is set.
 * No dependencies; Node 20+. Pure functions are exported for tests.
 */

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const SITE_URL = 'https://gmphub.github.io/jobpilot/';
const TOKEN_LIFETIME_DAYS = 7; // Google expires refresh tokens of apps left in "Testing"
const WARN_WHEN_DAYS_LEFT = 2;
const TELEGRAM_LIMIT = 3800; // API limit is 4096; leave headroom
const MAX_JOBS_IN_DIGEST = 10;

const norm = (value = '') => String(value ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
/** Roles with no company/title must not collapse to the same key ('|') and hide each other. */
const roleKey = (job) => {
  const company = norm(job.company);
  const title = norm(job.title);
  return company && title ? `${company}|${title}` : job.id ? `id:${job.id}` : null;
};
const scoreOf = (job) => (typeof job.score === 'number' ? job.score : Number(job.score?.total ?? 0));

// ---------------------------------------------------------------------------
// New-job detection
// ---------------------------------------------------------------------------

/** Jobs in `current` that are absent from `previous` (by id or same company+title) and score >= minScore. */
export function newJobsSince(current = [], previous = [], minScore = 60) {
  const seenIds = new Set();
  const seenRoles = new Set();
  for (const job of previous) {
    if (job.id) seenIds.add(job.id);
    const key = roleKey(job);
    if (key) seenRoles.add(key);
  }
  return current
    .filter((job) => scoreOf(job) >= minScore && (!job.id || !seenIds.has(job.id)) && !seenRoles.has(roleKey(job)))
    .sort((a, b) => scoreOf(b) - scoreOf(a));
}

// ---------------------------------------------------------------------------
// Eligibility (digest must never be looser than the app's isItalyEligibleRemote)
// ---------------------------------------------------------------------------

// Mirrors COUNTRY_LIMIT_PATTERN in src/lib/scoring.ts.
const LOCK_COUNTRIES = 'us|usa|u\\.s\\.|united states|canada|uk|united kingdom|india|australia';
const COUNTRY_LIMIT = new RegExp(
  [
    `(${LOCK_COUNTRIES})\\s*-?\\s*only`,
    `only\\s+(?:in|within)\\s+(?:the\\s+)?(${LOCK_COUNTRIES})`,
    `residents?\\s+of\\s+(?:the\\s+)?(${LOCK_COUNTRIES})`,
    `must\\s+be\\s+located\\s+in`,
    `must\\s+(?:be\\s+based|reside|live)\\s+in\\s+(?:the\\s+)?(${LOCK_COUNTRIES})`,
    `based\\s+in\\s+(?:the\\s+)?(${LOCK_COUNTRIES})`,
    `remote\\s+in\\s+(?:the\\s+)?(${LOCK_COUNTRIES})`,
    `remote\\s+(?:within|anywhere\\s+in|across)\\s+(?:the\\s+)?(us(?!\\s+time)|usa|u\\.s\\.|united states|canada|uk|united kingdom|india|australia)`,
    `remote\\s*[([,-]\\s*(${LOCK_COUNTRIES})`,
    `(${LOCK_COUNTRIES})\\s*[-)]?\\s*remote`,
    `(${LOCK_COUNTRIES})[- ]based`,
    `(?:authorized|authorised|eligible)\\s+to\\s+work\\s+in\\s+(?:the\\s+)?(${LOCK_COUNTRIES})`
  ].join('|'),
  'i'
);
const REMOTE_HINT = /remote|work from home|distributed|anywhere|global|worldwide|international/i;
const EUROPE_HINT = /europe|european|emea|european union|\beu\b/i;
const ONSITE_HINT = /\b(hybrid|on-?site|on site|in office|in the office|office based|office-based|in-?person)\b/i;
const NEGATED_ONSITE_HINT = /\b(?:no|not|without|never|does not require|doesn't require|not required to (?:be|work)|not expected to be)\s+(?:(?:any|regular|mandatory|weekly|daily)\s+)*(?:on[\s-]?site|in[\s-]?office|in the office|office attendance|office presence|in[\s-]?person)\b/gi;
function hasPositiveOnsiteEvidence(value) {
  return ONSITE_HINT.test(String(value || '').replace(NEGATED_ONSITE_HINT, ' '));
}
const WORLDWIDE_HINT = /worldwide remote|remote[\s,·–-]{0,20}worldwide|worldwide[\s,·–-]{0,20}remote|work from anywhere(?: in the world)?|remote from anywhere(?: in the world)?|anywhere in the world|remote globally|global remote|location independent|open to (?:candidates|applicants) worldwide/i;
const EUROPE_REMOTE_ELIGIBILITY_HINT = /(?:remote|work from home|distributed|anywhere).{0,60}(?:europe|emea|european union|italy|italia)|(?:europe|emea|european union|italy|italia).{0,60}(?:remote|work from home|distributed|anywhere)|europe[- ]wide/i;
const OPEN_TO_ITALY = /(?:remote.{0,30}(?:worldwide|anywhere|europe|emea|italy|italia)|(?:worldwide|anywhere|europe|emea|italy|italia).{0,30}remote)/i;
// Mirrors ITALY_EXCLUSION in src/lib/scoring.ts: an explicit exclusion of Italy beats
// any "worldwide" wording or location label.
const ITALY_EXCLUSION = new RegExp(
  [
    "(?:unable|not able|cannot|can't|can not|do not|don't|will not|won't|not)\\s+(?:to\\s+)?(?:consider|accept|hire|employ|engage)\\b(?:(?!outside|unless|only|aren't|are not)[^.;\\n]){0,140}?\\b(?:italy|italia)\\b",
    "\\b(?:excluding|except|excepting|other than|not including)\\b[^.;\\n]{0,80}?\\b(?:italy|italia)\\b",
    "\\b(?:italy|italia)\\b[^.;\\n]{0,30}\\b(?:excluded|not eligible|ineligible|not supported|not available)\\b",
    "\\bnot\\s+(?:open|available|eligible)\\s+(?:to|for|in)\\b[^.;\\n]{0,80}?\\b(?:italy|italia)\\b"
  ].join('|'),
  'i'
);

// Mirrors hasNonEuropeLocation() in src/lib/scoring.ts.
const NON_EUROPE_COUNTRIES = [
  'united states', 'usa', 'u\\.s\\.a?\\.?', 'canada', 'india', 'australia', 'united kingdom', 'uk',
  'new zealand', 'singapore', 'japan', 'south korea', 'korea', 'china', 'hong kong', 'taiwan',
  'philippines', 'indonesia', 'malaysia', 'thailand', 'vietnam', 'pakistan', 'bangladesh',
  'brazil', 'mexico', 'argentina', 'chile', 'colombia', 'peru', 'uruguay',
  'israel', 'south africa', 'kenya', 'nigeria', 'egypt', 'united arab emirates', 'uae', 'saudi arabia', 'qatar'
];
const NON_EUROPE_COUNTRY_LOCATION = new RegExp(`\\b(${NON_EUROPE_COUNTRIES.join('|')})\\b`, 'i');
const US_ABBREVIATION_LOCATION = /(^|[\s,(-])u\.?s\.?(?!\s+time)($|[\s,)-])/i;
const hasNonEuropeLocation = (location = '') => {
  const value = String(location).toLowerCase();
  return NON_EUROPE_COUNTRY_LOCATION.test(value) || US_ABBREVIATION_LOCATION.test(value);
};

/**
 * Same intent as src/lib/scoring.ts isItalyEligibleRemote, but STRICTER, and stricter still for
 * LinkedIn alert jobs: their emails carry no posting text, so an unknown-scope alert only counts
 * when its location itself says worldwide / Europe / Italy. scripts/test-notify.mts enforces
 * that this is never more permissive than the app's rule.
 */
export function eligibleForDigest(job) {
  if (job.remoteScope === 'onsite' || job.remoteScope === 'country') return false;
  // The title counts as evidence, like the app: "Learning Designer (Remote - Canada)"
  // is country-locked even when the location field just says Remote.
  const text = `${job.title ?? ''}\n${job.location ?? ''}\n${job.description ?? ''}\n${job.remoteEvidence ?? ''}`.toLowerCase();
  if (ITALY_EXCLUSION.test(text)) return false;
  if (hasPositiveOnsiteEvidence(text)) return false;
  if (COUNTRY_LIMIT.test(text)) return false;

  const geographicEvidence = `${job.title ?? ''}\n${job.location ?? ''}\n${job.remoteEvidence ?? ''}`.toLowerCase();
  const explicitWorldwide = WORLDWIDE_HINT.test(text);
  const explicitEuropeRemote = EUROPE_REMOTE_ELIGIBILITY_HINT.test(text) ||
    (EUROPE_HINT.test(geographicEvidence) && REMOTE_HINT.test(geographicEvidence));

  let remoteOk = false;
  if (job.remoteScope === 'worldwide' || explicitWorldwide) remoteOk = true;
  else if (job.remoteScope === 'region' || job.remoteScope === 'unknown') remoteOk = explicitEuropeRemote;

  // A location outside Europe is decisive unless the posting explicitly opens
  // the role to Europe/Italy or worldwide. Generic "global company" wording is
  // not a work-location permission.
  if (!explicitWorldwide && !explicitEuropeRemote && hasNonEuropeLocation(job.location)) return false;

  // LinkedIn alerts have little or no posting text. Their location itself must
  // explicitly say remote + Europe/Italy or remote + worldwide.
  if (job.source === 'LinkedIn alert' && job.remoteScope !== 'worldwide') {
    return remoteOk && OPEN_TO_ITALY.test(job.location ?? '');
  }
  return remoteOk;
}

// ---------------------------------------------------------------------------
// Scheduling
// ---------------------------------------------------------------------------

/**
 * True when the daily digest is due: at/after the configured UTC hour on a day that has not
 * had a digest yet, or a forced/manual run. `lastDigestDate` (YYYY-MM-DD of the last sent
 * digest) is persisted in the repo so a late GH-scheduled run still sends exactly once.
 */
export function digestDue(now = new Date(), hourUtc = 7, force = false, lastDigestDate = null) {
  if (force) return true;
  if (now.getUTCHours() < hourUtc) return false;
  return lastDigestDate !== now.toISOString().slice(0, 10);
}

/** DIGEST_HOUR_UTC must be a real UTC hour; anything else falls back to 07. */
export function digestHourUtc(env = process.env) {
  const raw = String(env.DIGEST_HOUR_UTC ?? '').trim();
  if (!raw) return 7;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed >= 0 && parsed <= 23 ? parsed : 7;
}

// ---------------------------------------------------------------------------
// LinkedIn Gmail token health
// ---------------------------------------------------------------------------

const MS_PER_DAY = 86_400_000;

/**
 * @param {{ mintedOn?: string, now?: Date, linkedInStatus?: string, production?: boolean }} input
 * @returns {{ level: 'ok'|'warn'|'expired'|'unknown', daysLeft?: number, expiresOn?: string, message: string }}
 */
export function tokenHealth({ mintedOn, production = false, now = new Date(), linkedInStatus } = {}) {
  const reminter =
    'Re-mint: `node scripts/gmail-refresh-token.mjs`, then `gh secret set GMAIL_REFRESH_TOKEN` and `gh variable set GMAIL_TOKEN_MINTED_ON --body "$(date +%F)"`.';
  if (linkedInStatus === 'invalid-client') {
    return { level: 'error', message: 'LinkedIn Gmail rejected the OAuth client (invalid_client). Check the importer client ID and matching client secret in Actions.' };
  }
  if (linkedInStatus === 'token-expired') {
    return { level: 'expired', daysLeft: 0, message: `LinkedIn Gmail token was rejected by Google (invalid_grant) — LinkedIn jobs have stopped importing. ${reminter}` };
  }
  if (linkedInStatus === 'error') {
    // Gmail API failures, quota errors, a broken parser: the importer is dead without invalid_grant.
    return { level: 'error', daysLeft: 0, message: 'LinkedIn importer is failing (the feed reports a source error). Check the job-scan log for the Gmail error.' };
  }
  if (production) {
    return linkedInStatus === 'ok'
      ? { level: 'ok', message: 'Gmail accepted the production token.' }
      : { level: 'unknown', message: 'No Gmail scan result available.' };
  }
  if (linkedInStatus === 'not-configured' || !mintedOn) {
    return { level: 'unknown', message: 'LinkedIn Gmail token age unknown (set GMAIL_TOKEN_MINTED_ON to get expiry reminders).' };
  }
  const minted = Date.parse(`${mintedOn}T00:00:00Z`);
  if (!Number.isFinite(minted)) return { level: 'unknown', message: `GMAIL_TOKEN_MINTED_ON is not a valid YYYY-MM-DD date: ${mintedOn}` };
  const expiresAt = minted + TOKEN_LIFETIME_DAYS * MS_PER_DAY;
  const daysLeft = Math.ceil((expiresAt - now.getTime()) / MS_PER_DAY);
  const expiresOn = new Date(expiresAt).toISOString().slice(0, 10);
  if (daysLeft <= 0 && linkedInStatus !== 'ok') return { level: 'expired', daysLeft: 0, expiresOn, message: `LinkedIn Gmail token expired on ${expiresOn}. ${reminter}` };
  if (daysLeft <= 0) {
    // Live evidence beats the calendar: a healthy token past the 7-day Testing-mode expectation
    // means the app is in Production (no 7-day clock), so do not warn forever.
    return { level: 'ok', daysLeft: 0, expiresOn, message: `LinkedIn Gmail token OK (date past the 7-day Testing-mode expectation — ${expiresOn} — but Google accepts it).` };
  }
  if (daysLeft <= WARN_WHEN_DAYS_LEFT) {
    return { level: 'warn', daysLeft, expiresOn, message: `LinkedIn Gmail token expires in ${daysLeft} day${daysLeft === 1 ? '' : 's'} (${expiresOn}). ${reminter}` };
  }
  return { level: 'ok', daysLeft, expiresOn, message: `LinkedIn Gmail token OK, ${daysLeft} days left (${expiresOn}).` };
}

/**
 * LinkedIn importer state as published in the feed's own `sources` health block (written by scan.mjs):
 * 'ok' | 'invalid-client' | 'token-expired' (Google said invalid_grant) | 'error' | 'not-configured'.
 */
export function linkedInStatusFromFeed(feed) {
  const entry = feed?.sources?.find?.((source) => source.name === 'LinkedIn alert');
  if (!entry) return 'not-configured';
  if (entry.status === 'ok') return 'ok';
  if (/\binvalid_client\b/.test(String(entry.message ?? ''))) return 'invalid-client';
  return /invalid_grant/.test(String(entry.message ?? '')) ? 'token-expired' : 'error';
}

// ---------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------

const clip = (value, length) => (String(value ?? '').length > length ? `${String(value).slice(0, length - 1)}…` : String(value ?? ''));

export function formatDigest(jobs, { minScore = 60, firstRun = false, now = new Date() } = {}) {
  const shown = jobs.slice(0, MAX_JOBS_IN_DIGEST);
  const lines = [`${jobs.length} new match${jobs.length === 1 ? '' : 'es'} (score ${minScore}+) — ${now.toISOString().slice(0, 10)}${firstRun ? ' · first digest, showing your current top matches' : ''}`, ''];
  shown.forEach((job, index) => {
    const where = job.location ? ` (${clip(job.location, 40)})` : '';
    lines.push(`${index + 1}. ${scoreOf(job)} · ${clip(job.title, 70)} — ${clip(job.company, 40)}${where}${job.source ? ` [${job.source}]` : ''}`);
    lines.push(`   ${job.url ? job.url : '(no direct link)'}`);
  });
  if (jobs.length > shown.length) lines.push('', `+${jobs.length - shown.length} more in the app`);
  lines.push('', `Open JobPilot: ${SITE_URL}`);
  let text = lines.join('\n');
  if (text.length > TELEGRAM_LIMIT) text = `${text.slice(0, TELEGRAM_LIMIT - 20)}\n…(truncated)`;
  return text;
}

export function digestMarkdown(jobs, options) {
  const body = formatDigest(jobs, options)
    .split('\n')
    .map((line) => (/^\s+https?:\/\//.test(line) ? `   <${line.trim()}>` : line))
    .join('\n\n');
  return `# JobPilot digest\n\n${body}\n`;
}

// ---------------------------------------------------------------------------
// Channels
// ---------------------------------------------------------------------------

export async function sendTelegram({ token, chatId }, text, fetchImpl = fetch) {
  // The bot token is part of the URL: never include the URL or response body in errors.
  const response = await fetchImpl(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: chatId, text, disable_web_page_preview: true })
  });
  if (!response.ok) throw new Error(`Telegram send failed: HTTP ${response.status}`);
}

export async function sendNtfy({ topic }, { title, text, priority = 'default', tags = 'briefcase' }, fetchImpl = fetch) {
  const response = await fetchImpl(`https://ntfy.sh/${encodeURIComponent(topic)}`, {
    method: 'POST',
    headers: { Title: title, Priority: priority, Tags: tags, Click: SITE_URL, 'Content-Type': 'text/plain; charset=utf-8' },
    body: text
  });
  if (!response.ok) throw new Error(`ntfy send failed: HTTP ${response.status}`);
}

export function channelsFromEnv(env = process.env) {
  return {
    telegram: env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID ? { token: env.TELEGRAM_BOT_TOKEN, chatId: env.TELEGRAM_CHAT_ID } : null,
    ntfy: env.NTFY_TOPIC ? { topic: env.NTFY_TOPIC } : null
  };
}

/** A half-configured channel (one of two secrets set) is otherwise skipped without a trace. */
export function channelWarnings(env = process.env) {
  const warnings = [];
  if (env.TELEGRAM_BOT_TOKEN && !env.TELEGRAM_CHAT_ID) warnings.push('TELEGRAM_BOT_TOKEN is set but TELEGRAM_CHAT_ID is not — Telegram messages will not be sent.');
  if (!env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID) warnings.push('TELEGRAM_CHAT_ID is set but TELEGRAM_BOT_TOKEN is not — Telegram messages will not be sent.');
  if (env.SMTP_PASSWORD && !env.SMTP_USER) warnings.push('SMTP_PASSWORD is set but SMTP_USER is not — the email digest step will fail.');
  if (env.DIGEST_EMAIL && !env.SMTP_PASSWORD) warnings.push('DIGEST_EMAIL is set but no SMTP credentials are — the email digest step will not send.');
  if (env.SMTP_USER && !env.SMTP_PASSWORD) warnings.push('SMTP_USER is set but SMTP_PASSWORD is not — the email digest step will not send.');
  return warnings;
}

function isLinkedInPosting(job) {
  return /^linkedin(?: alert)?$/i.test(job.source) || /^linkedin:/i.test(job.id) ||
    /^https?:\/\/(?:[a-z0-9-]+\.)*linkedin\.com\/(?:comm\/)?jobs\/view\/[^/?#\s]+/i.test(job.url);
}

async function broadcast(channels, { title, text, ntfyText = text, priority, tags }, fetchImpl, log) {
  const sent = [];
  for (const [name, send] of [
    ['telegram', () => sendTelegram(channels.telegram, `${title}\n\n${text}`, fetchImpl)],
    ['ntfy', () => sendNtfy(channels.ntfy, { title, text: ntfyText, priority, tags }, fetchImpl)]
  ]) {
    if (!channels[name] || (name === 'ntfy' && !ntfyText)) continue;
    try {
      await send();
      sent.push(name);
    } catch (error) {
      log(`${name}: ${error instanceof Error ? error.message : 'send failed'}`);
    }
  }
  return sent;
}

// ---------------------------------------------------------------------------
// Orchestration
// ---------------------------------------------------------------------------

export async function runNotify({ current, previous, previousUnreadable = false, lastDigestDate = null, env = process.env, now = new Date(), force = false, dryRun = false, fetchImpl = fetch, log = console.log }) {
  const minScore = Number(env.NOTIFY_MIN_SCORE) > 0 ? Number(env.NOTIFY_MIN_SCORE) : 60;
  const hourUtc = digestHourUtc(env);
  const channels = channelsFromEnv(env);
  for (const warning of channelWarnings(env)) log(warning);
  const due = digestDue(now, hourUtc, force, lastDigestDate);
  const result = { due, sent: [], newCount: 0, digestText: '', alert: null, markdown: '', health: null, date: now.toISOString().slice(0, 10) };

  const health = tokenHealth({ production: env.GMAIL_OAUTH_MODE === 'production', mintedOn: env.GMAIL_TOKEN_MINTED_ON, now, linkedInStatus: linkedInStatusFromFeed(current) });
  result.health = health;
  if (health.level === 'warn' || health.level === 'expired' || health.level === 'error') result.alert = health;

  if (!due) {
    log(`Digest not due yet today (UTC hour gate / already sent on ${lastDigestDate ?? 'never'}).`);
    return result;
  }

  if (previousUnreadable) {
    // A truncated or corrupt snapshot must not be mistaken for "first run": announcing the top
    // matches again would be a false alarm, so skip the digest entirely.
    log('Previous snapshot exists but could not be parsed — skipping the digest rather than re-announcing current matches.');
  } else {
    // An EMPTY snapshot that actually exists is not a first run: it usually means every source
    // was down while the feed still committed, and diffing against it re-announces the whole
    // feed. A missing snapshot (null/undefined) is a true first run and still sends.
    const previousJobs = previous?.jobs;
    const previousExists = previous !== null && previous !== undefined;
    if (previousExists && (!Array.isArray(previousJobs) || previousJobs.length === 0)) {
      log('Previous digest snapshot is empty — skipping the digest rather than re-announcing the current matches.');
    } else {
    const firstRun = !previous;
    const jobs = newJobsSince((current?.jobs ?? []).filter(eligibleForDigest), previous?.jobs ?? [], minScore);
    result.newCount = jobs.length;
    if (jobs.length) {
      const options = { minScore, firstRun, now };
      result.digestText = formatDigest(jobs, options);
      result.markdown = digestMarkdown(jobs, options);
      if (dryRun) log(`[dry-run] digest:\n${result.digestText}`);
      else {
        let ntfyText = result.digestText;
        if (channels.ntfy && env.NTFY_LINKEDIN_INSTANT === 'true') {
          const remaining = jobs.filter((job) => !isLinkedInPosting(job));
          ntfyText = remaining.length ? formatDigest(remaining, options) : '';
        }
        result.sent.push(...(await broadcast(channels, { title: 'JobPilot digest', text: result.digestText, ntfyText, priority: 'default', tags: 'briefcase' }, fetchImpl, log)));
      }
    } else {
      log('No new jobs above the threshold; no digest sent.');
    }
    }
  }

  if (result.alert) {
    const urgent = result.alert.level === 'expired' || result.alert.level === 'error';
    if (dryRun) log(`[dry-run] alert (${result.alert.level}): ${result.alert.message}`);
    else {
      result.sent.push(...(await broadcast(channels, { title: urgent ? 'JobPilot: LinkedIn source problem' : 'JobPilot: LinkedIn token expiring', text: result.alert.message, priority: urgent ? 'high' : 'default', tags: urgent ? 'warning' : 'hourglass' }, fetchImpl, log)).map((name) => `${name}:alert`));
    }
  }
  return result;
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

/** null when absent or unparseable; { data, unreadable } distinguishes the two cases. */
const readJsonState = (file) => {
  try {
    if (!file || !fs.existsSync(file)) return { data: null, unreadable: false };
    return { data: JSON.parse(fs.readFileSync(file, 'utf8')), unreadable: false };
  } catch {
    return { data: null, unreadable: true };
  }
};

async function cli() {
  const args = process.argv.slice(2);
  const value = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined);
  const out = value('--out') ?? 'data';
  const currentFile = value('--current') ?? path.join(out, 'jobs.json');
  const previousState = readJsonState(value('--previous'));
  const lastDigest = readJsonState(path.join(out, 'last-digest.json')).data;
  const result = await runNotify({
    current: readJsonState(currentFile).data,
    previous: previousState.data,
    previousUnreadable: previousState.unreadable,
    lastDigestDate: typeof lastDigest?.date === 'string' ? lastDigest.date : null,
    force: args.includes('--force'),
    dryRun: args.includes('--dry-run')
  });
  fs.mkdirSync(out, { recursive: true });
  if (result.markdown) fs.writeFileSync(path.join(out, 'notify.md'), result.markdown);
  if (result.alert) fs.writeFileSync(path.join(out, 'alert.json'), JSON.stringify(result.alert, null, 2));
  if (result.due && !args.includes('--dry-run')) {
    // Persist the day and the exact snapshot this digest was computed against, so tomorrow's
    // digest diffs against this one instead of git history (no overlap, no duplicate blasts).
    fs.writeFileSync(path.join(out, 'last-digest.json'), `${JSON.stringify({ date: result.date, at: new Date().toISOString() }, null, 2)}\n`);
    fs.copyFileSync(currentFile, path.join(out, 'last-digest-jobs.json'));
  }
  console.log(`Digest due: ${result.due}; new jobs: ${result.newCount}; sent via: ${result.sent.join(', ') || 'none'}; token health: ${result.alert?.level ?? 'ok/unknown'}.`);
  if (process.env.GITHUB_OUTPUT) {
    fs.appendFileSync(process.env.GITHUB_OUTPUT, `digest_due=${result.due && result.newCount > 0}\ntoken_level=${result.health?.level ?? 'unknown'}\n`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  cli().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
