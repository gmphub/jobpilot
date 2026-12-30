import { agentQueue } from './agentQueue';
import { vacancyKey } from './vacancy';
import { firebaseAuth, firebaseDb } from './firebase';
import { isWorkspaceHydrated } from './firebaseSync';
import { useStore } from '../store/useStore';
import { downloadCv } from './cvStorage';
import { sha256Hex, verifyApprovedTailored } from './tailoredReview';
import { applicationTargetUrl, type Selection, type Receipt } from './selectedSubmission';
import { eligibilityHold } from './mailEligibility';
import { currentBatchSnapshot, sameApprovedAnswers, verifyStoredApplicationBatch, type BatchExecutionItem, type StoredApplicationBatch } from './batchApproval';
import { buildStandingFormAnswers } from './formAnswers';
import { standingAnswersOf } from './standingAnswers';

export interface PreparedBatchSelection {
  selection: Selection;
  fileBase64: string;
}

const answerSource = (source: string): import('./batchApproval').BatchAnswerSource => source === 'profile' ? 'profile' : source === 'jobpilot-generated' ? 'jobpilot-generated' : 'user-entered';
const selectionAnswerSource = (source: string): NonNullable<Selection['formAnswers']>[number]['source'] => source === 'generated' ? 'generated' : source === 'cv' ? 'cv' : source === 'jobpilot-generated' ? 'jobpilot-generated' : source === 'profile' ? 'profile' : 'user-entered';
const b64 = (bytes: Uint8Array) => {
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, Math.min(offset + 0x8000, bytes.length)));
  }
  return btoa(binary);
};

function currentDraftAnswers(draft: ReturnType<typeof useStore.getState>['applicationDrafts'][string]) {
  return [
    ...buildStandingFormAnswers(useStore.getState().settings).map(answer => ({ ...answer, source: 'profile', confidence: 'high' })),
    ...draft.answers.map(answer => ({
      question: answer.label, answer: answer.value, source: answerSource(answer.source), confidence: answer.confidence
    })),
    ...(draft.formAnswers ?? []).map(answer => ({
      question: answer.question, answer: answer.answer, source: 'user-entered', confidence: 'high'
    }))
  ];
}

/** Return only batches whose owner and immutable approval verify against the signed-in workspace. */
export async function getRunnerApprovedBatches(): Promise<StoredApplicationBatch[]> {
  const ownerId = firebaseAuth.currentUser?.uid ?? '';
  if (!ownerId) throw new Error('Sign in to the authorized JobPilot workspace in the Runner window.');
  if (!useStore.persist.hasHydrated() || !isWorkspaceHydrated()) throw new Error('Waiting for the authenticated workspace to finish loading and syncing.');
  const batches = Object.values(useStore.getState().applicationBatches);
  const approved: StoredApplicationBatch[] = [];
  for (const batch of batches) {
    if (!['approved', 'running', 'partial'].includes(batch.state)) continue;
    const verified = await verifyStoredApplicationBatch(batch, ownerId);
    if (!verified.ok) {
      console.warn('[JobPilot batch] Refused batch', batch.id, verified.reason);
      continue;
    }
    approved.push(batch);
  }
  return approved;
}

