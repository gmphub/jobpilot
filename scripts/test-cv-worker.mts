/**
 * Local proof for the CV Worker (worker/cv.mjs).
 *
 * Runs the real worker handler with:
 *  - a self-generated RSA key pair (real RS256 signing + real crypto.subtle verify),
 *  - a stubbed Google JWKS endpoint,
 *  - an in-memory R2 bucket.
 *
 * It proves token verification, per-user isolation, byte-exact round-trip,
 * original-filename preservation and delete/list behaviour without needing a
 * live Firebase session.
 */
import { strict as assert } from 'node:assert';
import { webcrypto } from 'node:crypto';

const JWKS_URL =
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
const PROJECT_ID = 'jobpilot-14bc5';
const ISSUER = `https://securetoken.google.com/${PROJECT_ID}`;
const KID = 'test-kid';

const { subtle } = webcrypto;

const base64url = (value: string): string => Buffer.from(value, 'utf8').toString('base64url');

const keyPair = await subtle.generateKey(
  {
    name: 'RSASSA-PKCS1-v1_5',
    modulusLength: 2048,
    publicExponent: new Uint8Array([1, 0, 1]),
    hash: 'SHA-256'
  },
  true,
  ['sign', 'verify']
);

const publicJwk = (await subtle.exportKey('jwk', keyPair.publicKey)) as JsonWebKey & { kty: string; n: string; e: string };

type Claims = {
  aud?: string;
  iss?: string;
  sub?: string;
  iat?: number;
  exp?: number;
  auth_time?: number;
};

async function signToken(claims: Claims, kid = KID): Promise<string> {
  const header = base64url(JSON.stringify({ alg: 'RS256', kid, typ: 'JWT' }));
  const payload = base64url(JSON.stringify(claims));
  const signature = await subtle.sign(
    'RSASSA-PKCS1-v1_5',
    keyPair.privateKey,
    new TextEncoder().encode(`${header}.${payload}`)
  );
  return `${header}.${payload}.${Buffer.from(signature).toString('base64url')}`;
}

const now = Math.floor(Date.now() / 1000);
const validClaims = (sub: string): Claims => ({
  aud: PROJECT_ID,
  iss: ISSUER,
  sub,
  iat: now - 10,
  exp: now + 3600,
  auth_time: now - 60
});

const tokenA = await signToken(validClaims('uid-a'));
const tokenB = await signToken(validClaims('uid-b'));
const expiredToken = await signToken({ ...validClaims('uid-a'), exp: now - 60 });
const wrongAudience = await signToken({ ...validClaims('uid-a'), aud: 'other-project' });
const wrongIssuer = await signToken({ ...validClaims('uid-a'), iss: 'https://evil.example' });
const unknownKidToken = await signToken(validClaims('uid-a'), 'unknown-kid');
const tamperedToken = `${tokenA.slice(0, -3)}aaa`;

// ---- in-memory R2 -----------------------------------------------------------
type Stored = {
  key: string;
  body: Uint8Array;
  size: number;
  httpMetadata?: { contentType?: string; cacheControl?: string };
  customMetadata?: Record<string, string>;
  uploaded: Date;
};

const store = new Map<string, Stored>();

const CVS = {
  async put(key: string, value: ArrayBuffer | Uint8Array, options?: { httpMetadata?: Stored['httpMetadata']; customMetadata?: Record<string, string> }) {
    const body = value instanceof Uint8Array ? value : new Uint8Array(value);
    store.set(key, {
      key,
      body,
      size: body.byteLength,
      httpMetadata: options?.httpMetadata,
      customMetadata: options?.customMetadata,
      uploaded: new Date()
    });
  },
  async get(key: string) {
    return store.get(key) ?? null;
  },
  async delete(key: string) {
    store.delete(key);
  },
  async list({ prefix = '', limit = 1000 }: { prefix?: string; limit?: number } = {}) {
    const objects = [...store.values()]
      .filter((object) => object.key.startsWith(prefix))
      .sort((a, b) => a.key.localeCompare(b.key))
      .slice(0, limit);
    return { objects, truncated: false };
  }
};

// ---- stub the certificate endpoint ------------------------------------------
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
  if (url === JWKS_URL) {
    return new Response(JSON.stringify({ keys: [{ ...publicJwk, kid: KID, alg: 'RS256', use: 'sig' }] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=3600' }
    });
  }
  return realFetch(input as RequestInfo, init);
}) as typeof globalThis.fetch;

const { default: worker } = await import('../worker/cv.mjs');

const BASE = 'https://jobpilot-cvs.cyclicgmp.workers.dev';
const env = { CVS };

const call = (
  path: string,
  init: RequestInit & { token?: string } = {}
): Promise<Response> => {
  const headers = new Headers(init.headers);
  if (init.token) headers.set('Authorization', `Bearer ${init.token}`);
  const { token: _token, ...rest } = init;
  return worker.fetch(new Request(`${BASE}${path}`, { ...rest, headers }), env);
};

const PDF_BYTES = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x37, 0x00, 0x01, 0x02, 0x03]);

