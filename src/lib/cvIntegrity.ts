export const CV_WORKER_URL = 'https://jobpilot-cvs.cyclicgmp.workers.dev';

export function isCvObjectUrl(value: string) {
  try {
    const url = new URL(value);
    return url.origin === CV_WORKER_URL && !url.username && !url.password &&
      /^\/cv\/.+/.test(url.pathname) && url.pathname !== '/cv/upload';
  } catch { return false; }
}

/** Compare binary data without converting PDFs to text. */
export function equalBytes(left: Uint8Array, right: Uint8Array): boolean {
  if (left.byteLength !== right.byteLength) return false;
  let difference = 0;
  for (let index = 0; index < left.byteLength; index += 1) {
    difference |= left[index] ^ right[index];
  }
  return difference === 0;
}

/** Stable lowercase SHA-256 digest for CV integrity metadata. */
export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await crypto.subtle.digest('SHA-256', copy.buffer as ArrayBuffer);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * A downloaded legacy object is only 'available' until it can be compared with
 * a local original or a SHA-256 captured during a verified upload.
 */
export function cloudVerificationStatus(hasLocalOriginal: boolean, hasTrustedUploadHash: boolean): 'cloud-verified' | 'cloud-available' {
  return hasLocalOriginal || hasTrustedUploadHash ? 'cloud-verified' : 'cloud-available';
}

/** Compare an original chosen on this device. Never upload or persist the original. */
export async function matchOriginalPdf(stored: Uint8Array, original: Blob) {
  if (!original.size || original.size !== stored.byteLength ||
      new TextDecoder().decode(stored.subarray(0,5)) !== '%PDF-' ||
      !equalBytes(stored, new Uint8Array(await original.arrayBuffer()))) {
    throw new Error('Choose the exact original PDF for this cloud copy. The files did not match.');
  }
}
