import { useStore } from '../store/useStore';

import { BACKUP_PAYLOAD_VERSION, isDraftSyncSummary, type DraftSyncSummary, type SyncedApplicationDraft } from './workspaceData';
import { explicitLocationBlock } from './scoring';
import type { ApplicationDraft, Job } from '../types';
export { BACKUP_PAYLOAD_VERSION };

/**
 * Statuses that mean the job is in the owner's application pipeline. Their notes,
 * letters, contacts and timeline are user data, so they travel whole in the synced
 * copy (minus the re-fetchable description and the derived score).
 */
const APPLICATION_LINKED_STATUSES = new Set(['saved', 'tailoring', 'applied', 'interview', 'offer', 'rejected']);

/**
 * What another device needs to filter and display a job that is not
 * application-linked (plain 'new', 'dismissed'). Everything else -
 * long text, tags, contacts, history - stays in the browser copy and can be
 * re-fetched from the source board.
 */
const FEED_JOB_FIELDS = [
  'id', 'title', 'company', 'source', 'sourceUrl', 'url', 'status', 'firstSeenAt', 'fetchedAt', 'expiresAt', 'userStateUpdatedAt',
  'opportunityChannel','applicationUrl','applicationAliases','applicationUpdatedAt','active', 'employmentType', 'remoteScope', 'location', 'manualImportAt', 'applyUrl',
  'externalId', 'applicationDraftId', 'selectedCvId'
] as const;

/**
 * A single application draft larger than this is synced as a summary. One draft
 * this big is far beyond normal answers; keeping the full blob in Firestore is
 * what pushed the workspace over the 1 MiB document limit. The full draft stays
 * in the browser that owns it, and merge code never replaces it with a summary.
 */
export const SYNC_DRAFT_BYTE_CAP = 32 * 1024;

const loggedDraftSummaries = new Set<string>();

function draftSummary(draft: ApplicationDraft): DraftSyncSummary {
  const summary: DraftSyncSummary = {
    syncedSummary: true,
    id: draft.id,
    updatedAt: draft.updatedAt,
    answerCount: (draft.answers?.length ?? 0) + (draft.formAnswers?.length ?? 0)
  };
  if (draft.cvAssetId) summary.cvAssetId = draft.cvAssetId;
  return summary;
}

/**
 * Keep drafts whole unless one alone exceeds {@link SYNC_DRAFT_BYTE_CAP}. A summary
 * keeps id + updatedAt, so the newest-wins merge still orders it, but it can never
 * overwrite a full draft (see mergeApplicationDrafts / mergeRemoteState).
 */
export function summarizeOversizedDrafts(
  drafts: Record<string, SyncedApplicationDraft>
): Record<string, SyncedApplicationDraft> {
  return Object.fromEntries(Object.entries(drafts).map(([id, draft]) => {
    if (isDraftSyncSummary(draft)) return [id, draft];
    const bytes = new TextEncoder().encode(JSON.stringify(draft)).byteLength;
    if (bytes <= SYNC_DRAFT_BYTE_CAP) return [id, draft];
    const key = `${id}|${draft.updatedAt}`;
    if (!loggedDraftSummaries.has(key)) {
      loggedDraftSummaries.add(key);
      console.warn(`[sync] draft ${id} is ${bytes} bytes (cap ${SYNC_DRAFT_BYTE_CAP}); syncing a summary. The full draft stays in this browser.`);
    }
    return [id, draftSummary(draft)];
  }));
}

// Store a negative signal only. Never infer permission to apply from missing
// text. Reuse decisions for unchanged Zustand records across sync comparisons.
const locationBlocks = new WeakMap<Job, Job['locationBlock']>();
function locationBlock(job: Job): Job['locationBlock'] {
  // These records already retain the full capture or a restrictive scope.
  if (job.capturedDescriptionAt || job.remoteScope === 'country' || job.remoteScope === 'onsite') return;
  if (locationBlocks.has(job)) return locationBlocks.get(job);
  const block = explicitLocationBlock(job);
  locationBlocks.set(job, block);
  return block;
}

