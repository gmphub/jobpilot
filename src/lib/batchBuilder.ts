import type { ApplicationDraft, CVAsset, Job, Settings } from '../types';
import { applicationTargetUrl } from './selectedSubmission';
import { posting } from './posting';
import { downloadCv } from './cvStorage';
import { sha256Hex, verifyApprovedTailored } from './tailoredReview';
import { canTailorPdf } from './tailoredCv';
import type { BatchEligibilityDecision, BatchManifest, BatchManifestItem } from './batchApproval';

export interface BatchCandidateInput {
  job: Job;
  draft: ApplicationDraft;
  cv: CVAsset;
  cvs: CVAsset[];
  settings: Settings;
}

export interface BatchCandidateResult {
  item?: BatchManifestItem;
  excludedReason?: string;
}

const https = (value: string) => /^https:\/\//i.test(value);
const unique = (values: string[]) => [...new Set(values.map((value) => value.trim()).filter(Boolean))];

function answerSource(source: ApplicationDraft['answers'][number]['source']): BatchManifestItem['answers'][number]['source'] {
  if (source === 'profile') return 'profile';
  if (source === 'jobpilot-generated') return 'jobpilot-generated';
  return 'user-entered';
}

function decision(
  key: BatchEligibilityDecision['key'],
  value: string,
  source: BatchEligibilityDecision['source'],
  confirmed: boolean
): BatchEligibilityDecision {
  return { key, value, source, confirmed: confirmed && !!value.trim() };
}

function answerValue(draft: ApplicationDraft, pattern: RegExp): string | undefined {
  const match = (draft.formAnswers ?? []).find((answer) => pattern.test(answer.question));
  return match?.answer.trim() || undefined;
}

