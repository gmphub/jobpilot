import { canEnrichDestination } from '../lib/mailEligibility';
export { canEnrichDestination, manualApplicationOwns } from '../lib/mailEligibility';
import { applicationTargetUrl } from '../lib/selectedSubmission';
import { documentCv } from '../lib/documentCv';
import { isDraftSyncSummary, mergeApplicationBatches, mergeNewest, mergeProfile, restoreRecord } from '../lib/workspaceData';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { browserWorkspaceStorage, workspaceKey } from '../lib/localWorkspace';
import type { AppState, ApplicationDraft, CVAsset, Job, JobStatus, InterviewPrep, NotRelevantReason, Profile, RelevanceFeedback, ScanReport, Settings, TailoredBullet } from '../types';
import { dedupeJobs } from '../lib/sources';
import { isExcludedByFeedback, rescoreJobs, sanitizeRelevanceFeedback, scoreJob, titleSignalsForFeedback } from '../lib/scoring';
import { roleKey, earlier, firstSeen } from '../lib/vacancy';
import { DEFAULT_APPLICATION_ASSET_CONFIG, DEFAULT_APPLICATION_RULES } from '../lib/applicationAssistant';
import { reasonLabel } from '../lib/notRelevant';
import type { BatchApproval, BatchExecutionItem, StoredApplicationBatch } from '../lib/batchApproval';
import { isEmptyCoverLetter, withAutoDraftAt, withoutAutoDraftAt, letterTarget } from '../lib/autoDraft';

import { defaultProfile, withCurrentContent, withCurrentCv, withoutSyntheticCv, withoutRetiredSources, defaultSettings, migratePersistedState, sanitizeImportedState } from './workspaceMigration';
export { defaultCv, migratePersistedState, sanitizeImportedState } from './workspaceMigration';
import { withUserJobMutation, hydrateSyncedJob, mergeJobState, sameListing } from './jobState';
export { jobChangedAt, mergeJobState } from './jobState';

interface StoreActions {
  updateProfile: (patch: Partial<Profile>) => void;
  setProfile: (profile: Profile) => void;
  updateSettings: (patch: Partial<Settings>) => void;
  upsertJobs: (jobs: Job[]) => { added: number; updated: number };
  syncSourceActivity: (activity: Record<string, string[]>) => void;
  updateJob: (id: string, patch: Partial<Job>) => void;
  setJobStatus: (id: string, status: JobStatus) => void;
  markJobNotRelevant: (id: string, reason?: NotRelevantReason) => void;
  markJobApplied: (id: string, options?: { applicationUrl?: string; at?: string }) => void;
  removeJob: (id: string) => void;
  saveTailored: (id: string, summary: string, bullets: TailoredBullet[], cvId: string) => void;
  saveCoverLetter: (id: string, letter: string, timelineLabel?: string, autoDraft?: boolean, tone?: Job['coverLetterTone']) => void;
  upsertCv: (cv: CVAsset) => void;
  updateCv: (id: string, patch: Partial<CVAsset>) => void;
  removeCv: (id: string) => void;
  recordReceipt: (receipt: import('../lib/selectedSubmission').Receipt) => void;
  createApplicationDraft: (draft: ApplicationDraft) => void;
  updateApplicationDraft: (id: string, patch: Partial<ApplicationDraft>) => void;
  createApplicationBatch: (batch: StoredApplicationBatch) => void;
  approveApplicationBatch: (id: string, approval: BatchApproval) => boolean;
  updateApplicationBatchState: (id: string, state: StoredApplicationBatch['state']) => void;
  updateApplicationBatchItem: (id: string, item: BatchExecutionItem) => void;
  resolveApplicationBatchItem: (id: string, jobId: string, ownerId: string, outcome: 'confirmed' | 'not-submitted') => boolean;
  recoverApplicationBatchBeforeSubmit: (id: string, jobId: string, receiptId: string, ownerId: string) => boolean;
  getPrep: (jobId: string) => InterviewPrep;
  updatePrep: (jobId: string, patch: Partial<InterviewPrep>) => void;
  recordScan: (report: ScanReport) => void;
  importState: (state: unknown) => void;
  /**
   * Non-destructive union merge used by GitHub sync: keeps everything from
   * both sides, drops tombstoned jobs and feedback-excluded jobs, remote wins
   * on per-entity conflicts.
   */
  mergeRemoteState: (remote: Partial<AppState>) => void;
  resetAll: () => void;
}

export type Store = AppState & StoreActions;

// Older edits were associated with the selected CV only implicitly. Capture
// that selection before a user action or incoming snapshot can change it.
function bindLegacyTailoring(job: Job, state: AppState): Job {
  if (job.tailoredCvId || (!job.tailoredSummary && !job.tailoredBullets?.length)) return job;
  const draft = state.applicationDrafts?.[job.applicationDraftId ?? `application:${job.id}`];
  const source = job.selectedCvId || draft?.cvAssetId || documentCv(job, state.cvs ?? [])?.id;
  return source ? { ...job, tailoredCvId: source } : job;
}

const emptyPrep = (jobId: string): InterviewPrep => ({
  jobId,
  notes: '',
  stories: [],
  questionsToAsk: [],
  updatedAt: new Date().toISOString()
});