// 1. preflight
{
  const response = await call('/cv/upload', {
    method: 'OPTIONS',
    headers: { Origin: 'https://gmphub.github.io' }
  });
  assert.equal(response.status, 204, 'preflight must answer 204');
  assert.equal(response.headers.get('Access-Control-Allow-Origin'), 'https://gmphub.github.io', 'allowed origin must be echoed back');
  assert.match(response.headers.get('Access-Control-Allow-Methods') ?? '', /POST/);
  assert.match(response.headers.get('Access-Control-Allow-Headers') ?? '', /Authorization/);
  assert.match(response.headers.get('Access-Control-Expose-Headers') ?? '', /Content-Disposition/);

  const stranger = await call('/cv/upload', {
    method: 'OPTIONS',
    headers: { Origin: 'https://evil.example' }
  });
  assert.equal(stranger.status, 204, 'preflight must still answer 204 for other origins');
  assert.equal(stranger.headers.get('Access-Control-Allow-Origin'), null, 'unknown origins must get no ACAO header');
}

// 2. auth gate
{
  const upload = await call('/cv/upload', { method: 'POST', body: PDF_BYTES });
  assert.equal(upload.status, 401, 'upload without token must be rejected');
  assert.equal((await upload.json()).error, 'missing-token');

  const list = await call('/cvs');
  assert.equal(list.status, 401, 'list without token must be rejected');

  for (const [label, token] of [
    ['expired', expiredToken],
    ['wrong-aud', wrongAudience],
    ['wrong-iss', wrongIssuer],
    ['unknown-kid', unknownKidToken],
    ['tampered', tamperedToken]
  ] as const) {
    const response = await call('/cvs', { token });
    assert.equal(response.status, 401, `token must be rejected: ${label}`);
  }
}

// 3. upload keeps the original filename and bytes
const originalName = 'Gian Mario Pintus LearningExperience_EN.pdf';
{
  const response = await call('/cv/upload', {
    method: 'POST',
    token: tokenA,
    headers: {
      'Content-Type': 'application/pdf',
      'X-File-Name': encodeURIComponent(originalName)
    },
    body: PDF_BYTES
  });
  assert.equal(response.status, 200, 'upload must succeed for a valid token');
  const payload = (await response.json()) as { url: string; key: string; fileName: string };
  assert.equal(payload.fileName, originalName, 'the original filename must survive');
  assert.equal(payload.key, `cvs/uid-a/${originalName}`, 'objects live under the user folder');
  assert.ok(payload.url.startsWith(`${BASE}/cv/cvs/uid-a/`), 'download url must point at the worker');
  assert.ok(store.has(payload.key), 'the object must be in the bucket');
}

// 4. download returns the exact bytes
{
  const response = await call(`/cv/cvs/uid-a/${encodeURIComponent(originalName)}`, { token: tokenA });
  assert.equal(response.status, 200, 'the owner must download their CV');
  const bytes = new Uint8Array(await response.arrayBuffer());
  assert.deepEqual([...bytes], [...PDF_BYTES], 'downloaded bytes must be identical');
  assert.equal(response.headers.get('Content-Type'), 'application/pdf');
  const disposition = response.headers.get('Content-Disposition') ?? '';
  assert.match(disposition, /attachment/, 'download must be an attachment');
  assert.match(disposition, /filename\*=UTF-8''/, 'the UTF-8 filename form must be present');
  assert.ok(disposition.includes(originalName.split(' ').join(' ')), 'filename must be the original');
}

// 5. users are isolated
{
  const response = await call(`/cv/cvs/uid-a/${encodeURIComponent(originalName)}`, { token: tokenB });
  assert.equal(response.status, 403, 'another user must not download the CV');

  const list = await call('/cvs', { token: tokenB });
  assert.equal(list.status, 200);
  const payload = (await list.json()) as { objects: Array<{ key: string }> };
  assert.equal(payload.objects.length, 0, 'another user must not list the CV');
}

// 6. a user only sees their own objects
{
  const list = await call('/cvs', { token: tokenA });
  const payload = (await list.json()) as { objects: Array<{ key: string; fileName: string }> };
  assert.equal(payload.objects.length, 1);
  assert.equal(payload.objects[0].fileName, originalName);
}

// 7. path traversal cannot escape the user folder
{
  const response = await call('/cv/upload', {
    method: 'POST',
    token: tokenA,
    headers: { 'Content-Type': 'application/pdf', 'X-File-Name': encodeURIComponent('../../etc/passwd') },
    body: PDF_BYTES
  });
  assert.equal(response.status, 200);
  const payload = (await response.json()) as { key: string };
  assert.ok(payload.key.startsWith('cvs/uid-a/'), 'the key must stay inside the user folder');
  assert.ok(!payload.key.includes('/../'), 'the key must not contain a traversal segment');
}

// 8. delete removes the object
{
  const key = `cvs/uid-a/${originalName}`;
  const response = await call(`/cv/${encodeURIComponent('cvs')}/${encodeURIComponent('uid-a')}/${encodeURIComponent(originalName)}`, {
    method: 'DELETE',
    token: tokenA
  });
  assert.equal(response.status, 200, 'the owner must delete their CV');
  assert.equal(store.has(key), false, 'the object must be gone from the bucket');

  const after = await call(`/cv/cvs/uid-a/${encodeURIComponent(originalName)}`, { token: tokenA });
  assert.equal(after.status, 404, 'a deleted CV must be gone');
}

// 9. unknown routes
{
  const response = await call('/nope', { token: tokenA });
  assert.equal(response.status, 404);
}

globalThis.fetch = realFetch;
console.log('CV worker checks passed: auth, per-user isolation, byte-exact round-trip, filename, list/delete.');
