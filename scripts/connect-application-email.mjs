#!/usr/bin/env node
/**
 * One-time local setup for a dedicated Google Desktop app with Gmail API enabled.
 * Keep both files outside the checkout. Never reuse the LinkedIn reader's grant.
 *
 *   node scripts/connect-application-email.mjs \
 *     --client "$HOME/Downloads/desktop-client.json" --email user@example.com \
 *     --out "$HOME/.config/jobpilot/application-email.json"
 *
 * Opens the system browser. Approve only sending and verifying your email address.
 * On success a NEW private (0600) JSON file contains exactly
 * {version: 1, email, clientId, clientSecret, refreshToken}. No messages are sent.
 * https://developers.google.com/identity/protocols/oauth2/native-app
 * https://developers.google.com/identity/openid-connect/openid-connect
 * https://developers.google.com/workspace/gmail/api/auth/scopes
 */
import { execFile } from 'node:child_process'
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { link, lstat, mkdir, open, readFile, realpath, unlink } from 'node:fs/promises'
import { createServer } from 'node:http'
import { basename, dirname, isAbsolute, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

const usage = 'Usage: node scripts/connect-application-email.mjs --client /absolute/desktop.json --email user@example.com --out /private/new-file.json'
const send = 'https://www.googleapis.com/auth/gmail.send'
const identity = 'https://www.googleapis.com/auth/userinfo.email'
const host = '127.0.0.1'
const random = () => randomBytes(32).toString('base64url')
class SetupError extends Error {}

function options(args) {
  const string = { type: 'string' }
  let values
  try {
    values = parseArgs({ args, options: { client: string, email: string, out: string } }).values
  } catch {
    throw new SetupError(usage)
  }
  const { client, email, out } = values
  if (args.length !== 6 || !client || !out || !isAbsolute(client) || !isAbsolute(out) ||
      !/^[^\s@,<>]+@[^\s@,<>]+\.[^\s@,<>]+$/.test(email || '')) throw new SetupError(usage)
  return { client, email: email.toLowerCase(), out }
}

async function desktopClient(path) {
  try {
    const info = await lstat(path)
    if (info.isFile() && info.size <= 32_768) {
      const { installed, web } = JSON.parse(await readFile(path, 'utf8'))
      if (installed && !web && typeof installed.client_id === 'string' &&
          /^[\w.-]+\.apps\.googleusercontent\.com$/.test(installed.client_id) &&
          typeof installed.client_secret === 'string' && /^\S+$/.test(installed.client_secret)) {
        return { clientId: installed.client_id, clientSecret: installed.client_secret }
      }
    }
  } catch { /* Do not echo malformed JSON or the name of a downloaded client. */ }
  throw new SetupError('Choose a downloaded Google Desktop app client JSON file.')
}

async function outputPath(out) {
  const folder = dirname(out)
  await mkdir(folder, { recursive: true, mode: 0o700 })
  const dir = await realpath(folder)
  const stat = await lstat(folder)
  const target = join(dir, basename(out))
  if (!stat.isDirectory() || stat.uid !== process.getuid() || (stat.mode & 0o077) ||
      target.startsWith(fileURLToPath(new URL('../', import.meta.url)))) {
    throw new SetupError('Choose a private folder you own outside JobPilot. A new folder will be created with mode 0700.')
  }
  try {
    await lstat(target)
  } catch (error) {
    if (error.code === 'ENOENT') return target
    throw error
  }
  throw new SetupError('The output file already exists. Choose a new name.')
}

async function saveNew(target, data) {
  // Publish a complete file exclusively, even if a second setup raced with this one.
  const temp = join(dirname(target), `.jobpilot-${random()}.tmp`)
  const file = await open(temp, 'wx', 0o600)
  try {
    try {
      await file.chmod(0o600)
      await file.writeFile(JSON.stringify(data) + '\n')
      await file.sync()
    } finally {
      await file.close()
    }
    await link(temp, target)
  } finally {
    await unlink(temp)
  }
}

function exactScopes(value) {
  if (typeof value !== 'string') return false
  const scopes = new Set(value.trim().split(/\s+/).map(s => s === identity ? 'email' : s))
  return scopes.size === 3 && ['openid', 'email', send].every(s => scopes.has(s))
}

function launchBrowser(url) {
  // Only a local starting page goes to the OS, never OAuth data or credentials.
  console.log(`Open ${url} in your browser if it does not open automatically. Complete Google sign-in within five minutes.`)
  execFile(process.platform === 'darwin' ? 'open' : 'xdg-open', [url], { timeout: 10_000 }, () => {})
}

async function getCode(clientId, verifier, launch, timeoutMs) {
  const state = random()
  const server = createServer()
  let timer
  try {
    return await new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(new SetupError('Google sign-in timed out. Run setup again.')), timeoutMs)
      server.on('error', () => reject(new SetupError('Could not open the local sign-in listener.')))
      server.listen(0, host, () => {
        const authority = `${host}:${server.address().port}`
        const redirect = `http://${authority}`
        const query = new URLSearchParams({
          client_id: clientId, redirect_uri: redirect, response_type: 'code',
          scope: `openid email ${send}`, access_type: 'offline', prompt: 'select_account consent',
          state, code_challenge_method: 'S256',
          code_challenge: createHash('sha256').update(verifier).digest('base64url'),
        })
        let consumed = false
        server.on('request', (req, res) => {
          res.setHeader('Cache-Control', 'no-store')
          res.setHeader('Referrer-Policy', 'no-referrer')
          res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'")
          res.setHeader('Content-Type', 'text/plain; charset=utf-8')
          res.setHeader('Connection', 'close')
          const invalid = () => res.writeHead(400).end('Invalid callback. Return to Google sign-in.')
          if (consumed || req.method !== 'GET' || req.headers.host !== authority) return invalid()
          if (req.url === '/start') {
            return res.writeHead(302, { Location: `https://accounts.google.com/o/oauth2/v2/auth?${query}` }).end()
          }
          if (!req.url.startsWith('/?')) return invalid()
          const params = new URLSearchParams(req.url.slice(2))
          const received = Buffer.from(params.get('state') || '')
          if (params.getAll('state').length !== 1 || received.length !== state.length ||
              !timingSafeEqual(received, Buffer.from(state))) return invalid()
          const code = params.get('code')
          if (!params.has('error') && (!code || params.getAll('code').length !== 1)) return invalid()
          consumed = true
          res.end('Return to the JobPilot terminal to check the result. You can close this tab.')
          if (params.has('error')) return reject(new SetupError('Google did not authorize access. No credentials were saved.'))
          if (params.has('scope') && (params.getAll('scope').length !== 1 || !exactScopes(params.get('scope')))) {
            return reject(new SetupError('Unexpected permissions. Use a dedicated Gmail send-only desktop client.'))
          }
          resolve({ code, redirect })
        })
        Promise.resolve().then(() => launch(`${redirect}/start`))
          .catch(() => reject(new SetupError('Could not open the sign-in page.')))
      })
    })
  } finally {
    clearTimeout(timer)
    server.close()
    server.closeAllConnections()
  }
}

