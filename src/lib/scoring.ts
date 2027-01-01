import { dismissalKeys, wasDismissed, isSubmitted, submittedVacancies } from './vacancy';
import { feedDestination } from './jobLinks';
import { isSearchMatch as selectedFacets, jobSearchPreferences } from './jobSearch';
import {
  COMPETENCY_TAXONOMY,
  REMOTE_RESTRICTION_SIGNALS,
  TARGET_TITLE_PATTERNS,
  RELEVANCE_CORE_TITLE_PATTERNS,
  RELEVANCE_TITLE_EXCLUSIONS
} from './constants';
import type { Job, JobSearchPreferences, NotRelevantReason, Profile, RelevanceFeedback, RemoteScope, ScoreComponent, ScoreResult } from '../types';
import { daysAgo, includesPhrase, keywordsFromText, normalize, plainEvidence, sentenceAround, stripHtml, unique } from './text';

const JOB_BOILERPLATE = new Set(
  'team teams role roles work working company companies candidate candidates job jobs apply application applications experience years year people help helping join looking look including include includes plus etc via per across within using use used new well also strong excellent good great ability able want wants need needs must required requirements responsibilities preferred qualifications benefits salary remote fully'.split(
    ' '
  )
);

function evidenceFrom(text: string, location: string, pattern: string, fallback: string): string {
  const needle = normalize(pattern);
  for (const source of [stripHtml(text || ''), location]) {
    const index = normalize(source).indexOf(needle);
    if (index >= 0) return plainEvidence(sentenceAround(source, index)) || fallback;
  }
  return fallback;
}

// A global customer base or "fully remote" does not name a hiring region.
// An unrestricted label is meaningful only in a location field. In the
// description require language about where a person can work or apply.
export const WORLDWIDE_LOCATION = /^(?:world-?wide|global|anywhere(?: in the world)?|any location|work from anywhere|remote \(global\))$/i;
const WORLDWIDE_HINT = /\b(?:remote[ ,·–-]{1,20}world-?wide|world-?wide[ ,·–-]{1,20}remote|(?:work|remote) from anywhere(?!\s+(?:in|within|across|outside|except|excluding)\b)|anywhere in the world|remote globally|globally remote|global remote|location[- ]independent|no location requirement|open to (?:candidates|applicants) worldwide)\b/i;
const LIMITED_REMOTE_LOCATION = /\b(?:(?:(?:work|remote) from anywhere|remote) (?:in|within|across)|(?:can|may) only be (?:performed|done) (?:in|from|within)|(?:only open to|open only to|open to) (?:candidates|applicants) (?:in|from|based in)) (?:the )?(?:united states|usa|us(?!\s+time)|canada|uk|united kingdom|france|germany|spain|india|ireland|australia|netherlands|brazil)\b/i;

// An explicit exclusion of Italy beats any "worldwide" wording or location label
// (for example "Anywhere in the World" in a feed's location field).
const ITALY_EXCLUSION = new RegExp(
  [
    "(?:unable|not able|cannot|can't|can not|do not|don't|will not|won't|not)\\s+(?:to\\s+)?(?:consider|accept|hire|hiring|employ|engage)\\b(?:(?!outside|unless|only|aren't|are not)[^.;\\n]){0,140}?\\b(?:italy|italia)\\b",
    "\\b(?:excluding|except|excepting|other than|not including)\\b[^.;\\n]{0,80}?\\b(?:italy|italia)\\b",
    "\\b(?:italy|italia)\\b[^.;\\n]{0,30}\\b(?:excluded|not eligible|ineligible|not supported|not available)\\b",
    "\\bnot\\s+(?:open|available|eligible)\\s+(?:to|for|in)\\b[^.;\\n]{0,80}?\\b(?:italy|italia)\\b"
  ].join('|'),
  'i'
);

