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
const STRONG_WORLDWIDE_HINT = /worldwide|world-wide|anywhere in the world|work from anywhere(?! in (?!the world))|open to candidates worldwide|location independent|no location requirement|remote \(global\)|global remote/i;
const WORLDWIDE_HINT = /worldwide remote|remote[\\s,·–-]{0,20}worldwide|worldwide[\\s,·–-]{0,20}remote|work from anywhere(?! in (?!the world))|remote from anywhere(?! in (?!the world))|anywhere in the world|remote globally|global remote|location independent|open to (?:candidates|applicants) worldwide/i;
const EUROPE_REMOTE_ELIGIBILITY_HINT = /(?:remote|work from home|distributed|anywhere).{0,60}(?:europe|emea|european union)|(?:europe|emea|european union).{0,60}(?:remote|work from home|distributed|anywhere)|europe[- ]wide/i;
const EUROPE_APPLICANT_HINT = /(?:applicants?|candidates?)\b[^.!?\n]{0,100}\b(?:europe|emea|european union)\b|\b(?:europe|emea|european union)\b[^.!?\n]{0,100}\b(?:applicants?|candidates?)\b/i;
const REMOTE_HINT = /remote|work from home|distributed|anywhere|global|worldwide|international/i;
const EUROPE_HINT = /europe|european|emea|european union|\bitaly\b|\bitalia\b|\beu\b/i;
const ONSITE_HINT = /\b(hybrid|on-?site|on site|in office|in the office|office based|office-based|in-?person)\b/i;
const NEGATED_ONSITE_HINT = /\b(?:no|not|without|never|does not require|doesn't require|not required to (?:be|work)|not expected to be)\s+(?:(?:any|regular|mandatory|weekly|daily)\s+)*(?:hybrid|on[\s-]?site|in[\s-]?office|in the office|office attendance|office presence|in[\s-]?person)\b/gi;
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
  { pattern: 'onsite', scope: 'onsite', label: 'Onsite' },
  { pattern: 'on site', scope: 'onsite', label: 'On site' },
  { pattern: 'in office', scope: 'onsite', label: 'In office' },
  { pattern: 'in the office', scope: 'onsite', label: 'In the office' },
  { pattern: 'office-based', scope: 'onsite', label: 'Office-based' },
  { pattern: 'office based', scope: 'onsite', label: 'Office based' },
  { pattern: 'in-person', scope: 'onsite', label: 'In person' },
  { pattern: 'in person', scope: 'onsite', label: 'In person' }
];

const strip = (html = '') =>
  html
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<\/(p|div|li|h[1-6]|br)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<li[^>]*>/gi, '• ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

const norm = (value = '') => {
  // Public job APIs are inconsistent: some return company/title as arrays or
  // nested objects. A malformed field must not crash the entire hourly scan.
  const text = typeof value === 'string' || typeof value === 'number'
    ? String(value)
    : Array.isArray(value)
      ? value.map((item) => typeof item === 'string' || typeof item === 'number' ? String(item) : item?.name || item?.label || item?.value || '').filter(Boolean).join(' ')
      : value && typeof value === 'object'
        ? String(value.name || value.label || value.value || value.title || '')
        : '';
  return text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
};

// Mirrors RELEVANCE_TITLE_EXCLUSIONS / RELEVANCE_CORE_TITLE_PATTERNS in
// src/lib/constants.ts and isRelevantTitle() in src/lib/sources.ts.
const RELEVANCE_TITLE_EXCLUSIONS = [
  'sales',
  'account executive',
  'nurse',
  'nursing',
  'clinical',
  'warehouse',
  'driver',
  'golf',
  'ai training',
  'ai trainer',
  'data annotation',
  'model evaluation',
  'model training'
];

const RELEVANCE_CORE_TITLE_PATTERNS = [
  'instructional design',
  'learning experience',
  'learning designer',
  'learning design',
  'curriculum design',
  'e-learning',
  'elearning',
  'learning architect',
  'learning content',
  'learning solutions',
  'training design',
  'ux design', 'ux designer', 'user experience design', 'product design', 'product designer',
  'ux research', 'user experience researcher', 'interaction design', 'content design', 'service design'
];

const hasCoreLearningTitle = (title) => RELEVANCE_CORE_TITLE_PATTERNS.some((pattern) => includesPhrase(title, pattern));

/** A title from a clearly unrelated family; learning words elsewhere must not rescue it. */
const hasOffFamilyTitle = (title) => {
  const t = normalize(title);
  if (hasCoreLearningTitle(t)) return false;
  if (RELEVANCE_TITLE_EXCLUSIONS.some((pattern) => includesPhrase(t, pattern))) return true;
  // "Enablement" is a learning term only next to learning/education wording;
  // alone it is sales, partner or revenue enablement.
  return includesPhrase(t, 'enablement') && !/(learning|education|curriculum|instructional|training)/.test(t);
};

const isInternshipTitle = (title = '') => /(?:^|[^a-z])(?:intern|internship|trainee|apprentice)(?:$|[^a-z])/i.test(String(title));

