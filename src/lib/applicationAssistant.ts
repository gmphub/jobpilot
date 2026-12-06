import type { ApplicationAnswer, ApplicationDraft, ATSPlatform, CVAsset, Job, Profile } from '../types';
import { generateCoverLetter } from './coverLetter';
import { seniorityCategory } from '../components/JobRow';

export function detectATS(url: string): ATSPlatform {
  const host = url.toLowerCase();
  if (host.includes('greenhouse')) return 'greenhouse';
  if (host.includes('lever.co')) return 'lever';
  if (host.includes('ashbyhq')) return 'ashby';
  if (host.includes('workable')) return 'workable';
  if (host.includes('smartrecruiters')) return 'smartrecruiters';
  return 'generic';
}

export function atsLabel(ats: ATSPlatform): string {
  return ats === 'generic' ? 'Generic form' : ats[0].toUpperCase() + ats.slice(1);
}

function categoryForJob(job: Job): CVAsset['category'] {
  const text = `${job.title} ${job.description}`.toLowerCase();
  if (/teacher|teaching|educator|tutor/.test(text)) return 'teacher';
  if (/language|linguistic|translation|locali[sz]ation/.test(text)) return 'language-ability';
  if (/instructional|e-learning|elearning|curriculum|lms|addie/.test(text)) return 'instructional-design';
  return 'lxd';
}

export function selectCV(job: Job, cvs: CVAsset[]): { cv?: CVAsset; reason: string; warning?: string } {
  const category = categoryForJob(job);
  const active = cvs.filter((cv) => cv.active);
  const preferred = active.find((cv) => cv.defaultForCategories.includes(category) && cv.category === category)
    ?? active.find((cv) => cv.defaultForCategories.includes(category))
    ?? active.find((cv) => cv.category === category)
    ?? active[0];
  if (!preferred) return { reason: 'No active CV has been uploaded.', warning: 'Upload a CV before preparing an application.' };
  return {
    cv: preferred,
    reason: `Selected for ${category.replace('-', ' ')} roles from the job title and description.`,
    warning: preferred.category !== category ? `Fallback CV used; this role looks like ${category.replace('-', ' ')}.` : undefined
  };
}

function profileAnswers(profile: Profile): ApplicationAnswer[] {
  return [
    { id: 'name', label: 'Full name', value: profile.name, source: 'profile', confidence: 'high', sensitive: false, requiresApproval: true },
    { id: 'email', label: 'Email', value: profile.email, source: 'profile', confidence: 'high', sensitive: true, requiresApproval: true },
    { id: 'phone', label: 'Phone', value: profile.phone, source: 'profile', confidence: 'high', sensitive: true, requiresApproval: true },
    { id: 'location', label: 'Current location', value: profile.location, source: 'profile', confidence: 'high', sensitive: true, requiresApproval: true }
  ];
}

export function prepareApplicationDraft(job: Job, profile: Profile, cvs: CVAsset[], existing?: ApplicationDraft): ApplicationDraft {
  const selected = selectCV(job, cvs);
  const now = new Date().toISOString();
  const ats = detectATS(job.url);
  const blockers = [...(selected.cv ? [] : ['No CV selected'])];
  if (!job.url) blockers.push('The job has no application URL');
  if (job.remoteScope === 'country' || job.remoteScope === 'onsite') blockers.push('Role is outside the Italy/worldwide eligibility rules');
  const warnings = [selected.warning, ats === 'generic' ? 'ATS could not be identified; browser preparation will be conservative.' : undefined].filter(Boolean) as string[];
  const answers = profileAnswers(selected.cv?.profile ?? profile);
  return {
    id: existing?.id ?? `application:${job.id}`,
    jobId: job.id,
    ats,
    state: blockers.length ? 'needs-user-input' : 'ready-for-approval',
    cvAssetId: selected.cv?.id,
    coverLetter: generateCoverLetter(job, selected.cv?.profile ?? profile, 'formal'),
    answers,
    blockers,
    warnings,
    selectedReason: selected.reason,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now
  };
}

export function draftReady(draft: ApplicationDraft): boolean {
  return draft.state === 'ready-for-approval' && draft.blockers.length === 0;
}

export function seniorityForJob(job: Job): string {
  return seniorityCategory(job.title);
}
