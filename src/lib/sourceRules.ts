import type { RemoteScope } from '../types';
import { normalize } from './text';
import { detectRemoteScope, hasOffFamilyTitle, hasPositiveOnsiteEvidence, italyExclusionEvidence, titleMatchScore, WORLDWIDE_LOCATION } from './scoring';

export function classifyJobicyGeo(jobGeo: string | undefined, description = ''): { scope: RemoteScope; evidence: string } {
  const geo = String(jobGeo ?? '').trim();

  if (hasPositiveOnsiteEvidence(description)) {
    return { scope: 'onsite', evidence: 'Jobicy posting contains explicit hybrid/on-site work requirements.' };
  }
  if (italyExclusionEvidence(geo) || /exclude(?:d|s)?\s+italy|not\s+italy|italy\s+(?:excluded|not eligible)/i.test(geo)) {
    return { scope: 'country', evidence: 'Jobicy geography explicitly excludes Italy: ' + geo + '.' };
  }
  if (WORLDWIDE_LOCATION.test(geo)) {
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
  if (italyExclusionEvidence(...values)) return { scope: 'country', evidence: 'Himalayas explicitly excludes Italy.' };
  if (!values.length || values.some(value => WORLDWIDE_LOCATION.test(value.trim()))) {
    return { scope: 'worldwide', evidence: 'Himalayas lists the role without a country restriction; worldwide applicants are eligible.' };
  }
  const location = values.join(', ');
  if (/(europe|european|emea|\beu\b|\bitaly\b|\bitalia\b|\bit\b)/i.test(location)) {
    return { scope: 'region', evidence: 'Himalayas eligible candidate locations include Europe/Italy: ' + location + '.' };
  }
  return { scope: 'country', evidence: 'Himalayas requires candidates to be located in: ' + location + '.' };
}

export { hasOffFamilyTitle } from './scoring';

export function isRelevantTitle(title: string): boolean {
  const t = normalize(title);
  if (hasOffFamilyTitle(title)) return false;
  // Use the application's curated role names before the broader discovery
  // gate. A title like "UX Research" need not also contain "researcher".
  if (titleMatchScore(title, []).value === 1) return true;
  const learningFamily = /(instructional|learning experience|digital learning|learning design|learning designer|learning architect|learning content|learning solutions|learning partner|customer education|enablement|curriculum|educational|e-?learning|training|course design|course developer|course development|course creator|course instructor|course author|online course|courseware|l&d|l and d|\b(?:lx|lxd|id) designer\b|\bux\b|\bui design|user interface design|user experience|product design|product designer|interaction design|content design|service design|user research)/.test(t);
  const roleFamily = /(design|developer|architect|experience|content|partner|program|specialist|manager|consultant|trainer|educator|strategist|coach|analyst|designer|researcher)/.test(t);
  return learningFamily && roleFamily;
}
