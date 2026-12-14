/**
 * GMP JobPilot — smart notifier (runs after the scan, in CI)
 *
 *   node public/automation/notify.mjs --current data/jobs.json [--previous prev.json]
 *        [--out data] [--force] [--dry-run]
 *
 * 1. Daily digest: ONLY jobs that are new since the previous snapshot (normally the
 *    published feed from ~24h ago) and at or above NOTIFY_MIN_SCORE (default 60). Sends once a
 *    day at DIGEST_HOUR_UTC (default 07) unless --force. Nothing new = nothing sent.
 * 2. LinkedIn Gmail token health: warns 2 days before the 7-day "Testing" refresh token
 *    expires (needs GMAIL_TOKEN_MINTED_ON=YYYY-MM-DD) and alerts when Google rejects it.
 *
 * Channels (all optional, silently skipped when unset):
 *   Telegram  TELEGRAM_BOT_TOKEN + TELEGRAM_CHAT_ID
 *   ntfy      NTFY_TOPIC            (use a long random topic; ntfy topics are not authenticated)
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

const norm = (value = '') => String(value).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const roleKey = (job) => `${norm(job.company)}|${norm(job.title)}`;
const scoreOf = (job) => (typeof job.score === 'number' ? job.score : Number(job.score?.total ?? 0));

// ---------------------------------------------------------------------------
// New-job detection
// ---------------------------------------------------------------------------

/** Jobs in `current` that are absent from `previous` (by id or same company+title) and score >= minScore. */
export function newJobsSince(current = [], previous = [], minScore = 60) {
  const seenIds = new Set(previous.map((job) => job.id));
  const seenRoles = new Set(previous.map(roleKey));
  return current
    .filter((job) => scoreOf(job) >= minScore && !seenIds.has(job.id) && !seenRoles.has(roleKey(job)))
    .sort((a, b) => scoreOf(b) - scoreOf(a));
}

// ---------------------------------------------------------------------------
// Eligibility (digest must never be looser than the app's isItalyEligibleRemote)
// ---------------------------------------------------------------------------

const COUNTRY_LIMIT =
  /(us only|usa only|united states only|u\.s\. only|canada only|uk only|united kingdom only|india only|australia only|residents of the united states|must be located in|based in the (us|usa|united states|canada|india|australia|uk|united kingdom)|remote in (the )?(us|usa|united states|canada|india|australia|uk|united kingdom))/i;
const REMOTE_HINT = /remote|work from home|distributed|anywhere|global|worldwide|international/i;
const EUROPE_HINT = /europe|european|emea|european union|\beu\b/i;
const OPEN_TO_ITALY = /\b(worldwide|anywhere|global|emea|europe|european|eu|italy|italia|international)\b/i;

/**
 * Same intent as src/lib/scoring.ts isItalyEligibleRemote, but STRICTER, and stricter still for
 * LinkedIn alert jobs: their emails carry no posting text, so an unknown-scope alert only counts
 * when its location itself says worldwide / Europe / Italy. scripts/test-notify.mts enforces
 * that this is never more permissive than the app's rule.
 */
export function eligibleForDigest(job) {
  if (job.remoteScope === 'onsite' || job.remoteScope === 'country') return false;
  const text = `${job.location ?? ''}\n${job.description ?? ''}\n${job.remoteEvidence ?? ''}`.toLowerCase();
  if (COUNTRY_LIMIT.test(text)) return false;
  let remoteOk;
  if (job.remoteScope === 'worldwide') remoteOk = true;
  else if (job.remoteScope === 'region') remoteOk = EUROPE_HINT.test(text);
  else remoteOk = REMOTE_HINT.test(text);
  // Alert emails carry no posting text: on top of the app rule, the location itself must say
  // worldwide / Europe / Italy, otherwise a bare "(Remote)" in a US city would slip through.
  if (job.source === 'LinkedIn alert' && job.remoteScope !== 'worldwide') return remoteOk && OPEN_TO_ITALY.test(job.location ?? '');
  return remoteOk;
}

// ---------------------------------------------------------------------------
// Scheduling
// ---------------------------------------------------------------------------

/** True when the daily digest is due: the configured UTC hour, or a forced/manual run. */
export function digestDue(now = new Date(), hourUtc = 7, force = false) {
  return force || now.getUTCHours() === hourUtc;
}

// ---------------------------------------------------------------------------
// LinkedIn Gmail token health
// ---------------------------------------------------------------------------

const MS_PER_DAY = 86_400_000;

/**
 * @param {{ mintedOn?: string, now?: Date, linkedInStatus?: string }} input
 * @returns {{ level: 'ok'|'warn'|'expired'|'unknown', daysLeft?: number, expiresOn?: string, message: string }}
 */
