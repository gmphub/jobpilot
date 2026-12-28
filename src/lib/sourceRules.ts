import type { RemoteScope } from '../types';
import { RELEVANCE_CORE_TITLE_PATTERNS, RELEVANCE_TITLE_EXCLUSIONS } from './constants';
import { includesPhrase, normalize } from './text';
import { detectRemoteScope, hasPositiveOnsiteEvidence } from './scoring';

export function classifyJobicyGeo(jobGeo: string | undefined, description = ''): { scope: RemoteScope; evidence: string } {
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
  const detected = detectRemoteScope(description, geo);
  if (detected.scope === 'worldwide' || detected.scope === 'onsite' || detected.scope === 'country') {
    return { scope: detected.scope, evidence: detected.evidence };
  }
  return {
    scope: 'unknown',
    evidence: 'Jobicy publishes this in its remote-jobs API, but eligible countries are not specified' + (geo ? ' (' + geo + ')' : '') + '.'
  };
}

export function classifyHimalayasRestrictions(restrictions: string[]): { scope: RemoteScope; evidence: string } {
  const values = restrictions.filter(Boolean);
  if (!values.length || values.some((value) => /worldwide|anywhere|global/i.test(value))) {
    return { scope: 'worldwide', evidence: 'Himalayas lists the role without a country restriction; worldwide applicants are eligible.' };
  }
  const location = values.join(', ');
  if (/(europe|european|emea|\beu\b|\bitaly\b|\bitalia\b|\bit\b)/i.test(location)) {
    return { scope: 'region', evidence: 'Himalayas eligible candidate locations include Europe/Italy: ' + location + '.' };
  }
  return { scope: 'country', evidence: 'Himalayas requires candidates to be located in: ' + location + '.' };
}

function hasCoreLearningTitle(title: string): boolean {
  const t = normalize(title);
  return RELEVANCE_CORE_TITLE_PATTERNS.some((pattern) => includesPhrase(t, pattern));
}

/** A title from a clearly unrelated family; learning boilerplate in the body must not rescue it. */
export function hasOffFamilyTitle(title: string): boolean {
  const t = normalize(title);
  // Exclude internships/trainee roles even when the title also contains a core LXD/ID phrase.
  // Word boundaries prevent "intern" from matching "international".
  if (/(?:^|[^a-z])(?:intern|internship|trainee|apprentice)(?:$|[^a-z])/.test(t)) return true;
  if (hasCoreLearningTitle(title)) return false;
  if (RELEVANCE_TITLE_EXCLUSIONS.some((pattern) => includesPhrase(t, pattern))) return true;
  // "Enablement" is a learning term only next to learning/education wording;
  // alone it is sales, partner or revenue enablement.
  return includesPhrase(t, 'enablement') && !/(learning|education|curriculum|instructional|training)/.test(t);
}

export function isRelevantTitle(title: string): boolean {
  const t = normalize(title);
  if (hasOffFamilyTitle(title)) return false;
  const learningFamily = /(instructional|learning experience|learning design|learning designer|learning architect|learning content|learning solutions|learning partner|customer education|enablement|curriculum|educational|e-?learning|training|course design|course developer|course development|course creator|course instructor|course author|online course|courseware|l&d|l and d|ux|user experience|product design|product designer|interaction design|content design|service design|user research)/.test(t);
  const roleFamily = /(design|developer|architect|experience|content|partner|program|specialist|manager|consultant|trainer|educator|strategist|coach|analyst|designer|researcher)/.test(t);
  return learningFamily && roleFamily;
}