export const relevant = (title = '') => {
  const t = normalize(title);
  if (isInternshipTitle(t)) return false;
  if (hasOffFamilyTitle(t)) return false;
  const learningFamily = /(instructional|learning experience|learning design|learning designer|learning architect|learning content|learning solutions|learning partner|customer education|enablement|curriculum|educational|e-?learning|training|course design|course developer|course development|course creator|course instructor|course author|online course|courseware|l&d|l and d|ux|user experience|product design|product designer|interaction design|content design|service design|user research)/.test(t);
  const roleFamily = /(design|developer|architect|experience|content|partner|program|specialist|manager|consultant|trainer|educator|strategist|coach|analyst|designer|researcher)/.test(t);
  return learningFamily && roleFamily;
};

// Mirrors detectRemoteScope() in src/lib/scoring.ts (same order, same regex
// rules) so scan.mjs classifies scope exactly like the app.
export function detectScope(text, location = '') {
  const haystack = normalize(`${location}\n${text}`);
  const italyExclusion = italyExclusionEvidence(location, text);
  if (italyExclusion) return { scope: 'country', evidence: italyExclusion };
  const restrictions = REMOTE_RESTRICTION_SIGNALS.filter((signal) => {
    const pattern = normalize(signal.pattern);
    return pattern.length <= 4 ? new RegExp(`\\b${pattern}\\b`).test(haystack) : haystack.includes(pattern);
  });
  // Harder constraints win: a hybrid/on-site role stays on-site even when the
  // same posting also names a region that happens to cover Europe.
  const restriction = restrictions.find((signal) => signal.scope === 'onsite') ?? restrictions.find((signal) => signal.scope === 'country') ?? restrictions[0];
  if (restriction) return { scope: restriction.scope, evidence: restriction.label };

  const strongWorldwide = REMOTE_STRONG_WORLDWIDE_SIGNALS.find((signal) => haystack.includes(normalize(signal)));
  if (strongWorldwide) return { scope: 'worldwide', evidence: strongWorldwide };

  if (/\bremote\b/.test(haystack) && /\b(anywhere|global|international)\b/.test(haystack)) {
    return { scope: 'worldwide', evidence: 'Remote and open to international candidates.' };
  }

  // A non-European location is a country lock unless the posting explicitly
  // says worldwide or Europe. This runs before the generic "fully remote" /
  // "distributed team" wording, which is not an eligibility promise.
  if (!EUROPE_HINT.test(haystack) && !STRONG_WORLDWIDE_HINT.test(haystack) && hasNonEuropeLocation(location)) {
    return { scope: 'country', evidence: `Location outside Europe: ${location}.` };
  }

  const worldwide = REMOTE_WORLDWIDE_SIGNALS.find((signal) => haystack.includes(normalize(signal)));
  if (worldwide) return { scope: 'worldwide', evidence: worldwide };

  if (/\bremote\b/.test(haystack)) {
    return { scope: 'unknown', evidence: 'Marked remote, but the eligible locations are not stated.' };
  }

  if (hasPositiveOnsiteEvidence(haystack)) {
    return { scope: 'onsite', evidence: 'Location-bound role.' };
  }

  return { scope: 'unknown', evidence: 'No explicit remote statement found.' };
}

export function classifyHimalayasRestrictions(restrictions = []) {
  const values = (restrictions ?? []).filter(Boolean);
  if (!values.length || values.some((value) => /worldwide|anywhere|global/i.test(value))) {
    return { scope: 'worldwide', evidence: 'Himalayas lists the role without a country restriction; worldwide applicants are eligible.' };
  }
  const location = values.join(', ');
  if (/(europe|european|emea|\beu\b|\bitaly\b|\bitalia\b|\bit\b)/i.test(location)) {
    return { scope: 'region', evidence: 'Himalayas eligible candidate locations include Europe/Italy: ' + location + '.' };
  }
  return { scope: 'country', evidence: 'Himalayas requires candidates to be located in: ' + location + '.' };
}

export function classifyJobicyGeo(jobGeo, description = '') {
  const geo = String(jobGeo ?? '').trim();
  if (hasPositiveOnsiteEvidence(description)) {
    return { scope: 'onsite', evidence: 'Jobicy posting contains explicit hybrid/on-site work requirements.' };
  }
  if (/exclude(?:d|s)?\s+italy|not\s+italy|italy\s+(?:excluded|not eligible)/i.test(geo)) {
    return { scope: 'country', evidence: 'Jobicy geography explicitly excludes Italy: ' + geo + '.' };
  }
  if (/\b(worldwide|global|anywhere in the world|work from anywhere|any location)\b/i.test(geo)) {
    return { scope: 'worldwide', evidence: 'Jobicy remote listing permits worldwide work: ' + geo + '.' };
  }
  if (/\b(italy|italia)\b/i.test(geo)) {
    return { scope: 'region', evidence: 'Jobicy remote listing explicitly includes Italy: ' + geo + '.' };
  }
  if (/\b(europe|european|emea|european union|eu)\b/i.test(geo)) {
    return { scope: 'region', evidence: 'Jobicy remote listing explicitly includes Europe/EMEA: ' + geo + '.' };
  }
  if (geo && !/^(remote|remote only|work from home)$/i.test(geo)) {
    return { scope: 'country', evidence: 'Jobicy remote listing is restricted to the listed geography: ' + geo + '.' };
  }
  const detected = detectScope(description, geo);
  if (detected.scope === 'worldwide' || detected.scope === 'onsite' || detected.scope === 'country') return detected;
  return {
    scope: 'unknown',
    evidence: 'Jobicy publishes this in its remote-jobs API, but eligible countries are not specified' + (geo ? ' (' + geo + ')' : '') + '.'
  };
}