/** Rebuild the exact selected documents and answers from the live owner workspace before opening an employer page. */
export async function prepareRunnerBatchSelection(batchId: string, jobId: string): Promise<PreparedBatchSelection> {
  const ownerId = firebaseAuth.currentUser?.uid ?? '';
  if (!ownerId) throw new Error('Runner workspace is signed out.');
  if (!useStore.persist.hasHydrated() || !isWorkspaceHydrated()) throw new Error('The authenticated workspace has not finished syncing.');
  const state = useStore.getState();
  const batch = state.applicationBatches[batchId];
  if (!batch) throw new Error('Approved batch is no longer present in the workspace.');
  const verified = await verifyStoredApplicationBatch(batch, ownerId);
  if (!verified.ok) throw new Error('Batch verification failed: ' + verified.reason);
  const item = verified.eligibleItems.find(entry => entry.jobId === jobId);
  if (!item) throw new Error('This job is not eligible in the exact approved manifest.');
  const job = state.jobs.find(entry => entry.id === jobId);
  const draft = job ? state.applicationDrafts[job.applicationDraftId ?? `application:${job.id}`] : undefined;
  const cv = state.cvs.find(entry => entry.id === item.cvAssetId);
  if (!job || !draft || !cv || !cv.active || draft.jobId !== jobId || draft.cvAssetId !== item.cvAssetId) {
    throw new Error('The live job, draft or active CV no longer matches the approved batch.');
  }
  const hold = await eligibilityHold(job);
  if (hold || job.active === false) throw new Error(hold?.reason ?? 'Vacancy is closed. Nothing sent.');
  if (draft.answers.some(a => (a.requiresApproval || a.sensitive) && a.approved !== true) ||
      draft.blockers.length || draft.checks.some(c => c.required && c.status !== 'pass')) {
    throw new Error('Review outstanding questions and checks before approving this application again.');
  }
  const previousExecution = batch.execution?.[jobId];
  if (draft.sendAttempt && !(draft.sendAttempt.status === 'blocked' && previousExecution?.status === 'queued')) {
    throw new Error('An application attempt already exists for this draft. Reconcile it before proceeding.');
  }
  if (job.title !== item.title || job.company !== item.employer || job.url !== item.sourceUrl || applicationTargetUrl(job) !== item.employerUrl) {
    throw new Error('The job or employer destination changed after batch approval. A fresh owner review is required.');
  }
  const liveJobSnapshotSha256 = await currentBatchSnapshot(job, item.employerUrl, cv, draft);
  if (!item.jobSnapshotSha256 || liveJobSnapshotSha256 !== item.jobSnapshotSha256) {
    throw new Error('The posting details or freshness changed after batch approval. A fresh owner review is required.');
  }
  const eligibilityValue = (key: string) => item.eligibility.find(decision => decision.key === key)?.value ?? '';
  const standing = standingAnswersOf(state.settings);
  if (standing.locationEligibility !== 'pass' ||
      eligibilityValue('location') !== `Owner standing decision: eligible for remote scope. Posting location: ${job.location || 'not stated'}.` ||
      eligibilityValue('workAuthorization') !== `Owner-confirmed work authorisation: ${standing.workAuthorisation}.` ||
      eligibilityValue('sponsorship') !== (standing.sponsorshipRequired ? 'Owner confirms sponsorship is required.' : 'Owner confirms sponsorship is not required.')) {
    throw new Error('Standing eligibility decisions changed after batch approval. A fresh owner review is required.');
  }
  const availabilityFromDraft = (draft.formAnswers ?? []).some(answer => /availability|start date|when can you start/i.test(answer.question) && answer.answer.trim());
  if (!availabilityFromDraft && (standing.availability !== 'immediate' || eligibilityValue('availability') !== 'Owner standing decision: available to start immediately.')) {
    throw new Error('Availability changed after batch approval. A fresh owner review is required.');
  }
  const salaryFromDraft = (draft.formAnswers ?? []).some(answer => /salary|compensation|pay expectation|desired pay/i.test(answer.question) && answer.answer.trim());
  if (!salaryFromDraft && (standing.salaryNotStated !== 'proceed' || !!job.salary || eligibilityValue('salary') !== 'Owner standing decision: proceed when the posting does not state a salary.')) {
    throw new Error('Salary decision changed after batch approval. A fresh owner review is required.');
  }
  const liveAnswers = currentDraftAnswers(draft);
  if (!sameApprovedAnswers(liveAnswers, item.answers)) {
    throw new Error('Application answers or provenance changed after approval. A fresh owner review is required.');
  }
  const coverLetterSha256 = await sha256Hex(new TextEncoder().encode((draft.coverLetter ?? '').trim()));
  if (coverLetterSha256 !== item.coverLetterSha256) throw new Error('The cover letter changed after approval.');
  const downloaded = await downloadCv(cv);
  if (!downloaded.ok || !downloaded.blob) throw new Error('The selected CV bytes are unavailable.');
  let bytes = new Uint8Array(await downloaded.blob.arrayBuffer());
  let fileName = cv.fileName ?? '';
  let fileSha256 = await sha256Hex(bytes);
  if (fileSha256 !== item.cvSha256) throw new Error('The original CV bytes no longer match the approved SHA-256.');
  if (item.tailoredCvSha256) {
    const tailored = await verifyApprovedTailored(job, cv, draft.tailoredApproval);
    if (!tailored.ok || tailored.sha256 !== item.tailoredCvSha256) {
      throw new Error(tailored.ok ? 'The tailored CV hash differs from the approved manifest.' : tailored.reason);
    }
    bytes = new Uint8Array(tailored.bytes);
    fileName = tailored.fileName;
    fileSha256 = tailored.sha256;
  }
  if (!fileName || !/\.pdf$/i.test(fileName) || bytes.byteLength > 10 * 1024 * 1024) {
    throw new Error('The approved CV must be a readable PDF no larger than 10 MB.');
  }
  const value = (id: string) => draft.answers.find(answer => answer.id === id)?.value.trim() ?? '';
  const selection: Selection = {
    id: crypto.randomUUID(), draftId: draft.id, jobId, url: item.employerUrl,
    title: item.title, company: item.employer, file: fileName, fileSha256,
    name: value('name'), email: value('email'), phone: value('phone'),
    location: value('location'), linkedin: value('linkedin'), portfolio: value('portfolio'),
    formAnswers: item.answers.map(answer => ({ question: answer.question, answer: answer.answer, source: selectionAnswerSource(answer.source), confidence: answer.confidence })),
    answerEvidence: item.answers.map(answer => ({ question: answer.question, answer: answer.answer, source: answer.source === 'generated' ? 'generated' : answer.source === 'cv' ? 'cv' : answer.source === 'linkedin' ? 'profile' : answer.source === 'website' ? 'profile' : answer.source === 'profile' ? 'profile' : 'user-entered', confidence: answer.confidence })),
    coverLetter: (draft.coverLetter ?? '').trim()
  };
  if (!selection.name.trim() || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(selection.email) || !selection.phone.trim()) {
    throw new Error('Owner identity details are incomplete; this application remains blocked.');
  }
  const current = useStore.getState();
  if (!isRunnerBatchLive(batchId,jobId,verified.digest) || firebaseAuth.currentUser?.uid !== ownerId ||
      current.applicationBatches[batchId] !== batch || current.applicationDrafts[draft.id] !== draft ||
      current.jobs.find(j => j.id === job.id) !== job || current.settings !== state.settings ||
      current.cvs.find(c => c.id === cv.id) !== cv) throw new Error('Review changed during preparation. Reopen this batch.');
  const at = new Date().toISOString();
  useStore.getState().updateApplicationDraft(draft.id, {
    state: 'approved',
    answers: draft.answers.map(answer => ({ ...answer, approved: true })),
    evidence: [...draft.evidence, {
      id: `batch-approval:${batch.id}:${selection.id}`, kind: 'decision',
      label: 'Owner approved this exact immutable application batch',
      source: 'user-entered', confidence: 'high', capturedAt: at
    }],
    sendAttempt: { id: selection.id, url: item.employerUrl, status: 'pending', message: 'Authorized by the verified immutable batch approval.' }
  });
  useStore.getState().updateApplicationBatchItem(batchId, { jobId, status: 'running', updatedAt: at, receiptId: selection.id, receiptMessage: 'Runner reserved this approved application; reconcile before retry if interrupted.' });
  return { selection, fileBase64: b64(bytes) };
}

