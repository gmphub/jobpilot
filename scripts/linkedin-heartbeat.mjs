// Optional local fallback for delayed GitHub schedules. Run one watcher per Mac.
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { basename, isAbsolute } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const repo = 'gmphub/jobpilot';
const workflow = 'linkedin-instant.yml';
const interval = 300_000;
const execute = promisify(execFile);

async function gh(args) {
  const { stdout } = await execute('gh', args, { timeout: 20_000, killSignal: 'SIGKILL' });
  return stdout;
}

export async function watch(file, {
  read = readFile, run = gh, now = Date.now, wait = sleep, log = console.log
} = {}) {
  let nextCheck = 0;
  let idleSince;
  async function runner() {
    try {
      const { at, status } = JSON.parse(await read(file, 'utf8'));
      const age = now() - Date.parse(at);
      if (typeof at === 'string' && age >= 0 && age <= 45_000) {
        if (status === 'stopped') return 'stop';
        if (status === 'waiting' || status === 'processed') return 'active';
        if (status === 'check workspace or connection') return 'offline';
      }
    } catch { /* Missing or mid-write. Never dispatch on uncertain state. */ }
    return 'idle';
  }

  for (;; await wait(15_000)) {
    const state = await runner();
    if (state === 'stop') return;
    if (state === 'idle') {
      idleSince ??= now();
      if (now() - idleSince >= interval) return;
      continue;
    }
    idleSince = undefined;
    if (state !== 'active' || now() < nextCheck) continue;

    const started = now();
    nextCheck = started + 60_000;
    try {
      const runs = JSON.parse(await run(['run', 'list', '-R', repo, '-w', workflow,
        '--branch', 'main', '--limit', '100', '--json', 'status,createdAt']));
      if (!Array.isArray(runs) || runs.some(r => r?.status !== 'completed')) continue;
      const latest = Math.max(0, ...runs.map(r => Date.parse(r.createdAt)));
      if (!Number.isFinite(latest) || latest > now()) continue;
      if (now() - latest < interval) {
        nextCheck = latest + interval;
        continue;
      }

      // Recheck after network I/O. Never use a pre-sleep listing after resuming.
      const current = await runner();
      if (current === 'stop') return;
      if (current !== 'active' || now() - started > 25_000 || now() < started) continue;
      try {
        await run(['workflow', 'run', workflow, '--ref', 'main', '-R', repo]);
        log('LinkedIn workflow requested.');
      } finally {
        // A timeout may still mean GitHub accepted the dispatch.
        nextCheck = now() + interval;
      }
    } catch {
      log('GitHub check or dispatch unavailable. Will retry.');
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [flag, file, ...extra] = process.argv.slice(2);
  if (flag !== '--watch' || !file || !isAbsolute(file) || basename(file) !== 'runner-status.json' || extra.length) {
    console.error('Usage: node scripts/linkedin-heartbeat.mjs --watch /absolute/path/to/runner-status.json');
    process.exitCode = 2;
  } else {
    await watch(file);
  }
}
