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
import { execFile } from 'node:child_process';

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
  const queryKeys = [...url.searchParams.keys()];
  const hasCode = url.searchParams.has('code');
  const hasState = url.searchParams.has('state');
  const hasError = url.searchParams.has('error');
  const receivedState = url.searchParams.get('state') || '';

  // Ignore browser favicon probes and show a useful message if localhost is
  // opened manually. Do not consume or close the one-time OAuth listener.
  if (url.pathname !== '/' || (!hasCode && !hasState && !hasError)) {
    console.log('OAuth callback probe:', JSON.stringify({ path: url.pathname, queryKeys, hasCode, hasState, hasError }));
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' }).end(
      'JobPilot OAuth callback is waiting. Do not open this localhost address manually. Return to the Google authorization page and approve access.'
    );
    return;
  }

  const done = (status, message) => {
    res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' }).end(message);
    server.close();
  };

  const stateMatches = receivedState.length === state.length &&
    crypto.timingSafeEqual(Buffer.from(receivedState), Buffer.from(state));
  console.log('OAuth callback received:', JSON.stringify({ path: url.pathname, queryKeys, hasCode, hasState, hasError, stateMatches }));

  if (!hasState) {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' }).end(
      'Google returned to localhost without the OAuth state parameter. The listener is still running. Return to the Google authorization page; do not open localhost manually.'
    );
    return;
  }
  if (!stateMatches) {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' }).end(
      'OAuth state did not match this running session. The listener is still running. Use the Google authorization URL printed by this same Terminal session.'
    );
    return;
  }

  const error = url.searchParams.get('error');
  if (error) {
    console.error('Google authorization failed:', error);
    process.exitCode = 1;
    return done(400, 'Authorization failed: ' + error + '. You can close this tab and return to Terminal.');
  }

  const code = url.searchParams.get('code');
  if (!code) {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' }).end(
      'Google callback contained no authorization code. The listener is still running.'
    );
    return;
  }

  try {
    const response = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        code,
        code_verifier: verifier,
        grant_type: 'authorization_code',
        redirect_uri: 'http://127.0.0.1:' + server.address().port
      })
    });
    const data = await response.json();
    if (!response.ok || !data.refresh_token) {
      console.error('Token exchange failed:', data.error ?? response.status);
      if (data.refresh_token === undefined && response.ok) console.error('No refresh token returned; revoke the app at myaccount.google.com/permissions and retry.');
      process.exitCode = 1;
      return done(500, 'Token exchange failed. See the Terminal for the error. Do not share credentials.');
    }
    console.log('\nGMAIL_REFRESH_TOKEN (shown once, store it as a secret):\n');
    console.log(data.refresh_token);
    console.log('\nNext: gh secret set GMAIL_REFRESH_TOKEN   (paste when prompted)\n');
    done(200, 'Authorization successful. You can close this tab and return to Terminal.');
  } catch (err) {
    console.error('Token exchange error:', err instanceof Error ? err.message : err);
    process.exitCode = 1;
    done(500, 'Token exchange error. See the Terminal. Do not share credentials.');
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
  const authorizationUrl = `https://accounts.google.com/o/oauth2/v2/auth?${params}`;
  console.log(authorizationUrl + '\n');
  console.log(`Waiting for Google's redirect on http://127.0.0.1:${port} ...`);
  // Open the Google authorization page automatically on macOS so the user
  // never has to copy/open the localhost callback URL manually.
  execFile('open', [authorizationUrl], (error) => {
    if (error) console.log('Automatic browser launch unavailable; copy the Google authorization URL above into your browser.');
  });
});