/** Persist each per-job transition to the same owner workspace before the next item starts. */
export function persistRunnerBatchExecution(batchId: string, item: BatchExecutionItem, state?: StoredApplicationBatch['state']) {
  const store = useStore.getState();
  // The runner may have stopped after preparing the selection but before
  // returning its receipt. Keep the live attempt key for reconciliation.
  if (item.status === 'uncertain' && !item.receiptId) {
    const current = store.applicationBatches[batchId]?.execution?.[item.jobId];
    const job = store.jobs.find(j => j.id === item.jobId);
    const draft = job && store.applicationDrafts[job.applicationDraftId ?? `application:${job.id}`];
    if (current?.status === 'confirmed') return;
    if (current?.receiptId && draft?.jobId === item.jobId && draft.sendAttempt?.id === current.receiptId)
      item = {...item, receiptId:current.receiptId};
  }
  store.updateApplicationBatchItem(batchId, item);
  if (state) store.updateApplicationBatchState(batchId, state);
  if (item.status === 'blocked') {
    const message = item.blocker || item.receiptMessage || 'An approved application needs owner attention.';
    if (/captcha|bot-check|security interstitial|interview/i.test(message)) {
      window.dispatchEvent(new CustomEvent('jobpilot:batch-notification', { detail: { message, at: item.updatedAt } }));
      if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
        new Notification('JobPilot application paused', { body: message.slice(0, 240) });
      }
    }
  }
}

