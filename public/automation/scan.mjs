Warning: truncated output (original token count: 14127)
Total output lines: 1178

#!/usr/bin/env node
/**
 * GMP JobPilot — scheduled job scanner
 *
 * Runs on Node 20+ with no dependencies. Fetches six public remote-job sources, keeps Learning Experience Design / Instructional Design roles,
 * scores them with the same engine and weights as the app (src/lib/scoring.ts), and writes:
 *   data/jobs.json    machine-readable feed (import it into the app)
 *   data/digest.md    human-readable digest (used as a GitHub step summary)
 *
 * Usage:
 *   node public/automation/scan.mjs
 *   node public/automation/scan.mjs --min-score 50 --out ./data
 */

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { fetchLinkedInAlertJobs, linkedInConfigFromEnv } from './linkedin-alerts.mjs';

const args = process.argv.slice(2);
const argValue = (name, fallback) => {
  const index = args.indexOf(name);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
};

// MIN_SCORE / min-score: a non-numeric, NaN or EMPTY value must never filter out every job
// (that would silently publish an empty feed), so it falls back to the default. Note
// Number('') === 0, so an empty string needs the explicit check, not just isFinite.
const DEFAULT_MIN_SCORE = 40;
const minScoreRaw = String(argValue('--min-score', process.env.MIN_SCORE ?? String(DEFAULT_MIN_SCORE))).trim();
const parsedMinScore = Number(minScoreRaw);
const MIN_SCORE = minScoreRaw !== '' && Number.isFinite(parsedMinScore) ? parsedMinScore : DEFAULT_MIN_SCORE;
const OUT_DIR = path.resolve(argValue('--out', 'data'));

const PROFILE = {
  titles: [
    'learning experience designer',
    'instructional designer',
    'learning designer',
    'e-learning designer',
    'elearning designer',
    'curriculum designer',
    'learning architect',
    'digital learning designer',
    'learning content designer',
    'learning solutions partner',
    'learning partner',
    'customer education',
    'enablement',
    'training specialist',
    'educational consultant',
    'ux designer', 'ux/ui designer', 'ui designer', 'product designer', 'ux researcher',
    'interaction designer', 'content designer', 'service designer'
  ],
  keywords: [
    'instructional design',
    'learning experience',
    'addie',
    'sam',
    'curriculum',
    'storyboard',
    'assessment',
    'articulate',
    'storyline',
    'rise 360',
    'captivate',
    'camtasia',
    'h5p',
    'scorm',
    'xapi',
    'lms',
    'moodle',
    'canvas',
    'docebo',
    'figma',
    'adobe xd',
    'photoshop',
    'accessibility',
    'wcag',
    'udl',
    'microlearning',
    'gamification',
    'onboarding',
    'stakeholder',
    'sme',
    'learning analytics',
    'ai',
    'localisation',
    'localization',
    'multilingual',
    'facilitation',
    'adult learning',
    'bloom',
    'kirkpatrick',
    'customer education',
    'compliance training'
  ]
};

// Remote-scope signals mirrored from src/lib/constants.ts so the digest
// classifies jobs exactly like the app does.
const REMOTE_WORLDWIDE_SIGNALS = [
  'work from anywhere',
  'anywhere in the world',
  'worldwide',
  'world-wide',
  'remote worldwide',
  'globally remote',
  'fully remote',
  'fully-remote',
  'remote first',
  'remote-first',
  'distributed team',
  'distributed workforce',
  'global team',
  'international team',
  'any location',
  'location independent',
  'location-independent',
  'no location requirement',
  'open to candidates worldwide',
  'remote (global)',
  'global remote'
];