/** The sentence in which a posting excludes Italy, or undefined when it does not. */
export function italyExclusionEvidence(...parts: Array<string | undefined>): string | undefined {
  const original = parts.map((part) => stripHtml(part ?? '')).join('\n');
  const match = ITALY_EXCLUSION.exec(normalize(original));
  if (!match) return undefined;
  const index = Math.min(match.index, Math.max(0, original.length - 1));
  return plainEvidence(sentenceAround(original, index)) || 'The posting excludes Italy.';
}
export function detectRemoteScope(text: string, location = ''): { scope: RemoteScope; evidence: string } {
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
  if (restriction) {
    return { scope: restriction.scope, evidence: evidenceFrom(text, location, restriction.pattern, restriction.label) };
  }

  const limited = LIMITED_REMOTE_LOCATION.exec(haystack);
  if (limited && !EUROPE_HINT.test(haystack.slice(limited.index + limited[0].length).split(/[.!?\n]/, 1)[0])) {
    return { scope: 'country', evidence: evidenceFrom(text, location, limited[0], limited[0]) };
  }
  const worldwide = WORLDWIDE_LOCATION.test(String(location ?? '').trim()) ? location : WORLDWIDE_HINT.exec(haystack)?.[0];
  if (worldwide) {
    return { scope: 'worldwide', evidence: evidenceFrom(text, location, worldwide, worldwide) };
  }

  if (!EUROPE_HINT.test(haystack) && hasNonEuropeLocation(location)) {
    return { scope: 'country', evidence: `Location outside Europe: ${location}.` };
  }
  if (/\b(?:remote|distributed team|distributed workforce|work from home)\b/.test(haystack)) {
    return { scope: 'unknown', evidence: 'Marked remote, but the eligible locations are not stated.' };
  }

  if (hasPositiveOnsiteEvidence(haystack)) {
    return { scope: 'onsite', evidence: 'Location-bound role.' };
  }

  return { scope: 'unknown', evidence: 'No explicit remote statement found.' };
}