export function recordRunnerBatchReceipt(receipt: Receipt) { useStore.getState().recordReceipt(receipt); }

export function persistRunnerBatchState(batchId: string, state: StoredApplicationBatch['state']) { useStore.getState().updateApplicationBatchState(batchId, state); }


// Preflight has a distinct bridge name so a runner can never accidentally
// consume a reservation on an older desk that ignores extra arguments.
export function checkRunnerBatchItem(batchId: string, jobId: string, digest: string, selectionId: string) {
  return verifyLiveBatchItem(batchId, jobId, digest, selectionId, false);
}
export function verifyRunnerBatchItem(batchId: string, jobId: string, digest: string, selectionId: string) {
  return verifyLiveBatchItem(batchId, jobId, digest, selectionId, true);
}
async function verifyLiveBatchItem(batchId: string, jobId: string, digest: string, selectionId: string, reserve: boolean): Promise<boolean> {
  try {
    const ownerId = firebaseAuth.currentUser?.uid ?? '';
    if (!ownerId || !selectionId || !useStore.persist.hasHydrated() || !isWorkspaceHydrated()) return false;
    const state = useStore.getState();
    const batch = state.applicationBatches[batchId];
    if (!batch) return false;
    const verified = await verifyStoredApplicationBatch(batch, ownerId);
    if (!verified.ok || verified.digest !== digest) return false;
    const item = verified.eligibleItems.find(entry => entry.jobId === jobId);
    const job = state.jobs.find(entry => entry.id === jobId);
    const draft = job ? state.applicationDrafts[job.applicationDraftId ?? `application:${job.id}`] : undefined;
    const cv = item ? state.cvs.find(entry => entry.id === item.cvAssetId) : undefined;
    const execution = batch.execution?.[jobId];
    if (!item || !job || !draft || !cv || !cv.active || draft.cvAssetId !== item.cvAssetId ||
        draft.jobId !== jobId || draft.state !== 'approved' || draft.sendAttempt?.url !== item.employerUrl ||
        execution?.jobId !== jobId || execution.receiptId !== selectionId ||
        !['running','prepared'].includes(execution.status) ||
        draft.sendAttempt?.id !== selectionId || draft.sendAttempt.status !== 'pending' ||
        applicationTargetUrl(job) !== item.employerUrl) return false;
    const snapshot = await currentBatchSnapshot(job, item.employerUrl, cv, draft);
    if (snapshot !== item.jobSnapshotSha256 || job.active === false || await eligibilityHold(job)) return false;
    if (draft.answers.some(a => (a.requiresApproval || a.sensitive) && !a.approved) ||
        draft.blockers.length || draft.checks.some(c => c.required && c.status !== 'pass')) return false;
    if (!sameApprovedAnswers(currentDraftAnswers(draft), item.answers)) return false;
    if (await sha256Hex(new TextEncoder().encode((draft.coverLetter ?? '').trim())) !== item.coverLetterSha256) return false;
    const standing = standingAnswersOf(state.settings);
    const eligibilityValue = (key: string) => item.eligibility.find(decision => decision.key === key)?.value ?? '';
    if (standing.locationEligibility !== 'pass' ||
        eligibilityValue('location') !== `Owner standing decision: eligible for remote scope. Posting location: ${job.location || 'not stated'}.` ||
        eligibilityValue('workAuthorization') !== `Owner-confirmed work authorisation: ${standing.workAuthorisation}.` ||
        eligibilityValue('sponsorship') !== (standing.sponsorshipRequired ? 'Owner confirms sponsorship is required.' : 'Owner confirms sponsorship is not required.')) return false;
    const availabilityFromDraft = (draft.formAnswers ?? []).some(answer => /availability|start date|when can you start/i.test(answer.question) && answer.answer.trim());
    if (!availabilityFromDraft && (standing.availability !== 'immediate' || eligibilityValue('availability') !== 'Owner standing decision: available to start immediately.')) return false;
    const salaryFromDraft = (draft.formAnswers ?? []).some(answer => /salary|compensation|pay expectation|desired pay/i.test(answer.question) && answer.answer.trim());
    if (!salaryFromDraft && (standing.salaryNotStated !== 'proceed' || !!job.salary || eligibilityValue('salary') !== 'Owner standing decision: proceed when the posting does not state a salary.')) return false;
    const downloaded = await downloadCv(cv);
    if (!downloaded.ok || !downloaded.blob) return false;
    const originalHash = await sha256Hex(new Uint8Array(await downloaded.blob.arrayBuffer()));
    if (originalHash !== item.cvSha256) return false;
    if (item.tailoredCvSha256) {
      const tailored = await verifyApprovedTailored(job, cv, draft.tailoredApproval);
      if (!tailored.ok || tailored.sha256 !== item.tailoredCvSha256) return false;
    }
    // Serialize the two automatic sending paths without granting either one
    // the other's permission. A lost response must leave the reservation intact.
    const key = await vacancyKey(item.employerUrl);
    const latest = useStore.getState();
    if (!isRunnerBatchLive(batchId,jobId,digest) || firebaseAuth.currentUser?.uid !== ownerId ||
        latest.applicationDrafts[draft.id] !== draft || latest.jobs.find(j => j.id === jobId) !== job ||
        latest.cvs.find(c => c.id === cv.id) !== cv || latest.settings !== state.settings) return false;
    if (latest.applicationBatches[batchId] !== batch || latest.applicationBatches[batchId].execution?.[jobId]?.receiptId !== selectionId) return false;
    if (!reserve) return true;
    // An explicit owner reconciliation can replace only the exact old batch
    // receipt. An automatic application reservation can never be replaced.
    const prefix = `batch-retry:${batchId}:${jobId}:`;
    const cleared = draft.evidence.filter(e => e.id.startsWith(prefix) && e.kind === 'decision' &&
      e.source === 'user-entered' && e.reference === item.employerUrl).map(e => e.id.slice(prefix.length));
    await agentQueue(firebaseDb,ownerId).reserveLegacy(key, selectionId, cleared, job);
    return true;
  } catch {
    return false;
  }
}

/** Cheap per-poll guard; cryptographic and document re-verification runs before the final click. */
export function isRunnerBatchLive(batchId: string, jobId: string, digest: string): boolean {
  const ownerId = firebaseAuth.currentUser?.uid ?? '';
  if (!ownerId || !useStore.persist.hasHydrated() || !isWorkspaceHydrated()) return false;
  const batch = useStore.getState().applicationBatches[batchId];
  return !!batch && ['approved', 'running', 'partial'].includes(batch.state) &&
    batch.manifest.ownerId === ownerId && batch.approval?.ownerId === ownerId &&
    batch.manifestSha256 === digest && batch.approval.manifestSha256 === digest &&
    batch.manifest.items.some(item => item.jobId === jobId && item.eligible);
}

/** Recover only a durable ready receipt with no final-submit lock (checked by the local Runner). */
export function recoverRunnerBatchBeforeSubmit(batchId: string, jobId: string, receiptId: string): boolean {
  const ownerId = firebaseAuth.currentUser?.uid ?? '';
  if (!ownerId || !useStore.persist.hasHydrated() || !isWorkspaceHydrated()) return false;
  return useStore.getState().recoverApplicationBatchBeforeSubmit(batchId, jobId, receiptId, ownerId);
}
