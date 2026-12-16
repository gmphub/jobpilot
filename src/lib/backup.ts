import { useStore } from '../store/useStore';

import { BACKUP_PAYLOAD_VERSION } from './workspaceData';
export { BACKUP_PAYLOAD_VERSION };

/** Strip job descriptions for storage in Firestore (1 MiB document limit). */
export function leanJobsForSync<T extends { id?: string; description?: string; score?: unknown }>(jobs: T[], excludedJobIds: string[] = []): T[] {
  const excluded = new Set(excludedJobIds);
  return jobs.map((job) => {
    if (!job.id || !excluded.has(job.id)) return { ...job, description: '' };
    // Scores are derived, not user-authored. Explicitly excluded jobs remain stored in full
    // apart from their re-computable score; notes, letters, history and drafts are preserved.
    const { score: _score, ...rest } = job;
    return { ...rest, description: '' } as T;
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
