/**
 * GMP JobPilot — LinkedIn job-alert importer (Gmail -> scheduled feed)
 *
 * Reads LinkedIn "job alert" emails from a Gmail mailbox (read-only scope),
 * extracts one entry per job, canonicalises the LinkedIn URL so the same job
 * seen in several emails is only imported once, and converts the entries to the
 * feed shape that scan.mjs already scores and publishes.
 *
 * Only title / company / location / canonical URL and the Easy Apply hint are kept. Email bodies,
 * senders and recipients are never written anywhere (the published feed is
 * public).
 *
 * No dependencies; Node 20+. Pure parsing functions are exported for tests.
 *
 * NOTE: the email parsers are heuristic. They were written against LinkedIn's
 * documented alert layout, not against real captured emails — validate them with
 * `node public/automation/linkedin-alerts.mjs --dry-run` once credentials exist,
 * and adjust the fixtures in scripts/test-linkedin-alerts.mts from a real sample.
 */

import { pathToFileURL } from 'node:url';

export const SOURCE_NAME = 'LinkedIn alert';
const GMAIL_API = 'https://gmail.googleapis.com/gmail/v1/users/me';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';

// ---------------------------------------------------------------------------
// URL canonicalisation
// ---------------------------------------------------------------------------

const JOB_URL_RE = /https?:\/\/(?:[a-z0-9-]+\.)*linkedin\.com\/(?:comm\/)?jobs\/view\/([^\s"'<>?#)]*)/i;

/**
 * Returns { id, url } for any LinkedIn job-view link (tracking params, /comm/
 * prefix and slug forms all collapse to https://www.linkedin.com/jobs/view/<id>),
 * or null when the string is not a LinkedIn job link.
 */
export function canonicalJobUrl(value = '') {
  const match = JOB_URL_RE.exec(value);
  // A text label such as "View job:" may precede the URL. A nested target
  // inside another URL's path, query or fragment is not a LinkedIn link.
  if (!match || /[\\/?#=&@]/.test(value.slice(0, match.index))) return null;
  const segment = match[1].replace(/\/+$/, '');
  const id = /^(?:[^/]+-)?(\d{6,16})$/.exec(segment)?.[1];
  if (!id) return null;
  return { id, url: `https://www.linkedin.com/jobs/view/${id}` };
}

// ---------------------------------------------------------------------------
// Text helpers
// ---------------------------------------------------------------------------

const NAMED_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', middot: '·', ndash: '–', mdash: '—', rsquo: '’', lsquo: '‘', euro: '€' };

export function decodeEntities(value = '') {
  return value.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, body) => {
    if (body[0] === '#') {
      const code = body[1].toLowerCase() === 'x' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : ' ';
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? whole;
  });
}

// Invisible filler characters email preheaders are padded with.
const INVISIBLES = /[\u200b-\u200f\u00ad\u034f\u2060\ufeff]/g;

export function htmlToLines(html = '') {
  return decodeEntities(
    html
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<\/(?:p|div|tr|td|th|li|h[1-6]|table)>|<br\s*\/?>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
  )
    .replace(INVISIBLES, '')
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
}

const NOISE_LINE = new RegExp(
  '^(?:' +
    [
      'view jobs?',
      'view job:?',
      'apply(?: now)?',
      'see all jobs?',
      'see more jobs?',
      'unsubscribe',
      'actively (?:recruiting|hiring)',
      'be an early applicant',
      'promoted',
      'new',
      'save',
      '\\d+\\s*(?:applicants?|connections?|school alumni|alumni)',
      '(?:\\d+|an?)\\s*(?:minutes?|hours?|days?|weeks?|months?)\\s+ago',
      '[€$£]\\s?\\d.*',
      '[-–—=_*•\\s]*'
    ].join('|') +
    ')$',
  'i'
);

// Only exact button/badge labels are evidence. A plain "Apply", tracking
// parameter, job title or promotional sentence does not imply Easy Apply.
function applyLabel(line) {
  if (/^(?:(?:linkedin\s+)?easy\s+apply|candidatura\s+(?:semplice|facile|facilitata|simplificada))$/i.test(line)) return 'easy';
  if (/^(?:apply on (?:the )?company (?:web)?site|candidati sul sito (?:web )?dell[’']azienda|candidate-se no site da empresa)$/i.test(line)) return 'external';
}

function mergeLabels(...labels) {
  if (labels.includes('external')) return 'external';
  if (labels.includes('easy')) return 'easy';
}

const isNoise = (line) => NOISE_LINE.test(line) || Boolean(applyLabel(line));

// Alert layouts can shift mail footers into apparent job fields. Reject the
// card before combining text and HTML so a clean alternative can still win.
// The same fields are used in both public feed text and immediate notices.
function publicLabels({title, company, location}) {
  return [title, company, location].every(value => {
    if (value == null || value === '') return true;
    if (typeof value !== 'string' || value.length > 200) return false;
    const text = decodeEntities(value).normalize('NFKC');
    return !/[\p{Cc}\p{Cf}<>@]|%40|(?:https?|mailto|tel|file):|\/\/|www\.|\.[a-z]{2,}[/?#]|\.(?:pdf|docx?)\b|(?:\d[ ().-]*){7}|\b(?:token|secret|password)\s*=/iu.test(text) &&
      !/\b(?:this (?:e-?mail|message)|you(?:'re| are) receiving|unsubscribe|manage (?:your )?(?:alerts|notifications|preferences)|questa (?:e-?mail|comunicazione)|annulla iscrizione|este e-?mail|cancelar inscrição)\b/iu.test(text);
  });
}

function splitCompanyLocation(line) {
  const parts = line.split(/\s+·\s+/);
  return { company: parts[0].trim(), location: (parts[1] ?? '').trim() };
}

function looksLikeLocation(line) {
  return line.length <= 80 && (/,|\bremote\b|\bhybrid\b|\bitaly\b|\bemea\b|\beurope\b/i.test(line) || line.split(' ').length <= 3);
}

function interpretBlock(lines) {
  // lines are ordered top-to-bottom and already noise-free.
  if (lines.length === 0) return null;
  const [title, second = '', third = ''] = lines;
  let company = '';
  let location = '';
  if (second) {
    if (/\s·\s/.test(second)) ({ company, location } = splitCompanyLocation(second));
    else {
      company = second;
      if (third && looksLikeLocation(third)) location = third;
    }
  }
  return { title, company, location };
}

// ---------------------------------------------------------------------------
// Email body parsers
// ---------------------------------------------------------------------------

/** Plain-text part: `title / company / location / View job: <url>` blocks. */
export function parseAlertText(text = '') {
  const lines = text.replace(/\r/g, '').split('\n').map((line) => line.replace(INVISIBLES, '').trim());
  const entries = [];
  lines.forEach((line, index) => {
    const found = canonicalJobUrl(line);
    if (!found) return;
    const block = [];
    const prefix = line.slice(0, JOB_URL_RE.exec(line).index);
    let label = applyLabel(prefix.replace(/[:\s]+$/, ''));
    let footer = true;
    for (let i = index - 1; i >= 0 && block.length < 3; i -= 1) {
      const prior = lines[i];
      if (!prior) {
        if (block.length) break;
        footer = false;
        continue;
      }
      if (canonicalJobUrl(prior)) break;
      // Scanning backwards, only accept a footer between details and URL.
      if (footer && !block.length) label = mergeLabels(label, applyLabel(prior));
      if (isNoise(prior)) continue;
      block.unshift(prior);
    }
    const parsed = interpretBlock(block);
    entries.push({ ...found, title: parsed?.title ?? '', company: parsed?.company ?? '', location: parsed?.location ?? '', applyLabel: label });
  });
  return entries.filter(publicLabels);
}

// Stop at the end of the enclosing card even when the next job's title is
// preceded by a badge or promotion. Linked buttons are handled by ID instead.
function cardLabel(detail) {
  let depth = 0;
  for (const tag of detail.matchAll(/<(\/?)(?:div|tr|td|li|table|section)\b[^>]*>|<footer\b/gi)) {
    if (tag[1] === undefined || (tag[1] === '/' && !depth)) {
      detail = detail.slice(0, tag.index);
      break;
    }
    depth += tag[1] ? -1 : 1;
  }
  let linkedLabel;
  const unlinked = detail.replace(/<a\b[^>]*>([\s\S]*?)<\/a>/gi, (_, content) => {
    if (applyLabel(htmlToLines(content).join(' ')) === 'external') linkedLabel = 'external';
    return ' ';
  });
  return mergeLabels(linkedLabel, ...htmlToLines(unlinked).map(applyLabel));
}

/** HTML part: title link followed by company / location lines. */
export function parseAlertHtml(html = '') {
  html = html.replace(/<!--[\s\S]*?-->|<script\b[\s\S]*?<\/script>|<style\b[\s\S]*?<\/style>/gi, ' ');
  const anchorRe = /<a\b[^>]*?\shref\s*=\s*(?:"([^"]*)"|'([^']*)')[^>]*>([\s\S]*?)<\/a>/gi;
  const anchors = [];
  const labels = new Map();
  for (const match of html.matchAll(anchorRe)) {
    const href = decodeEntities(match[1] ?? match[2] ?? '').trim();
    if (JOB_URL_RE.exec(href)?.index !== 0) continue;
    const found = canonicalJobUrl(href);
    if (!found) continue;
    const text = htmlToLines(match[3]).join(' ').trim();
    const imageAlt = /<img\b[^>]*\salt\s*=\s*["']([^"']+)["']/i.exec(match[3])?.[1];
    const label = applyLabel(text || decodeEntities(imageAlt).trim());
    if (label) labels.set(found.id, mergeLabels(labels.get(found.id), label));
    anchors.push({ ...found, start: match.index, end: match.index + match[0].length, text });
  }

  const byId = new Map();
  anchors.forEach((anchor, index) => {
    if (byId.has(anchor.id)) return;
    if (!anchor.text || isNoise(anchor.text) || anchor.text.length > 200) return;
    const next = anchors.slice(index + 1).find((other) => other.id !== anchor.id);
    const detailEnd = Math.min(next ? next.start : html.length, anchor.end + 1500);
    const fragment = html.slice(anchor.end, detailEnd);
    const detail = htmlToLines(fragment).filter((line) => !isNoise(line));
    labels.set(anchor.id, mergeLabels(labels.get(anchor.id), cardLabel(fragment)));
    const parsed = interpretBlock([anchor.text, ...detail]);
    byId.set(anchor.id, { id: anchor.id, url: anchor.url, ...parsed });
  });
  // Links that never had usable text still count as leads (title unknown).
  for (const anchor of anchors) {
    if (!byId.has(anchor.id)) byId.set(anchor.id, { id: anchor.id, url: anchor.url, title: '', company: '', location: '' });
  }
  return [...byId.values()].filter(publicLabels).map(entry => ({ ...entry, applyLabel: labels.get(entry.id) }));
}

const complete = (entry) => Boolean(entry?.title && entry?.company);

/** Merge the plain-text and HTML parses of one email, one entry per job id. */
export function parseAlertMessage({ text = '', html = '', receivedAt } = {}) {
  const fromText = new Map(dedupeEntries(parseAlertText(text)).map((entry) => [entry.id, entry]));
  const fromHtml = new Map(parseAlertHtml(html).map((entry) => [entry.id, entry]));
  const ids = [...new Set([...fromText.keys(), ...fromHtml.keys()])];
  return ids.map((id) => {
    const a = fromText.get(id);
    const b = fromHtml.get(id);
    const best = complete(a) ? a : complete(b) ? b : a?.title ? a : (b ?? a);
    return { ...best, id, url: `https://www.linkedin.com/jobs/view/${id}`, postedAt: receivedAt, applyLabel: mergeLabels(a?.applyLabel, b?.applyLabel) };
  });
}

// ---------------------------------------------------------------------------
// Feed conversion
// ---------------------------------------------------------------------------

/** Dedupe by canonical URL across emails, keeping the most complete record. */
export function dedupeEntries(entries) {
  const seen = new Map();
  for (const entry of entries) {
    const existing = seen.get(entry.id);
    if (!existing) seen.set(entry.id, entry);
    else {
      const best = !complete(existing) && complete(entry) ? entry : existing;
      seen.set(entry.id, { ...best, postedAt: existing.postedAt ?? entry.postedAt, applyLabel: mergeLabels(existing.applyLabel, entry.applyLabel) });
    }
  }
  return [...seen.values()];
}

/** Shape matches the other scan.mjs sources (scan.mjs adds remoteScope + score). */
export function toFeedJob(entry) {
  if (!publicLabels(entry)) return null;
  const title = entry.title || 'LinkedIn job (open to see title)';
  const company = entry.company || 'Unknown company';
  const location = entry.location || '';
  const where = location ? ` in ${location}` : '';
  return {
    id: `linkedin:${entry.id}`,
    source: SOURCE_NAME,
    title,
    company,
    location,
    url: entry.url,
    postedAt: entry.postedAt,
    tags: entry.applyLabel === 'easy' ? ['LinkedIn job alert', 'LinkedIn Easy Apply'] : ['LinkedIn job alert'],
    description: `LinkedIn job alert match: ${title} at ${company}${where}. The alert email carries no job description — open the posting on LinkedIn for the full text.`
  };
}

// ---------------------------------------------------------------------------
// Gmail client (read-only)
// ---------------------------------------------------------------------------

export function linkedInConfigFromEnv(env = process.env) {
  const clientId = env.GMAIL_CLIENT_ID;
  const clientSecret = env.GMAIL_CLIENT_SECRET;
  const refreshToken = env.GMAIL_REFRESH_TOKEN;
  if (!clientId || !clientSecret || !refreshToken) return null;
  const days = Number(env.GMAIL_ALERT_DAYS) > 0 ? Math.min(30, Number(env.GMAIL_ALERT_DAYS)) : 3;
  // Job Alerts often use only the role and company in the subject. Keep subject filters for other senders.
  const query = env.GMAIL_ALERT_QUERY || `from:(linkedin.com) {from:jobalerts-noreply@linkedin.com subject:"job alert" subject:"job recommendations" subject:"vagas" subject:"oportunidades de emprego"} newer_than:${days}d`;
  return { clientId, clientSecret, refreshToken, query, maxMessages: 100 };
}

export function isLinkedInSender(from = '') {
  const address = (/<([^>]+)>/.exec(from)?.[1] ?? from).trim().toLowerCase();
  return /@(?:[a-z0-9-]+\.)*linkedin\.com$/.test(address);
}

export async function getAccessToken({ clientId, clientSecret, refreshToken }, fetchImpl = fetch) {
  const response = await fetchImpl(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, refresh_token: refreshToken, grant_type: 'refresh_token' })
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    // Only publish documented error categories. Never echo arbitrary provider text.
    const code = ['invalid_client', 'invalid_grant', 'unauthorized_client', 'invalid_scope', 'invalid_request', 'temporarily_unavailable'].includes(body?.error)
      ? body.error : `HTTP ${response.status}`;
    if (code === 'invalid_client') {
      throw new Error('Gmail token refresh failed: invalid_client (check the OAuth client ID and matching client secret for the alert importer)');
    }
    const hint = code === 'invalid_grant' ? ' (refresh token revoked or expired — OAuth apps left in "Testing" expire tokens after 7 days; publish the app or re-mint the token)' : '';
    throw new Error(`Gmail token refresh failed: ${code}${hint}`);
  }
  const data = await response.json();
  if (!data.access_token) throw new Error('Gmail token refresh returned no access token');
  return data.access_token;
}

async function gmailGet(path, token, fetchImpl) {
  const response = await fetchImpl(`${GMAIL_API}${path}`, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' } });
  if (!response.ok) throw new Error(`Gmail API ${path.split('?')[0]} failed: HTTP ${response.status}`);
  return response.json();
}

export async function listMessageIds({ query, maxMessages = 100 }, token, fetchImpl = fetch) {
  const ids = [];
  let pageToken = '';
  do {
    const params = new URLSearchParams({ q: query, maxResults: String(Math.min(50, maxMessages - ids.length)) });
    if (pageToken) params.set('pageToken', pageToken);
    const data = await gmailGet(`/messages?${params}`, token, fetchImpl);
    ids.push(...(data.messages ?? []).map((message) => message.id));
    pageToken = data.nextPageToken ?? '';
  } while (pageToken && ids.length < maxMessages);
  return ids;
}

const decodeBase64Url = (data = '') => Buffer.from(data.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');

/** Walk a Gmail MIME payload and return its text/plain and text/html bodies. */
export function extractBodies(payload) {
  const bodies = { text: '', html: '' };
  const visit = (part) => {
    if (!part) return;
    if (part.mimeType === 'text/plain' && part.body?.data) bodies.text += decodeBase64Url(part.body.data);
    else if (part.mimeType === 'text/html' && part.body?.data) bodies.html += decodeBase64Url(part.body.data);
    (part.parts ?? []).forEach(visit);
  };
  visit(payload);
  return bodies;
}

const header = (payload, name) => payload?.headers?.find((item) => item.name?.toLowerCase() === name)?.value ?? '';

export async function fetchLinkedInAlertEntries(config, fetchImpl = fetch) {
  const token = await getAccessToken(config, fetchImpl);
  const ids = await listMessageIds(config, token, fetchImpl);
  const stats = { messages: ids.length, skippedSender: 0, entries: 0 };
  const entries = [];
  for (const id of ids) {
    const message = await gmailGet(`/messages/${id}?format=full`, token, fetchImpl);
    if (!isLinkedInSender(header(message.payload, 'from'))) {
      stats.skippedSender += 1;
      continue;
    }
    const { text, html } = extractBodies(message.payload);
    const receivedAt = message.internalDate ? new Date(Number(message.internalDate)).toISOString() : undefined;
    entries.push(...parseAlertMessage({ text, html, receivedAt }));
  }
  const unique = dedupeEntries(entries);
  stats.entries = unique.length;
  return { entries: unique, stats };
}

/** Convenience wrapper used by scan.mjs. Returns { jobs, stats } in feed shape. */
export async function fetchLinkedInAlertJobs(config, fetchImpl = fetch) {
  const { entries, stats } = await fetchLinkedInAlertEntries(config, fetchImpl);
  return { jobs: entries.map(toFeedJob).filter(Boolean), stats };
}

// ---------------------------------------------------------------------------
// CLI: `node public/automation/linkedin-alerts.mjs --dry-run`
// ---------------------------------------------------------------------------

async function cli() {
  const config = linkedInConfigFromEnv();
  if (!config) {
    console.error('Set GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET and GMAIL_REFRESH_TOKEN (see docs/linkedin-alerts.md).');
    process.exit(2);
  }
  const { entries, stats } = await fetchLinkedInAlertEntries(config);
  console.log(`Messages: ${stats.messages} (skipped non-LinkedIn senders: ${stats.skippedSender}) -> ${stats.entries} unique jobs`);
  for (const entry of entries) {
    console.log(`- ${entry.title || '(no title)'} | ${entry.company || '(no company)'} | ${entry.location || '(no location)'} | ${entry.url}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  cli().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
