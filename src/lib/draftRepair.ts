import type { ApplicationDraft, CVAsset } from '../types';

/**
 * A draft created before Firebase/CV hydration can contain a synthetic or stale CV id
 * and a generated upload descriptor. That descriptor is metadata, not an uploaded file
 * and must not prevent repair. Only a sent/attempted draft or one with owner/browser
 * evidence is immutable.
 */
export function shouldRepointDraftCv(draft: ApplicationDraft, cvs: CVAsset[], freshCvAssetId?: string): boolean {
  if (draft.sendAttempt) return false;
  if (cvs.length === 0) return false;
  if (cvs.some((cv) => cv.id === draft.cvAssetId)) return false;
  if (!freshCvAssetId || freshCvAssetId === draft.cvAssetId) return false;
  if (!cvs.some((cv) => cv.id === freshCvAssetId && cv.active && Boolean(cv.fileName))) return false;
  if (draft.evidence.some((item) => item.source === 'user-entered' || item.source === 'browser')) return false;
  return true;
}
