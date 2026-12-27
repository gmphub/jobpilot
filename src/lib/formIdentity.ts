import type { CVAsset, Profile } from '../types';
import { identityValueOrEmpty } from './identity';

// Use only structured data from active CVs linked to the same person.
// Competing answers stay blank. Never send CV files or extracted text to the extension.
export function formIdentity(profile: Profile, cvs: CVAsset[] = []): Profile {
  const clean = (s?: string) => s?.trim().replace(/\s+/g,' ') || '';
  const norm = (s?: string) => clean(s).toLowerCase();
  const email = identityValueOrEmpty('email',profile.email);
  const name = identityValueOrEmpty('name',profile.name);
  const matching = cvs.filter(cv => {
    const p = cv.profile;
    if (cv.active===false || !p || (!name && !email)) return false;
    if (email && p.email && norm(email)!==norm(p.email)) return false;
    if (name && p.name && norm(name)!==norm(p.name)) return false;
    return !!((email && p.email) || (name && p.name));
  }).map(cv => cv.profile);
  const result = {...profile};
  for (const key of ['name','email','phone','location','portfolio','linkedin'] as const) {
    const options = matching.map(p => identityValueOrEmpty(key,p[key])).filter(Boolean);
    result[key] = identityValueOrEmpty(key,profile[key]) ||
      (new Set(options.map(norm)).size===1 ? options[0] : '');
  }
  // The read-only connection bypasses the normal store migration.
  result.portfolio=result.portfolio.split('·').map(link=>link.trim()
    .replace(/^(?:https?:\/\/)?professorparticular\.info\/LXD\/index\.html$/i,'https://professorparticular.info/lxd')
    .replace(/^(?:https?:\/\/)?fluencia\.it\/free-classes\.html$/i,'https://fluencia.it')).join(' · ');
  // Recover the ordered links when an older CV import saved only a bare site or the retired portfolio.
  const evidence=cvs.filter(cv=>cv.active!==false && email && norm(cv.extractedText).includes(norm(email)) &&
    norm(cv.extractedText).includes(norm(name))).map(cv=>norm(cv.extractedText)).join(' ');
  if((!result.portfolio || /^(?:https?:\/\/)?(?:www\.)?(?:behance\.net\/\S+|professorparticular\.info(?:\/lxd)?\/?)$/i.test(result.portfolio)) &&
    /\bprofessorparticular\.info\b/.test(evidence)&&/\bfluencia\.it\b/.test(evidence)){
    result.portfolio='https://professorparticular.info/lxd · https://fluencia.it';
  }
  if (!profile.languages?.length) {
    const lists = matching.map(p=>p.languages).filter(list=>list?.length);
    const signatures = lists.map(list=>JSON.stringify(list.map(l=>[norm(l.name),norm(l.level)]).sort()));
    if (new Set(signatures).size===1) result.languages = lists[0];
  }
  for(const key of ['street','addressLine2','city','province','postalCode','country'] as const){
    const choices=matching.map(p=>clean(p[key])).filter(Boolean);
    if(!clean(result[key]) && new Set(choices.map(norm)).size===1)result[key]=choices[0];
  }
  const names=matching.filter(p=>clean(p.firstName)&&clean(p.lastName)&&norm(p.firstName+' '+p.lastName)===norm(result.name));
  const split=names.length && new Set(names.map(p=>norm(p.firstName))).size===1?names[0]:undefined;
  const parts = clean(result.name).split(' ');
  const explicit = clean(profile.firstName) && clean(profile.lastName);
  result.firstName = explicit ? clean(profile.firstName) : parts.length>1 ? parts.slice(0,-1).join(' ') : parts[0];
  result.lastName = explicit ? clean(profile.lastName) : parts.length>1 ? parts[parts.length-1] : '';
  if(split && !profile.verifiedName){
    result.firstName=clean(split.firstName);result.lastName=clean(split.lastName);
  }
  if (explicit) result.name = result.firstName+' '+result.lastName;
  const place = clean(result.location).match(/^([^,()0-9]+?)\s*\(([a-z]{2})\)\s*,\s*(Italy|Italia)$/i);
  if (place) {
    result.city ||= place[1].trim();
    result.province ||= place[2].toUpperCase();
    result.country ||= 'Italy';
  }
  return result;
}
