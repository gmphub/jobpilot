// The regular feed and immediate LinkedIn matches share one dispatch guard.
// No Gmail, ntfy or deployment credentials are needed to check the feed.
import { execFile } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const exec = promisify(execFile);
async function actions(args) {
  const { PATH, HOME, GH_TOKEN } = process.env;
  const { stdout } = await exec('gh', [...args, '--repo', process.env.GITHUB_REPOSITORY], {
    timeout: 15_000, killSignal: 'SIGKILL', env: { PATH, HOME, GH_TOKEN, GH_PROMPT_DISABLED: '1' }
  });
  return stdout;
}

export function scanDue(feed, now = Date.now()) {
  const stamp = typeof feed?.generatedAt === 'string' ? Date.parse(feed.generatedAt) : NaN;
  const age = now - stamp;
  // Leave one five-minute poll for publication. Never trust a future clock.
  return !Number.isFinite(age) || age < 0 || age >= 55 * 60_000;
}

export async function requestScan({ newest, feed, now = Date.now(), run = actions }) {
  // A new LinkedIn match can request an early refresh even when the feed is fresh.
  const hourly = newest === undefined;
  if (hourly && !scanDue(feed, now)) return 'feed fresh';
  const runs = JSON.parse(await run(['run','list','--workflow','job-scan.yml','--branch','main',
    '--limit','100','--json','status,createdAt']));
  if (!Array.isArray(runs) || runs.some(r => !r?.status || !Number.isFinite(Date.parse(r.createdAt))))
    throw Error('Invalid scan status');
  if (runs.some(r => r.status !== 'completed')) return 'scan active';
  const latest = Math.max(0, ...runs.map(r => Date.parse(r.createdAt)));
  if ((!hourly && latest >= newest) || now - latest < 300_000) return 'scan already requested or cooling down';
  await run(['workflow','run','job-scan.yml','--ref','main','-f','force_digest=false',
    ...(hourly ? ['-f','check_freshness=true'] : [])]);
  return 'scan requested';
}

async function main(mode) {
  if (process.env.GITHUB_REF !== 'refs/heads/main') throw Error('Expected the main branch');
  let feed;
  try {
    feed = JSON.parse(readFileSync(new URL('../public/automation/jobs.json', import.meta.url), 'utf8'));
  } catch {
    console.warn('Feed missing or unreadable. A new snapshot is due.');
  }
  if (mode === '--heartbeat') {
    console.log('Job scan:', await requestScan({ feed }));
  } else if (mode === '--gate') {
    const due = scanDue(feed);
    console.log(due ? 'A new snapshot is due.' : 'A recent scan already published the feed.');
    appendFileSync(process.env.GITHUB_OUTPUT, 'due=' + due + '\n');
  } else {
    throw Error('Invalid mode');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main(process.argv[2]).catch(() => {
    console.error('Job scan check failed. Verify the branch, workflow status and Actions permissions.');
    process.exitCode = 1;
  });