/** Build one manifest entry from actual workspace bytes and explicit owner decisions. */
export async function buildBatchCandidate(input: BatchCandidateInput): Promise<BatchCandidateResult> {
  const { job, draft, cv, cvs, settings } = input;
  if (!https(job.url)) return { excludedReason: 'The source listing URL is not HTTPS.' };
  if (job.id !== draft.jobId || !cv.active || draft.cvAssetId !== cv.id) return { excludedReason: 'The application draft and selected active CV do not match.' };

  const blockers: string[] = [...(draft.blockers ?? [])];
  if (!['saved', 'tailoring'].includes(job.status) || job.applicationUrl) blockers.push('The application is no longer in a pre-submission pipeline state.');
  const postingStatus = job.active === true ? 'active' as const : job.active === false ? 'closed' as const : 'unknown' as const;
  const postingDate = job.postedAt || job.fetchedAt;
  const postingAge = Date.now() - Date.parse(postingDate);
  const postingFreshness = Number.isFinite(postingAge) && postingAge >= -7 * 86400000 && postingAge <= 30 * 86400000
    ? 'fresh' as const : Number.isFinite(postingAge) ? 'stale' as const : 'unknown' as const;
  if (postingStatus !== 'active') blockers.push(postingStatus === 'closed' ? 'The source marks this posting as inactive or closed.' : 'The source does not confirm that this posting is active.');
  if (postingFreshness !== 'fresh') blockers.push(postingFreshness === 'stale' ? 'The posting is older than the 30-day freshness window.' : 'The posting date could not be verified.');
  const targetUrl = applicationTargetUrl(job);
  const target = posting(targetUrl);
  const employerUrlVerified = !!target && target.site !== 'wwr' &&
    https(targetUrl) && (targetUrl !== job.url || target.site === 'linkedin');
  if (!employerUrlVerified) blockers.push('A verified direct employer ATS destination is missing; the source listing is never used as a submission destination.');

  const downloaded = await downloadCv(cv);
  if (!downloaded.ok || !downloaded.blob) return { excludedReason: 'The selected CV bytes could not be read: ' + (downloaded.reason ?? 'unknown storage error') };
  const cvBytes = new Uint8Array(await downloaded.blob.arrayBuffer());
  if (!cvBytes.byteLength || cvBytes.byteLength > 10 * 1024 * 1024) return { excludedReason: 'The selected CV is empty or exceeds the 10 MB verified-file limit.' };
  const cvSha256 = await sha256Hex(cvBytes);

  let tailoredCvSha256: string | undefined;
  if (settings.attachTailoredCv !== false && canTailorPdf(cv, cvs)) {
    const tailored = await verifyApprovedTailored(job, cv, draft.tailoredApproval);
    if (!tailored.ok) blockers.push(tailored.reason);
    else tailoredCvSha256 = tailored.sha256;
  }

  const coverLetter = (draft.coverLetter ?? '').trim();
  const coverLetterSha256 = await sha256Hex(new TextEncoder().encode(coverLetter));
  if (!coverLetter) blockers.push('A job-specific cover letter is missing.');

  const answers = [
    ...(draft.answers ?? []).map((answer) => ({
      question: answer.label,
      answer: answer.value,
      source: answerSource(answer.source),
      confidence: answer.confidence
    })),
    ...(draft.formAnswers ?? []).map((answer) => ({
      question: answer.question,
      answer: answer.answer,
      source: 'user-entered' as const,
      confidence: 'high' as const
    }))
  ];
  const answersComplete = answers.length > 0 &&
    answers.every((answer) => !!answer.question.trim() && !!answer.answer.trim()) &&
    (draft.answers ?? []).every((answer) => !answer.requiresApproval || answer.approved === true) &&
    (draft.formAnswers ?? []).every((answer) => !!answer.question.trim() && !!answer.answer.trim());
  if (!answersComplete) blockers.push('One or more application answers are empty, unresolved, or not owner-approved.');
  if (draft.answers.some((answer) => answer.sensitive && answer.approved !== true)) blockers.push('A sensitive or demographic answer has not been explicitly confirmed by the owner.');

  const standing = settings.standingAnswers;
  const locationValue = standing?.locationEligibility === 'pass'
    ? `Owner standing decision: eligible for remote scope. Posting location: ${job.location || 'not stated'}.`
    : '';
  const workValue = standing?.workAuthorisation && standing.workAuthorisation !== 'ask'
    ? `Owner-confirmed work authorisation: ${standing.workAuthorisation}.`
    : '';
  const sponsorshipValue = typeof standing?.sponsorshipRequired === 'boolean'
    ? (standing.sponsorshipRequired ? 'Owner confirms sponsorship is required.' : 'Owner confirms sponsorship is not required.')
    : '';
  const salaryAnswer = answerValue(draft, /salary|compensation|pay expectation|desired pay/i);
  const salaryValue = salaryAnswer
    ? `Owner-entered salary expectation: ${salaryAnswer}`
    : !job.salary && standing?.salaryNotStated === 'proceed'
      ? 'Owner standing decision: proceed when the posting does not state a salary.'
      : '';
  const availabilityAnswer = answerValue(draft, /availability|start date|when can you start/i);
  const availabilityValue = availabilityAnswer
    ? `Owner-entered availability: ${availabilityAnswer}`
    : standing?.availability === 'immediate'
      ? 'Owner standing decision: available to start immediately.'
      : '';

  const eligibility: BatchEligibilityDecision[] = [
    decision('location', locationValue, 'owner-profile', !!locationValue),
    decision('workAuthorization', workValue, 'owner-profile', !!workValue),
    decision('sponsorship', sponsorshipValue, 'owner-profile', !!sponsorshipValue),
    decision('salary', salaryValue, salaryAnswer ? 'owner-entered' : 'owner-profile', !!salaryValue),
    decision('availability', availabilityValue, availabilityAnswer ? 'owner-entered' : 'owner-profile', !!availabilityValue),
    decision('consent', "Awaiting the owner's explicit approval of this exact immutable batch.", 'owner-entered', false)
  ];

  if (!locationValue) blockers.push('Location eligibility is not explicitly confirmed in Settings.');
  if (!workValue) blockers.push('Work authorisation is unknown or set to ask.');
  if (!sponsorshipValue) blockers.push('Sponsorship preference is not explicitly confirmed.');
  if (!salaryValue) blockers.push('Salary expectations are not confirmed for this posting.');
  if (!availabilityValue) blockers.push('Availability is not explicitly confirmed.');
  if (standing?.workAuthorisation === 'no' && !standing.sponsorshipRequired) blockers.push('The owner is not authorised to work in the employer country and no sponsorship is requested.');
  if (standing?.sponsorshipRequired && !/sponsor|visa|work permit|immigration/i.test(job.description ?? '')) blockers.push('Sponsorship is required but the posting does not confirm that sponsorship is available.');
  for (const check of draft.checks ?? []) {
    if (check.required && check.status !== 'pass') blockers.push(check.detail || `Required check ${check.key} has not passed.`);
  }

  const sourceTarget = employerUrlVerified ? targetUrl : job.url;
  const readyBlockers = unique(blockers);
  const readyForApproval = readyBlockers.length === 0;
  const item: BatchManifestItem = {
    jobId: job.id,
    draftId: draft.id,
    employer: job.company,
    title: job.title,
    sourceUrl: job.url,
    employerUrl: sourceTarget,
    employerUrlVerified,
    cvAssetId: cv.id,
    cvFileName: tailoredCvSha256 ? (draft.tailoredApproval?.fileName ?? cv.fileName) : cv.fileName,
    cvSha256,
    postingStatus,
    postingFreshness,
    ownerIdentity: {
      name: cv.profile.name,
      email: cv.profile.email,
      phone: cv.profile.phone,
      location: cv.profile.location,
      linkedin: cv.profile.linkedin,
      portfolio: cv.profile.portfolio
    },
    professionalContext: {
      summary: cv.profile.summary,
      skills: cv.profile.skills,
      tools: cv.profile.tools,
      languages: cv.profile.languages.map((language) => ({ name: language.name, level: language.level })),
      experiences: cv.profile.experiences.map((experience) => ({ role: experience.role, organisation: experience.organisation, period: experience.period, bullets: experience.bullets })),
      education: cv.profile.education.map((education) => ({ degree: education.degree, institution: education.institution, period: education.period })),
      certifications: cv.profile.certifications,
      portfolio: cv.profile.portfolio,
      linkedin: cv.profile.linkedin,
      targetRole: job.title,
      company: job.company,
      jobDescription: job.description
    },
    ...(tailoredCvSha256 ? { tailoredCvSha256 } : {}),
    coverLetterText: coverLetter,
    coverLetterSha256,
    answers,
    answersComplete,
    eligibility,
    eligible: false,
    readyForApproval,
    blockers: readyForApproval ? ['Awaiting the owner’s explicit approval of this exact batch.'] : readyBlockers
  };
  return { item };
}