const LOCK_COUNTRIES = 'us|usa|u\\.s\\.|united states|canada|uk|united kingdom|india|australia';
const APPLICANT_COUNTRY_RESTRICTION = new RegExp(
  [
    '\\b(?:applicants?|candidates?|employees?|contractors?|team members?)\\b[^.!?\\n]{0,220}\\b(?:must|need to|required to|are required to|should)\\b[^.!?\\n]{0,160}\\b(?:be based|reside|live|be located|be resident|be authorized|be authorised|have the right to work)\\b[^.!?\\n]{0,100}\\b(?:' + LOCK_COUNTRIES + ')\\b',
    '\\b(?:must|need to|required to|are required to)\\s+(?:be based|reside|live|be located|be resident|be authorized|be authorised|have the right to work)\\s+(?:in|within)\\s+(?:the\\s+)?(?:' + LOCK_COUNTRIES + ')\\b',
    '\\b(?:only\\s+)?(?:applicants?|candidates?|residents?)\\s+(?:from|based in|located in|residing in)\\s+(?:the\\s+)?(?:' + LOCK_COUNTRIES + ')\\b',
    '\\b(?:' + LOCK_COUNTRIES + ')\\s*[- ]only\\s+(?:applicants?|candidates?|residents?)\\b',
    '\\b(?:authorized|authorised)\\s+to\\s+work\\s+in\\s+(?:the\\s+)?(?:' + LOCK_COUNTRIES + ')\\b',
    '\\b(?:remote|position|role|job|opening|opportunity)\\b[^.!?\\n]{0,80}\\b(?:' + LOCK_COUNTRIES + ')\\s+only\\b',
    '\\bremote\\s*(?:[-,(]\\s*)?(?:the\\s+)?(?:us(?!\\s+time)|usa|u\\.s\\.|united states|canada|uk|united kingdom|india|australia)\\b',
    '\\b(?:us(?!\\s+time)|usa|u\\.s\\.|united states|canada|uk|united kingdom|india|australia)\\s*[-)]?\\s*remote\\b',
    '\\bremote\\s+(?:in|within|across|anywhere in)\\s+(?:the\\s+)?(?:us(?!\\s+time)|usa|u\\.s\\.|united states|canada|uk|united kingdom|india|australia)\\b',
    '\\b(?:' + LOCK_COUNTRIES + ')\\s+only\\b',
    '\\bmust\\s+be\\s+located\\s+in\\s+(?:the\\s+)?(?:country|same country)\\b'
  ].join('|'),
  'i'
);

// An explicit exclusion of Italy beats any "worldwide" wording or location label.
// Mirrors ITALY_EXCLUSION in src/lib/scoring.ts.
const ITALY_EXCLUSION = new RegExp(
  [
    "(?:unable|not able|cannot|can't|can not|do not|don't|will not|won't|not)\\s+(?:to\\s+)?(?:consider|accept|hire|hiring|employ|engage)\\b(?:(?!outside|unless|only|aren't|are not)[^.;\\n]){0,140}?\\b(?:italy|italia)\\b",
    "\\b(?:excluding|except|excepting|other than|not including)\\b[^.;\\n]{0,80}?\\b(?:italy|italia)\\b",
    "\\b(?:italy|italia)\\b[^.;\\n]{0,30}\\b(?:excluded|not eligible|ineligible|not supported|not available)\\b",
    "\\bnot\\s+(?:open|available|eligible)\\s+(?:to|for|in)\\b[^.;\\n]{0,80}?\\b(?:italy|italia)\\b"
  ].join('|'),
  'i'
);

