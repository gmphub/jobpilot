import type { Job, JobSearchPreferences, Profile } from '../types';
import { normalize, stripHtml } from './text';

type Choices = readonly { id: string; label: string }[];

export const titleChoices: Choices = [
  { id: 'instructional', label: 'Instructional Designer' },
  { id: 'learning-experience', label: 'Learning Experience Designer' },
  { id: 'learning', label: 'Learning Designer' },
  { id: 'e-learning', label: 'E-Learning Designer' },
  { id: 'curriculum', label: 'Curriculum Designer' },
  { id: 'training', label: 'Training Designer' },
  { id: 'development', label: 'Learning & Development Designer' },
  { id: 'ux', label: 'UX Designer' },
  { id: 'ui', label: 'UI Designer' },
  { id: 'product', label: 'Product Designer' },
  { id: 'interaction', label: 'Interaction Designer' },
  { id: 'research', label: 'UX Researcher' },
  { id: 'service', label: 'Service Designer' },
  { id: 'content', label: 'Content Designer' },
  { id: 'other', label: 'Other matching titles' }
];

export const levelChoices: Choices = [
  { id: 'intern', label: 'Intern' },
  { id: 'junior', label: 'Junior' },
  { id: 'mid', label: 'Mid-level' },
  { id: 'senior', label: 'Senior' },
  { id: 'lead', label: 'Lead / Principal' },
  { id: 'manager', label: 'Manager' },
  { id: 'director', label: 'Director / Head' },
  { id: 'executive', label: 'Executive' },
  { id: 'unspecified', label: 'Unspecified' }
];

export const typeChoices: Choices = [
  { id: 'full-time', label: 'Full-time' },
  { id: 'part-time', label: 'Part-time' },
  { id: 'contract', label: 'Contract' },
  { id: 'freelance', label: 'Freelance' },
  { id: 'other', label: 'Other' },
  { id: 'unspecified', label: 'Unspecified' }
];

// Missing groups preserve the original search. An empty or unrecognized selection
// must never silently turn into permission for every title, level or type.
function selected(choices: Choices, saved: unknown): string[] {
  return choices.filter(({ id }) => saved === undefined || (Array.isArray(saved) && saved.includes(id)))
    .map(({ id }) => id);
}

export function jobSearchPreferences(profile: Profile): JobSearchPreferences {
  const saved = profile.jobSearch;
  return {
    titles: selected(titleChoices, saved?.titles),
    levels: selected(levelChoices, saved?.levels),
    types: selected(typeChoices, saved?.types),
    confirmedRemoteOnly: saved?.confirmedRemoteOnly === true
  };
}

function words(value: string) {
  return normalize(value).replace(/[^a-z0-9]+/g, ' ').trim();
}

// These are facets of jobs which already meet the title eligibility rules.
// Use title evidence only, never incidental mentions in the job description.
export function jobTitleGroups(job: Job): string[] {
  const t = words(job.title);
  const groups: string[] = [];
  if (/\b(?:instructional|id designer)\b/.test(t)) groups.push('instructional');
  if (/\b(?:learning experience|lx designer|lxd)\b/.test(t)) groups.push('learning-experience');
  if (/\b(?:e ?learning|digital learning)\b/.test(t)) groups.push('e-learning');
  if (/\bcurricul(?:um|a)\b/.test(t)) groups.push('curriculum');
  if (/\btraining\b/.test(t)) groups.push('training');
  if (/\b(?:learning (?:and )?development|l (?:and )?d)\b/.test(t)) groups.push('development');
  if (!groups.length && /\b(?:learning|educational)\b/.test(t)) groups.push('learning');

  const research = /\b(?:ux|user experience|user) research(?:er)?\b/.test(t);
  if (/\b(?:ux|user experience)\b/.test(t) && (!research || /\b(?:ux|user experience) design(?:er)?\b/.test(t))) groups.push('ux');
  if (/\b(?:ui|user interface)\b/.test(t)) groups.push('ui');
  if (/\bproduct design(?:er)?\b/.test(t)) groups.push('product');
  if (/\binteraction design(?:er)?\b/.test(t)) groups.push('interaction');
  if (research) groups.push('research');
  if (/\bservice design(?:er)?\b/.test(t)) groups.push('service');
  if (/\bcontent design(?:er)?\b/.test(t)) groups.push('content');
  return groups.length ? groups : ['other'];
}

