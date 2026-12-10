import type { CVAsset } from '../types';
import { CV_WORKER_URL, cvAuthHeaders, fetchCvBinary } from './cvCloud';

/**
 * Cloud CV storage — Cloudflare R2 behind a Worker.
 *
 * The Worker verifies the caller's Firebase ID token and keeps every object
 * under `cvs/{uid}/{fileName}`, so a CV uploaded in one browser is downloadable
 * in another with its original bytes and original name.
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

export async function downloadCv(cv: CVAsset): Promise<{ ok: boolean; blob?: Blob }> {
  if (!cv.localDataUrl && !cv.storageUrl) return { ok: false };
  // If we have localDataUrl, return it directly
  if (cv.localDataUrl) return { ok: true, blob: dataUrlToBlob(cv.localDataUrl) };
  // Otherwise fetch from cloud storage
  if (cv.storageUrl) {
    try {
      const response = await fetchCvBinary(cv.storageUrl);
      if (!response.ok) return { ok: false };
      return { ok: true, blob: await response.blob() };
    } catch {
      return { ok: false };
    }
  }
  return { ok: false };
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