export type EligibilityReason =
  | 'ok: worldwide'
  | 'ok: region covers Europe'
  | 'ok: remote signal'
  | 'onsite'
  | 'country-limited: US only'
  | 'country-limited: Canada only'
  | 'country-limited: UK only'
  | 'country-limited: India only'
  | 'country-limited: Australia only'
  | 'country-limited: one country only'
  | 'region-limited: Europe not confirmed'
  | 'unknown: remote geography not stated'
  | 'excludes Italy'
  | 'no remote evidence';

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
const EUROPE_HINT = /europe|european|emea|european union|\bitaly\b|\bitalia\b|\beu\b/i;
const REMOTE_HINT = /remote|work from home|distributed|anywhere|global|worldwide|international/i;
const ONSITE_HINT = /\b(hybrid|on-?site|on site|in office|in the office|office based|office-based|in-?person)\b/i;
const NEGATED_ONSITE_HINT = /\b(?:no|not|without|never|does not require|doesn't require|not required to (?:be|work)|not expected to be)\s+(?:(?:any|regular|mandatory|weekly|daily)\s+)*(?:hybrid|on[\s-]?site|in[\s-]?office|in the office|office attendance|office presence|in[\s-]?person)\b/gi;
export function hasPositiveOnsiteEvidence(value: string): boolean {
  return ONSITE_HINT.test(String(value || '').replace(NEGATED_ONSITE_HINT, ' '));
}
const EUROPE_REMOTE_ELIGIBILITY_HINT = /(?:remote|work from home|distributed|anywhere).{0,60}(?:europe|emea|european union)|(?:europe|emea|european union).{0,60}(?:remote|work from home|distributed|anywhere)|europe[- ]wide/i;
const EUROPE_APPLICANT_HINT = /(?:applicants?|candidates?)\b[^.!?\n]{0,100}\b(?:europe|emea|european union)\b|\b(?:europe|emea|european union)\b[^.!?\n]{0,100}\b(?:applicants?|candidates?)\b/i;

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
// city names ("Columbus") or words containing the letters.
const US_ABBREVIATION_LOCATION = /(^|[\s,(-])u\.?s\.?(?!\s+time)($|[\s,)-])/i;
// Older saved Aquent and Teamed records name Italy in a disclaimer.
function hiringEvidence(value?: string) {
  if (!value || value === 'No explicit remote statement found.') return '';
  if (/no explicit remote geography|does not (?:confirm|establish)[^.]*\bremote\b|remote status is not confirmed/i.test(value)) return '';
  return value.replace(/does not state whether Italy is eligible/gi, 'does not list eligible countries');
}

const hasNonEuropeLocation = (location: string): boolean => {
  const value = normalize(location);
  return NON_EUROPE_COUNTRY_LOCATION.test(value) || US_ABBREVIATION_LOCATION.test(value);
};

function countryLimitReason(matched: string): EligibilityReason {
  if (/us\b|usa|u\.s\.|united states/.test(matched)) return 'country-limited: US only';
  if (/canada/.test(matched)) return 'country-limited: Canada only';
  if (/uk\b|united kingdom/.test(matched)) return 'country-limited: UK only';
  if (/india/.test(matched)) return 'country-limited: India only';
  if (/australia/.test(matched)) return 'country-limited: Australia only';
  return 'country-limited: one country only';
}

/**
 * The same decision `isItalyEligibleRemote` makes, but explainable: every branch
 * returns the verdict AND the reason, so the UI can tell the owner why a job was
 * hidden instead of silently dropping it (LinkedIn alerts arrive with no posting
 * text, so the textual hints below are often all the evidence there is).
 */
export function italyRemoteEligibility(
  job: Pick<Job, 'remoteScope' | 'location' | 'description' | 'remoteEvidence'> & { title?: string }
): { eligible: boolean; reason: EligibilityReason } {
  const locationText=[job.title,job.location,job.description].join(' ').replace(/\bU\.S\.(?:A\.)?/gi,'United States');
  if (italyExclusionEvidence(job.title, job.location, job.description, job.remoteEvidence)) return { eligible: false, reason: 'excludes Italy' };
  if (job.remoteScope === 'onsite') return { eligible: false, reason: 'onsite' };
  if (job.remoteScope === 'country') return { eligible: false, reason: 'country-limited: one country only' };

  // The title counts as evidence: "Learning Designer (Remote - USA)" is a US-only posting even when
  // the location field just says Remote.
  // A detector's negative result must never supply its own positive keyword.
  const evidence = hiringEvidence(job.remoteEvidence);
  const text = normalize(`${job.title ?? ''}\n${job.location}\n${job.description}\n${evidence}`);
  if (hasPositiveOnsiteEvidence(text)) return { eligible: false, reason: 'onsite' };
  const hiringList=/\b(?:remote|must (?:currently )?(?:live|reside|be based|be located) in)\s+(?:(?:in|from|within|the|across|anywhere|or|and|united states|canada|usa|us|uk|united kingdom|france|germany|spain|europe|emea)\s+)*(italy|italia|europe|emea|eu|european union)\b/i;
  const mixed=hiringList.test(normalize(locationText).replace(/[,/]+/g,' '));
  const restriction=/\b(?:must (?:currently )?(?:live|reside|be based|be located)|authori[sz]ed to work|right to work|permission to work) in (?:the )?(?:united states|usa|us|canada|uk|united kingdom|germany|france|spain|india|ireland|australia|netherlands)\b/i.exec(locationText);
  const alsoEurope=/^[\s,/]+(?:(?:or|and|canada|uk|usa|germany|france)[\s,/]+)*(?:italy|italia|europe|eu|emea)\b/i;
  const hardLimit=restriction && !alsoEurope.test(locationText.slice(restriction.index+restriction[0].length));
  const countryLimit = LIMITED_REMOTE_LOCATION.exec(text) ?? APPLICANT_COUNTRY_RESTRICTION.exec(text);
  const limited=countryLimit && !alsoEurope.test(text.slice(countryLimit.index+countryLimit[0].length));
  if(hardLimit)return {eligible:false,reason:countryLimitReason(restriction[0].toLowerCase())};
  if(limited)return {eligible:false,reason:countryLimitReason(countryLimit[0])};

  // Older snapshots tagged "Fully remote" as worldwide. Require actual
  // location evidence, independently of the cached classifier output.
  const explicitWorldwide = [job.location, evidence].some(value => WORLDWIDE_LOCATION.test((value ?? '').trim())) ||
    WORLDWIDE_HINT.test(text) || /\bworldwide applicants are eligible\b/i.test(evidence);
  if (explicitWorldwide) return { eligible: true, reason: 'ok: worldwide' };

  // A generic "remote" label does not prove that the employer can hire in Italy.
  // Unknown-scope postings need explicit Europe/EMEA eligibility evidence; words
  // such as "global product", "international customers" or "users worldwide" are
  // not work-location permissions.
  const geographicEvidence = normalize(`${job.title ?? ''}\n${job.location}\n${evidence}`);
  const explicitEuropeRemote = /\b(?:work from anywhere in (?:the )?(?:european union|europe|eu|emea|italy)|remote for italy only)\b/i.test(text) || (mixed && REMOTE_HINT.test(text)) || EUROPE_REMOTE_ELIGIBILITY_HINT.test(geographicEvidence) ||
    (EUROPE_HINT.test(geographicEvidence) && (REMOTE_HINT.test(geographicEvidence) || job.remoteScope === 'region')) ||
    (EUROPE_APPLICANT_HINT.test(text) && REMOTE_HINT.test(text));

  // A non-European location is overridden only by explicit remote/Europe hiring
  // evidence, not by incidental mentions of Europe elsewhere in the description.
  if (!explicitEuropeRemote && hasNonEuropeLocation(job.location ?? '')) {
    return { eligible: false, reason: countryLimitReason(normalize(job.location ?? '')) };
  }

  if (job.remoteScope === 'region' || explicitEuropeRemote) {
    return explicitEuropeRemote
      ? { eligible: true, reason: 'ok: region covers Europe' }
      : { eligible: false, reason: 'region-limited: Europe not confirmed' };
  }
  if (job.remoteScope === 'unknown' || job.remoteScope === 'worldwide') {
    // Unknown geography is not confirmed Italy eligibility. The feed selector may
    // expose it only when the owner explicitly keeps include-unknown enabled.
    return REMOTE_HINT.test(text)
      ? { eligible: false, reason: 'unknown: remote geography not stated' }
      : { eligible: false, reason: 'no remote evidence' };
  }
  return REMOTE_HINT.test(text)
    ? { eligible: true, reason: 'ok: remote signal' }
    : { eligible: false, reason: 'no remote evidence' };
}

const ELIGIBILITY_EXPLANATIONS: Record<EligibilityReason, string> = {
  'ok: worldwide': 'open worldwide from Italy',
  'ok: region covers Europe': 'the eligible region covers Europe',
  'ok: remote signal': 'the posting signals remote work',
  onsite: 'the posting is on-site or hybrid',
  'country-limited: US only': 'the posting says US only',
  'country-limited: Canada only': 'the posting says Canada only',
  'country-limited: UK only': 'the posting says UK only',
  'country-limited: India only': 'the posting says India only',
  'country-limited: Australia only': 'the posting says Australia only',
  'country-limited: one country only': 'the posting restricts the role to a single country',
  'region-limited: Europe not confirmed': 'the eligible region is stated, but Europe is not confirmed',
  'unknown: remote geography not stated': 'remote is stated, but eligible applicant countries are not specified; controlled by your include-unknown setting',
  'excludes Italy': 'the posting says it cannot consider candidates based in Italy',
  'no remote evidence': 'the posting carries no evidence of remote work'
};

/** UI copy for a reason string; reads naturally after "Not eligible for remote work in Europe: …". */
export function eligibilityExplanation(reason: EligibilityReason): string {
  return ELIGIBILITY_EXPLANATIONS[reason];
}

export function isItalyEligibleRemote(job: Pick<Job, 'remoteScope' | 'location' | 'description' | 'remoteEvidence'>): boolean {
  return italyRemoteEligibility(job).eligible;
}

export function isExcludedByProfile(job: Pick<Job, 'title' | 'description' | 'tags'>, profile: Pick<Profile, 'excludeKeywords'>): boolean {
  // Persisted/imported shapes may lack tags or carry non-string keywords; a bad
  // entry must never crash the filter or silently switch the exclusion off.
  const title = normalize(job.title ?? '');
  const text = normalize(`${job.title ?? ''}\n${job.description ?? ''}\n${(job.tags ?? []).join(' ')}`).replace(/\s+/g, ' ');
  return (profile.excludeKeywords ?? []).some((keyword) => {
    const needle = typeof keyword === 'string' ? normalize(keyword).replace(/\s+/g, ' ').trim() : '';
    if (!needle) return false;
    // Sales is a role-family exclusion: match job titles only, not a genuine
    // learning-design role that merely mentions a sales department in its copy.
    if (needle === 'sales') return /\bsales?\b/.test(title);
    return text.includes(needle);
  });
}

const LEARNED_TITLE_SIGNALS = [
  'astrophysics',
  'astronomy',
  'physics',
  'chemistry',
  'biology',
  'mathematics',
  'calculus',
  'algebra',
  'geology',
  'medicine',
  'nursing',
  'law',
  'accounting',
  'engineering',
  // Off-family pairs: a dismissal of one of these should hide the next one too.
  'ai training',
  'data annotation',
  'sales operations',
  'sales enablement',
  'clinical training',
  'warehouse'
];

export function titleSignalsForFeedback(title: string): string[] {
  const normalizedTitle = normalize(title);
  return LEARNED_TITLE_SIGNALS.filter((signal) => includesPhrase(normalizedTitle, signal));
}

export function isExcludedByFeedback(
  job: Pick<Job, 'id' | 'title' | 'company' | 'manualImportAt'>,
  feedback: RelevanceFeedback[]
): boolean {
  const company = normalize(job.company ?? '');
  const title = normalize(job.title ?? '');
  return (feedback ?? []).some((item) => {
    // Synced/legacy feedback can be malformed; skip it instead of throwing.
    if (!item || typeof item.jobId !== 'string') return false;
    if (job.manualImportAt && (item.createdAt ?? '') < job.manualImportAt) return false;
    const itemCompany = normalize(item.company ?? '');
    const itemTitle = normalize(item.title ?? '');
    const signals = Array.isArray(item.titleSignals) ? item.titleSignals.filter((signal): signal is string => typeof signal === 'string') : [];
    return (
      item.jobId === job.id ||
      (Boolean(itemTitle) && itemCompany === company && itemTitle === title) ||
      signals.some((signal) => includesPhrase(title, signal))
    );
  });
}

const NOT_RELEVANT_REASONS: NotRelevantReason[] = ['role', 'location', 'language', 'seniority', 'compensation', 'duplicate', 'company', 'closed', 'other'];

/** Keep only well-formed feedback entries from persisted, imported or synced state. */
export function sanitizeRelevanceFeedback(value: unknown): RelevanceFeedback[] {
  if (!Array.isArray(value)) return [];
  const result: RelevanceFeedback[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== 'object') continue;
    const item = entry as Record<string, unknown>;
    const jobId = typeof item.jobId === 'string' ? item.jobId.trim() : '';
    const title = typeof item.title === 'string' ? item.title : '';
    const company = typeof item.company === 'string' ? item.company : '';
    if (!jobId) continue;
    const titleSignals = Array.isArray(item.titleSignals)
      ? unique(item.titleSignals.filter((signal): signal is string => typeof signal === 'string' && Boolean(signal.trim())))
      : [];
    const reason = NOT_RELEVANT_REASONS.includes(item.reason as NotRelevantReason) ? (item.reason as NotRelevantReason) : undefined;
    result.push({
      jobId,
      company,
      title,
      titleSignals,
      createdAt: typeof item.createdAt === 'string' ? item.createdAt : '',
      ...(reason ? { reason } : {})
    });
  }
  return result;
}

