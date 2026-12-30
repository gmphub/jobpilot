import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { watchScan } from './scan-watch.mjs';
import { cloudScanWatch, scanStatus } from '../cloud/scanWatch.mjs';
import { scanDue } from './scan-dispatch.mjs';

const time = Date.parse('2026-12-30T06:00:00Z');
const minute = 60_000;
const at = age => new Date(time - age * minute).toISOString();
const completed = { status: 'completed', created_at: at(65), head_branch: 'main' };
const expected = { ref: 'main', inputs: { force_digest: false, check_freshness: true } };
const workflow = '/repos/gmphub/jobpilot/actions/workflows/job-scan.yml';
const pat = 'github_pat_' + 'f'.repeat(60);

async function fixture({ feed = at(75), runs = [completed], previous, mac, dry,
    sleep = 0, fail = '', permitSave = true } = {}) {
  let now = time;
  const calls = [], writes = [];
  const save = async s => {
    if (!permitSave) throw Error('storage');
    writes.push(structuredClone(s));
  };
  const request = async (path, body) => {
    calls.push({ path, body });
    if (path.includes('/contents/')) {
      if (fail === 'snapshot') throw Error('private');
      return { generatedAt: feed };
    }
    if (path.endsWith('/dispatches')) {
      assert.equal(writes.at(-1)?.result, 'pending');
      if (fail === 'dispatch') throw Error('private');
      return;
    }
    now += sleep;
    if (fail === 'runs') throw Error('private');
    return { workflow_runs: runs };
  };
  const result = await watchScan({ request, previous, save, now: () => now, mac, dry });
  assert.doesNotMatch(JSON.stringify(writes), /private/);
  return { ...result, writes, calls };
}

test('independent timers cover a missed schedule with the production gate and no forced digest', async () => {
  for (const mac of [false, true]) {
    const age = mac ? 57 : 55;
    const fresh = await fixture({ mac, feed: at(age - 1) });
    assert.equal(fresh.result, 'fresh');
    assert.equal(fresh.next, time + minute);
    assert.equal(fresh.calls.length, 1);
    assert.equal(scanDue({ generatedAt: at(age) }, time), true);
    const stale = await fixture({ mac, feed: at(age) });
    assert.equal(stale.result, 'requested');
    assert.deepEqual(stale.calls[2], { path: workflow + '/dispatches', body: expected });
    assert.equal(stale.lastRequest, time);
    assert.equal((await fixture({ mac, previous: stale.writes.at(-1) })).calls.length, 0);
  }
  const check = await fixture({ dry: true });
  assert.equal(check.result, 'due');
  assert.equal(check.calls.length, 2);
  assert.deepEqual(check.writes, []);
});

test('queued, unknown, in-progress, recently finished or late-waking checks cannot start a second scan', async () => {
  for (const status of ['queued', 'in_progress', 'requested', 'unknown', 'waiting', 'pending']) {
    assert.equal((await fixture({ runs: [completed, { ...completed, status }] })).result, 'active');
  }
  assert.equal((await fixture({ runs: [{ ...completed, created_at: at(4) }] })).result, 'cooldown');
  assert.equal((await fixture({ sleep: 31_000 })).calls.length, 2);
  assert.equal((await fixture({ sleep: -1000 })).calls.length, 2);
});

test('invalid reads fail closed and an interrupted dispatch retains its reservation', async () => {
  for (const feed of ['invalid', at(-1), null]) assert.equal((await fixture({ feed })).calls.length, 1);
  for (const runs of [null, [], [{}], [{...completed, created_at: at(-3)}], [{...completed, head_branch: 'test'}]]) {
    assert.equal((await fixture({ runs })).calls.length, 2);
  }
  for (const fail of ['snapshot', 'runs', 'dispatch']) {
    const result = await fixture({ fail });
    assert.equal(result.result, fail + '-unavailable');
    const saved = result.writes.at(-1);
    assert.equal((await fixture({ previous: saved })).calls.length, 0);
    if (fail === 'dispatch') {
      assert.equal(saved.next, time + 5 * minute);
      assert.equal((await fixture({ previous: result.writes[0] })).calls.length, 0);
    }
  }
  await assert.rejects(fixture({ permitSave: false }), /storage/);
});

