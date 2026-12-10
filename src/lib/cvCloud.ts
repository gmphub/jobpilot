/**
 * Cloud transport for CV binaries.
 *
 * The PDFs live in a private Cloudflare R2 bucket, reached through a Worker
 * that verifies the caller's Firebase ID token and scopes every object to
 * `cvs/{uid}/...`. The same library therefore shows up in any browser once
 * the user is signed in — no credit card, no egress fees.
 */
import { firebaseAuth } from './firebase';

export const CV_WORKER_URL = 'https://jobpilot-cvs.cyclicgmp.workers.dev';

/** Firebase ID token — the Worker trusts nothing else. */
export async function cvAuthHeaders(): Promise<Record<string, string>> {
  const user = firebaseAuth.currentUser;
  if (!user) throw new Error('Not signed in');
  const token = await user.getIdToken();
  return { Authorization: `Bearer ${token}` };
}

/** Fetch a CV binary, authenticating only for our own Worker (never for third-party hosts). */
export async function fetchCvBinary(url: string): Promise<Response> {
  if (!url.startsWith(CV_WORKER_URL)) return fetch(url);
  const headers = await cvAuthHeaders();
  return fetch(url, { headers });
}