// A slimmed workspace omits long descriptions. Keep explicit exclusions from
// that exact fetch until new source evidence or an employer capture replaces it.
export function currentLocationBlock(job: Job) {
  const block = job.locationBlock;
  return block?.at && block.at === job.fetchedAt &&
    !(job.capturedDescriptionAt && job.capturedDescriptionAt > block.at && job.description?.trim())
    ? block : undefined;
}

// Unknown geography is not a permanent exclusion. Only a concrete conflict
// can be carried across devices when the source description is omitted.
export function explicitLocationBlock(job: Job): Job['locationBlock'] {
  const prior = currentLocationBlock(job);
  if (prior) return prior;
  if (!job.fetchedAt || (!job.description && !job.remoteEvidence)) return;
  const { reason } = italyRemoteEligibility(job);
  const kind = reason === 'excludes Italy' ? 'italy' : reason === 'onsite' ? 'onsite' :
    reason.startsWith('country-limited:') ? 'country' : undefined;
  return kind && { at: job.fetchedAt, kind };
}

// Standalone consumers (automatic drafts and queued roles) also need the
// canonical Italy test. availableJobs already calculates it for every role.
export function isSearchMatch(job: Job, search: JobSearchPreferences): boolean {
  return selectedFacets(job, search) && (!search.confirmedRemoteOnly ||
    (!currentLocationBlock(job) && italyRemoteEligibility(job).eligible));
}

