/**
 * JobPilot CV binaries — Cloudflare Worker + R2.
 *
 * CV PDFs live in R2 under `cvs/{uid}/{filename}` and are private per user:
 * every request carries a Firebase ID token, which is verified here against
 * Google's public signing certificates (no service-account secret needed).
 * A user can only touch their own folder.
 */
const FIREBASE_PROJECT_ID = 'jobpilot-14bc5';
// The two authorized Google accounts share one cloud workspace, so CVs live in
// one shared prefix. Keep this in sync with firestore.rules and src/lib/access.ts.
const SHARED_UID = 'xjND75zaEMUIOCMZKmkhV3TrnJL2';
const ALLOWED_UIDS = new Set([SHARED_UID, 'xjFpVGP3mkQxSLCaDB129iWwUWv1']);
const FIREBASE_ISS = `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`;
const JWKS_URL =
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';

const MAX_UPLOAD_BYTES = 12 * 1024 * 1024;

const CORS_BASE = {
  'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-File-Name',
  'Access-Control-Expose-Headers': 'Content-Disposition',
  'Access-Control-Max-Age': '86400'
};

// Only the deployed app (and local dev servers) may read CV responses in a
// browser. Other origins get no Access-Control-Allow-Origin header at all,
// so their fetches fail even if they somehow held a valid token.
const ALLOWED_ORIGINS = new Set([
  'https://gmphub.github.io',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:4173',
  'http://127.0.0.1:4173'
]);

function corsHeaders(request) {
  const headers = { ...CORS_BASE };
  const origin = request.headers.get('Origin') ?? '';
  if (origin && ALLOWED_ORIGINS.has(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
  }
  return headers;
}

/** kid -> { key: CryptoKey, expiresAt: number } */
const certCache = new Map();
let certCacheExpiresAt = 0;

function json(body, status = 200, extraHeaders = {}, request) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders(request), 'Content-Type': 'application/json; charset=utf-8', ...extraHeaders }
  });
}

function base64UrlToBytes(input) {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function getPublicKey(kid) {
  const now = Date.now();
  if (now < certCacheExpiresAt) {
    const cached = certCache.get(kid);
    if (cached) return cached;
  }
  const response = await fetch(JWKS_URL);
  if (!response.ok) throw new Error('certs-unavailable');
  const jwks = await response.json();
  const keys = Array.isArray(jwks?.keys) ? jwks.keys : [];
  const maxAge = Number(response.headers.get('Cache-Control')?.match(/max-age=(\d+)/)?.[1] ?? 3600);
  certCacheExpiresAt = now + maxAge * 1000;
  certCache.clear();
  for (const jwk of keys) {
    if (!jwk?.kid || !jwk?.n || !jwk?.e) continue;
    const key = await crypto.subtle.importKey(
      'jwk',
      { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: 'RS256', ext: true, key_ops: ['verify'] },
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['verify']
    );
    certCache.set(jwk.kid, key);
  }
  const key = certCache.get(kid);
  if (!key) throw new Error('unknown-kid');
  return key;
}

/** Verify a Firebase ID token. Returns the uid, or throws. */
async function verifyIdToken(token) {
  const parts = token.split('.');
  if (parts.length !== 3) throw new Error('malformed-token');
  const [encodedHeader, encodedPayload, encodedSignature] = parts;

  const header = JSON.parse(new TextDecoder().decode(base64UrlToBytes(encodedHeader)));
  if (header.alg !== 'RS256') throw new Error('bad-alg');
  if (!header.kid) throw new Error('missing-kid');

  const key = await getPublicKey(header.kid);
  const signedBytes = new TextEncoder().encode(`${encodedHeader}.${encodedPayload}`);
  const valid = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    key,
    base64UrlToBytes(encodedSignature),
    signedBytes
  );
  if (!valid) throw new Error('bad-signature');

  const payload = JSON.parse(new TextDecoder().decode(base64UrlToBytes(encodedPayload)));
  const now = Math.floor(Date.now() / 1000);
  if (payload.aud !== FIREBASE_PROJECT_ID) throw new Error('bad-aud');
  if (payload.iss !== FIREBASE_ISS) throw new Error('bad-iss');
  if (!payload.sub) throw new Error('missing-sub');
  if (!payload.exp || payload.exp <= now) throw new Error('expired');
  if (payload.iat && payload.iat > now + 60) throw new Error('iat-in-future');
  return payload.sub;
}

async function uidFromRequest(request) {
  const header = request.headers.get('Authorization') ?? '';
  if (!header.startsWith('Bearer ')) throw new Error('missing-token');
  const uid = await verifyIdToken(header.slice('Bearer '.length).trim());
  // Map any allowed account onto the shared prefix.
  return ALLOWED_UIDS.has(uid) ? SHARED_UID : uid;
}