// "Fully remote" / "distributed team" say remote, not worldwide-eligible: when the
// location names a non-European country they must not upgrade it to worldwide
// (mirrors GENERIC_WORLDWIDE_SIGNALS in src/lib/scoring.ts).
const REMOTE_GENERIC_WORLDWIDE_SIGNALS = new Set([
  'fully remote',
  'fully-remote',
  'remote first',
  'remote-first',
  'distributed team',
  'distributed workforce',
  'global team',
  'international team'
]);
const REMOTE_STRONG_WORLDWIDE_SIGNALS = REMOTE_WORLDWIDE_SIGNALS.filter((signal) => !REMOTE_GENERIC_WORLDWIDE_SIGNALS.has(signal));
const STRONG_WORLDWIDE_HINT = /worldwide|world-wide|anywhere in the world|work from anywhere|open to candidates worldwide|location independent|no location requirement|remote \(global\)|global remote/i;
const WORLDWIDE_HINT = /worldwide remote|remote[\\s,·–-]{0,20}worldwide|worldwide[\\s,·–-]{0,20}remote|work from anywhere(?: in the world)?|remote from anywhere(?: in the world)?|anywhere in the world|remote globally|global remote|location independent|open to (?:candidates|applicants) worldwide/i;
const EUROPE_REMOTE_ELIGIBILITY_HINT = /(?:remote|work from home|distributed|anywhere).{0,60}(?:europe|emea|european union)|(?:europe|emea|european union).{0,60}(?:remote|work from home|distributed|anywhere)|europe[- ]wide/i;
const EUROPE_APPLICANT_HINT = /(?:applicants?|candidates?)\b[^.!?\n]{0,100}\b(?:europe|emea|european union)\b|\b(?:europe|emea|european union)\b[^.!?\n]{0,100}\b(?:applicants?|candidates?)\b/i;
const REMOTE_HINT = /remote|work from home|distributed|anywhere|global|worldwide|international/i;
const EUROPE_HINT = /europe|european|emea|european union|\bitaly\b|\bitalia\b|\beu\b/i;
const ONSITE_HINT = /\b(hybrid|on-?site|on site|in office|in the office|office based|office-based|in-?person)\b/i;
const NEGATED_ONSITE_HINT = /\b(?:no|not|without|never|does not require|doesn't require|not required to (?:be|work)|not expected to be)\s+(?:(?:any|regular|mandatory|weekly|daily)\s+)*(?:on[\s-]?site|in[\s-]?office|in the office|office attendance|office presence|in[\s-]?person)\b/gi;
function hasPositiveOnsiteEvidence(value) {
  return ONSITE_HINT.test(String(value || '').replace(NEGATED_ONSITE_HINT, ' '));
}

// A remote posting located in a non-European country is not reachable from Italy.
// European countries are deliberately absent: the product treats Europe as reachable.
const NON_EUROPE_COUNTRIES = [
  'united states', 'usa', 'u\\.s\\.a?\\.?', 'canada', 'india', 'australia', 'united kingdom', 'uk',
  'new zealand', 'singapore', 'japan', 'south korea', 'korea', 'china', 'hong kong', 'taiwan',
  'philippines', 'indonesia', 'malaysia', 'thailand', 'vietnam', 'pakistan', 'bangladesh',
  'brazil', 'mexico', 'argentina', 'chile', 'colombia', 'peru', 'uruguay',
  'israel', 'south africa', 'kenya', 'nigeria', 'egypt', 'united arab emirates', 'uae', 'saudi arabia', 'qatar'
];
const NON_EUROPE_COUNTRY_LOCATION = new RegExp(`\\b(${NON_EUROPE_COUNTRIES.join('|')})\\b`, 'i');
// A bare "US" location is a country lock, but the abbreviation must not match
// city names ("Columbus") or "US time zones".
const US_ABBREVIATION_LOCATION = /(^|[\s,(-])u\.?s\.?(?!\s+time)($|[\s,)-])/i;
// Older saved Aquent and Teamed records name Italy in a disclaimer.
function hiringEvidence(value) {
  if (!value || value === 'No explicit remote statement found.') return '';
  if (/no explicit remote geography|does not (?:confirm|establish)[^.]*\bremote\b|remote status is not confirmed/i.test(value)) return '';
  return value.replace(/does not state whether Italy is eligible/gi, 'does not list eligible countries');
}

const hasNonEuropeLocation = (location) => {
  const value = normalize(location);
  return NON_EUROPE_COUNTRY_LOCATION.test(value) || US_ABBREVIATION_LOCATION.test(value);
};

const REMOTE_RESTRICTION_SIGNALS = [
  { pattern: 'us only', scope: 'country', label: 'US only' },
  { pattern: 'usa only', scope: 'country', label: 'USA only' },
  { pattern: 'united states only', scope: 'country', label: 'United States only' },
  { pattern: 'remote (usa)', scope: 'country', label: 'Remote (USA)' },
  { pattern: 'remote (us)', scope: 'country', label: 'Remote (US)' },
  { pattern: 'remote - usa', scope: 'country', label: 'Remote - USA' },
  { pattern: 'remote - us', scope: 'country', label: 'Remote - US' },
  { pattern: 'remote, usa', scope: 'country', label: 'Remote, USA' },
  { pattern: 'remote, us', scope: 'country', label: 'Remote, US' },
  { pattern: 'us remote', scope: 'country', label: 'US Remote' },
  { pattern: 'usa remote', scope: 'country', label: 'USA Remote' },
  { pattern: 'remote in usa', scope: 'country', label: 'Remote in USA' },
  { pattern: 'remote in us', scope: 'country', label: 'Remote in US' },
  { pattern: 'must be located in the us', scope: 'country', label: 'Must be located in the US' },
  { pattern: 'must reside in the us', scope: 'country', label: 'Must reside in the US' },
  { pattern: 'authorized to work in the us', scope: 'country', label: 'US work authorization required' },
  { pattern: 'authorised to work in the us', scope: 'country', label: 'US work authorisation required' },
  { pattern: 'eligible to work in the us', scope: 'country', label: 'US work eligibility required' },
  { pattern: 'right to work in the uk', scope: 'country', label: 'UK right to work required' },
  { pattern: 'must be based in the uk', scope: 'country', label: 'Must be based in the UK' },
  { pattern: 'must be based in canada', scope: 'country', label: 'Must be based in Canada' },
  { pattern: 'canada only', scope: 'country', label: 'Canada only' },
  { pattern: 'must be based in australia', scope: 'country', label: 'Must be based in Australia' },
  { pattern: 'emea only', scope: 'region', label: 'EMEA only' },
  { pattern: 'eu only', scope: 'region', label: 'EU only' },
  { pattern: 'europe only', scope: 'region', label: 'Europe only' },
  { pattern: 'european union', scope: 'region', label: 'European Union' },
  { pattern: 'must be based in europe', scope: 'region', label: 'Must be based in Europe' },
  { pattern: 'us time zones', scope: 'region', label: 'US time zones required' },
  { pattern: 'pst', scope: 'region', label: 'Pacific time overlap' },
  { pattern: 'est ', scope: 'region', label: 'Eastern time overlap' },
  { pattern: 'cst ', scope: 'region', label: 'Central time overlap' },
  { pattern: 'hybrid', scope: 'onsite', label: 'Hybrid' },
  { pattern: 'on-site', scope: 'onsite', label: 'On-site' },
  …9127 tokens truncated… = [];
  for (const item of data.data ?? []) {
    if (!item.remote || !relevant(item.title)) continue;
    const description = strip(item.description);
    const scope = detectScope(description, item.location);
    jobs.push({
      id: `arbeitnow:${item.slug}`,
      source: 'Arbeitnow',
      sourceUrl: 'https://www.arbeitnow.com/',
      title: item.title,
      company: item.company_name,
      location: item.location || 'Europe',
      url: item.url,
      postedAt: item.created_at ? new Date(item.created_at * 1000).toISOString() : undefined,
      tags: item.tags ?? [],
      description: description.slice(0, 4000),
      remoteScope: scope.scope,
      remoteEvidence: scope.evidence
    });
  }
  return jobs;
}

function dedupe(jobs) {
  const seen = new Set();
  return jobs.filter((job) => {
    const key = `${norm(job.company)}|${norm(job.title)}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function digest(jobs, errors) {
  const lines = [
    '# GMP JobPilot — job digest',
    '',
    'Generated ' + new Date().toUTCString() + '. ' + jobs.length + ' Italy-eligible roles above score ' + MIN_SCORE + '.',
    '',
    '| Score | Role | Company | Source | Scope | Posted | Link |',
    '| --- | --- | --- | --- | --- | --- | --- |'
  ];
  for (const job of jobs.slice(0, 40)) {
    const source = job.sourceUrl
      ? (job.source === 'UX Jobs' ? '[Sourced by UX Jobs](' + job.sourceUrl + ')' : '[' + job.source + '](' + job.sourceUrl + ')')
      : job.source;
    lines.push('| ' + job.score + ' | ' + job.title.replace(/\|/g, '/') + ' | ' + job.company.replace(/\|/g, '/') + ' | ' + source + ' | ' + job.remoteScope + ' | ' + (job.postedAt?.slice(0, 10) ?? '—') + ' | [open](' + job.url + ') |');
  }
  if (errors.length) lines.push('', '## Source errors', '', ...errors.map((error) => '- ' + error));
  lines.push('', '_Generated by public/automation/scan.mjs. Job data belongs to the source boards; links point to the original postings._', '');
  return lines.join('\n');
}

export function sourceVisibleCount(sourceName, jobs) {
  return jobs.filter((job) =>
    sourceName === 'Curated verified listings'
      ? Boolean(job.curatedVerifiedAt)
      : job.source === sourceName
  ).length;
}

export function isUnknownRemoteCandidate(job) {
  if (job?.active === false) return false;
  if (italyExclusionEvidence(job?.title, job?.location, job?.description, job?.remoteEvidence)) return false;
  const scope = job?.remoteScope ?? detectScope(job?.description ?? '', job?.location ?? '').scope;
  if (scope !== 'unknown' || isItalyEligibleRemote({ ...job, remoteScope: scope })) return false;
  const evidence = hiringEvidence(job?.remoteEvidence);
  const text = normalize([job?.title, job?.location, job?.description, evidence].filter(Boolean).join('\n'));
  if (hasPositiveOnsiteEvidence(text) || APPLICANT_COUNTRY_RESTRICTION.test(text)) return false;
  const geographicEvidence = normalize([job?.title, job?.location, evidence].filter(Boolean).join('\n'));
  const explicitEuropeRemote = EUROPE_REMOTE_ELIGIBILITY_HINT.test(geographicEvidence) ||
    (EUROPE_HINT.test(geographicEvidence) && REMOTE_HINT.test(geographicEvidence)) ||
    (EUROPE_APPLICANT_HINT.test(text) && REMOTE_HINT.test(text));
  if (!explicitEuropeRemote && !WORLDWIDE_HINT.test(text) && hasNonEuropeLocation(job?.location ?? '')) return false;
  return REMOTE_HINT.test(text);
}

export async function curatedListings(now = Date.now()) {
  const file = path.resolve('public/automation/curated-jobs.json');
  if (!fs.existsSync(file)) return [];
  const entries = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!Array.isArray(entries)) throw new Error('curated-jobs.json must contain an array');
  return entries.flatMap((entry) => {
    if (entry?.status !== 'open' || !entry?.verifiedAt || !entry?.expiresAt) return [];
    const verifiedAt = Date.parse(entry.verifiedAt);
    const expiresAt = Date.parse(entry.expiresAt);
    if (!Number.isFinite(verifiedAt) || !Number.isFinite(expiresAt) || verifiedAt > now || expiresAt <= now) return [];
    const job = entry.job;
    if (!job?.title || !job?.company || !job?.description || !job?.url || !job?.location) return [];
    try {
      const url = new URL(job.url);
      if (url.protocol !== 'https:') return [];
    } catch { return []; }
    if (!['worldwide', 'region', 'country', 'onsite', 'unknown'].includes(job.remoteScope)) return [];
    return [{
      ...job,
      id: job.id || `curated:${entry.id}`,
      source: job.source || 'Curated employer listings',
      tags: Array.isArray(job.tags) ? job.tags : [],
      active: true,
      remoteEvidence: job.remoteEvidence || 'Manually verified listing; see source URL.',
      curatedVerifiedAt: entry.verifiedAt,
      curatedExpiresAt: entry.expiresAt
    }];
  });
}

async function main() {
  const errors = [];
  const tasks = [
    { name: 'Curated verified listings', run: curatedListings },
    { name: 'Remotive', run: remotive },
    { name: 'Jobicy', run: jobicy },
    { name: 'Arbeitnow', run: arbeitnow },
    { name: 'Remote OK', run: remoteok },
    { name: 'We Work Remotely', run: weworkremotely },
    { name: 'Himalayas', run: himalayas },
    { name: 'eLearning Industry', run: elearningIndustry },
    { name: 'Aquent', run: aquent },
    { name: 'Teamed for Learning', run: teamed },
    { name: 'LXD Guild', run: lxdGuild },
    { name: 'Working Nomads', run: workingNomads },
    { name: 'UX Jobs', run: uxjobs }
  ];
  const sourceResults = await Promise.all(tasks.map(async (task) => {
    try {
      return { name: task.name, status: 'ok', jobs: await task.run() };
    } catch (error) {
      const message = error?.message ?? String(error);
      errors.push(task.name + ': ' + message);
      return { name: task.name, status: 'error', message, jobs: [] };
    }
  }));
  const jobs = sourceResults.flatMap((result) => result.jobs);

  // Optional: LinkedIn job-alert emails from Gmail. A failure never blocks other sources.
  let linkedInHealth = null;
  const linkedInConfig = linkedInConfigFromEnv(process.env);
  if (linkedInConfig) {
    try {
      const result = await fetchLinkedInAlertJobs(linkedInConfig);
      for (const job of result.jobs) {
        if (!relevant(job.title)) continue;
        const scope = detectScope(job.description ?? '', job.location);
        jobs.push({ ...job, remoteScope: scope.scope, remoteEvidence: scope.evidence });
      }
      console.log('LinkedIn alerts: ' + result.stats.messages + ' emails -> ' + result.stats.entries + ' unique jobs.');
      linkedInHealth = { name: 'LinkedIn alert', status: 'ok', emails: result.stats.messages, entries: result.stats.entries };
    } catch (error) {
      const message = error?.message ?? String(error);
      errors.push('LinkedIn alerts: ' + message);
      linkedInHealth = { name: 'LinkedIn alert', status: 'error', message };
    }
  }

  // The scheduled artifact and digest must never publish jobs that the app itself
  // would reject for Italy: role-family fit, remote evidence and country locks
  // are applied before scoring, not merely used as a low score component.
  const dedupedJobs = dedupe(jobs);
  const eligible = dedupedJobs.filter((job) => job.active !== false && relevant(job.title) && isItalyEligibleRemote(job));
  const unknownRemote = dedupedJobs.filter((job) => job.active !== false && relevant(job.title) && isUnknownRemoteCandidate(job));
  const scoreCandidates = (items) => items.map((job) => ({ ...job, ...scoreJob(job) }))
    .filter((job) => job.score >= MIN_SCORE)
    .sort((a, b) => b.score - a.score);
  const scored = scoreCandidates(eligible);
  const scoredUnknown = scoreCandidates(unknownRemote);

  const sourceHealth = sourceResults.map((result) => ({
    name: result.name,
    status: result.status,
    count: result.jobs.length,
    visibleCount: sourceVisibleCount(result.name, scored),
    unknownRemoteCount: sourceVisibleCount(result.name, scoredUnknown),
    ...(result.message ? { message: result.message } : {})
  }));
  if (linkedInHealth) {
    sourceHealth.unshift({
      ...linkedInHealth,
      count: linkedInHealth.entries ?? 0,
      visibleCount: scored.filter((job) => job.source === linkedInHealth.name).length,
      unknownRemoteCount: scoredUnknown.filter((job) => job.source === linkedInHealth.name).length
    });
  }

  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(path.join(OUT_DIR, 'jobs.json'), JSON.stringify({
    generatedAt: new Date().toISOString(),
    minScore: MIN_SCORE,
    sourceErrorCount: errors.length,
    sourceErrors: errors,
    fetched: jobs.length,
    eligible: eligible.length,
    unknownRemoteCandidates: unknownRemote.length,
    unknownRemoteCount: scoredUnknown.length,
    count: scored.length,
    sources: sourceHealth,
    jobs: scored,
    unknownRemoteJobs: scoredUnknown
  }, null, 2));
  fs.writeFileSync(path.join(OUT_DIR, 'digest.md'), digest(scored, errors));

  console.log('Scanned ' + jobs.length + ' roles; ' + scored.length + ' confirmed Italy-eligible roles; ' + scoredUnknown.length + ' remote roles with unknown country eligibility; score floor ' + MIN_SCORE + '.');
  if (errors.length) console.error('Errors:\n' + errors.join('\n'));
  if (process.env.GITHUB_STEP_SUMMARY) {
    const unknownSummary = `

### Remote roles with unknown applicant-country eligibility
${scoredUnknown.length} scored listings retained separately; these are not confirmed Italy-eligible and the app's include-unknown preference controls visibility.
`;
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, digest(scored, errors) + unknownSummary);
  }
}

// Run the scan only when this file is the entry point, so tests can import
// scoreJob without triggering network fetches.
const invokedDirectly = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invokedDirectly) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