export const useStore = create<Store>()(
  persist(
    (set, get) => ({
      profile: defaultProfile,
      jobs: [],
      preps: {},
      settings: defaultSettings,
      lastScan: undefined,
      cvs: [],
      applicationDrafts: {},
      applicationBatches: {},
      irrelevantFeedback: [],
      applicationRules: DEFAULT_APPLICATION_RULES,
      applicationAssetConfig: DEFAULT_APPLICATION_ASSET_CONFIG,
      deletedJobIds: [],
      deletedCvIds: [],

      updateProfile: (patch) =>
        set((state) => {
          const updatedAt = new Date().toISOString();
          return { profile: { ...state.profile, ...patch, updatedAt,
            ...(patch.jobSearch ? { jobSearchUpdatedAt: updatedAt } : {}) } };
        }),

      setProfile: (profile) => set({ profile }),

      updateSettings: (patch) => set((state) => ({
        settings: { ...state.settings, ...patch, settingsUpdatedAt: new Date().toISOString() }
      })),

      upsertJobs: (incoming) => {
        const state = get();
        const scored = rescoreJobs(incoming, state.profile, { remoteOnly: state.profile.remoteOnly });
        const existing = new Map(state.jobs.map((job) => [job.id, job]));
        // Jobs the owner removed stay removed: a scan that still lists them must not re-add them.
        const removedIds = new Set(state.deletedJobIds ?? []);
        let added = 0;
        let updated = 0;
        // A feed cannot establish or overwrite an owner's verified application aliases.
        for (const { applicationAliases: _untrustedAliases, letterSavedFor: _untrustedLetterTarget, ...job } of scored) {
          if (removedIds.has(job.id)) continue;
          const key = roleKey(job);
          const previous = existing.get(job.id) ?? [...existing.values()].find((item) => roleKey(item) === key);
          if (previous) {
            if (previous.capturedDescriptionAt && !sameListing(previous, job)) continue;
            // Even a 'new' role may already be awaiting answers in the private queue.
            // Keep its workspace ID stable and track the board's ID for activity checks.
            existing.set(previous.id, {
              ...previous,
              ...job,
              id: previous.id,
              latestSourceId: job.id === previous.id ? job.latestSourceId : job.id,
              firstSeenAt: earlier(previous, job),
              ...(previous.capturedDescriptionAt && previous.description ? {
                capturedDescriptionAt:previous.capturedDescriptionAt,description:previous.description,
                remoteEvidence:previous.remoteEvidence,remoteScope:previous.remoteScope,score:previous.score
              }:{}),
              status: previous.status,
              notes: previous.notes,
              research: previous.research,
              tailoredCvId: previous.tailoredCvId,
              tailoredSummary: previous.tailoredSummary,
              tailoredBullets: previous.tailoredBullets,
              coverLetter: previous.coverLetter,
              coverLetterTone: previous.coverLetterTone,
              followUpAt: previous.followUpAt,
              selectedCvId: previous.selectedCvId,
              applicationDraftId: previous.applicationDraftId,
              applicationUrl: previous.applicationUrl,
              // Owner destinations outrank enrichment. An unchanged, still-new alert
              // can gain a verified destination after the metadata-only first scan.
              applyUrl: canEnrichDestination(previous, job, state) ? job.applyUrl : previous.applyUrl,
              timeline: previous.timeline,
              contacts: previous.contacts,
              userStateUpdatedAt: previous.userStateUpdatedAt,
              applicationUpdatedAt: previous.applicationUpdatedAt
            });
            updated += 1;
          } else {
            existing.set(job.id, { ...job, firstSeenAt: firstSeen(job) });
            added += 1;
          }
        }
        // Keep every real fetched candidate in the workspace. Do not apply a
        // second, lossy relevance filter during persistence: Dashboard and Feed
        // already share availableJobs() as their single display gate. Filtering
        // here permanently erased jobs before that selector could evaluate them,
        // which produced source counts > 0 while every in-app count stayed 0.
        const jobs = [...existing.values()];

        set({ jobs });
        return { added, updated };
      },

      syncSourceActivity: (activity) =>
        set((state) => {
          const sourceIds = new Map(
            Object.entries(activity).map(([source, ids]) => [source, new Set(ids)])
          );
          return {
            jobs: state.jobs.map((job) => {
              const activeIds = sourceIds.get(job.source);
              return activeIds ? { ...job, active: activeIds.has(job.latestSourceId ?? job.id) || activeIds.has(job.id) } : job;
            })
          };
        }),

      updateJob: (id, patch) =>
        set((state) => ({
          jobs: state.jobs.map((job) => job.id === id
            ? withUserJobMutation('selectedCvId' in patch ? bindLegacyTailoring(job, state) : job, new Date().toISOString(), patch)
            : job)
        })),

      setJobStatus: (id, status) =>
        status==='applied'?get().markJobApplied(id):set((state) => ({
          jobs: state.jobs.map((job) => {
            if (job.id !== id) return job;
            const label =
              status === 'saved'
                ? 'Saved to pipeline'
                : status === 'tailoring'
                  ? 'Started tailoring'
                  : status === 'interview'
                      ? 'Interview stage'
                      : status === 'offer'
                        ? 'Offer received'
                        : status === 'rejected'
                          ? 'Closed — rejected'
                          : 'Reopened';
            const at = new Date().toISOString();
            return withUserJobMutation(job, at, {
              status,
              timeline: [
                ...job.timeline,
                { id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, date: at, label }
              ]
            });
          })
        })),

      markJobNotRelevant: (id, reason) =>
        set((state) => {
          const job = state.jobs.find((item) => item.id === id);
          if (!job) return state;
          const at = new Date().toISOString();
          const choice: NotRelevantReason = reason ?? 'role';
          // Only role-fit reasons should generalise to similar titles; others are one-off judgments.
          const learnSignals = choice === 'role' || choice === 'other' ? titleSignalsForFeedback(job.title) : [];
          const reasonText = reasonLabel(choice);
          const feedback: RelevanceFeedback = {
            jobId: job.id,
            company: job.company,
            title: job.title,
            titleSignals: learnSignals,
            createdAt: at,
            reason: choice
          };
          const label = learnSignals.length
            ? `Marked not relevant (${reasonText.toLowerCase()}); future “${learnSignals.join(', ')}” titles will be hidden`
            : `Marked not relevant (${reasonText.toLowerCase()}); this posting will stay hidden`;
          return {
            irrelevantFeedback: [
              ...state.irrelevantFeedback.filter((item) => item.jobId !== id),
              feedback
            ],
            jobs: state.jobs.map((item) =>
              item.id === id
                ? withUserJobMutation(item, at, {
                    status: 'dismissed' as const,
                    timeline: [
                      ...item.timeline,
                      { id: `${Date.now()}-nr`, date: at, label }
                    ]
                  })
                : item
            )
          };
        }),

      markJobApplied: (id, options) =>
        set((state) => ({
          jobs: state.jobs.map((job) => {
            if (job.id !== id) return job;
            if (job.status === 'interview' || job.status === 'offer') return job;
            const at = options?.at ?? new Date().toISOString();
            const followUpAt = (job.status==='applied'?job.followUpAt:undefined) ?? new Date(new Date(at).getTime() + 14 * 24 * 60 * 60 * 1000).toISOString();
            const applicationUrl = options?.applicationUrl ?? job.applicationUrl ?? job.url;
            const alreadyApplied = job.status === 'applied';
            const applicationChanged = options?.applicationUrl !== undefined && options.applicationUrl !== job.applicationUrl;
            const followUpChanged = followUpAt !== job.followUpAt;
            const timeline = alreadyApplied && !applicationChanged && !followUpChanged
              ? job.timeline
              : [
                  ...job.timeline,
                  {
                    id: `${Date.now()}-applied`,
                    date: at,
                    label: applicationUrl ? `Application sent — ${applicationUrl}` : 'Application details updated'
                  }
                ];
            return withUserJobMutation(job, at, {
              status: 'applied' as JobStatus,
              applicationUrl,
              followUpAt,
              applicationUpdatedAt: at,
              timeline
            });
          })
        })),

      removeJob: (id) =>
        set((state) => ({
          jobs: state.jobs.filter((job) => job.id !== id),
          deletedJobIds: Array.from(new Set([...(state.deletedJobIds ?? []), id]))
        })),

      saveTailored: (id, summary, bullets, cvId) =>
        set((state) => ({
          jobs: state.jobs.map((job) =>
            job.id === id
              ? withUserJobMutation(job, new Date().toISOString(), {
                  selectedCvId: cvId,
                  tailoredCvId: cvId,
                  tailoredSummary: summary,
                  tailoredBullets: bullets,
                  status: job.status === 'new' || job.status === 'saved' ? 'tailoring' : job.status,
                  timeline: [
                    ...(job.timeline ?? []),
                    { id: `${Date.now()}-t`, date: new Date().toISOString(), label: 'CV tailored for this role' }
                  ]
                })
              : job
          )
        })),

      saveCoverLetter: (id, letter, timelineLabel = 'Cover letter drafted', autoDraft = false, tone) =>
        set((state) => {
          const at = new Date().toISOString();
          const job = state.jobs.find((item) => item.id === id);
          if (!job) return state;
          const draftId = job.applicationDraftId ?? `application:${job.id}`;
          const draft = state.applicationDrafts[draftId];
          if (autoDraft && (!isEmptyCoverLetter(job.coverLetter) || !isEmptyCoverLetter(draft?.coverLetter))) return state;
          const event = { id: `${Date.now()}-c`, date: at, label: timelineLabel };
          const timeline = [...(job.timeline ?? []), event];
          const updatedJob = autoDraft
            ? { ...withAutoDraftAt(job, at), coverLetter: letter, letterSavedFor: undefined, timeline }
            : withUserJobMutation(withoutAutoDraftAt(job), at, {
                coverLetter: letter, coverLetterTone: tone ?? job.coverLetterTone, letterSavedFor: letterTarget(job), timeline
              });
          const canUpdateDraft = !!draft && draft.jobId === job.id &&
            (!draft.sendAttempt || draft.sendAttempt.status === 'blocked') &&
            !['approved', 'submitted', 'confirmed', 'submission-uncertain'].includes(draft.state);
          return {
            jobs: state.jobs.map((item) => item.id === id ? updatedJob : item),
            applicationDrafts: canUpdateDraft
              ? { ...state.applicationDrafts, [draftId]: { ...draft, coverLetter: letter, updatedAt: at } }
              : state.applicationDrafts
          };
        }),

      upsertCv: (cv) => set((state) => ({ cvs: [...state.cvs.filter((item) => item.id !== cv.id), withCurrentCv(cv)] })),

      updateCv: (id, patch) => set((state) => ({ cvs: state.cvs.map((cv) => cv.id === id ? { ...cv, ...patch, updatedAt: new Date().toISOString() } : cv) })),

      removeCv: (id) => set((state) => state.cvs.length <= 1 ? state : {
        cvs: state.cvs.filter((cv) => cv.id !== id),
        deletedCvIds: Array.from(new Set([...(state.deletedCvIds ?? []), id]))
      }),

      recordReceipt: (receipt) => set((state) => {
        const { jobId, draftId, id, url, result, message, at, answerEvidence } = receipt;
        const draft = state.applicationDrafts[draftId];
        const job = state.jobs.find(j => j.id === jobId);
        if (!job || !draft || draft.jobId !== jobId || draft.sendAttempt?.id !== id ||
            draft.sendAttempt.status !== 'pending' || draft.sendAttempt.url !== url || applicationTargetUrl(job) !== url) return state;
        if (result === 'ready') {
          if (draft.sendAttempt.message === message) return state;
          // Progress only: keep the attempt pending, show the message, record nothing.
          return { applicationDrafts: { ...state.applicationDrafts, [draftId]: { ...draft, sendAttempt: { id, url, status: 'pending', message } } } };
        }
        const confirmed = result === 'confirmed';
        const label = confirmed ? 'Application confirmed by employer site' :
          result === 'uncertain' ? 'Submission uncertain — verify before retrying' : 'Stopped before submission';
        const updated: ApplicationDraft = {
          ...draft, sendAttempt: { id, url, status: result, message },
          state: confirmed ? 'confirmed' : result === 'uncertain' ? 'submission-uncertain' : draft.state,
          updatedAt: new Date().toISOString(),
          evidence: [
            ...draft.evidence,
            ...(answerEvidence ?? []).map((item, index) => ({
              id: `answer:${id}:${index}`, kind: 'field' as const, source: 'browser' as const,
              confidence: item.confidence, capturedAt: at,
              label: `${item.question} · ${item.source}`, value: item.answer, reference: url
            })),
            { id, kind: result === 'blocked' ? 'browser' : 'confirmation',
              source: 'browser', confidence: confirmed ? 'high' : 'low', capturedAt: at, label, value: message, reference: url }
          ]
        };
        const jobs = confirmed ? state.jobs.map(j => j.id !== jobId ? j : withUserJobMutation(j, updated.updatedAt, {
          status: ['interview', 'offer', 'rejected'].includes(j.status) ? j.status : 'applied',
          applicationUrl: url, applicationUpdatedAt: at,
          followUpAt: j.followUpAt ?? new Date(Date.parse(at) + 14 * 86400000).toISOString(),
          timeline: [...j.timeline, { id, date: at, label }]
        })) : state.jobs;
        return { applicationDrafts: { ...state.applicationDrafts, [draftId]: updated }, jobs };
      }),

      createApplicationDraft: (draft) => set((state) => ({
        applicationDrafts: { ...state.applicationDrafts, [draft.id]: draft },
        jobs: state.jobs.map((job) => job.id === draft.jobId
          ? withUserJobMutation(bindLegacyTailoring(job, state), new Date().toISOString(), { applicationDraftId: draft.id, selectedCvId: draft.cvAssetId })
          : job)
      })),

      updateApplicationDraft: (id, patch) => set((state) => ({
        applicationDrafts: { ...state.applicationDrafts, [id]: { ...state.applicationDrafts[id], ...patch, updatedAt: new Date().toISOString() } }
      })),

      createApplicationBatch: (batch) => set((state) => {
        const existing = state.applicationBatches[batch.id];
        if (existing?.approval && existing.manifestSha256 !== batch.manifestSha256) return state;
        return { applicationBatches: { ...state.applicationBatches, [batch.id]: existing?.approval ? existing : batch } };
      }),

      approveApplicationBatch: (id, approval) => {
        const batch = get().applicationBatches[id];
        if (!batch || batch.state !== 'draft' || approval.ownerId !== batch.manifest.ownerId || approval.manifestSha256 !== batch.manifestSha256) return false;
        set((state) => ({ applicationBatches: { ...state.applicationBatches, [id]: { ...batch, approval, state: 'approved', updatedAt: approval.approvedAt } } }));
        return true;
      },

      updateApplicationBatchState: (id, nextState) => set((state) => {
        const batch = state.applicationBatches[id];
        if (!batch || !batch.approval || batch.approval.manifestSha256 !== batch.manifestSha256) return state;
        return { applicationBatches: { ...state.applicationBatches, [id]: { ...batch, state: nextState, updatedAt: new Date().toISOString() } } };
      }),

      updateApplicationBatchItem: (id, item) => set((state) => {
        const batch = state.applicationBatches[id];
        if (!batch || !batch.approval || batch.approval.manifestSha256 !== batch.manifestSha256 || !batch.manifest.items.some((entry) => entry.jobId === item.jobId)) return state;
        return { applicationBatches: { ...state.applicationBatches, [id]: { ...batch, execution: { ...batch.execution, [item.jobId]: item }, updatedAt: item.updatedAt } } };
      }),
      recoverApplicationBatchBeforeSubmit: (id, jobId, receiptId, ownerId) => {
        let recovered = false;
        set((state) => {
          const batch = state.applicationBatches[id];
          const item = batch?.manifest.items.find((entry) => entry.jobId === jobId);
          const current = batch?.execution[jobId];
          const job = state.jobs.find((entry) => entry.id === jobId);
          const draft = job ? state.applicationDrafts[job.applicationDraftId ?? `application:${job.id}`] : undefined;
          if (!batch?.approval || batch.manifest.ownerId !== ownerId || batch.approval.ownerId !== ownerId ||
              batch.approval.manifestSha256 !== batch.manifestSha256 || !item?.eligible || !current ||
              !['running', 'prepared'].includes(current.status) || current.receiptId !== receiptId ||
              !job || !draft || draft.sendAttempt?.id !== receiptId || draft.sendAttempt.status !== 'pending' ||
              applicationTargetUrl(job) !== item.employerUrl) return state;
          const at = new Date().toISOString();
          const message = 'Runner recovered a ready receipt with no final-submit lock. The final employer action had not started; this approved item is queued again.';
          const evidenceId = `batch-pre-submit-recovery:${id}:${jobId}:${at}`;
          const updatedDraft: ApplicationDraft = {
            ...draft,
            sendAttempt: undefined,
            state: 'approved',
            updatedAt: at,
            evidence: [...draft.evidence, {
              id: evidenceId, kind: 'decision', source: 'browser', confidence: 'high',
              capturedAt: at, label: 'Runner recovered before final submission', value: message, reference: item.employerUrl
            }]
          };
          const execution = {
            ...batch.execution,
            [jobId]: { jobId, status: 'queued' as const, updatedAt: at, receiptMessage: message }
          };
          recovered = true;
          return {
            applicationDrafts: { ...state.applicationDrafts, [draft.id]: updatedDraft },
            applicationBatches: {
              ...state.applicationBatches,
              [id]: { ...batch, execution, state: 'approved', updatedAt: at }
            }
          };
        });
        return recovered;
      },
      resolveApplicationBatchItem: (id, jobId, ownerId, outcome) => {
        let resolved = false;
        set((state) => {
          const batch = state.applicationBatches[id];
          const manifestItem = batch?.manifest.items.find((entry) => entry.jobId === jobId);
          const current = batch?.execution[jobId];
          const job = state.jobs.find((entry) => entry.id === jobId);
          const draft = job ? state.applicationDrafts[job.applicationDraftId ?? `application:${job.id}`] : undefined;
          if (!batch?.approval || batch.manifest.ownerId !== ownerId || batch.approval.ownerId !== ownerId ||
              batch.approval.manifestSha256 !== batch.manifestSha256 || !manifestItem || !current ||
              current.status !== 'uncertain' || !manifestItem.eligible || !job || !draft ||
              applicationTargetUrl(job) !== manifestItem.employerUrl) return state;
          const at = new Date().toISOString();
          const message = outcome === 'confirmed'
            ? 'Owner manually verified the application in the employer account and confirmed submission.'
            : 'Owner manually checked the employer account and confirmed that this application was not submitted. Explicit retry authorized.';
          const evidenceId = `batch-reconcile:${id}:${jobId}:${at}`;
          if (outcome === 'confirmed') {
            if (!draft.sendAttempt || draft.sendAttempt.url !== manifestItem.employerUrl) return state;
            const receiptId = current.receiptId ?? draft.sendAttempt.id;
            const updatedDraft: ApplicationDraft = {
              ...draft,
              sendAttempt: { id: receiptId, url: manifestItem.employerUrl, status: 'confirmed', message },
              state: 'confirmed',
              updatedAt: at,
              evidence: [...draft.evidence, {
                id: evidenceId, kind: 'confirmation', source: 'user-entered', confidence: 'high',
                capturedAt: at, label: 'Owner manually verified employer submission', value: message, reference: manifestItem.employerUrl
              }]
            };
            const label = 'Application confirmed by owner after manual employer verification';
            const updatedJob = withUserJobMutation(job, at, {
              status: ['interview', 'offer', 'rejected'].includes(job.status) ? job.status : 'applied',
              applicationUrl: manifestItem.employerUrl,
              applicationUpdatedAt: at,
              followUpAt: job.followUpAt ?? new Date(Date.parse(at) + 14 * 86400000).toISOString(),
              timeline: [...job.timeline, { id: evidenceId, date: at, label }]
            });
            const execution = {
              ...batch.execution,
              [jobId]: { ...current, status: 'confirmed' as const, updatedAt: at, receiptMessage: message }
            };
            const allConfirmed = batch.manifest.items.filter(item => item.eligible)
              .every(item => execution[item.jobId]?.status === 'confirmed');
            resolved = true;
            return {
              jobs: state.jobs.map(entry => entry.id === jobId ? updatedJob : entry),
              applicationDrafts: { ...state.applicationDrafts, [draft.id]: updatedDraft },
              applicationBatches: {
                ...state.applicationBatches,
                [id]: { ...batch, execution, state: allConfirmed ? 'completed' : 'partial', updatedAt: at }
              }
            };
          }
          const updatedDraft: ApplicationDraft = {
            ...draft,
            sendAttempt: undefined,
            state: 'approved',
            updatedAt: at,
            evidence: [...draft.evidence, {
              id: current.receiptId ? `batch-retry:${id}:${jobId}:${current.receiptId}` : evidenceId,
              kind: 'decision', source: 'user-entered', confidence: 'high',
              capturedAt: at, label: 'Owner verified no employer submission and authorized retry', value: message, reference: manifestItem.employerUrl
            }]
          };
          const execution = {
            ...batch.execution,
            [jobId]: { jobId, status: 'queued' as const, updatedAt: at, receiptId: current.receiptId, retryAuthorizedBy: ownerId, retryAuthorizedAt: at, receiptMessage: message }
          };
          resolved = true;
          return {
            applicationDrafts: { ...state.applicationDrafts, [draft.id]: updatedDraft },
            applicationBatches: {
              ...state.applicationBatches,
              [id]: { ...batch, execution, state: 'approved', updatedAt: at }
            }
          };
        });
        return resolved;
      },

      getPrep: (jobId) => get().preps[jobId] ?? emptyPrep(jobId),

      updatePrep: (jobId, patch) =>
        set((state) => ({
          preps: {
            ...state.preps,
            [jobId]: { ...(state.preps[jobId] ?? emptyPrep(jobId)), ...patch, updatedAt: new Date().toISOString() }
          }
        })),

      recordScan: (report) => set({ lastScan: report }),

      importState: (input) => {
        const state = sanitizeImportedState(input);
        set((current) => {
          const deletedJobIds = Array.from(
            new Set([...(current.deletedJobIds ?? []), ...(state.deletedJobIds ?? [])])
          );
          const deletedCvIds = Array.from(
            new Set([...(current.deletedCvIds ?? []), ...(state.deletedCvIds ?? [])])
          );
          const deleted = new Set(deletedJobIds);
          const deletedCvs = new Set(deletedCvIds);
          const irrelevantFeedback = state.irrelevantFeedback ?? current.irrelevantFeedback;
          return {
            profile: state.profile
              ? restoreRecord(current.profile, withCurrentContent({
                  ...current.profile, ...state.profile,
                  jobSearchUpdatedAt: state.profile.jobSearch &&
                    JSON.stringify(state.profile.jobSearch) !== JSON.stringify(current.profile.jobSearch)
                    ? new Date().toISOString() : current.profile.jobSearchUpdatedAt
                }), 'updatedAt')
              : current.profile,
            jobs: (state.jobs ?? current.jobs).filter(
              (job) => job.source !== 'Starter example' && !job.id.startsWith('starter:') && !deleted.has(job.id)
            ).filter((job) => keepWorkspaceJob(job, irrelevantFeedback)),
            preps: state.preps ?? current.preps,
            settings: state.settings
              ? restoreRecord(current.settings, { ...current.settings, ...state.settings }, 'settingsUpdatedAt')
              : current.settings,
            lastScan: state.lastScan ?? current.lastScan,
            cvs: withoutSyntheticCv(state.cvs?.length ? state.cvs.map(withCurrentCv) : current.cvs).filter((cv) => !deletedCvs.has(cv.id)),
            applicationDrafts: state.applicationDrafts ?? current.applicationDrafts,
            applicationBatches: state.applicationBatches ?? current.applicationBatches,
            irrelevantFeedback,
            applicationRules: state.applicationRules?.length ? state.applicationRules : current.applicationRules,
            applicationAssetConfig: state.applicationAssetConfig ?? current.applicationAssetConfig,
            deletedJobIds,
            deletedCvIds
          };
        });
      },

      mergeRemoteState: (remote) => set(state => mergeWorkspaceState(state, remote)),

      resetAll: () => set({ profile: defaultProfile, jobs: [], preps: {}, settings: defaultSettings, lastScan: undefined, cvs: [], applicationDrafts: {}, applicationBatches: {}, irrelevantFeedback: [], applicationRules: DEFAULT_APPLICATION_RULES, applicationAssetConfig: DEFAULT_APPLICATION_ASSET_CONFIG, deletedJobIds: [], deletedCvIds: [] })
    }),
    {
      name: workspaceKey,
      storage: createJSONStorage(() => browserWorkspaceStorage(reconcileLocalTabs)),
      version: 8,
      migrate: (persisted) => {
        const migrated = migratePersistedState(persisted);
        return {
          ...migrated,
          profile: migrated.profile ? withCurrentContent(migrated.profile) : defaultProfile,
          cvs: withoutSyntheticCv(Array.isArray(migrated.cvs) ? migrated.cvs : []).map(withCurrentCv),
          irrelevantFeedback: migrated.irrelevantFeedback ?? [],
          deletedJobIds: migrated.deletedJobIds ?? [],
          deletedCvIds: migrated.deletedCvIds ?? [],
          applicationAssetConfig: migrated.applicationAssetConfig ?? DEFAULT_APPLICATION_ASSET_CONFIG
        };
      },
      merge: (persisted, current) => {
        const saved = (persisted ?? {}) as Partial<AppState>;
        const savedSettings = { ...(saved.settings ?? {}) } as Record<string, unknown>;
        delete savedSettings.dailyScanEnabled;
        delete savedSettings.dailyScanTime;
        const deletedJobIds = Array.from(
          new Set([...(current.deletedJobIds ?? []), ...(saved.deletedJobIds ?? [])])
        );
        const deletedCvIds = Array.from(
          new Set([...(current.deletedCvIds ?? []), ...(saved.deletedCvIds ?? [])])
        );
        const deleted = new Set(deletedJobIds);
        const deletedCvs = new Set(deletedCvIds);
        const profile = saved.profile ? withCurrentContent({ ...current.profile, ...saved.profile }) : current.profile;
        return {
          ...current,
          ...saved,
          deletedJobIds,
          deletedCvIds,
          profile,
          jobs: restoreFeedScores((saved.jobs ?? current.jobs).filter(
            (job) => job.source !== 'Starter example' && !job.id.startsWith('starter:') && !deleted.has(job.id)
          ).map(hydrateSyncedJob), profile),
          settings: {
            ...current.settings,
            ...savedSettings,
            enabledSources: withoutRetiredSources({
              ...current.settings.enabledSources,
              ...(saved.settings?.enabledSources ?? {})
            })
          },
          cvs: withoutSyntheticCv(saved.cvs?.length ? saved.cvs : current.cvs).map(withCurrentCv).filter((cv) => !deletedCvs.has(cv.id)),
          applicationDrafts: saved.applicationDrafts ?? current.applicationDrafts,
          applicationBatches: saved.applicationBatches ?? current.applicationBatches,
          irrelevantFeedback: saved.irrelevantFeedback ?? current.irrelevantFeedback,
          applicationRules: saved.applicationRules?.length ? saved.applicationRules : current.applicationRules,
          applicationAssetConfig: saved.applicationAssetConfig ?? current.applicationAssetConfig
        };
      },
      partialize: (state) => ({
        profile: state.profile,
        jobs: state.jobs,
        preps: state.preps,
        settings: state.settings,
        lastScan: state.lastScan,
        cvs: state.cvs,
        applicationDrafts: state.applicationDrafts,
        applicationBatches: state.applicationBatches,
        irrelevantFeedback: state.irrelevantFeedback,
        applicationRules: state.applicationRules,
        applicationAssetConfig: state.applicationAssetConfig,
        deletedJobIds: state.deletedJobIds,
        deletedCvIds: state.deletedCvIds
      })
    }
  )
);

