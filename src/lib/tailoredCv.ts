import type { CVAsset, CVCategory, Job, Settings } from '../types';
import { buildCvPdf } from './cvPdf';
import { tailorCV } from './tailoring';

/**
 * The tailored, ATS-safe PDF that goes out with an application.
 *
 * Every uploaded CV carries a structured profile, but on upload it is a copy of the master profile.
 * Generating a PDF from it for the Teacher or Instructional Design CV would send Learning Experience
 * content under the wrong label. So a tailored PDF is built only from the master CV, or from a CV the owner
 * has confirmed holds its own matching content. Everything else sends its real PDF, unchanged.
 */

const CATEGORY_LABEL: Record<CVCategory, string> = {
  lxd: 'LearningExperience',
  'instructional-design': 'InstructionalDesign',
  teacher: 'Teacher',
  'language-ability': 'Language',
  general: 'General'
};

const ascii = (value: string) =>
  value.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '');

export function attachTailoredEnabled(settings: Pick<Settings, 'attachTailoredCv'>): boolean {
  return settings.attachTailoredCv !== false;
}

/**
 * True when a tailored PDF may be generated from this CV's structured profile.
 *
 * Only a genuine master CV carries its own content: the owner-flagged master, the Learning Experience CV,
 * or a CV the owner made the default for LXD. Every other uploaded CV is still a copy of the master
 * profile, so generating a PDF from it would send Learning Experience content under that CV's label —
 * unless the owner confirmed the profile matches. Being the first active CV is never enough, so the
 * second argument is kept for call-site compatibility only.
 */
export function canTailorPdf(cv: CVAsset | undefined, allCvs: CVAsset[]): boolean {
  if (!cv?.active) return false;
  return (
    cv.profileConfirmed === true ||
    cv.isMaster === true ||
    cv.category === 'lxd' ||
    cv.defaultForCategories.includes('lxd')
  );
}

/**
 * Differs from the owner's saved originals by construction (it carries the company), so an upload form or
 * LinkedIn's "choose a saved resume" list can never match the old file by name.
 */
export function tailoredFileName(cv: CVAsset, job: Pick<Job, 'company'>): string {
  const name = ascii(cv.profile?.name ?? '') || 'CV';
  const company = ascii(job.company).slice(0, 24);
  return `${name}_${CATEGORY_LABEL[cv.category] ?? 'General'}${company ? `_${company}` : ''}.pdf`;
}

export function buildTailoredCv(job: Job, cv: CVAsset): { bytes: Uint8Array; fileName: string; summary: string } {
  const tailored = tailorCV(job, cv.profile);
  const bullets = new Map<string, string[]>();
  // Text the owner edited and saved for this job always wins over generated text.
  const chosen = job.tailoredBullets?.length ? job.tailoredBullets : tailored.bullets;
  for (const bullet of chosen) bullets.set(bullet.experienceId, [...(bullets.get(bullet.experienceId) ?? []), bullet.text]);
  // Keep every experience visible: an experience with no matching bullets keeps its own.
  const fileName = tailoredFileName(cv, job);
  const doc = buildCvPdf(cv.profile, {
    filename: fileName,
    layout: 'ats',
    summaryOverride: job.tailoredSummary?.trim() || tailored.summary,
    bulletsByExperience: bullets,
    skillsOverride: tailored.skills,
    toolsOverride: tailored.tools
  });
  return { bytes: new Uint8Array(doc.output('arraybuffer')), fileName, summary: job.tailoredSummary?.trim() || tailored.summary };
}

export function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let index = 0; index < bytes.length; index += 0x8000) binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  return btoa(binary);
}
