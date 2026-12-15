import type { CVAsset } from '../types';
import { readCvPdf } from './cvFolder';
import { CV_WORKER_URL, cvAuthHeaders, fetchCvBinary } from './cvCloud';

/**
 * Cloud CV storage — Cloudflare R2 behind a Worker.
 *
 * The Worker verifies the caller's Firebase ID token and keeps every object
 * under `cvs/{uid}/{fileName}`, so a CV uploaded in one browser is downloadable
 * in another with its original bytes and original name.
 *
 * `downloadCv` is the read side for every caller: it resolves whichever copy
 * exists, including a folder-synced CV, whose bytes are read from the user's own
 * disk instead of the cloud.
 */

export async function uploadCv(cv: CVAsset, localDataUrl: string, fileName: string): Promise<string> {
  const blob = dataUrlToBlob(localDataUrl);
  const headers = await cvAuthHeaders();
  const response = await fetch(`${CV_WORKER_URL}/cv/upload`, {
    method: 'POST',
    headers: {
      ...headers,
      'Content-Type': blob.type || 'application/pdf',
      'X-File-Name': encodeURIComponent(fileName)
    },
    body: blob
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new Error(`Cloud upload failed (${response.status})${detail ? `: ${detail.slice(0, 120)}` : ''}`);
  }
  const payload = (await response.json()) as { url?: string };
  if (!payload.url) throw new Error('Cloud upload returned no URL');
  return payload.url;
}

/**
 * Which copy of the original bytes a CV's library entry can reach, in the order
 * `downloadCv` tries them.
 *
 * A folder-synced CV holds neither an in-browser data URL nor a cloud URL — the
 * connected folder is its only source — so 'none' means the bytes genuinely are
 * not reachable from this device, and the caller must say so instead of guessing.
 */
export type CvBytesSource = 'local' | 'cloud' | 'folder' | 'none';

export function cvBytesSource(cv: CVAsset): CvBytesSource {
  if (cv.localDataUrl) return 'local';
  if (cv.storageUrl) return 'cloud';
  if (cv.source === 'folder' && cv.fileName) return 'folder';
  return 'none';
}

/**
 * The bytes plus where they came from. `reason` is only set when `ok` is false,
 * so a caller can tell the owner what to do instead of "not available".
 */
export interface CvDownload {
  ok: boolean;
  blob?: Blob;
  source?: CvBytesSource;
  reason?: 'cloud-unavailable' | 'folder-unavailable' | 'no-bytes';
}

export async function downloadCv(cv: CVAsset): Promise<CvDownload> {
  const source = cvBytesSource(cv);
  // If we have localDataUrl, return it directly
  if (source === 'local') return { ok: true, source, blob: dataUrlToBlob(cv.localDataUrl!) };
  // Otherwise fetch from cloud storage
  if (source === 'cloud') {
    try {
      const response = await fetchCvBinary(cv.storageUrl!);
      if (!response.ok) return { ok: false, source, reason: 'cloud-unavailable' };
      return { ok: true, source, blob: await response.blob() };
    } catch {
      return { ok: false, source, reason: 'cloud-unavailable' };
    }
  }
  // A folder CV lives on disk: read it straight from the connected folder, never
  // through cloud storage, which never received a copy.
  if (source === 'folder') {
    try {
      const file = await readCvPdf(cv.fileName!);
      return { ok: true, source, blob: file };
    } catch {
      // Not connected, permission declined, or the file left the folder.
      return { ok: false, source, reason: 'folder-unavailable' };
    }
  }
  return { ok: false, source, reason: 'no-bytes' };
}

export async function deleteCvStorage(cv: CVAsset): Promise<void> {
  if (!cv.storageUrl || !cv.storageUrl.startsWith(CV_WORKER_URL)) return;
  try {
    const headers = await cvAuthHeaders();
    await fetch(cv.storageUrl, { method: 'DELETE', headers });
  } catch {
    // ignore - may have already been deleted
  }
}

function dataUrlToBlob(dataUrl: string): Blob {
  const [header, data] = dataUrl.split(',');
  const mime = header?.match(/:(.*?);/)?.[1] ?? 'application/pdf';
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}