test('cloud clock has no browser dependency, rejects absent or expired tokens and never follows a redirect', async () => {
  let state, calls = 0;
  const store = { get: async () => state, put: async (key, s) => {
    assert.equal(key, 'scanClock');
    assert.ok(!JSON.stringify(s).includes(pat));
    state = structuredClone(s);
  } };
  const denied = async () => { calls++; return new Response('private', { status: 401 }); };
  for (const token of [null, 'disabled', 'ghp_' + 'a'.repeat(40)]) {
    await cloudScanWatch(store, token, denied);
    assert.equal(scanStatus(token, state).result, 'disabled');
  }
  assert.equal(calls, 0);
  await cloudScanWatch(store, pat, denied, () => time);
  assert.equal(calls, 1);
  assert.equal(scanStatus(pat, state).result, 'snapshot-unavailable');
  const urls = [];
  const send = async (url, opts) => {
    urls.push(url);
    assert.equal(new URL(url).origin, 'https://api.github.com');
    assert.equal(opts.headers.Authorization, 'Bearer ' + pat);
    assert.equal(opts.redirect, 'error');
    if (url.includes('/contents/')) return Response.json({ generatedAt: at(80) });
    if (url.includes('/runs?')) return Response.json({ workflow_runs: [completed] });
    assert.equal(opts.method, 'POST');
    assert.deepEqual(JSON.parse(opts.body), expected);
    assert.equal(state.result, 'pending');
    return new Response(null, { status: 204 });
  };
  await cloudScanWatch(store, pat, send, () => time + minute);
  assert.equal(state.result, 'requested');
  assert.equal(urls.length, 3);
  assert.equal(urls[2], 'https://api.github.com' + workflow + '/dispatches');
  await cloudScanWatch(store, pat, send, () => time + 2 * minute);
  assert.equal(urls.length, 3);
});

test('Mac clock uses an isolated CLI, persists through restart and check mode cannot dispatch', () => {
  const home = mkdtempSync(join(tmpdir(), 'jobpilot-clock-'));
  try {
    const dir = join(home, 'Library/Application Support/JobPilot/ScanWatch');
    mkdirSync(dir, { recursive: true });
    const output = join(home, 'calls');
    writeFileSync(join(home, 'gh'), `#!/bin/sh
echo "$@" >> "$HOME/calls"
case "$*" in
  *contents*) echo '{"generatedAt":"2020-01-01T04:30:00Z"}' ;;
  *runs*) echo '{"workflow_runs":[{"status":"completed","created_at":"2020-01-01T04:25:00Z","head_branch":"main"}]}' ;;
  *dispatches*) exit 0 ;;
  *) exit 1 ;;
esac
`, { mode: 0o700 });
    const run = mode => execFileSync(process.execPath, ['scripts/scan-watch-mac.mjs', mode], {
      env: { HOME: home, PATH: home }, encoding: 'utf8'
    });
    assert.equal(JSON.parse(run('--check')).result, 'due');
    assert.doesNotMatch(readFileSync(output, 'utf8'), /POST/);
    run('--tick');
    run('--tick');
    const posts = readFileSync(output, 'utf8').split('\n').filter(line => line.includes('POST'));
    assert.equal(posts.length, 1);
    assert.match(posts[0], /job-scan\.yml\/dispatches -f ref=main -F inputs\[force_digest\]=false -F inputs\[check_freshness\]=true/);
    assert.equal(JSON.parse(readFileSync(join(dir, 'status.json'))).result, 'requested');
  } finally { rmSync(home, { force: true, recursive: true }); }
});