function italyExclusionEvidence(...parts) {
  const original = parts.map((part) => strip(String(part ?? ''))).join('\n');
  const match = ITALY_EXCLUSION.exec(normalize(original));
  if (!match) return undefined;
  const start = Math.max(original.lastIndexOf('.', match.index) + 1, original.lastIndexOf('\n', match.index) + 1);
  const end = original.indexOf('.', match.index + match[0].length);
  const sentence = original.slice(start, end < 0 ? undefined : end + 1).replace(/\s+/g, ' ').trim().slice(0, 240);
  return sentence || 'The posting excludes Italy.';
}
function countryEvidence(job,text) {
  const locationText=[job.title,job.location,job.description].join(' ').replace(/\bU\.S\.(?:A\.)?/gi,'United States');
  const hiringList=/\b(?:remote|must (?:currently )?(?:live|reside|be based|be located) in)\s+(?:(?:in|from|within|the|across|anywhere|or|and|united states|canada|usa|us|uk|united kingdom|france|germany|spain|europe|emea)\s+)*(italy|italia|europe|emea|eu|european union)\b/i;
  const mixed=hiringList.test(normalize(locationText).replace(/[,/]+/g,' '));
  const restriction=/\b(?:must (?:currently )?(?:live|reside|be based|be located)|authori[sz]ed to work|right to work|permission to work) in (?:the )?(?:united states|usa|us|canada|uk|united kingdom|germany|france|spain|india|ireland|australia|netherlands)\b/i.exec(locationText);
  const alsoEurope=/^[\s,/]+(?:(?:or|and|canada|uk|usa|germany|france)[\s,/]+)*(?:italy|italia|europe|eu|emea)\b/i;
  const hardLimit=restriction && !alsoEurope.test(locationText.slice(restriction.index+restriction[0].length));
  const countryLimit = APPLICANT_COUNTRY_RESTRICTION.exec(text);
  const limited=countryLimit && !alsoEurope.test(text.slice(countryLimit.index+countryLimit[0].length));
  return {mixed,blocked:hardLimit||limited};
}
export function isItalyEligibleRemote(job) {
  if (italyExclusionEvidence(job.title, job.location, job.description, job.remoteEvidence)) return false;
  const scope = job.remoteScope ?? detectScope(job.description ?? '', job.location ?? '').scope;
  if (scope === 'onsite' || scope === 'country') return false;
  const evidence = hiringEvidence(job.remoteEvidence);
  const text = normalize([job.title, job.location, job.description, evidence].filter(Boolean).join('\n'));
  const {mixed,blocked}=countryEvidence(job,text);
  if (hasPositiveOnsiteEvidence(text) || blocked) return false;
  if (scope === 'worldwide' || WORLDWIDE_HINT.test(text)) return true;

  // Mirror the app's stricter Italy gate: generic remote does not establish
  // cross-border hiring eligibility. Unknown-scope jobs need explicit Europe/EMEA.
  const geographicEvidence = normalize([job.title, job.location, evidence].filter(Boolean).join('\n'));
  const explicitEuropeRemote = /\b(?:work from anywhere in (?:the )?(?:european union|europe|eu|emea|italy)|remote for italy only)\b/i.test(text) || (mixed && REMOTE_HINT.test(text)) || EUROPE_REMOTE_ELIGIBILITY_HINT.test(geographicEvidence) ||
    (EUROPE_HINT.test(geographicEvidence) && (REMOTE_HINT.test(geographicEvidence) || scope === 'region')) ||
    (EUROPE_APPLICANT_HINT.test(text) && REMOTE_HINT.test(text));

  if (!explicitEuropeRemote && !WORLDWIDE_HINT.test(text) && hasNonEuropeLocation(job.location ?? '')) return false;
  if (scope === 'region' || (scope === 'unknown' && explicitEuropeRemote)) {
    return explicitEuropeRemote;
  }
  if (scope === 'unknown') return false;
  return REMOTE_HINT.test(text);
}

async function himalayas() {
  // Himalayas' `q=` is a literal phrase filter; these are the phrases with real yield.
  const terms = ['learning design', 'learning content', 'training design', 'instructional design', 'learning and development', 'lxd'];
  const seen = new Set();
  const jobs = [];
  for (const term of terms) {
    const data = await getJson(`https://himalayas.app/jobs/api/search?q=${encodeURIComponent(term)}&country=IT&page=1`);
    for (const item of data.jobs ?? []) {
      const id = item.guid || item.applicationLink || item.title;
      if (!id || seen.has(id)) continue;
      seen.add(id);
      if (item.expiryDate && new Date(item.expiryDate).getTime() <= Date.now()) continue;
      if (!relevant(item.title)) continue;
      const description = strip(item.description ?? '');
      const salary = item.minSalary && item.maxSalary
        ? `${item.currency ?? 'USD'} ${item.minSalary}–${item.maxSalary}`
        : undefined;
      const restrictions = item.locationRestrictions ?? [];
      const geo = classifyHimalayasRestrictions(restrictions);
      const location = restrictions.length ? restrictions.join(', ') : 'Worldwide, remote';
      jobs.push({
        id: `himalayas:${id}`,
        source: 'Himalayas',
        sourceUrl: 'https://himalayas.app',
        title: item.title,
        company: item.companyName ?? 'Himalayas listing',
        location,
        url: item.applicationLink || item.guid,
        salary,
        postedAt: item.pubDate ? new Date(item.pubDate * 1000).toISOString() : undefined,
        tags: [...(item.categories ?? []), ...(item.parentCategories ?? [])].filter((t) => typeof t === 'string' && t.length <= 60).slice(0, 10),
        description: description.slice(0, 4000),
        remoteScope: geo.scope,
        remoteEvidence: geo.evidence
      });
    }
  }
  return jobs;
}

// ---------------------------------------------------------------------------
// Scoring engine — mirrors src/lib/scoring.ts (same weights, constants and
// formula). The app and the digest must agree on how good a job is; the
// parity test in scripts/test-scorer-parity.mts enforces this.
// Weights: title .22, keywords .28, remote .20, timezone .10, salary .10,
// recency .10; points = round(value * weight * 100), total 0–100.
// ---------------------------------------------------------------------------

const TARGET_TITLE_PATTERNS = [
  'learning experience designer',
  'learning experience design',
  'learning designer',
  'learning design',
  'instructional designer',
  'instructional design',
  'senior instructional designer',
  'e-learning designer',
  'elearning designer',
  'digital learning designer',
  'curriculum designer',
  'learning architect',
  'learning experience architect',
  'lx designer',
  'id designer',
  'learning content designer',
  'educational designer',
  'training designer',
  'learning solutions designer',
  'ux designer', 'ux/ui designer', 'ui designer', 'product designer', 'product design',
  'ux researcher', 'user experience researcher', 'interaction designer', 'content designer', 'service designer'
];