async function google(fetchImpl, url, init, failure) {
  try {
    const response = await fetchImpl(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(20_000) })
    if (response.ok) return await response.json()
  } catch { /* Never display a provider response, callback URL or fetch exception. */ }
  throw new SetupError(failure)
}

export async function connectApplicationEmail(args, { fetchImpl = fetch, launch = launchBrowser, timeoutMs = 300_000 } = {}) {
  const { client, email, out } = options(args)
  const { clientId, clientSecret } = await desktopClient(client)
  const target = await outputPath(out).catch(error => {
    if (error instanceof SetupError) throw error
    throw new SetupError('Could not access the private output folder.')
  })
  const verifier = random()
  const { code, redirect } = await getCode(clientId, verifier, launch, timeoutMs)
  const tokens = await google(fetchImpl, 'https://oauth2.googleapis.com/token', {
    method: 'POST',
    body: new URLSearchParams({
      client_id: clientId, client_secret: clientSecret, code, code_verifier: verifier,
      redirect_uri: redirect, grant_type: 'authorization_code',
    }),
  }, 'Google could not exchange the sign-in code. Check the desktop client and try again.')
  if (!exactScopes(tokens?.scope)) throw new SetupError('Unexpected permissions. Use a dedicated Gmail send-only desktop client.')
  if (![tokens.access_token, tokens.refresh_token].every(t => typeof t === 'string' && /^\S+$/.test(t))) {
    throw new SetupError('Google did not grant offline access. Retry and approve the send permission.')
  }
  const user = await google(fetchImpl, 'https://openidconnect.googleapis.com/v1/userinfo', {
    method: 'GET', headers: { Authorization: `Bearer ${tokens.access_token}` },
  }, 'Google could not verify the sending account. Try again.')
  if (user?.email_verified !== true || typeof user.email !== 'string' || user.email.toLowerCase() !== email) {
    throw new SetupError('The verified Google email must match --email. Retry with the correct account.')
  }
  await saveNew(target, { version: 1, email, clientId, clientSecret, refreshToken: tokens.refresh_token }).catch(() => {
    throw new SetupError('Could not save credentials. Check folder permissions and use a new file name.')
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2)
  if (args.length === 1 && args[0] === '--help') console.log(usage)
  else {
    try {
      await connectApplicationEmail(args)
      console.log('Verified the sending account and saved private credentials. No email was sent.')
    } catch (error) {
      console.error(error instanceof SetupError ? error.message : 'Setup failed. Check your local desktop configuration.')
      process.exitCode = 1
    }
  }
}
