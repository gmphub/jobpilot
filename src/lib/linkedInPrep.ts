import type { AppState, CVAsset, Job } from '../types';
import { documentCv, hasPostingText } from './documentCv';
import { identityValueOrEmpty, portfolioForForm } from './identity';
import { postingTerms, tailorCV } from './tailoring';

type Prep = {
  fields: { label: string; value: string }[];
  missing: string[];
  cv?: CVAsset;
  hasDescription: boolean;
};

const clean = (value?: string) => typeof value === 'string' ? value.trim().replace(/\s+/gu, ' ') : '';
const same = (a?: string, b?: string) => clean(a).toLowerCase() === clean(b).toLowerCase();
const placeholder = /^(?:n\/?a|none|null|unknown|not (?:stated|specified|provided)|tbd|[-–—.]+)$/i;
const restricted = /\b(?:passport|ssn|social security|national id|identity (?:card|number)|tax id|codice fiscale|iban|password|access token|date of birth|gender|ethnicity|marital status|sexual orientation|citizenship|nationality|religion|i consent|i agree|salary expectations|api key|national insurance number)\b|\b\d{3}-\d{2}-\d{4}\b|\b\d{9,}\b|\b[A-Z]{6}\d{2}[A-Z]\d{2}[A-Z]\d{3}[A-Z]\b/i;

function fieldText(raw?: string) {
  const value = clean(raw);
  return value && !placeholder.test(value) && !restricted.test(value) && !/[<>]/.test(value) ? value : '';
}

