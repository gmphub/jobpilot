import { useStore } from '../store/useStore';

/** Canonical workspace payload shared by Firebase and local JSON backup export. */
export function buildBackupPayload() {
  const s = useStore.getState();
  return {
    version: 2,
    exportedAt: new Date().toISOString(),
    profile: s.profile,
    jobs: s.jobs,
    preps: s.preps,
    settings: s.settings,
    lastScan: s.lastScan,
    cvs: s.cvs,
    applicationDrafts: s.applicationDrafts,
    irrelevantFeedback: s.irrelevantFeedback,
    applicationRules: s.applicationRules,
    applicationAssetConfig: s.applicationAssetConfig,
    deletedJobIds: s.deletedJobIds,
  };
}
