import type { ApplicationDraft, CVAsset, Job, Settings } from '../types';
import { applicationTargetUrl } from './selectedSubmission';
import { posting } from './posting';
import { downloadCv } from './cvStorage';
import { sha256Hex, verifyApprovedTailored } from './tailoredReview';
import { canTailorPdf } from './tailoredCv';
import { buildStandingFormAnswers } from './formAnswers';
import { eligibilityHold } from './mailEligibility';
import { currentBatchSnapshot, type BatchEligibilityDecision, type BatchManifest, type BatchManifestItem } from './batchApproval';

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
  const hold = await eligibilityHold(job);
  if (hold) blockers.push(hold.reason);
  if (job.active === false) blockers.push('This vacancy is closed. Review the current employer listing.');
  const targetUrl = applicationTargetUrl(job);
  const target = posting(targetUrl);
  const employerUrlVerified = !!target && !['wwr','himalayas','uxjobs'].includes(target.site) &&
    https(targetUrl) && (targetUrl !== job.url || target.site === 'linkedin');
  if (!employerUrlVerified) blockers.push('A verified direct employer ATS destination is missing; the source listing is never used as a submission destination.');

  const downloaded = await downloadCv(cv);
  if (!downloaded.ok || !downloaded.blob) return { excludedReason: 'The selected CV bytes could not be read: ' + (downloaded.reason ?? 'unknown storage error') };
  const cvBytes = new Uint8Array(await downloaded.blob.arrayBuffer());
  if (!cvBytes.byteLength || cvBytes.byteLength > 10 * 1024 * 1024) return { excludedReason: 'The selected CV is empty or exceeds the 10 MB verified-file limit.' };
  const cvSha256 = await sha256Hex(cvBytes);
  if (new TextDecoder().decode(cvBytes.subarray(0,5)) !== '%PDF-' ||
      (cv.size && cv.size !== cvBytes.byteLength) ||
      (cv.storageSha256 && cv.storageSha256 !== cvSha256)) {
    return {excludedReason:'The selected PDF differs from the original CV record. Verify the source document again.'};
  }
  if (downloaded.source === 'cloud' && !cv.storageSha256) {
    return {excludedReason:'The cloud CV has no trusted original checksum. Compare the original PDF before batch approval.'};
  }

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
    ...buildStandingFormAnswers(settings).map((answer) => ({ ...answer, source: 'profile' as const, confidence: 'high' as const })),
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
  const identityAnswer = (id: string) => draft.answers.find(answer => answer.id === id)?.value.trim() ?? '';
  if (!identityAnswer('name') || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(identityAnswer('email')) || !identityAnswer('phone')) {
    blockers.push('Owner name, valid email and phone number must be complete before batch approval.');
  }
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
  const jobSnapshotSha256 = await currentBatchSnapshot(job, sourceTarget, cv, draft);
  const readyBlockers = unique(blockers);
  const readyForApproval = readyBlockers.length === 0;
  const item: BatchManifestItem = {
    jobId: job.id,
    employer: job.company,
    title: job.title,
    sourceUrl: job.url,
    employerUrl: sourceTarget,
    employerUrlVerified,
    cvAssetId: cv.id,
    cvSha256,
    ...(tailoredCvSha256 ? { tailoredCvSha256 } : {}),
    coverLetterSha256,
    jobSnapshotSha256,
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