const TITLE_NEGATIVE_PATTERNS = [
  'instructional design manager',
  'head of learning',
  'director of learning',
  'sales',
  'account executive',
  'nurse',
  'clinical',
  'warehouse'
];

const COMPETENCY_TAXONOMY = [
  { label: 'Instructional design', terms: ['instructional design', 'instructional designer', 'id methodology'] },
  { label: 'Learning experience design', terms: ['learning experience design', 'learning experience', 'lxd', 'learner experience'] },
  { label: 'ADDIE', terms: ['addie'] },
  { label: 'SAM', terms: ['sam model', 'successive approximation', 'sam '] },
  { label: 'Adult learning', terms: ['adult learning', 'andragogy', 'adult learners'] },
  { label: 'Universal Design for Learning', terms: ['universal design for learning', 'udl'] },
  { label: 'Bloom taxonomy', terms: ['bloom', 'learning objectives', 'learning outcomes'] },
  { label: 'Kirkpatrick', terms: ['kirkpatrick', 'training evaluation', 'learning evaluation'] },
  { label: 'Needs analysis', terms: ['needs analysis', 'training needs', 'gap analysis'] },
  { label: 'Curriculum design', terms: ['curriculum', 'course design', 'program design'] },
  { label: 'Microlearning', terms: ['microlearning', 'micro-learning', 'bite-sized'] },
  { label: 'Gamification', terms: ['gamification', 'game-based', 'serious game'] },
  { label: 'Assessment design', terms: ['assessment', 'rubric', 'quiz', 'certification exam'] },
  { label: 'Articulate Storyline', terms: ['articulate storyline', 'storyline 360', 'articulate 360'] },
  { label: 'Articulate Rise', terms: ['articulate rise', 'rise 360'] },
  { label: 'Adobe Captivate', terms: ['captivate'] },
  { label: 'Camtasia', terms: ['camtasia'] },
  { label: 'H5P', terms: ['h5p'] },
  { label: 'Vyond', terms: ['vyond', 'goanimate'] },
  { label: 'Genially', terms: ['genially'] },
  { label: 'SCORM', terms: ['scorm'] },
  { label: 'xAPI / Tin Can', terms: ['xapi', 'tin can'] },
  { label: 'LMS', terms: ['lms', 'learning management system', 'learning platform'] },
  { label: 'Moodle', terms: ['moodle'] },
  { label: 'Canvas LMS', terms: ['canvas lms', 'instructure'] },
  { label: 'Docebo', terms: ['docebo'] },
  { label: 'LearnDash', terms: ['learndash'] },
  { label: 'Teachable', terms: ['teachable'] },
  { label: 'Thinkific', terms: ['thinkific'] },
  { label: 'Figma', terms: ['figma'] },
  { label: 'Adobe XD', terms: ['adobe xd', ' xd '] },
  { label: 'Adobe Creative Suite', terms: ['photoshop', 'illustrator', 'indesign', 'after effects', 'premiere'] },
  { label: 'Information design', terms: ['information design', 'information architecture', 'visual communication'] },
  { label: 'UX / usability', terms: ['ux', 'usability', 'user experience', 'user-centred', 'user-centered'] },
  { label: 'Accessibility', terms: ['accessibility', 'wcag', 'section 508', 'a11y', 'ada compliance'] },
  { label: 'Video production', terms: ['video production', 'video editing', 'motion graphics', 'screen recording'] },
  { label: 'AI-assisted learning', terms: ['ai', 'artificial intelligence', 'generative ai', 'chatgpt', 'llm'] },
  { label: 'Learning analytics', terms: ['learning analytics', 'data analysis', 'reporting', 'dashboards'] },
  { label: 'Stakeholder management', terms: ['stakeholder', 'sme', 'subject matter expert', 'cross-functional'] },
  { label: 'Project management', terms: ['project management', 'project plan', 'agile', 'scrum', 'kanban', 'jira'] },
  { label: 'Localisation', terms: ['localisation', 'localization', 'translation', 'multilingual'] },
  { label: 'Facilitation', terms: ['facilitation', 'workshop', 'train the trainer', 'coaching'] },
  { label: 'Onboarding', terms: ['onboarding', 'induction'] },
  { label: 'Customer education', terms: ['customer education', 'customer academy', 'partner enablement'] },
  { label: 'Compliance training', terms: ['compliance training', 'regulatory training', 'mandatory training'] }
];

const JOB_BOILERPLATE = new Set(
  'team teams role roles work working company companies candidate candidates job jobs apply application applications experience years year people help helping join looking look including include includes plus etc via per across within using use used new well also strong excellent good great ability able want wants need needs must required requirements responsibilities preferred qualifications benefits salary remote fully'.split(
    ' '
  )
);

const STOPWORDS = new Set(
  'a an and are as at be been being but by can could do does for from had has have he her his i if in into is it its job just like may more most must my no not of on one or our out over own said she should so some such than that the their them then there these they this those to too up us very was we were what when where which while who why will with would you your'.split(
    ' '
  )
);

