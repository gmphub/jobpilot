// node --test scripts/test-connect-application-email.mjs
// Real 127.0.0.1 listener only. No browser, Google requests, real credentials or email.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmod, mkdtemp, readFile, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { connectApplicationEmail } from './connect-application-email.mjs'

const clientId = '123-synthetic.apps.googleusercontent.com'
const clientSecret = 'test-secret'
const send = 'https://www.googleapis.com/auth/gmail.send'
const read = 'https://www.googleapis.com/auth/gmail.readonly'
const email = 'applicant@example.test'
const code = 'test-code'
const tokens = {
  scope: `${send} https://www.googleapis.com/auth/userinfo.email openid`,
  access_token: 'test-access', refresh_token: 'test-refresh', id_token: 'test-id',
}
const user = { sub: 'synthetic', email: email.toUpperCase(), email_verified: true }
const installed = { client_id: clientId, client_secret: clientSecret }
const leaked = /test-(?:secret|code|access|refresh|id)|private-error/

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'jobpilot-setup-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const client = join(dir, 'desktop.json')
  const out = join(dir, 'sender.json')
  // No endpoint from an imported JSON file may receive a request.
  await writeFile(client, JSON.stringify({ installed: { ...installed, token_uri: 'https://example.invalid' } }))
  return { dir, client, out, args: ['--client', client, '--email', email, '--out', out] }
}

// Node http.request does not follow redirects. Fail before making any non-loopback request.
function loopback(url, options = {}) {
  const local = new URL(url)
  assert.equal(local.protocol, 'http:')
  assert.equal(local.hostname, '127.0.0.1')
  assert.ok(Number(local.port) > 0)
  return new Promise((resolve, reject) => {
    const req = request(local, options, res => {
      let text = ''
      res.setEncoding('utf8')
      res.on('data', part => { text += part })
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }))
    })
    req.on('error', reject)
    req.end()
  })
}

async function begin(args, { token = tokens, profile = user, rejectAt } = {}) {
  const calls = []
  const { promise, resolve } = Promise.withResolvers()
  const done = connectApplicationEmail(args, {
    launch: resolve, timeoutMs: 5000,
    fetchImpl: async (url, init) => {
      calls.push({ url, ...init })
      if (rejectAt === calls.length) throw new Error('private-error ' + clientSecret)
      if (url === 'https://oauth2.googleapis.com/token') return Response.json(token)
      if (url === 'https://openidconnect.googleapis.com/v1/userinfo') return Response.json(profile)
      throw new Error('Unexpected request')
    },
  })
  const start = await Promise.race([promise, done])
  assert.match(start, /^http:\/\/127\.0\.0\.1:\d+\/start$/)
  const response = await loopback(start)
  assert.equal(response.status, 302)
  assert.equal(response.headers['cache-control'], 'no-store')
  assert.doesNotMatch(response.headers.location, leaked)
  const auth = new URL(response.headers.location)
  assert.equal(auth.origin + auth.pathname, 'https://accounts.google.com/o/oauth2/v2/auth')
  const query = auth.searchParams
  const redirect = query.get('redirect_uri')
  assert.equal(redirect, new URL(start).origin)
  const state = query.get('state')
  const callback = (params = { state, code }, options) =>
    loopback(`${redirect}/?${new URLSearchParams(params)}`, options)
  return { query, state, redirect, callback, done, calls }
}

test('one-use loopback, S256, offline send and identity only, private new file', async t => {
  const { args, dir } = await fixture(t)
  const out = join(dir, 'private', 'credentials.json')
  args[5] = out
  const { query, state, redirect, callback, done, calls } = await begin(args)
  assert.equal(query.get('client_id'), clientId)
  assert.equal(query.get('scope'), `openid email ${send}`)
  assert.equal(query.get('response_type'), 'code')
  assert.equal(query.get('access_type'), 'offline')
  assert.match(query.get('prompt'), /consent/)
  assert.equal(query.get('code_challenge_method'), 'S256')
  assert.equal(query.has('code_verifier'), false)
  assert.equal(query.has('client_secret'), false)
  assert.match(state, /^[\w-]{43}$/)

  assert.equal((await loopback(redirect + '/favicon.ico')).status, 400)
  assert.equal((await callback(undefined, { method: 'POST' })).status, 400)
  assert.equal((await callback(undefined, { headers: { Host: 'example.invalid' } })).status, 400)
  for (const params of [{ code }, { state }, { state: 'é'.repeat(43), code },
    { state: 'incorrect', error: 'access_denied' }, [['state', state], ['state', state], ['code', code]]]) {
    assert.equal((await callback(params)).status, 400)
  }
  assert.equal(calls.length, 0)
  const reply = await callback({ state, code, scope: tokens.scope })
  assert.equal(reply.status, 200)
  assert.equal(reply.headers['referrer-policy'], 'no-referrer')
  assert.doesNotMatch(reply.text, leaked)
  assert.equal(await done, undefined)
  await assert.rejects(callback(), { code: 'ECONNREFUSED' })
  assert.deepEqual(calls.map(c => [c.method, c.url, c.redirect]), [
    ['POST', 'https://oauth2.googleapis.com/token', 'error'],
    ['GET', 'https://openidconnect.googleapis.com/v1/userinfo', 'error'],
  ])
  assert.ok(calls.every(c => c.signal instanceof AbortSignal))
  const verifier = calls[0].body.get('code_verifier')
  assert.match(verifier, /^[\w-]{43}$/)
  assert.notEqual(verifier, state)
  assert.equal(createHash('sha256').update(verifier).digest('base64url'), query.get('code_challenge'))
  assert.deepEqual(Object.fromEntries(calls[0].body), {
    client_id: clientId, client_secret: clientSecret, code, code_verifier: verifier,
    redirect_uri: redirect, grant_type: 'authorization_code',
  })
  assert.equal(calls[1].headers.Authorization, 'Bearer ' + tokens.access_token)
  assert.deepEqual(JSON.parse(await readFile(out, 'utf8')), {
    version: 1, email, clientId, clientSecret, refreshToken: tokens.refresh_token,
  })
  assert.equal((await stat(out)).mode & 0o777, 0o600)
  assert.equal((await stat(join(dir, 'private'))).mode & 0o777, 0o700)
  assert.deepEqual(await readdir(join(dir, 'private')), ['credentials.json'])
})