// Firestore omits derived scores. On a fresh browser an absent score would
// otherwise act like zero, hiding every match until the next successful scan.
// Keep richer local scores and never change job status or owner decisions.
function restoreFeedScores(jobs: Job[], profile: Profile): Job[] {
  return jobs.map(job => job.status === 'new' && !job.applicationUrl && !Number.isFinite(job.score?.total)
    ? { ...job, score: scoreJob(job, profile, { remoteOnly: profile.remoteOnly }) }
    : job);
}

export function rescoreAll(): void {
  const state = useStore.getState();
  const jobs = rescoreJobs(state.jobs, state.profile, { remoteOnly: state.profile.remoteOnly });
  useStore.setState({ jobs });
}

export function scoreSingle(job: Job): Job {
  const { profile } = useStore.getState();
  return { ...job, score: scoreJob(job, profile, { remoteOnly: profile.remoteOnly }) };
}

export { defaultProfile, defaultSettings, dedupeJobs };

// Use the same job, draft, CV and deletion rules for competing browser tabs
// as for cloud snapshots, without ever projecting a full copy down for sync.
function reconcileLocalTabs(latest: string, incoming: string) {
  const prior = JSON.parse(latest);
  const next = JSON.parse(incoming);
  if (prior.version !== next.version) throw new Error('Incompatible workspace versions');
  return JSON.stringify({ ...next, state: mergeWorkspaceState(prior.state, next.state) });
}

