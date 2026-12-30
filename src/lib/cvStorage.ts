import type { CVAsset } from '../types';
import { readCvPdf } from './cvFolder';
import { CV_WORKER_URL, cvAuthHeaders, fetchCvBinary } from './cvCloud';
import { matchOriginalPdf, isCvObjectUrl, cloudVerificationStatus, equalBytes, sha256Hex } from './cvIntegrity';

/**
 * Cloud CV storage — private Cloudflare R2 behind the authenticated CV Worker.
 * A new upload is not successful until the exact bytes can be read back.
 */

export interface CvUploadReceipt {
  url: string;
  sha256: string;
  verifiedAt: string;
}

export type CvCloudVerification = {
  url: string;
  sha256?: string;
  verifiedAt: string;
  status: 'cloud-verified' | 'cloud-available';
};

export async function uploadCv(_cv: CVAsset, localDataUrl: string, fileName: string): Promise<CvUploadReceipt> {
  const blob = dataUrlToBlob(localDataUrl);
  if (!blob.size) throw new Error('The selected CV file is empty or could not be read.');

  const sourceBytes = new Uint8Array(await blob.arrayBuffer());
  const headers = await cvAuthHeaders();
  const response = await fetch(`${CV_WORKER_URL}/cv/upload`, {
    method: 'POST', redirect: 'error',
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

  const readBack = await fetchCvBinary(payload.url);
  if (!readBack.ok) throw new Error(`Cloud upload was accepted, but read-back failed (${readBack.status}).`);
  const storedBytes = new Uint8Array(await readBack.arrayBuffer());

  if (!equalBytes(sourceBytes, storedBytes)) {
    throw new Error('Cloud upload integrity check failed: downloaded PDF bytes differ from the original.');
  }

  return {
    url: payload.url,
    sha256: await sha256Hex(sourceBytes),
    verifiedAt: new Date().toISOString()
  };
}

/**
 * Verify a previously saved cloud copy, or upload a local-only CV.
 * Legacy objects with no local original and no previously trusted hash are
 * reported as reachable, not falsely marked byte-verified.
 */
export async function verifyCvStorage(cv: CVAsset, original?: Blob): Promise<CvCloudVerification> {
  if (!cv.storageUrl) {
    if (original) throw new Error('No cloud copy is available for comparison.');
    if (!cv.localDataUrl || !cv.fileName) throw new Error('No local PDF is available to upload.');
    const receipt = await uploadCv(cv, cv.localDataUrl, cv.fileName);
    return { ...receipt, status: 'cloud-verified' };
  }

  const response = await fetchCvBinary(cv.storageUrl);
  if (!response.ok) throw new Error(`Cloud copy could not be downloaded (${response.status}).`);

  const storedBytes = new Uint8Array(await response.arrayBuffer());
  if (!storedBytes.byteLength) throw new Error('Cloud copy is empty.');
  if (cv.size && storedBytes.byteLength !== cv.size) {
    throw new Error(`Cloud copy size mismatch: expected ${cv.size} bytes, received ${storedBytes.byteLength}.`);
  }

  const digest = await sha256Hex(storedBytes);
  if (cv.storageSha256 && digest !== cv.storageSha256) {
    throw new Error('Cloud copy SHA-256 does not match the saved CV record.');
  }

  if (original) await matchOriginalPdf(storedBytes, original);
  let comparedWithOriginal = Boolean(original);
  if (cv.localDataUrl) {
    const originalBytes = new Uint8Array(await dataUrlToBlob(cv.localDataUrl).arrayBuffer());
    if (!equalBytes(originalBytes, storedBytes)) {
      throw new Error('Cloud copy differs from the original PDF on this device.');
    }
    comparedWithOriginal = true;
  }

  const status = cloudVerificationStatus(comparedWithOriginal, Boolean(cv.storageSha256));
  return {
    url: cv.storageUrl,
    sha256: status === 'cloud-verified' ? digest : undefined,
    verifiedAt: new Date().toISOString(),
    status
  };
}

/**
 * Which copy of the original bytes a CV library entry can reach.
 */
export type CvBytesSource = 'local' | 'cloud' | 'folder' | 'none';

export function cvBytesSource(cv: CVAsset): CvBytesSource {
  if (cv.localDataUrl) return 'local';
  if (cv.storageUrl) return 'cloud';
  if (cv.source === 'folder' && cv.fileName) return 'folder';
  return 'none';
}

export interface CvDownload {
  ok: boolean;
  blob?: Blob;
  source?: CvBytesSource;
  reason?: 'cloud-unavailable' | 'folder-unavailable' | 'no-bytes';
}

export async function downloadCv(cv: CVAsset): Promise<CvDownload> {
  const source = cvBytesSource(cv);

  if (source === 'local') {
    return { ok: true, source, blob: dataUrlToBlob(cv.localDataUrl!) };
  }

  if (source === 'cloud') {
    try {
      const response = await fetchCvBinary(cv.storageUrl!);
      if (!response.ok) return { ok: false, source, reason: 'cloud-unavailable' };
      return { ok: true, source, blob: await response.blob() };
    } catch {
      return { ok: false, source, reason: 'cloud-unavailable' };
    }
  }

  if (source === 'folder') {
    try {
      const file = await readCvPdf(cv.fileName!);
      return { ok: true, source, blob: file };
    } catch {
      return { ok: false, source, reason: 'folder-unavailable' };
    }
  }

  return { ok: false, source, reason: 'no-bytes' };
}

export async function deleteCvStorage(cv: CVAsset): Promise<void> {
  if (!cv.storageUrl || !isCvObjectUrl(cv.storageUrl)) return;
  try {
    const headers = await cvAuthHeaders();
    await fetch(cv.storageUrl, { method: 'DELETE', headers, redirect: 'error' });
  } catch {
    // A missing object is harmless; deletion of the local library entry is separate.
  }
}

function dataUrlToBlob(dataUrl: string): Blob {
  const comma = dataUrl.indexOf(',');
  if (comma < 0) throw new Error('Invalid CV data URL.');
  const header = dataUrl.slice(0, comma);
  const data = dataUrl.slice(comma + 1);
  const mime = header.match(/:(.*?);/)?.[1] ?? 'application/pdf';
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}
