import { useStore } from '../store/useStore';

import { BACKUP_PAYLOAD_VERSION } from './workspaceData';
export { BACKUP_PAYLOAD_VERSION };

/** Closed jobs keep their identity and status but not their bulky content in the synced copy. */
const CLOSED_JOB_FIELDS = ['notes', 'research', 'tailoredSummary', 'tailoredBullets', 'coverLetter', 'coverLetterTone', 'timeline', 'contacts'] as const;

/** Strip job descriptions for storage in Firestore (1 MiB document limit). */
export function leanJobsForSync<T extends { id?: string; description?: string; score?: unknown; status?: string }>(jobs: T[], excludedJobIds: string[] = []): T[] {
  const excluded = new Set(excludedJobIds);
  return jobs.map((job) => {
    const closed = job.status === 'dismissed' || job.status === 'rejected';
    const pruned = { ...job, description: '' } as Record<string, unknown>;
    // Scores are derived, not user-authored, so they never need to travel.
    if (closed || (job.id && excluded.has(job.id))) delete pruned.score;
    if (closed) {
      // Dismissed and rejected jobs only need to keep filtering working on other devices
      // (id, status, title, company, timestamps). Their notes, letters, history and drafts
      // stay in the browser copy; syncing them just burns the 1 MiB Firestore budget.
      for (const field of CLOSED_JOB_FIELDS) delete pruned[field];
    }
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
    // sync payload blanks them. Local storage keeps full text; the remote keeps everything else.
    jobs: options.sync ? leanJobsForSync(s.jobs, s.irrelevantFeedback.map((item) => item.jobId)) : s.jobs,
    preps: s.preps,
    settings: s.settings,
    lastScan: s.lastScan,
    cvs: options.sync
      ? s.cvs.map(({ localDataUrl: _localDataUrl, ...cv }) => cv)
      : s.cvs,
    applicationDrafts: s.applicationDrafts,
    irrelevantFeedback: s.irrelevantFeedback,
    applicationRules: s.applicationRules,
    applicationAssetConfig: s.applicationAssetConfig,
    deletedJobIds: s.deletedJobIds,
    deletedCvIds: s.deletedCvIds,
  };
}
