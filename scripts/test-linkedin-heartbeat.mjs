import assert from 'node:assert/strict';
import { watch } from './linkedin-heartbeat.mjs';

const epoch = Date.parse('2026-12-28T11:00:00Z');
const iso = ms => new Date(epoch + ms).toISOString();
const list = ['run', 'list', '-R', 'gmphub/jobpilot', '-w', 'linkedin-instant.yml',
  '--branch', 'main', '--limit', '100', '--json', 'status,createdAt'];
const dispatch = ['workflow', 'run', 'linkedin-instant.yml', '--ref', 'main', '-R', 'gmphub/jobpilot'];

async function scenario({ status = 'waiting', duration = 60_000, history = '[]', pause = 0, fail = false } = {}) {
  let ms = 0;
  const calls = [], logs = [];
  await watch('/mock/runner-status.json', {
    now: () => epoch + ms,
    wait: async delay => { ms += delay; assert.ok(ms < 1_000_000); },
    read: async () => {
      if (ms >= duration) return JSON.stringify({ at: iso(ms), status: 'stopped' });
      if (status === 'missing') throw Error('private');
      if (status === 'broken') return '{';
      const offset = status === 'stale' ? -60_000 : status === 'future' ? 1_000 : 0;
      return JSON.stringify({ at: iso(ms + offset), status: offset ? 'waiting' : status });
    },
    run: async args => {
      calls.push([ms, args]);
      if (args[0] === 'run') {
        ms += pause;
        if (history === 'offline') throw Error('private');
        return history;
      }
      if (fail) throw Error('private');
    },
    log: line => logs.push(line)
  });
  assert.ok(logs.every(line => !line.includes('private')));
  return { calls, ms };
}

for (const status of ['missing', 'broken', 'stale', 'future', 'stopped', 'unknown', 'check workspace or connection']) {
  assert.deepEqual((await scenario({ status })).calls, []);
}
assert.equal((await scenario({ status: 'stale', duration: 900_000 })).ms, 300_000);
for (const history of ['offline', '{', '{}', '[{"status":"completed"}]', ...['queued', 'in_progress', 'waiting'].map(
  status => JSON.stringify([{ status: 'completed', createdAt: iso(-600_000) }, { status }])
)]) assert.deepEqual((await scenario({ history })).calls, [[0, list]]);
assert.deepEqual((await scenario({ pause: 30_000 })).calls, [[0, list]]);
assert.deepEqual((await scenario({ pause: 10_000, duration: 5_000 })).calls, [[0, list]]);
const history = JSON.stringify([{ status: 'completed', createdAt: iso(-270_000) }]);
assert.deepEqual((await scenario({ history })).calls, [[0, list], [30_000, list], [30_000, dispatch]]);
for (const fail of [true, false]) {
  const { calls } = await scenario({ status: 'processed', duration: 315_000, fail });
  assert.deepEqual(calls, [[0, list], [0, dispatch], [300_000, list], [300_000, dispatch]]);
}
console.log('LinkedIn heartbeat mocked checks passed.');