// normalize mirrors src/lib/text.ts normalize() (curly quotes folded).
function normalize(value = '') {
  return String(value)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[’‘]/g, "'")
    .replace(/[“”]/g, '"');
}

function tokenize(value) {
  return normalize(value)
    .replace(/[^a-z0-9+#./\s-]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length > 1);
}

function keywordsFromText(text, limit = 40) {
  const counts = new Map();
  for (const token of tokenize(text)) {
    if (token.length < 3 || STOPWORDS.has(token)) continue;
    counts.set(token, (counts.get(token) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([word]) => word);
}

function includesPhrase(haystack, phrase) {
  const h = ` ${normalize(haystack).replace(/[^a-z0-9+#./\s-]/g, ' ').replace(/\s+/g, ' ')} `;
  const p = ` ${normalize(phrase).replace(/[^a-z0-9+#./\s-]/g, ' ').replace(/\s+/g, ' ')} `;
  return h.includes(p);
}

function unique(items) {
  return [...new Set(items)];
}

function parseDate(value) {
  if (!value) return undefined;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

function daysAgo(value) {
  const date = parseDate(value);
  if (!date) return undefined;
  return Math.max(0, Math.floor((Date.now() - date.getTime()) / 86_400_000));
}

function titleMatchScore(title, targetTitles) {
  const t = normalize(title);
  if (isInternshipTitle(title) || TITLE_NEGATIVE_PATTERNS.some((p) => includesPhrase(t, p))) {
    return { value: 0.15, reason: 'Title falls outside the LXD/ID target family.' };
  }
  const targets = unique([...targetTitles.map(normalize), ...TARGET_TITLE_PATTERNS]);
  const exact = targets.find((target) => target.length > 4 && t.includes(target));
  if (exact) return { value: 1, reason: `Title matches “${title}” to your target role.` };
  if (t.includes('learning') && t.includes('design')) return { value: 0.9, reason: 'Title combines learning and design.' };
  if (t.includes('instructional') || t.includes('curriculum')) return { value: 0.85, reason: 'Title sits in the instructional/curriculum family.' };
  if (t.includes('learning') || t.includes('education')) return { value: 0.6, reason: 'Learning-adjacent title; read the scope carefully.' };
  if (/customer (support|success|service|care|experience)|client support|customer happiness|cliente|atendimento|suporte ao cliente|assistenza|servizio clienti|supporto clienti|customer-facing/.test(t)) {
    return { value: 0.35, reason: 'Customer-facing support role; transferable communication and service skills, not an LXD/ID role.' };
  }
  if (t.includes('design')) return { value: 0.45, reason: 'Design title outside the learning specialism.' };
  return { value: 0.2, reason: 'Title does not obviously match your target roles.' };
}

function profileText(profile) {
  return normalize(
    [
      profile.summary,
      profile.headline,
      ...profile.skills,
      ...profile.tools,
      ...profile.languages.map((language) => language.name),
      ...profile.experiences.flatMap((experience) => [experience.role, ...experience.bullets])
    ].join(' ')
  );
}

function profileCompetencies(profile) {
  const haystack = profileText(profile);
  return COMPETENCY_TAXONOMY.filter((item) => item.terms.some((term) => haystack.includes(normalize(term)))).map((item) => item.label);
}

function jobCompetencies(text) {
  const haystack = normalize(text);
  return COMPETENCY_TAXONOMY.filter((item) => item.terms.some((term) => haystack.includes(normalize(term)))).map((item) => item.label);
}

function keywordMatch(text, profile) {
  const owned = new Set(profileCompetencies(profile));
  const required = jobCompetencies(text);
  const matched = required.filter((item) => owned.has(item));
  const missing = required.filter((item) => !owned.has(item));

  const profileWords = profileText(profile);
  const jdKeywords = keywordsFromText(text, 45).filter((word) => !JOB_BOILERPLATE.has(word) && word.length > 3);
  const tokenHits = jdKeywords.filter((word) => profileWords.includes(word));
  const tokenCoverage = jdKeywords.length ? tokenHits.length / jdKeywords.length : 0;
  const competencyCoverage = required.length ? matched.length / required.length : tokenCoverage;

  const value = Math.min(1, 0.12 + competencyCoverage * 0.63 + tokenCoverage * 0.25);

  return {
    value,
    matched: unique([...matched, ...tokenHits]).slice(0, 24),
    missing: missing.slice(0, 16)
  };
}

function remoteScoreValue(scope, settings = {}) {
  switch (scope) {
    case 'worldwide':
      return 1;
    case 'region':
      return 0.65;
    case 'country':
      return 0.2;
    case 'onsite':
      return 0;
    default:
      return settings.remoteOnly ? 0.45 : 0.6;
  }
}

function timezoneFit(text) {
  const t = normalize(text);
  if (/(async|asynchronous|flexible hours|flexible working hours)/.test(t)) return 1;
  if (/(cet|cest|central european|european time|emea)/.test(t)) return 0.95;
  if (/\b(pst|pacific time|est|eastern time|cst|central time|mst|mountain time)\b/.test(t)) return 0.35;
  if (/\b(gmt|utc|bst)\b/.test(t)) return 0.85;
  if (/(time zone|timezone|overlap)/.test(t)) return 0.6;
  return 0.7;
}

function toEur(amount, currency) {
  const c = String(currency).toUpperCase();
  if (c.includes('USD') || c === '$') return amount * 0.92;
  if (c.includes('GBP') || c === '£') return amount * 1.17;
  return amount;
}

function salarySignalValue(salary, text) {
  const source = `${salary ?? ''} ${text}`;
  const matches = [...source.matchAll(/([$€£])\s?(\d{2,3})(?:[.,](\d{3}))?(k)?/gi)];
  const values = [];
  for (const match of matches) {
    const symbol = match[1];
    const base = Number(`${match[2]}${match[3] ?? ''}`);
    const amount = match[4] ? base * 1000 : base < 1000 ? base * 1000 : base;
    if (amount >= 15_000 && amount <= 400_000) values.push(toEur(amount, symbol));
  }
  if (!values.length) return 0.5;
  const midpoint = values.length > 1 ? (Math.min(...values) + Math.max(...values)) / 2 : values[0];
  return midpoint >= 60_000 ? 1 : midpoint >= 45_000 ? 0.8 : midpoint >= 35_000 ? 0.55 : 0.3;
}

function recencyValue(postedAt) {
  const days = daysAgo(postedAt);
  if (days === undefined) return 0.5;
  if (days <= 3) return 1;
  if (days <= 7) return 0.85;
  if (days <= 14) return 0.65;
  if (days <= 30) return 0.4;
  return 0.2;
}

// The digest has no access to the user's Firestore profile (PII never leaves
// the app), so it scores against this domain profile: target titles plus the
// LXD/ID keyword set as skills. Same engine, same formula as the app.
export const DIGEST_PROFILE = {
  summary: '',
  headline: 'Learning Experience Designer',
  skills: PROFILE.keywords,
  tools: [],
  languages: [],
  targetTitles: PROFILE.titles,
  experiences: []
};

export function scoreJob(job, profile = DIGEST_PROFILE, settings = {}) {
  const text = `${job.title}\n${job.description}\n${job.tags.join(' ')}`;
  const title = titleMatchScore(job.title, profile.targetTitles ?? []);
  const keywords = keywordMatch(text, profile);
  const remote = remoteScoreValue(job.remoteScope, settings);
  const timezone = timezoneFit(text);
  const salary = salarySignalValue(job.salary, job.description);
  const recency = recencyValue(job.postedAt);

  const definitions = [
    { key: 'title', label: 'Title fit', weight: 0.22, value: title.value },
    { key: 'keywords', label: 'CV overlap', weight: 0.28, value: keywords.value },
    { key: 'remote', label: 'Remote eligibility', weight: 0.2, value: remote },
    { key: 'timezone', label: 'Time-zone fit', weight: 0.1, value: timezone },
    { key: 'salary', label: 'Compensation', weight: 0.1, value: salary },
    { key: 'recency', label: 'Freshness', weight: 0.1, value: recency }
  ];

  const components = definitions.map((component) => ({
    ...component,
    points: Math.round(component.value * component.weight * 100)
  }));

  const total = components.reduce((sum, component) => sum + component.points, 0);
  const verdict = /metadata.only listing|linkedin job alert match|alert email carries no job description/i.test(job.description||'')
    ? 'Preview only — check the full description and eligibility'
    : total >= 80
      ? 'Strong fit — worth tailoring today'
      : total >= 65
        ? 'Good fit — tailor before applying'
        : total >= 50
          ? 'Stretch — verify the details first'
          : 'Low priority for your search';

  return {
    score: total,
    verdict,
    matchedKeywords: keywords.matched,
    missingKeywords: keywords.missing
  };
}

async function getJson(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(18_000), headers: { Accept: 'application/json', 'User-Agent': 'GMP-JobPilot/1.0' } });
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
  return response.json();
}

async function getText(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(18_000), headers: { Accept: 'application/rss+xml, application/xml, text/xml', 'User-Agent': 'GMP-JobPilot/1.0' } });
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
  return response.text();
}

const xmlValue = (xml, tag) => {
  const match = xml.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, 'i'));
  return strip((match?.[1] ?? '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1'));
};