/** A review snapshot; no item is executable until the owner approves the exact digest. */
export async function buildBatchManifest(ownerId: string, candidates: BatchCandidateInput[]): Promise<{ manifest: BatchManifest; excluded: string[] }> {
  const items: BatchManifestItem[] = [];
  const excluded: string[] = [];
  for (const candidate of candidates) {
    const result = await buildBatchCandidate(candidate);
    if (result.item) items.push(result.item);
    else excluded.push(`${candidate.job.company} — ${candidate.job.title}: ${result.excludedReason ?? 'Could not prepare this application.'}`);
  }
  return {
    manifest: { version: 1, ownerId, createdAt: new Date().toISOString(), items },
    excluded
  };
}

/** Convert the reviewed snapshot into the exact manifest authorized by one owner approval. */
export function authorizeReadyBatchItems(manifest: BatchManifest): BatchManifest {
  return {
    ...manifest,
    items: manifest.items.map((item) => {
      if (!item.readyForApproval) return item;
      const eligibility = item.eligibility.map((entry) => entry.key === 'consent'
        ? { ...entry, value: 'Owner explicitly approved submission of this exact immutable batch.', confirmed: true }
        : entry);
      return {
        ...item,
        eligibility,
        eligible: true,
        blockers: item.blockers.filter((blocker) => !blocker.startsWith('Awaiting the owner'))
      };
    })
  };
}