// A board dismissal filters discovery. It must not remove the receipt or
// duplicate guard of a separate submission with the same company and title.
// Explicit deletions are checked by the caller before this predicate.
function keepWorkspaceJob(job: Job, feedback: RelevanceFeedback[]) {
  if (!isExcludedByFeedback(job, feedback)) return true;
  return ['applied','interview','offer','rejected'].includes(job.status) &&
    typeof job.applicationUrl === 'string' && !!job.applicationUrl.trim() &&
    !feedback.some(item => item?.jobId === job.id);
}

function mergeWorkspaceState(state: AppState, remote: Partial<AppState>): AppState {
  const filterStarters = (jobs: Job[]) =>
    jobs.filter((job) => job.source !== 'Starter example' && !job.id.startsWith('starter:'));

  // Union of deletion tombstones, filtered out everywhere below.
  const deletedJobIds = Array.from(
    new Set([...(state.deletedJobIds ?? []), ...(remote.deletedJobIds ?? [])])
  );
  const deletedCvIds = Array.from(
    new Set([...(state.deletedCvIds ?? []), ...(remote.deletedCvIds ?? [])])
  );
  const deleted = new Set(deletedJobIds);
  const deletedCvs = new Set(deletedCvIds);

  // Feedback: union, de-duplicated by jobId+createdAt (and by jobId alone for legacy entries).
  const feedbackMap = new Map<string, RelevanceFeedback>();
  for (const item of sanitizeRelevanceFeedback([...(state.irrelevantFeedback ?? []), ...(remote.irrelevantFeedback ?? [])])) {
    feedbackMap.set(`${item.jobId}|${item.createdAt ?? ''}`, item);
  }
  const irrelevantFeedback = [...feedbackMap.values()];

  // Jobs: source fields follow fetchedAt; user fields follow explicit mutation evidence.
  const jobMap = new Map(state.jobs.map((job) => [job.id, bindLegacyTailoring(job, state)]));
  for (const job of remote.jobs ?? []) {
    const local = jobMap.get(job.id);
    jobMap.set(job.id, hydrateSyncedJob(local ? mergeJobState(local, job) : job));
  }
  const jobs = filterStarters([...jobMap.values()]).filter(
    (job) => !deleted.has(job.id) && keepWorkspaceJob(job, irrelevantFeedback)
  );

  // Interview preps: per job, the newest copy wins per key; sparse fields never erase.
  const preps: Record<string, InterviewPrep> = { ...state.preps };
  for (const [jobId, prep] of Object.entries(remote.preps ?? {})) {
    const local = preps[jobId];
    preps[jobId] = local ? mergeNewest(local, prep, (entry) => entry.updatedAt ?? '') : prep;
  }

  // CVs: union by id, newest updatedAt wins per key (local-only bytes survive).
  const cvMap = new Map(state.cvs.map((cv) => [cv.id, cv]));
  for (const cv of remote.cvs ?? []) {
    const local = cvMap.get(cv.id);
    cvMap.set(cv.id, withCurrentCv(local ? mergeNewest(local, cv, (entry) => entry.updatedAt ?? '') : cv));
  }
  // Re-normalize local CVs too (e.g. portfolio links) while we are here.
  for (const [id, cv] of cvMap) cvMap.set(id, withCurrentCv(cv));

  // Application drafts: union by id, newest updatedAt wins. A size-capped sync
  // summary is not browser state: never materialise it over (or instead of) a draft.
  const draftMap = new Map(Object.entries(state.applicationDrafts));
  for (const [id, draft] of Object.entries(remote.applicationDrafts ?? {})) {
    if (isDraftSyncSummary(draft)) continue;
    const local = draftMap.get(id);
    const localIsSummary = local !== undefined && isDraftSyncSummary(local);
    draftMap.set(id, !local || localIsSummary ? draft : mergeNewest(local, draft, (entry) => entry.updatedAt ?? ''));
  }

  // Application rules: union by id, remote wins (rules are rarely device-specific).
  const ruleMap = new Map(state.applicationRules.map((rule) => [rule.id, rule]));
  for (const rule of remote.applicationRules ?? []) ruleMap.set(rule.id, rule);
  const applicationRules = [...ruleMap.values()].sort((a, b) => a.priority - b.priority);

  // Profile: newest updatedAt wins per key; a sparse newer copy keeps local fields.
  const remoteProfile = remote.profile;
  const profile = remoteProfile
    ? withCurrentContent(mergeProfile(state.profile, remoteProfile))
    : state.profile;

  // Settings: the newest explicit preference mutation wins. This prevents
  // a stale browser snapshot from reverting a freshly selected theme.
  const settings = remote.settings &&
    (remote.settings.settingsUpdatedAt ?? '') >= (state.settings.settingsUpdatedAt ?? '')
    ? {
        ...state.settings,
        ...remote.settings,
        enabledSources: withoutRetiredSources({ ...state.settings.enabledSources, ...(remote.settings.enabledSources ?? {}) })
      }
    : state.settings;

  // Last scan: newest report wins per key (a sparse report keeps the rest).
  const lastScan = mergeNewest(state.lastScan, remote.lastScan, (entry) => entry.finishedAt ?? '');

  return {
    jobs: restoreFeedScores(jobs, profile),
    preps,
    settings,
    lastScan,
    cvs: withoutSyntheticCv([...cvMap.values()]).filter((cv) => !deletedCvs.has(cv.id)),
    applicationDrafts: Object.fromEntries(draftMap),
    applicationBatches: mergeApplicationBatches(state.applicationBatches, remote.applicationBatches ?? {}),
    irrelevantFeedback,
    applicationRules,
    applicationAssetConfig: remote.applicationAssetConfig ?? state.applicationAssetConfig,
    profile,
    deletedJobIds,
    deletedCvIds
  };
}