async function remotive() {
  const terms = ['instructional designer', 'learning experience designer', 'learning designer', 'e-learning designer'];
  const jobs = [];
  for (const term of terms) {
    const data = await getJson(`https://remotive.com/api/remote-jobs?search=${encodeURIComponent(term)}&limit=40`);
    for (const item of data.jobs ?? []) {
      if (!relevant(item.title)) continue;
      const description = strip(item.description);
      const scope = detectScope(description, item.candidate_required_location);
      jobs.push({
        id: `remotive:${item.id}`,
        source: 'Remotive',
        sourceUrl: 'https://remotive.com/',
        title: item.title,
        company: item.company_name,
        location: item.candidate_required_location || 'Remote',
        url: item.url,
        salary: item.salary || undefined,
        postedAt: item.publication_date,
        tags: item.tags ?? [],
        description: description.slice(0, 4000),
        remoteScope: scope.scope,
        remoteEvidence: scope.evidence
      });
    }
  }
  return jobs;
}

export async function jobicy() {
  const urls = [
    'https://jobicy.com/api/jobs?count=50&industry=education',
    'https://jobicy.com/api/jobs?count=50&tag=instructional%20design',
    'https://jobicy.com/api/jobs?count=50&tag=learning%20design'
  ];
  const jobs = new Map();
  for (const url of urls) {
    const data = await getJson(url);
    for (const item of data.jobs ?? []) {
      if (item.expiryDate && new Date(item.expiryDate).getTime() <= Date.now()) continue;
      let safeUrl;
      try {
        const parsed = new URL(item.url);
        if (parsed.protocol !== 'https:') continue;
        safeUrl = parsed.toString();
      } catch { continue; }
      if (!relevant(item.jobTitle)) continue;
      const description = strip(item.jobDescription);
      const scope = classifyJobicyGeo(item.jobGeo, description);
      const jobTypes = Array.isArray(item.jobType) ? item.jobType : item.jobType ? [item.jobType] : [];
      jobs.set(String(item.id || safeUrl), {
        id: `jobicy:${item.id}`,
        source: 'Jobicy',
        sourceUrl: 'https://jobicy.com',
        title: item.jobTitle,
        company: item.companyName,
        location: item.jobGeo || 'Remote',
        url: safeUrl,
        companyLogo: item.companyLogo,
        salary: item.annualSalaryMin && item.annualSalaryMax ? `${item.salaryCurrency ?? ''} ${item.annualSalaryMin}–${item.annualSalaryMax}`.trim() : undefined,
        postedAt: item.pubDate,
        employmentType: jobTypes.join(', ') || undefined,
        tags: [...(item.jobIndustry ?? []), ...jobTypes].filter(Boolean),
        description: description.slice(0, 4000),
        remoteScope: scope.scope,
        remoteEvidence: scope.evidence
      });
    }
  }
  return [...jobs.values()];
}

