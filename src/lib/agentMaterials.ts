import { jsPDF } from 'jspdf';
import { latoText, registerLato } from './lato';
import type { CVAsset, Job, Profile, Settings } from '../types';
import type { AgentFile } from './agentTypes';
import { profileForApplication, selectCV } from './applicationAssistant';
import { formIdentity } from './formIdentity';
import { identityValueOrEmpty, portfolioForForm } from './identity';
import { attachTailoredEnabled, buildTailoredCv, canTailorPdf, TAILORED_PDF_CREATED_AT, toBase64 } from './tailoredCv';
import { sha256Hex } from './tailoredReview';
import { tailorCV } from './tailoring';
import { generateCoverLetter } from './coverLetter';
import { letterTarget } from './autoDraft';

/** Only the dedicated runner may receive this. Neither model receives this object. */
export interface AgentMaterials {
  jobId: string;
  cvAssetId: string;
  title: string;
  company: string;
  cv: AgentFile;
  profile: Pick<Profile,
    'name' | 'firstName' | 'lastName' | 'email' | 'phone' | 'location' | 'city' | 'province' | 'country' |
    'street' | 'addressLine2' | 'postalCode' | 'linkedin' | 'portfolio' | 'timezone' | 'countryAnswers' |
    'skills' | 'tools' | 'languages' | 'summary'>;
  availableImmediately: boolean;
  evidence: string[];
}

async function attachment(name: string, bytes: Uint8Array): Promise<AgentFile> {
  if (bytes.length > 10 * 1024 * 1024 || new TextDecoder().decode(bytes.slice(0, 5)) !== '%PDF-') {
    throw Error('Unable to verify application PDF.');
  }
  return { name, base64: toBase64(bytes), sha256: await sha256Hex(bytes) };
}

// Keep the full posting and any owner-edited letter out of the serialized
// runner/model payload. Both the browser bridge and email render on demand
// against the same material object held by the verified attempt.
const renderLetter = new WeakMap<AgentMaterials, (examples: string[]) => string>();

/** A job description can change ordering but cannot add qualifications to a CV. */
export async function agentMaterials(job: Job, profile: Profile, cvs: CVAsset[], settings: Settings): Promise<AgentMaterials> {
  if (!attachTailoredEnabled(settings)) throw Error('Tailored documents are disabled in Settings.');
  if (!job.description?.trim() || /metadata.only listing|linkedin job alert match|alert email carries no job description/i.test(job.description)) {
    throw Error('The posting needs a full description.');
  }
  // A free-text cover note is not a substitute for personal answers that
  // an employer requests in the posting rather than in individual fields.
  if (job.source === 'UX Jobs' && /(?:надішліть|додайте|надайте|send|include|provide|submit)[^.]{0,100}(?:відповіді|answers?\b)\s*(?::|на|to)/iu.test(job.description)) {
    throw Error('The employer requests personal screening answers in the posting. Review them before submitting.');
  }
  const { cv } = selectCV(job, cvs.filter(item => canTailorPdf(item, cvs)));
  if (!cv) throw Error('A matching active master or verified CV is needed.');
  const email = identityValueOrEmpty('email', profile.email);
  const name = identityValueOrEmpty('name', profile.name);
  const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
  if (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      !same(email, cv.profile.email) || !same(name, cv.profile.name)) {
    throw Error('Check the name and email on the selected CV and workspace profile.');
  }
  const identity = formIdentity(profile, [cv]);
  if (!same(name, identity.name)) throw Error('Confirm the applicant name in Settings.');
  const p = profileForApplication(cv.profile, identity);
  const { skills, tools, summary, languages, phone, linkedin, location, portfolio, timezone } = p;
  const { firstName, lastName, street, addressLine2, city, province, country, postalCode } = identity;
  const { bullets } = tailorCV(job, p);
  const evidence = [...new Set([
    ...bullets.sort((a, b) => b.relevance - a.relevance).map(item => item.text),
    ...p.experiences.flatMap(item => item.bullets)
  ].map(item => item.trim()).filter(Boolean))].slice(0, 60);
  if (!summary?.trim() || !evidence.length) throw Error('The selected CV needs verified professional content.');

  // Regenerate from the trusted structured record. Old drafts may have been produced for another role.
  const pdf = buildTailoredCv({ ...job, tailoredSummary: undefined, tailoredBullets: undefined }, { ...cv, profile: p });
  const countryAnswers = { ...profile.countryAnswers };
  const us = settings.standingAnswers;
  if (us) {
    countryAnswers.US = {
      authorisation: us.workAuthorisation === 'yes' ? 'Yes' : us.workAuthorisation === 'no' ? 'No' : undefined,
      sponsorship: typeof us.sponsorshipRequired === 'boolean' ? us.sponsorshipRequired ? 'Yes' : 'No' : undefined
    };
  }
  const materials: AgentMaterials = {
    jobId: job.id, cvAssetId: cv.id, title: job.title, company: job.company,
    cv: await attachment(pdf.fileName, pdf.bytes), evidence,
    availableImmediately: us?.availability === 'immediate',
    profile: {
      name, firstName, lastName, email, phone, linkedin, portfolio: portfolioForForm(portfolio), timezone,
      street, addressLine2, city, province, country, postalCode, location, countryAnswers,
      summary, skills, tools, languages
    }
  };
  const edited = job.letterSavedFor === letterTarget(job) && job.coverLetter?.trim() ? job.coverLetter : undefined;
  renderLetter.set(materials, examples => edited ?? generateCoverLetter(job, p, job.coverLetterTone ?? 'direct', examples));
  return materials;
}

/** Render only on demand. The text control and PDF use the same verified evidence. */
export async function agentLetter(materials: AgentMaterials, indices?: number[]): Promise<{text: string; file: AgentFile}> {
  const { title, company, evidence, cv } = materials;
  if ([title, company].some(item => !item?.trim() || item.length > 150 || /[\r\n<>]/.test(item))) {
    throw Error('Check the employer and role before preparing a letter.');
  }
  // Model output can only select existing, concise evidence. It cannot supply any prose.
  const selected = indices?.length && indices.length <= 2 && indices.every(i =>
    Number.isInteger(i) && i >= 0 && i < evidence.length && evidence[i].length <= 420)
    ? [...new Set(indices)].map(i => evidence[i]) : [];
  const examples = selected.length ? selected : evidence.filter(item => item.length <= 420).slice(0, 2);
  if (!examples.length) throw Error('No concise examples available for the letter.');
  const text = renderLetter.get(materials)?.(examples);
  if (!text?.trim()) throw Error('Review the posting and letter before attaching it.');
  const doc = new jsPDF({ unit: 'pt', format: 'a4', compress: true, putOnlyUsedFonts: true });
  registerLato(doc);
  doc.setCreationDate(new Date(TAILORED_PDF_CREATED_AT));
  doc.setFileId((await sha256Hex(new TextEncoder().encode(text))).slice(0, 32));
  doc.setFont('Lato', 'normal').setFontSize(11);
  const lines: string[] = doc.splitTextToSize(latoText(text), 485);
  if (lines.length > 44) throw Error('Review the letter length before attaching it.');
  doc.text(lines, 54, 65, { lineHeightFactor: 1.4 });
  const bytes = new Uint8Array(doc.output('arraybuffer'));
  return { text, file: await attachment(cv.name.replace(/\.pdf$/i, '_Letter.pdf'), bytes) };
}
