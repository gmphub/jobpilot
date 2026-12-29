// Build only from previously merged, validated public snapshots. Never publish
// application state or owner filters. This file is separate from the live feed.
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { validateFeed } from './validate-feed.mjs';

const opening = ({id,title,company,url}) => JSON.stringify([id,title,company,url]);

// Keep explicit restrictions for the whole catch-up window. A later short
// alert may omit the condition, but cannot undo the full listing's evidence.
export function buildHistory(feeds, now = Date.now()) {
  const records = new Map();
  const restrictions = new Map();
  for (const feed of feeds) {
    if (Date.parse(feed.generatedAt) < now - 7 * 86400000) continue;
    try { validateFeed(feed, undefined, now); } catch { continue; }
    for (const job of feed.restrictedJobs ?? []) {
      const key = opening(job);
      const previous = records.get(job.url);
      const exact = previous && opening(previous.job) === key;
      if (exact) records.delete(job.url);
      const {id,title,company,url} = job;
      // No description or employer link: even older clients cannot import this
      // as a job. The inactive marker also changes the cloud wake fingerprint.
      if (!restrictions.has(key)) restrictions.set(key, {
        first: exact ? previous.first : feed.generatedAt, restricted: true,
        job: {id,title,company,url,active:false,remoteScope:'country'}
      });
    }
    for (const job of [...feed.jobs, ...feed.unknownRemoteJobs]) {
      if (restrictions.has(opening(job))) continue;
      const key = job.url;
      records.set(key, { first: records.get(key)?.first ?? feed.generatedAt, job });
    }
  }
  // An expired source record must not reappear on a runner waking from sleep.
  for (const [url, record] of records) {
    if (record.job.expiresAt && Date.parse(record.job.expiresAt) <= now) records.delete(url);
  }
  return [...records.values(), ...restrictions.values()];
}

function* snapshots() {
  const path = 'public/automation/jobs.json';
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
  const commits = git('log','--first-parent','-256','--format=%H','--',path).trim().split('\n').filter(Boolean);
  for (const sha of commits.reverse()) yield JSON.parse(git('show', sha + ':' + path));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const history = buildHistory(snapshots());
  writeFileSync('dist/automation/history.json', JSON.stringify(history));
  console.log('Catch-up catalogue:', history.filter(r => !r.restricted).length, 'unique public listings');
}