export function jobLevel(job: Job): string {
  const t = words(job.title);
  if (/\b(?:intern|internship|apprentice|trainee)\b/.test(t)) return 'intern';
  if (/\b(?:chief|executive|c suite|ceo|cto|cmo|cdo|vice president|[es]?vp)\b/.test(t)) return 'executive';
  if (/\b(?:director|head)\b/.test(t)) return 'director';
  if (/\b(?:manager|mgr)\b/.test(t)) return 'manager';
  if (/\b(?:lead|principal|staff)\b/.test(t)) return 'lead';
  if (/\b(?:senior|sr)\b/.test(t)) return 'senior';
  if (/\b(?:junior|jr|entry ?level|graduate)\b/.test(t)) return 'junior';
  if (/\b(?:mid(?: ?level|dle)?|intermediate|associate)\b/.test(t)) return 'mid';
  return 'unspecified';
}

function typeIn(value: string) {
  const t = words(value);
  if (/\b(?:freelanc(?:e|er|ing)|independent contractor|self employed)\b/.test(t)) return 'freelance';
  if (/\b(?:contract(?:or|ual)?|fixed term|temporary|temp|ftc)\b/.test(t)) return 'contract';
  if (/\bpart ?time\b/.test(t)) return 'part-time';
  if (/\bfull ?time\b/.test(t)) return 'full-time';
}

export function jobType(job: Job): string {
  // A compact record may only have its title. Never infer full time by default.
  const source = typeof job.employmentType === 'string' ? job.employmentType.trim() : '';
  return typeIn(source) ?? typeIn(job.title) ??
    (/^(?:unknown|unspecified|not specified|n\/?a)?$/i.test(source) ? 'unspecified' : 'other');
}

function confirmedRemote(job: Job): boolean {
  // The legacy scope detector can label generic "fully remote" as worldwide.
  // Require evidence of hiring geography as well as the normal Italy checks.
  if (job.remoteScope === 'country' || job.remoteScope === 'onsite') return false;
  const location = words(job.location ?? '');
  const geography = /\b(?:italy|italia|europe|eu|european union|emea|worldwide|anywhere in the world)\b(?! (?:time ?zones?|hours|time)\b)/;
  if (geography.test(location) && (job.remoteScope === 'region' || job.remoteScope === 'worldwide' ||
    /\b(?:remote|worldwide|anywhere|work from home)\b/.test(location))) return true;

  // Require a hiring or work-location statement. A company with customers in
  // Europe, for example, has provided no evidence that it can employ there.
  const statements = [job.title, job.remoteEvidence, stripHtml(job.description)];
  return statements.some(value => {
    if (!value) return false;
    const text = normalize(value).replace(/\b(?:europe|eu|emea|italy|italia)[ -]+(?:time ?zones?|hours|time)\b/g, '');
    return /\b(?:work|remote) from anywhere(?: in the world)?(?=\s*[.!?,;\n]|$)/.test(text) ||
      /\b(?:remote(?:ly)?|work from home|work from anywhere|open to (?:candidates|applicants))[ ,(:·/–—-]*(?:(?:across|in|from|within|the|only|for|anywhere) +)*(?:italy|italia|europe|eu|european union|emea|worldwide|globally)\b/.test(text) ||
      /\b(?:italy|italia|europe|eu|european union|emea|worldwide)[ ,):·/–—-]*(?:fully )?remote\b/.test(text) ||
      /\bworldwide applicants are eligible\b/.test(text);
  });
}

export function isSearchMatch(job: Job, prefs: JobSearchPreferences): boolean {
  return prefs.levels.includes(jobLevel(job)) && prefs.types.includes(jobType(job)) &&
    jobTitleGroups(job).some(id => prefs.titles.includes(id)) &&
    (!prefs.confirmedRemoteOnly || confirmedRemote(job));
}