async function relaySource(path, source) {
  const base = String(process.env.JOBPILOT_RELAY_URL || 'https://jobpilot-relay.cyclicgmp.workers.dev').replace(/\/+$/, '');
  const terms = path === 'uxjobs' ? '' : '?terms=' + encodeURIComponent('instructional designer,learning experience designer,learning designer,ux designer,product designer');
  const data = await getJson(base + '/api/relay/' + path + terms);
  if (data.status && data.status !== 'live') throw new Error(source + ': ' + data.status);
  return (data.jobs ?? []).map((item) => ({
    ...item,
    source,
    sourceUrl: item.sourceUrl || undefined,
    remoteScope: item.remoteScope || 'unknown',
    remoteEvidence: item.remoteEvidence || ''
  }));
}

async function elearningIndustry() { return relaySource('elearning-industry', 'eLearning Industry'); }
async function aquent() { return relaySource('aquent', 'Aquent'); }
async function teamed() { return relaySource('teamed', 'Teamed for Learning'); }
async function lxdGuild() { return relaySource('lxd-guild', 'LXD Guild'); }
async function workingNomads() { return relaySource('working-nomads', 'Working Nomads'); }
async function uxjobs() { return relaySource('uxjobs', 'UX Jobs'); }

async function remoteok() {
  const data = await getJson('https://remoteok.com/api');
  return (data ?? []).flatMap((item) => {
    if (!item.position || !item.company || !item.description || !relevant(item.position)) return [];
    const description = strip(item.description);
    const scope = detectScope(description, item.location);
    return [{ id: `remoteok:${item.id}`, source: 'Remote OK', sourceUrl: 'https://remoteok.com/', title: item.position, company: item.company,
      location: item.location || 'Remote', url: item.apply_url || item.url || `https://remoteok.com/remote-jobs/${item.slug ?? item.id}`,
      postedAt: item.date, tags: item.tags ?? [], description: description.slice(0, 4000), remoteScope: scope.scope, remoteEvidence: scope.evidence }];
  });
}

async function weworkremotely() {
  const xml = await getText('https://weworkremotely.com/categories/remote-design-jobs.rss');
  return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/gi)].flatMap(([, item], index) => {
    const title = xmlValue(item, 'title'); const description = xmlValue(item, 'description'); const url = xmlValue(item, 'link');
    if (!title || !description || !url || !relevant(title)) return [];
    const location = xmlValue(item, 'region') || 'Remote'; const scope = detectScope(description, location);
    return [{ id: `wwr:${url || index}`, source: 'We Work Remotely', sourceUrl: 'https://weworkremotely.com/categories/remote-design-jobs', title, company: title.split(':')[0] || 'We Work Remotely listing',
      location, url, postedAt: xmlValue(item, 'pubDate'), tags: [xmlValue(item, 'category'), xmlValue(item, 'skills')].filter(Boolean),
      description: description.slice(0, 4000), remoteScope: scope.scope, remoteEvidence: scope.evidence }];
  });
}

async function arbeitnow() {
  const data = await getJson('https://www.arbeitnow.com/api/job-board-api');
  const jobs = [];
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
  const {mixed,blocked}=countryEvidence(job,text);
  if (hasPositiveOnsiteEvidence(text) || blocked) return false;
  const geographicEvidence = normalize([job?.title, job?.location, evidence].filter(Boolean).join('\n'));
  const explicitEuropeRemote = (mixed && REMOTE_HINT.test(text)) || EUROPE_REMOTE_ELIGIBILITY_HINT.test(geographicEvidence) ||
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