export function isPipelineJob(job: Pick<Job, 'status'>): boolean {
  return ['saved', 'tailoring', 'applied', 'interview', 'offer'].includes(job.status);
}

/**
 * Canonical baseline for roles shown as available in Dashboard, Feed and the
 * navigation count. Feed-specific controls (score, source, scope and search)
 * are applied only after this shared eligibility decision.
 */
export function availableJobs(
  jobs: Job[],
  profile: Profile,
  feedback: RelevanceFeedback[],
  options: { includeClosed?: boolean; includeCountryLimited?: boolean; includeUnknownRemote?: boolean; minScore?: number; channel?: 'employment' | 'freelance' } = {}
): Job[] {
  const submitted = submittedVacancies(jobs);
  const dismissed = dismissalKeys(jobs);
  const search = profile.jobSearch && options.channel !== 'freelance' ? jobSearchPreferences(profile) : undefined;
  return jobs.filter((job) => {
    // Legacy records default to employment. Freelance opportunities are opt-in
    // to their own channel and can never inflate permanent-job counts.
    if ((job.opportunityChannel ?? 'employment') !== (options.channel ?? 'employment')) return false;
    if (job.active === false) return false;
    if (job.expiresAt) {
      const expires = Date.parse(job.expiresAt);
      if (expires <= Date.now() || (job.source === 'Himalayas' && !Number.isFinite(expires))) return false;
    }
    // A high keyword score must not turn an unrelated job family into a match.
    // The title must first fit the owner's explicit target titles or the curated
    // LXD/Instructional Design title patterns.
    if (titleMatchScore(job.title, profile.targetTitles).value < 0.6) return false;
    if ((job.score?.total ?? 0) < (options.minScore ?? 0)) return false;
    const searchFilter = job.manualImportAt ? undefined : search;
    if (searchFilter && !selectedFacets(job, searchFilter)) return false;
    if (options.includeUnknownRemote === false && job.remoteScope === 'unknown') return false;
    if (!feedDestination(job) || isSubmitted(job, submitted)) return false;
    if (!options.includeClosed && wasDismissed(job,dismissed)) return false;
    const block = currentLocationBlock(job);
    if (block && !(block.kind === 'country' && options.includeCountryLimited && !searchFilter?.confirmedRemoteOnly)) return false;
    const eligibility = italyRemoteEligibility(job);
    if (!eligibility.eligible) {
      if (searchFilter?.confirmedRemoteOnly) return false;
      const unknownRemoteAllowed = eligibility.reason === 'unknown: remote geography not stated' && options.includeUnknownRemote !== false;
      const countryLimited = eligibility.reason.startsWith('country-limited');
      if (!unknownRemoteAllowed && !(options.includeCountryLimited && countryLimited)) return false;
    }
    return !isExcludedByProfile(job, profile) &&
      !isExcludedByFeedback(job, feedback) &&
      !isPipelineJob(job) &&
      (options.includeClosed || (job.status !== 'dismissed' && job.status !== 'rejected'));
  });
}

