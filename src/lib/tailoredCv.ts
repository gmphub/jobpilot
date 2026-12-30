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

/**
 * Fixed metadata date for reproducible tailored PDFs. jsPDF otherwise embeds the current time and a
 * random trailer /ID, so two clicks on the same inputs would produce different bytes and no stable
 * SHA-256 could be approved. The approved bytes are still regenerated from the same inputs and
 * verified against the approved hash; if anything differs, sending is blocked for re-review.
 */
export const TAILORED_PDF_CREATED_AT = '2026-01-01T00:00:00.000Z';

function fnv1a(input: string, seed: number): string {
  let hash = seed >>> 0;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

function digestInput(input: string): string {
  return (
    fnv1a(input, 0x811c9dc5) +
    fnv1a(input, 0x9e3779b9) +
    fnv1a(input, 0x85ebca6b) +
    fnv1a(input, 0xc2b2ae35)
  );
}

/** The job fields that shape a tailored PDF; a full Job satisfies it. */
export type TailoredJobInput = Pick<Job, 'id' | 'title' | 'company' | 'description' | 'tags' | 'selectedCvId' | 'tailoredCvId' | 'tailoredSummary' | 'tailoredBullets'>;

/** A change of source CV leaves the old edits intact for a switch back. */
export function savedTailoringFor(
  job: Pick<Job, 'tailoredCvId' | 'selectedCvId' | 'tailoredSummary' | 'tailoredBullets'>,
  cv: Pick<CVAsset, 'id'>
): Pick<Job, 'tailoredSummary' | 'tailoredBullets'> {
  const source = job.tailoredCvId || job.selectedCvId;
  if (source && source !== cv.id) return {};
  return { tailoredSummary: job.tailoredSummary, tailoredBullets: job.tailoredBullets };
}

/** Every input that shapes the tailored PDF. Any change here invalidates an earlier approval. */
function tailoredInput(job: TailoredJobInput, cv: CVAsset): string {
  const profile = cv.profile;
  const saved = savedTailoringFor(job, cv);
  return JSON.stringify({
    version: 2,
    layout: 'ats',
    fileName: tailoredFileName(cv, job),
    cv: {
      id: cv.id,
      category: cv.category ?? '',
      profile: {
        name: profile.name,
        remoteOnly: profile.remoteOnly ?? false,
        headline: profile.headline,
        email: profile.email,
        phone: profile.phone,
        location: profile.location,
        linkedin: profile.linkedin,
        portfolio: profile.portfolio,
        summary: profile.summary,
        skills: profile.skills,
        tools: profile.tools,
        languages: profile.languages.map((language) => [language.name, language.level]),
        experiences: profile.experiences.map((experience) => [
          experience.id, experience.role, experience.organisation, experience.location, experience.period, experience.bullets
        ]),
        education: profile.education.map((education) => [
          education.id, education.degree, education.institution, education.period
        ]),
        certifications: profile.certifications
      }
    },
    job: {
      id: job.id,
      title: job.title,
      company: job.company,
      description: job.description,
      tags: job.tags ?? [],
      tailoredSummary: saved.tailoredSummary ?? null,
      tailoredBullets: saved.tailoredBullets ?? null
    }
  });
}

/** Stable content key for the exact inputs a tailored PDF is built from. */
export function tailoredContentKey(job: TailoredJobInput, cv: CVAsset): string {
  return digestInput(tailoredInput(job, cv));
}

/** Deterministic PDF date and /ID derived from the content key, so identical inputs yield identical bytes. */
export function tailoredFileIdentity(job: TailoredJobInput, cv: CVAsset): { createdAt: string; fileId: string; contentKey: string } {
  const contentKey = tailoredContentKey(job, cv);
  return { createdAt: TAILORED_PDF_CREATED_AT, fileId: contentKey, contentKey };
}

export interface TailoredBuild {
  bytes: Uint8Array;
  fileName: string;
  summary: string;
  contentKey: string;
  createdAt: string;
  fileId: string;
}

export function buildTailoredCv(
  job: Job,
  cv: CVAsset,
  identity: Partial<Pick<TailoredBuild, 'createdAt' | 'fileId'>> = {}
): TailoredBuild {
  const tailored = tailorCV(job, cv.profile);
  const bullets = new Map<string, string[]>();
  // Text the owner edited and saved for this job always wins over generated text.
  const saved = savedTailoringFor(job, cv);
  const chosen = saved.tailoredBullets?.length ? saved.tailoredBullets : tailored.bullets;
  for (const bullet of chosen) bullets.set(bullet.experienceId, [...(bullets.get(bullet.experienceId) ?? []), bullet.text]);
  // Keep every experience visible: an experience with no matching bullets keeps its own.
  const fileName = tailoredFileName(cv, job);
  const defaults = tailoredFileIdentity(job, cv);
  const createdAt = identity.createdAt ?? defaults.createdAt;
  const fileId = identity.fileId ?? defaults.fileId;
  const summary = saved.tailoredSummary?.trim() || tailored.summary;
  const doc = buildCvPdf(cv.profile, {
    filename: fileName,
    layout: 'ats',
    summaryOverride: summary,
    bulletsByExperience: bullets,
    skillsOverride: tailored.skills,
    toolsOverride: tailored.tools,
    createdAt,
    fileId
  });
  return {
    bytes: new Uint8Array(doc.output('arraybuffer')),
    fileName,
    summary,
    contentKey: defaults.contentKey,
    createdAt,
    fileId
  };
}

export function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let index = 0; index < bytes.length; index += 0x8000) binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  return btoa(binary);
}
