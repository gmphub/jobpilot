#!/usr/bin/env node
/**
 * Mint a READ-ONLY Gmail refresh token for the LinkedIn alert importer.
 *
 *   GMAIL_CLIENT_ID=... GMAIL_CLIENT_SECRET=... node scripts/gmail-refresh-token.mjs
 *
 * Requires an OAuth client of type **Desktop app** (Desktop clients accept any
 * 127.0.0.1 port, which is what a Web client cannot do). Opens no browser: it
 * prints a URL, you sign in with the mailbox that receives the LinkedIn alerts,
 * and the refresh token is printed once to the terminal. Nothing is written to
 * disk. Scope requested: gmail.readonly only.
 */
import http from 'node:http';
import crypto from 'node:crypto';

const clientId = process.env.GMAIL_CLIENT_ID;
const clientSecret = process.env.GMAIL_CLIENT_SECRET;
if (!clientId || !clientSecret) {
  console.error('Set GMAIL_CLIENT_ID and GMAIL_CLIENT_SECRET (Desktop-app OAuth client) first.');
  process.exit(2);
}

const b64url = (buffer) => buffer.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const verifier = b64url(crypto.randomBytes(32));
const challenge = b64url(crypto.createHash('sha256').update(verifier).digest());
const state = b64url(crypto.randomBytes(16));

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  if (url.pathname !== '/') {
    res.writeHead(404).end();
    return;
  }
  const done = (status, message) => {
    res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' }).end(message);
    server.close();
  };
  if (url.searchParams.get('state') !== state) return done(400, 'State mismatch — start over.');
  const error = url.searchParams.get('error');
  if (error) {
    console.error(`Google returned: ${error}`);
    process.exitCode = 1;
    return done(400, `Authorization failed: ${error}. You can close this tab.`);
  }
  try {
    const response = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        code: url.searchParams.get('code') ?? '',
        code_verifier: verifier,
        grant_type: 'authorization_code',
        redirect_uri: `http://127.0.0.1:${server.address().port}`
      })
    });
    const data = await response.json();
    if (!response.ok || !data.refresh_token) {
      console.error(`Token exchange failed: ${data.error ?? response.status}${data.refresh_token === undefined && response.ok ? ' (no refresh token returned — revoke the app at myaccount.google.com/permissions and retry)' : ''}`);
      process.exitCode = 1;
      return done(500, 'Token exchange failed. See the terminal.');
    }
    console.log('\nGMAIL_REFRESH_TOKEN (shown once, store it as a secret):\n');
    console.log(data.refresh_token);
    console.log('\nNext: gh secret set GMAIL_REFRESH_TOKEN   (paste when prompted)\n');
    done(200, 'Done — you can close this tab and return to the terminal.');
  } catch (err) {
    console.error(`Token exchange error: ${err instanceof Error ? err.message : err}`);
    process.exitCode = 1;
    done(500, 'Token exchange error. See the terminal.');
  }
});

server.listen(0, '127.0.0.1', () => {
  const { port } = server.address();
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: `http://127.0.0.1:${port}`,
    response_type: 'code',
    scope: 'https://www.googleapis.com/auth/gmail.readonly',
    access_type: 'offline',
    prompt: 'consent',
    code_challenge: challenge,
    code_challenge_method: 'S256',
    state
  });
  console.log('Open this URL, sign in with the mailbox that receives the LinkedIn alerts, and approve read-only access:\n');
  console.log(`https://accounts.google.com/o/oauth2/v2/auth?${params}\n`);
  console.log(`Waiting for the redirect on http://127.0.0.1:${port} ...`);
});
