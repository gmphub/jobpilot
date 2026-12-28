// Build only from previously merged, validated public snapshots. Never publish
// application state or owner filters. This file is separate from the live feed.
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { validateFeed } from './validate-feed.mjs';

const path = 'public/automation/jobs.json';
const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
const commits = git('log','--first-parent','-256','--format=%H','--',path).trim().split('\n').filter(Boolean);
const records = new Map();
for (const sha of commits.reverse()) {
  const feed = JSON.parse(git('show', sha + ':' + path));
  if (Date.parse(feed.generatedAt) < Date.now() - 7 * 86400000) continue;
  try { validateFeed(feed); } catch { continue; }
  for (const job of [...feed.jobs, ...feed.unknownRemoteJobs]) {
    const key = job.url;
    records.set(key, { first: records.get(key)?.first ?? feed.generatedAt, job });
  }
}
// An expired source record must not reappear on a runner waking from sleep.
for (const [url, record] of records) {
  if (record.job.expiresAt && Date.parse(record.job.expiresAt) <= Date.now()) records.delete(url);
}
writeFileSync('dist/automation/history.json', JSON.stringify([...records.values()]));
console.log('Catch-up catalogue:', records.size, 'unique public listings');