test('rejects partial, expanded or unverified grants without storing or logging secrets', async t => {
  const { args, dir } = await fixture(t)
  const states = new Set()
  const challenges = new Set()
  for (const [options, input, count, reason] of [
    [{}, { error: 'access_denied', error_description: 'private-error' }, 0, /authorize/],
    [{}, { code, scope: tokens.scope + ' ' + read }, 0, /permissions/],
    [{ token: { ...tokens, scope: tokens.scope + ' ' + read } }, { code }, 1, /permissions/],
    [{ token: { ...tokens, scope: 'openid email' } }, { code }, 1, /permissions/],
    [{ token: { ...tokens, scope: undefined } }, { code }, 1, /permissions/],
    [{ token: { ...tokens, refresh_token: '' } }, { code }, 1, /offline access/],
    [{ token: { ...tokens, scope: `openid email ${send}` }, profile: { ...user, email: 'other@example.test' } }, { code }, 2, /match/],
    [{ profile: { ...user, email_verified: false } }, { code }, 2, /match/],
    [{ rejectAt: 1 }, { code }, 1, /exchange/],
    [{ rejectAt: 2 }, { code }, 2, /verify/],
  ]) {
    const { callback, query, state, done, calls } = await begin(args, options)
    assert.equal(states.has(state), false)
    states.add(state)
    const challenge = query.get('code_challenge')
    assert.equal(challenges.has(challenge), false)
    challenges.add(challenge)
    const failed = assert.rejects(done, error => {
      assert.match(error.message, reason)
      assert.doesNotMatch(error.message, leaked)
      return true
    })
    const reply = await callback({ state, ...input })
    assert.doesNotMatch(reply.text, leaked)
    await failed
    assert.equal(calls.length, count)
    assert.deepEqual(await readdir(dir), ['desktop.json'])
  }
})

test('preflight refuses bad inputs, shared directories and existing files before launch', async t => {
  const { args, client, out, dir } = await fixture(t)
  const offline = { launch: () => assert.fail('Unexpected launch'), fetchImpl: () => assert.fail('Unexpected fetch') }
  await assert.rejects(connectApplicationEmail([...args, '--extra', 'private-error'], offline), /Usage/)
  await assert.rejects(connectApplicationEmail([...args.slice(0, 5), 'relative'], offline), /Usage/)
  await chmod(dir, 0o755)
  await assert.rejects(connectApplicationEmail(args, offline), /private folder/)
  await chmod(dir, 0o700)
  await symlink(client, out)
  await assert.rejects(connectApplicationEmail(args, offline), /already exists/)
  await writeFile(client, JSON.stringify({ web: installed }))
  await assert.rejects(connectApplicationEmail(args, offline), /Desktop app/)
  await writeFile(client, 'private-error ' + clientSecret)
  const result = spawnSync(process.execPath, [fileURLToPath(new URL('./connect-application-email.mjs', import.meta.url)), ...args], { encoding: 'utf8' })
  assert.equal(result.status, 1)
  assert.match(result.stderr, /Desktop app/)
  assert.doesNotMatch(result.stdout + result.stderr, leaked)
})

test('a concurrent write cannot be overwritten and no temporary file is left', async t => {
  const { args, dir, out } = await fixture(t)
  const { done, callback } = await begin(args)
  await writeFile(out, 'existing')
  const failed = assert.rejects(done, /new file name/)
  await callback()
  await failed
  assert.equal(await readFile(out, 'utf8'), 'existing')
  assert.deepEqual((await readdir(dir)).sort(), ['desktop.json', 'sender.json'])
})

test('idle sign-in times out and releases its loopback port', async t => {
  const { args, dir } = await fixture(t)
  let start
  await assert.rejects(connectApplicationEmail(args, {
    timeoutMs: 100, launch: url => { start = url }, fetchImpl: () => assert.fail('Unexpected fetch'),
  }), /timed out/)
  await assert.rejects(loopback(start), { code: 'ECONNREFUSED' })
  assert.deepEqual(await readdir(dir), ['desktop.json'])
})