/** A title from a clearly unrelated family; learning boilerplate in the body must not rescue it. */
export function hasOffFamilyTitle(title: string): boolean {
  const t = normalize(title);
  // Exclude internships/trainee roles even when the title also contains a core LXD/ID phrase.
  // Word boundaries prevent "intern" from matching "international".
  if (/(?:^|[^a-z])(?:intern|internship|trainee|apprentice)(?:$|[^a-z])/.test(t)) return true;
  // Distinguish the role itself from the audience ("UX Designer, Sales").
  // A sales or support manager at a design company is still out of scope.
  if (/^(?:(?:senior|junior|lead|principal|staff|head of|director of) )*(?:sales|(?:customer |technical |client )?support|hospitality operations|revenue management)\b/.test(t)) return true;
  if (RELEVANCE_CORE_TITLE_PATTERNS.some((pattern) => includesPhrase(t, pattern))) return false;
  if (/\b(?:customer support|technical support|hospitality operations|revenue management)\b/.test(t)) return true;
  if (RELEVANCE_TITLE_EXCLUSIONS.some((pattern) => includesPhrase(t, pattern))) return true;
  // "Enablement" is a learning term only next to learning/education wording;
  // alone it is sales, partner or revenue enablement.
  return includesPhrase(t, 'enablement') && !/(learning|education|curriculum|instructional|training)/.test(t);
}

export function titleMatchScore(title: string, targetTitles: string[]): { value: number; reason: string } {
  const t = normalize(title);
  if (hasOffFamilyTitle(title)) {
    return { value: 0.15, reason: 'Title falls outside the LXD/ID target family.' };
  }
  const targets = unique([...targetTitles.map(normalize), ...TARGET_TITLE_PATTERNS]);
  // Match whole words across title separators. 'Linux Designer' is not 'UX Designer'.
  const words = (value: string) => value.replace(/[^a-z0-9]+/g, ' ').trim();
  const normalizedTitle = ' ' + words(t) + ' ';
  const exact = targets.find((target) => target.length > 4 && words(target) && normalizedTitle.includes(' ' + words(target) + ' '));
  if (exact) return { value: 1, reason: `Title matches “${title}” to your target role.` };
  if (t.includes('learning') && t.includes('design')) return { value: 0.9, reason: 'Title combines learning and design.' };
  if (t.includes('instructional') || t.includes('curriculum')) return { value: 0.85, reason: 'Title sits in the instructional/curriculum family.' };
  if (t.includes('learning') || t.includes('education')) return { value: 0.45, reason: 'Broad learning/education title without a direct LXD/ID role match.' };
  if (/customer (support|success|service|care|experience)|client support|customer happiness|cliente|atendimento|suporte ao cliente|assistenza|servizio clienti|supporto clienti|customer-facing/.test(t)) {
    return { value: 0.35, reason: 'Customer-facing support role; transferable communication and service skills, not an LXD/ID role.' };
  }
  if (t.includes('design')) return { value: 0.45, reason: 'Design title outside the learning specialism.' };
  return { value: 0.2, reason: 'Title does not obviously match your target roles.' };
}