export function tokenHealth({ mintedOn, now = new Date(), linkedInStatus } = {}) {
  const reminter =
    'Re-mint: `node scripts/gmail-refresh-token.mjs`, then `gh secret set GMAIL_REFRESH_TOKEN` and `gh variable set GMAIL_TOKEN_MINTED_ON --body "$(date +%F)"`.';
  if (linkedInStatus === 'token-expired') {
    return { level: 'expired', daysLeft: 0, message: `LinkedIn Gmail token was rejected by Google (invalid_grant) — LinkedIn jobs have stopped importing. ${reminter}` };
  }
  if (linkedInStatus === 'not-configured' || !mintedOn) {
    return { level: 'unknown', message: 'LinkedIn Gmail token age unknown (set GMAIL_TOKEN_MINTED_ON to get expiry reminders).' };
  }
  const minted = Date.parse(`${mintedOn}T00:00:00Z`);
  if (!Number.isFinite(minted)) return { level: 'unknown', message: `GMAIL_TOKEN_MINTED_ON is not a valid YYYY-MM-DD date: ${mintedOn}` };
  const expiresAt = minted + TOKEN_LIFETIME_DAYS * MS_PER_DAY;
  const daysLeft = Math.ceil((expiresAt - now.getTime()) / MS_PER_DAY);
  const expiresOn = new Date(expiresAt).toISOString().slice(0, 10);
  if (daysLeft <= 0) return { level: 'expired', daysLeft: 0, expiresOn, message: `LinkedIn Gmail token expired on ${expiresOn}. ${reminter}` };
  if (daysLeft <= WARN_WHEN_DAYS_LEFT) {
    return { level: 'warn', daysLeft, expiresOn, message: `LinkedIn Gmail token expires in ${daysLeft} day${daysLeft === 1 ? '' : 's'} (${expiresOn}). ${reminter}` };
  }
  return { level: 'ok', daysLeft, expiresOn, message: `LinkedIn Gmail token OK, ${daysLeft} days left (${expiresOn}).` };
}

/**
 * LinkedIn importer state as published in the feed's own `sources` health block (written by scan.mjs):
 * 'ok' | 'token-expired' (Google said invalid_grant) | 'error' | 'not-configured'.
 */
export function linkedInStatusFromFeed(feed) {
  const entry = feed?.sources?.find?.((source) => source.name === 'LinkedIn alert');
  if (!entry) return 'not-configured';
  if (entry.status === 'ok') return 'ok';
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
    lines.push(`   ${job.url}`);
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

async function broadcast(channels, { title, text, priority, tags }, fetchImpl, log) {
  const sent = [];
  for (const [name, send] of [
    ['telegram', () => sendTelegram(channels.telegram, `${title}\n\n${text}`, fetchImpl)],
    ['ntfy', () => sendNtfy(channels.ntfy, { title, text, priority, tags }, fetchImpl)]
  ]) {
    if (!channels[name]) continue;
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

export async function runNotify({ current, previous, env = process.env, now = new Date(), force = false, dryRun = false, fetchImpl = fetch, log = console.log }) {
  const minScore = Number(env.NOTIFY_MIN_SCORE) > 0 ? Number(env.NOTIFY_MIN_SCORE) : 60;
  const hourUtc = Number.isInteger(Number(env.DIGEST_HOUR_UTC)) && env.DIGEST_HOUR_UTC !== '' && env.DIGEST_HOUR_UTC != null ? Number(env.DIGEST_HOUR_UTC) : 7;
  const channels = channelsFromEnv(env);
  const due = digestDue(now, hourUtc, force);
  const result = { due, sent: [], newCount: 0, digestText: '', alert: null, markdown: '', health: null };

  const health = tokenHealth({ mintedOn: env.GMAIL_TOKEN_MINTED_ON, now, linkedInStatus: linkedInStatusFromFeed(current) });
  result.health = health;
  if (health.level === 'warn' || health.level === 'expired') result.alert = health;

  if (!due) return result; // digest and alerts both go out once a day, never hourly

  const firstRun = !previous;
  const jobs = newJobsSince((current?.jobs ?? []).filter(eligibleForDigest), previous?.jobs ?? [], minScore);
  result.newCount = jobs.length;
  if (jobs.length) {
    result.digestText = formatDigest(jobs, { minScore, firstRun, now });
    result.markdown = digestMarkdown(jobs, { minScore, firstRun, now });
    if (dryRun) log(`[dry-run] digest:\n${result.digestText}`);
    else result.sent.push(...(await broadcast(channels, { title: 'JobPilot digest', text: result.digestText, priority: 'default', tags: 'briefcase' }, fetchImpl, log)));
  } else {
    log('No new jobs above the threshold; no digest sent.');
  }

  if (result.alert) {
    const urgent = result.alert.level === 'expired';
    if (dryRun) log(`[dry-run] alert (${result.alert.level}): ${result.alert.message}`);
    else {
      result.sent.push(...(await broadcast(channels, { title: urgent ? 'JobPilot: LinkedIn token expired' : 'JobPilot: LinkedIn token expiring', text: result.alert.message, priority: urgent ? 'high' : 'default', tags: urgent ? 'warning' : 'hourglass' }, fetchImpl, log)).map((name) => `${name}:alert`));
    }
  }
  return result;
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

const readJson = (file) => {
  try {
    return file && fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
  } catch {
    return null;
  }
};

async function cli() {
  const args = process.argv.slice(2);
  const value = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined);
  const out = value('--out') ?? 'data';
  const result = await runNotify({
    current: readJson(value('--current') ?? path.join(out, 'jobs.json')),
    previous: readJson(value('--previous')),
    force: args.includes('--force'),
    dryRun: args.includes('--dry-run')
  });
  fs.mkdirSync(out, { recursive: true });
  if (result.markdown) fs.writeFileSync(path.join(out, 'notify.md'), result.markdown);
  if (result.alert) fs.writeFileSync(path.join(out, 'alert.json'), JSON.stringify(result.alert, null, 2));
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
