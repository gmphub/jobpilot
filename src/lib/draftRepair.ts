import type { ApplicationDraft, CVAsset } from '../types';

/**
 * Decide whether an application draft was created before CV hydration and can
 * be safely repaired. A draft only qualifies when the user has not touched it
 * yet: no uploads attached, no user/browser evidence recorded, and the CV it
 * points at does not exist while a fresh selection would resolve to one.
 */
export function shouldRepointDraftCv(draft: ApplicationDraft, cvs: CVAsset[], freshCvAssetId?: string): boolean {
  if (cvs.length === 0) return false;
  if (cvs.some((cv) => cv.id === draft.cvAssetId)) return false;
  if (!freshCvAssetId || freshCvAssetId === draft.cvAssetId) return false;
  if (!cvs.some((cv) => cv.id === freshCvAssetId)) return false;
  if (draft.uploads.length > 0) return false;
  if (draft.evidence.some((item) => item.source === 'user-entered' || item.source === 'browser')) return false;
  return true;
}