function profileText(profile: Profile): string {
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

export function profileCompetencies(profile: Profile): string[] {
  const haystack = profileText(profile);
  return COMPETENCY_TAXONOMY.filter((item) => item.terms.some((term) => haystack.includes(normalize(term)))).map((item) => item.label);
}

export function jobCompetencies(text: string): string[] {
  const haystack = normalize(text);
  return COMPETENCY_TAXONOMY.filter((item) => item.terms.some((term) => haystack.includes(normalize(term)))).map((item) => item.label);
}

export function keywordMatch(
  text: string,
  profile: Profile
): { value: number; matched: string[]; missing: string[]; reason: string } {
  const owned = new Set(profileCompetencies(profile));
  const required = jobCompetencies(text);
  const matched = required.filter((item) => owned.has(item));
  const missing = required.filter((item) => !owned.has(item));

  const profileWords = profileText(profile);
  const jdKeywords = keywordsFromText(text, 45).filter((word) => !JOB_BOILERPLATE.has(word) && word.length > 3);
  const tokenHits = jdKeywords.filter((word) => profileWords.includes(word));
  const tokenCoverage = jdKeywords.length ? tokenHits.length / jdKeywords.length : 0;
  const competencyCoverage = required.length ? matched.length / required.length : tokenCoverage;

  const directSkills = unique([...profile.skills, ...profile.tools]).filter(
    (skill) => skill.length > 2 && includesPhrase(text, skill)
  );

  const value = Math.min(1, 0.12 + competencyCoverage * 0.63 + tokenCoverage * 0.25);
  const reason = required.length
    ? `${matched.length} of ${required.length} recognised competencies are evidenced in your CV; ${Math.round(
        tokenCoverage * 100
      )}% of the posting's distinctive vocabulary appears in your profile${directSkills.length ? ` (${directSkills.length} direct skill matches)` : ''}.`
    : `No standard LXD/ID competencies were detected; ${Math.round(tokenCoverage * 100)}% of the posting's vocabulary appears in your profile.`;

  return {
    value,
    matched: unique([...matched, ...tokenHits]).slice(0, 24),
    missing: missing.slice(0, 16),
    reason
  };
}

export function remoteScore(scope: RemoteScope, settings: { remoteOnly?: boolean }): { value: number; reason: string } {
  switch (scope) {
    case 'worldwide':
      return { value: 1, reason: 'Open worldwide — you can apply from Italy.' };
    case 'region':
      return { value: 0.65, reason: 'Region-limited; check that Italy is inside the eligible region.' };
    case 'country':
      return { value: 0.2, reason: 'Country-locked; likely closed to candidates based in Italy.' };
    case 'onsite':
      return { value: 0, reason: 'On-site or hybrid; not compatible with a fully remote search.' };
    default:
      return { value: settings.remoteOnly ? 0.45 : 0.6, reason: 'Remote status is unclear; verify before applying.' };
  }
}

export function timezoneFit(text: string): { value: number; reason: string } {
  const t = normalize(text);
  if (/(async|asynchronous|flexible hours|flexible working hours)/.test(t)) {
    return { value: 1, reason: 'Asynchronous or flexible hours — compatible with CET.' };
  }
  if (/(cet|cest|central european|european time|emea)/.test(t)) {
    return { value: 0.95, reason: 'Explicit CET/EMEA alignment.' };
  }
  if (/\b(pst|pacific time|est|eastern time|cst|central time|mst|mountain time)\b/.test(t)) {
    return { value: 0.35, reason: 'US time-zone overlap requested; expect late-afternoon or evening calls.' };
  }
  if (/\b(gmt|utc|bst)\b/.test(t)) {
    return { value: 0.85, reason: 'UK/UTC hours — a one-hour offset from Italy.' };
  }
  if (/(time zone|timezone|overlap)/.test(t)) {
    return { value: 0.6, reason: 'Some time-zone overlap is mentioned; confirm the hours.' };
  }
  return { value: 0.7, reason: 'No time-zone requirement stated.' };
}

function toEur(amount: number, currency: string): number {
  const c = currency.toUpperCase();
  if (c.includes('USD') || c === '$') return amount * 0.92;
  if (c.includes('GBP') || c === '£') return amount * 1.17;
  return amount;
}

export function salarySignal(salary: string | undefined, text: string): { value: number; reason: string } {
  const source = `${salary ?? ''} ${text}`;
  const matches = [...source.matchAll(/([$€£])\s?(\d{2,3})(?:[.,](\d{3}))?(k)?/gi)];
  const values: number[] = [];
  for (const match of matches) {
    const symbol = match[1];
    const base = Number(`${match[2]}${match[3] ?? ''}`);
    const amount = match[4] ? base * 1000 : base < 1000 ? base * 1000 : base;
    if (amount >= 15_000 && amount <= 400_000) values.push(toEur(amount, symbol));
  }
  if (!values.length) return { value: 0.5, reason: 'No salary stated — ask early.' };
  const midpoint = values.length > 1 ? (Math.min(...values) + Math.max(...values)) / 2 : values[0];
  const value = midpoint >= 60_000 ? 1 : midpoint >= 45_000 ? 0.8 : midpoint >= 35_000 ? 0.55 : 0.3;
  return { value, reason: `Stated compensation centres around €${Math.round(midpoint / 1000)}k.` };
}

export function recencyScore(postedAt?: string): { value: number; reason: string } {
  const days = daysAgo(postedAt);
  if (days === undefined) return { value: 0.5, reason: 'Posting date unknown.' };
  if (days <= 3) return { value: 1, reason: `Posted ${days === 0 ? 'today' : `${days} day${days === 1 ? '' : 's'} ago`} — apply while fresh.` };
  if (days <= 7) return { value: 0.85, reason: `Posted ${days} days ago.` };
  if (days <= 14) return { value: 0.65, reason: `Posted ${days} days ago.` };
  if (days <= 30) return { value: 0.4, reason: `Posted ${days} days ago — still worth a look.` };
  return { value: 0.2, reason: `Posted ${days} days ago; the role may be stale.` };
}

export function scoreJob(job: Job, profile: Profile, settings: { remoteOnly?: boolean }): ScoreResult {
  // Compact workspace records can omit tags and description independently.
  const description = job.description ?? '';
  const text = `${job.title}\n${description}\n${(job.tags ?? []).join(' ')}`;
  const title = titleMatchScore(job.title, profile.targetTitles);
  const keywords = keywordMatch(text, profile);
  const remote = remoteScore(job.remoteScope, settings);
  const timezone = timezoneFit(text);
  const salary = salarySignal(job.salary, description);
  const recency = recencyScore(job.postedAt);

  const definitions: Omit<ScoreComponent, 'points'>[] = [
    { key: 'title', label: 'Title fit', weight: 0.22, value: title.value, reason: title.reason },
    { key: 'keywords', label: 'CV overlap', weight: 0.28, value: keywords.value, reason: keywords.reason },
    { key: 'remote', label: 'Remote eligibility', weight: 0.2, value: remote.value, reason: remote.reason },
    { key: 'timezone', label: 'Time-zone fit', weight: 0.1, value: timezone.value, reason: timezone.reason },
    { key: 'salary', label: 'Compensation', weight: 0.1, value: salary.value, reason: salary.reason },
    { key: 'recency', label: 'Freshness', weight: 0.1, value: recency.value, reason: recency.reason }
  ];

  const components: ScoreComponent[] = definitions.map((component) => ({
    ...component,
    points: Math.round(component.value * component.weight * 100)
  }));

  const total = components.reduce((sum, component) => sum + component.points, 0);
  const verdict = /metadata.only listing|linkedin job alert match|alert email carries no job description/i.test(description)
    ? 'Preview only — check the full description and eligibility'
    : total >= 80
      ? 'Strong fit — worth tailoring today'
      : total >= 65
        ? 'Good fit — tailor before applying'
        : total >= 50
          ? 'Stretch — verify the details first'
          : 'Low priority for your search';

  return {
    total,
    components,
    matchedKeywords: keywords.matched,
    missingKeywords: keywords.missing,
    verdict
  };
}

export function rescoreJobs(jobs: Job[], profile: Profile, settings: { remoteOnly?: boolean }): Job[] {
  return jobs.map((job) => ({ ...job, score: scoreJob(job, profile, settings) }));
}