/**
 * Strip job descriptions for storage in Firestore (1 MiB document limit).
 *
 * Non-application jobs (new / dismissed) are reduced to {@link FEED_JOB_FIELDS};
 * pipeline jobs keep their user content. Scores are derived, never user-authored, so
 * they never travel. `_excludedJobIds` is kept for callers from the earlier projection,
 * which only pruned scores for excluded sources: scores now never sync.
 */
export function leanJobsForSync<T extends { id?: string; description?: string; score?: unknown; status?: string }>(jobs: T[], _excludedJobIds: string[] = [], strictRemote = false): T[] {
  return jobs.map((job) => {
    if (!job.status || !APPLICATION_LINKED_STATUSES.has(job.status)) {
      const record = job as Record<string, unknown>;
      const compact: Record<string, unknown> = {};
      for (const field of FEED_JOB_FIELDS) {
        if (record[field] !== undefined) compact[field] = record[field];
      }
      // A letter or activity can predate pipeline entry. Keep both on cold reload.
      if (job.status === 'new') {
        // Keep only the fixed alert evidence across devices, never private mail or arbitrary tags.
        if (record.source === 'LinkedIn alert' && Array.isArray(record.tags) && record.tags.includes('LinkedIn Easy Apply'))
          compact.tags = ['LinkedIn job alert', 'LinkedIn Easy Apply'];
        const block = locationBlock(record as unknown as Job);
        if (block) compact.locationBlock = block;
        // A cold device needs the same hiring geography to apply strict filters.
        // Never sync long excerpts or cut a restriction off midway.
        if (strictRemote && typeof record.remoteEvidence === 'string' && record.remoteEvidence.length <= 320)
          compact.remoteEvidence = record.remoteEvidence;
        if (typeof record.coverLetter === 'string') compact.coverLetter = record.coverLetter;
        for (const key of ['coverLetterTone', 'letterSavedFor', 'autoDraftAt', 'tailoredCvId', 'tailoredSummary', 'tailoredBullets']) {
          if (record[key] !== undefined) compact[key] = record[key];
        }
        if (Array.isArray(record.timeline) && record.timeline.length) compact.timeline = record.timeline;
      }
      if(record.capturedDescriptionAt && job.status==='new')Object.assign(compact,{capturedDescriptionAt:record.capturedDescriptionAt,description:job.description,remoteEvidence:record.remoteEvidence});
      return compact as T;
    }
    const pruned = { ...job, description: (job as Record<string,unknown>).capturedDescriptionAt || ['EdTech.com','EdTechJobs.io'].includes(String((job as Record<string,unknown>).source)) ? job.description : '' } as Record<string, unknown>;
    delete pruned.score;
    return pruned as T;
  });
}

export interface BackupPayloadOptions {
  /** Exclude browser-only binary assets before sending the payload to Firebase. */
  sync?: boolean;
}

/** Canonical workspace payload shared by Firebase and local JSON backup export. */
export function buildBackupPayload(options: BackupPayloadOptions = {}) {
  const s = useStore.getState();
  return {
    version: BACKUP_PAYLOAD_VERSION,
    exportedAt: new Date().toISOString(),
    profile: s.profile,
    // Job descriptions are the bulk of the payload (~700 KB across ~120 jobs). They are
    // re-fetchable from the source board, and Firestore documents cap at ~1 MB, so the
    // sync payload omits them. Local backups keep full text and all browser-only fields.
    jobs: options.sync ? leanJobsForSync(s.jobs, s.irrelevantFeedback.map((item) => item.jobId), s.profile.jobSearch?.confirmedRemoteOnly) : s.jobs,
    preps: s.preps,
    settings: s.settings,
    lastScan: s.lastScan,
    cvs: options.sync
      ? s.cvs.map(({ localDataUrl: _localDataUrl, ...cv }) => cv)
      : s.cvs,
    applicationDrafts: options.sync ? summarizeOversizedDrafts(s.applicationDrafts) : s.applicationDrafts,
    // Batch manifests contain hashes and reviewed text, never CV binary bytes.
    applicationBatches: s.applicationBatches,
    irrelevantFeedback: s.irrelevantFeedback,
    applicationRules: s.applicationRules,
    applicationAssetConfig: s.applicationAssetConfig,
    deletedJobIds: s.deletedJobIds,
    deletedCvIds: s.deletedCvIds,
  };
}
