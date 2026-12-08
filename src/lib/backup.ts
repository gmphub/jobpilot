import { useStore } from '../store/useStore';

export const BACKUP_PAYLOAD_VERSION = 2;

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
    jobs: s.jobs,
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
  };
}