/** Keep the original name, but never allow it to escape the user's folder. */
function sanitizeFileName(raw) {
  let name = (raw ?? '').trim();
  if (!name) throw new Error('missing-filename');
  // The client sends the name percent-encoded so non-ASCII names survive the header.
  if (/%[0-9a-f]{2}/i.test(name)) {
    try {
      name = decodeURIComponent(name);
    } catch {
      // keep the raw value when it is not valid percent-encoding
    }
  }
  const cleaned = name.replace(/[\\/]+/g, '_').replace(/[\u0000-\u001f]/g, '').replace(/^\.+$/, 'file');
  if (!cleaned || cleaned === '.' || cleaned === '..') throw new Error('invalid-filename');
  return cleaned.slice(0, 180);
}

function encodeKeyPath(key) {
  return key
    .split('/')
    .map((part) => encodeURIComponent(part))
    .join('/');
}

async function handleUpload(request, env) {
  const uid = await uidFromRequest(request);
  const fileName = sanitizeFileName(request.headers.get('X-File-Name'));
  const length = Number(request.headers.get('Content-Length') ?? '0');
  if (length && length > MAX_UPLOAD_BYTES) return json({ error: 'file-too-large' }, 413, {}, request);

  const body = await request.arrayBuffer();
  if (body.byteLength === 0) return json({ error: 'empty-body' }, 400, {}, request);
  if (body.byteLength > MAX_UPLOAD_BYTES) return json({ error: 'file-too-large' }, 413, {}, request);

  const key = `cvs/${uid}/${fileName}`;
  await env.CVS.put(key, body, {
    httpMetadata: { contentType: request.headers.get('Content-Type') || 'application/pdf' },
    customMetadata: { uploadedAt: new Date().toISOString(), fileName }
  });

  return json({ url: `${new URL(request.url).origin}/cv/${encodeKeyPath(key)}`, key, fileName }, 200, {}, request);
}

async function handleDownload(request, env, key) {
  const uid = await uidFromRequest(request);
  if (!key.startsWith(`cvs/${uid}/`)) return json({ error: 'forbidden' }, 403, {}, request);
  const object = await env.CVS.get(key);
  if (!object) return json({ error: 'not-found' }, 404, {}, request);
  const fileName = key.slice(`cvs/${uid}/`.length);
  const headers = new Headers(corsHeaders(request));
  const contentType = object.httpMetadata?.contentType || 'application/pdf';
  headers.set('Content-Type', contentType);
  // RFC 6266: ASCII fallback plus the UTF-8 form so non-ASCII names stay intact.
  const asciiName = fileName.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '');
  headers.set('Content-Disposition', `attachment; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(fileName)}`);
  headers.set('Content-Length', String(object.size));
  if (object.httpMetadata?.cacheControl) headers.set('Cache-Control', object.httpMetadata.cacheControl);
  return new Response(object.body, { headers });
}

async function handleDelete(request, env, key) {
  const uid = await uidFromRequest(request);
  if (!key.startsWith(`cvs/${uid}/`)) return json({ error: 'forbidden' }, 403, {}, request);
  await env.CVS.delete(key);
  return json({ ok: true, key }, 200, {}, request);
}

async function handleList(request, env) {
  const uid = await uidFromRequest(request);
  const prefix = `cvs/${uid}/`;
  const listed = await env.CVS.list({ prefix, limit: 1000 });
  const objects = (listed.objects ?? []).map((object) => ({
    key: object.key,
    fileName: object.key.slice(prefix.length),
    size: object.size,
    uploadedAt: object.uploaded ? new Date(object.uploaded).toISOString() : undefined
  }));
  return json({ objects }, 200, {}, request);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(request) });

    try {
      if (request.method === 'POST' && path === '/cv/upload') return await handleUpload(request, env);
      if (request.method === 'GET' && path === '/cvs') return await handleList(request, env);
      if (path.startsWith('/cv/')) {
        const key = path
          .slice('/cv/'.length)
          .split('/')
          .map((part) => decodeURIComponent(part))
          .join('/');
        if (request.method === 'GET') return await handleDownload(request, env, key);
        if (request.method === 'DELETE') return await handleDelete(request, env, key);
      }
      return json({ error: 'not-found' }, 404, {}, request);
    } catch (error) {
      const code = error instanceof Error ? error.message : 'error';
      const status = ['missing-token', 'malformed-token', 'bad-alg', 'missing-kid', 'bad-signature', 'bad-aud', 'bad-iss', 'missing-sub', 'expired', 'iat-in-future', 'unknown-kid'].includes(code)
        ? 401
        : 400;
      return json({ error: code }, status, {}, request);
    }
  }
};