function personalLink(raw: string, linkedIn = false) {
  const value = identityValueOrEmpty(linkedIn ? 'linkedin' : 'portfolio', raw);
  if (!value || /[\s?#\\]/.test(value)) return '';
  try {
    const url = new URL(portfolioForForm(value));
    if (url.protocol !== 'https:' || url.port || url.username || url.password) return '';
    if (linkedIn && (!/^(?:www\.)?linkedin\.com$/i.test(url.hostname) || !/^\/in\/[\w%-]+\/?$/.test(url.pathname))) return '';
    return url.href;
  } catch { return ''; }
}

function verifiedSource(job: Job, cvs: CVAsset[], name: string, email: string) {
  if (!name || !email) return;
  // Validate exactly the source selected by the document editor. Never
  // substitute someone else's profile or a different CV for a failed choice.
  const selected = documentCv(job,cvs);
  const p = selected?.profile;
  if (!selected?.id || selected.id === 'cv-master-default' || !p ||
      !same(name,p.name) || !same(email,p.email) || !fieldText(p.summary)) return;
  const textList = (items: string[]) => Array.isArray(items) && items.every(item => typeof item === 'string');
  if (![p.skills,p.tools,p.certifications].every(textList) ||
      !Array.isArray(p.languages) || !p.languages.every(item => item && typeof item.name === 'string') ||
      !Array.isArray(p.education) || !p.education.every(item => item && typeof item.degree === 'string') ||
      !Array.isArray(p.experiences) || !p.experiences.every(exp => textList(exp?.bullets))) return;
  if (p.experiences.some(exp => fieldText(exp.role) && fieldText(exp.organisation) && exp.bullets.some(fieldText))) {
    return selected;
  }
}

// A display projection for the signed-in owner. It neither approves an answer
// nor reads a file. The job text may rank evidence, never supply an answer.
export function linkedInPrep(job: Job, {profile, cvs, settings}: Pick<AppState,'profile'|'cvs'|'settings'>): Prep {
  const fields: Prep['fields'] = [];
  const missing: string[] = [];
  const counts = new Map<string,number>();
  function add(label: string, value: string, required = false) {
    if (!value) {
      if (required) missing.push(label);
      return;
    }
    const index = (counts.get(label) ?? 0) + 1;
    counts.set(label,index);
    fields.push({label: index === 1 ? label : label+' '+index, value});
  }

  const hasDescription = hasPostingText(job);
  const name = fieldText(identityValueOrEmpty('name', profile.name));
  const email = identityValueOrEmpty('email', profile.email);
  const fullName = /^[\p{L}\p{M} .’'\-]+$/u.test(name) && /\p{L}/u.test(name) ? name : '';
  const address = /^[^\s@<>:]+@[a-z\d.-]+\.[a-z]{2,}$/i.test(email) ? email : '';
  const cv = verifiedSource(job, cvs, fullName, address);
  const source = cv?.profile;
  add('Full name', fullName, true);
  // A full name alone is not reliable evidence of where a compound surname begins.
  const parts = [profile, source].find(p => p && fieldText(p.firstName) && fieldText(p.lastName) &&
    same(p.firstName + ' ' + p.lastName, fullName));
  if (parts) {
    add('First name', clean(parts.firstName));
    add('Last name', clean(parts.lastName));
  }
  add('Email', address, true);
  const phone = identityValueOrEmpty('phone', profile.phone || source?.phone);
  const digits = phone.replace(/\D/g,'');
  const validPhone = /^\+?[\d ().-]+$/.test(phone) && digits.length >= 7 && digits.length <= 15 &&
    !/^\d{3}-\d{2}-\d{4}$/.test(phone);
  add('Phone', validPhone ? phone : '', true);
  // Only separate an international dial code when it is explicitly delimited.
  const split = validPhone && /^(\+[1-9]\d{0,2})[ -]+(.+)$/.exec(phone);
  if (split) {
    add('Phone country code', split[1]);
    add('Phone without country code', split[2]);
  }
  const location = fieldText(identityValueOrEmpty('location',profile.location || source?.location));
  add('Location', /\p{L}/u.test(location) ? location : '', true);
  if (!cv) missing.push('Verified CV');

  // Never infer an address from a vacancy's country or from a phone prefix.
  for (const [key,label] of [
    ['street','Street address'], ['addressLine2','Address line 2'], ['city','City'],
    ['province','State or province'], ['postalCode','Postal code'], ['country','Country'], ['timezone','Time zone']
  ] as const) add(label, fieldText(profile[key] || source?.[key]));
  add('LinkedIn profile', personalLink(profile.linkedin || source?.linkedin || '', true));
  const links = (profile.portfolio || source?.portfolio || '').split('·').map(link => personalLink(link)).filter(Boolean);
  for (const value of new Set(links)) add('Portfolio', value);

  const standing = settings.standingAnswers;
  if (standing?.availability === 'immediate') add('Availability','Immediately');
  // Standing authorization and sponsorship are explicitly US-only in Settings.
  // Never use a default or a different country's answer for an empty selection.
  const choices = {IT:'Italy', GB:'United Kingdom', DE:'Germany', FR:'France', ES:'Spain', CA:'Canada', US:'United States'};
  for (const [code, country] of Object.entries(choices)) {
    const saved = profile.countryAnswers?.[code];
    const auth = code === 'US' ? (standing?.workAuthorisation === 'yes' ? 'Yes' :
      standing?.workAuthorisation === 'no' ? 'No' : undefined) : saved?.authorisation;
    const visa = code === 'US' ? (typeof standing?.sponsorshipRequired === 'boolean' ?
      standing.sponsorshipRequired ? 'Yes' : 'No' : undefined) : saved?.sponsorship;
    if (auth === 'Yes' || auth === 'No') add(country+' · authorized to work',auth);
    if (visa === 'Yes' || visa === 'No') add(country+' · requires sponsorship',visa);
  }

  if (source) {
    const list = (items: string[]) => [...new Set(items.map(fieldText).filter(Boolean))].join(', ');
    const fit = hasDescription ? tailorCV(job,source) : undefined;
    if (fit) add('Skills and tools in the posting',list(postingTerms(job,source)));
    add('Skills',list(fit?.skills ?? source.skills));
    add('Tools',list(fit?.tools ?? source.tools));
    for (const exp of source.experiences) {
      const company = fieldText(exp.organisation);
      const role = fieldText(exp.role);
      if (company && role) add('Experience',[role, company, fieldText(exp.period)].filter(Boolean).join(' · '));
    }
    const examples = fit?.bullets.filter(b => b.relevance > 0 && fieldText(b.text))
      .sort((a,b) => b.relevance - a.relevance).slice(0,3) ?? [];
    for (const item of examples) add('Relevant CV example',fieldText(item.text));
    for (const entry of source.education) {
      const degree = fieldText(entry.degree);
      const school = fieldText(entry.institution);
      if (degree && school) add('Education',[degree, school, fieldText(entry.period)].filter(Boolean).join(' · '));
    }
    add('Certifications',list(source.certifications));
    for (const lang of source.languages) {
      const language = fieldText(lang.name);
      const level = fieldText(lang.level);
      if (language && level) add(language+' proficiency',level);
    }
  }
  return {fields,missing,cv,hasDescription};
}
