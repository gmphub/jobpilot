// A separate read-only Gmail scan, independent of the digest clock and its score floor.
import { pathToFileURL } from 'node:url';
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { promisify } from 'node:util';
import { fetchLinkedInAlertJobs, linkedInConfigFromEnv } from '../public/automation/linkedin-alerts.mjs';
import { linkedinMatches } from './linkedin-matches.mjs';
import { fingerprint, ledger } from './linkedin-ledger.mjs';

const root = 'https://ntfy.sh/';
const clean = value => String(value ?? '').replace(/[\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/gu, ' ').trim().slice(0, 250);
function notice(job) {
  const match = /^linkedin:(\d{6,})$/.exec(job.id);
  if (!match) throw Error('Invalid LinkedIn posting');
  const click = 'https://www.linkedin.com/jobs/view/' + match[1];
  if (click !== job.url) throw Error('Invalid LinkedIn link');
  const uncertain = job.remoteScope === 'unknown' ? ' · Check country eligibility' : '';
  return { key: fingerprint(match[1]), title: 'JobPilot | New LinkedIn match', click,
    message: [clean(job.company), clean(job.title), (clean(job.location) || 'Remote') + uncertain, click].join('\n') };
}

// One opt-in delivery check. Re-running verification must not manufacture a second alert.
const probe = { key: fingerprint('delivery-check-v1'), title: 'JobPilot | LinkedIn alert test',
  message: 'Delivery check only. No new vacancy or application.', click: 'https://gmphub.github.io/jobpilot/feed' };
const matches = (entry, topic, item) => entry?.event === 'message' && entry.id && entry.topic === topic &&
  entry.title === item.title && entry.click === item.click;

async function history(topic, request) {
  const response = await request(root + topic + '/json?poll=1&since=all', { redirect: 'error', signal: AbortSignal.timeout(12000) });
  if (!response.ok) throw Error('Cannot reconcile prior send');
  return (await response.text()).split('\n').filter(Boolean).map(line => JSON.parse(line));
}

async function publish(topic, item, request) {
  const response = await request(root + topic, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(12000),
    headers: { 'Content-Type': 'text/plain; charset=utf-8', Title: item.title, Click: item.click,
      'X-Sequence-ID': 'jp-' + item.key.slice(0, 24) },
    body: item.message
  });
  if (response.status === 429 || (response.status >= 400 && response.status < 500 && response.status !== 408))
    return 'rejected';
  if (!response.ok) return 'uncertain';
  const entry = await response.json();
  return matches(entry, topic, item) && entry.message === item.message ? 'sent' : 'uncertain';
}

export async function deliver({ jobs, store, topic, verify = false, request = fetch, now = Date.now() }) {
  if (!/^[-A-Za-z0-9_]{1,64}$/.test(topic ?? '')) throw Error('Missing ntfy destination');
  const state = store.load();
  const known = new Set(state.seen);
  const items = new Map();
  let skipped = 0;
  for (const job of jobs) {
    const item = notice(job);
    if (known.has(item.key) || items.has(item.key) || !(Date.parse(job.postedAt) >= Date.parse(state.since))) {
      skipped++;
      continue;
    }
    items.set(item.key, item);
  }
  if (verify && !known.has(probe.key)) items.set(probe.key, probe);
  const stats = { matches: jobs.length, skipped, sent: 0, recovered: 0, rejected: 0, pending: 0, test: false };
  if (Object.keys(state.pending).length) {
    // No blind replay after a timeout, cancelled run, or failure to persist the acknowledgment.
    const cache = await history(topic, request).catch(() => null);
    for (const [key, claimed] of Object.entries(state.pending)) {
      if (!cache) break; // An unresolved older claim must not block other new vacancies.
      const found = cache.some(entry => {
        if (key === probe.key) return matches(entry, topic, probe);
        const id = /^https:\/\/www\.linkedin\.com\/jobs\/view\/(\d{6,})$/.exec(entry.click ?? '')?.[1];
        return id && fingerprint(id) === key && matches(entry, topic, {title:'JobPilot | New LinkedIn match',click:entry.click});
      });
      if (found) {
        delete state.pending[key];
        state.seen.push(key);
        items.delete(key);
        stats.recovered++;
      } else if (items.has(key) && now - claimed >= 120_000 && now - claimed <= 3_600_000) {
        // Recent claim with a successful cache check and no receipt. A runner may have
        // stopped between claiming and posting. Retry with the same ntfy sequence.
        delete state.pending[key];
      }
    }
    if (stats.recovered) store.save(state);
  }
  for (const [key, item] of items) {
    if (Object.hasOwn(state.pending, key)) continue;
    state.pending[key] = now;
    store.save(state); // A durable claim must precede every external request.
    let result;
    try { result = await publish(topic, item, request); }
    catch (error) {
      result = ['ENOTFOUND','ECONNREFUSED','EAI_AGAIN','ENETUNREACH','EHOSTUNREACH','UND_ERR_CONNECT_TIMEOUT']
        .includes(error?.cause?.code) ? 'rejected' : 'uncertain';
    }
    if (result === 'uncertain') continue;
    delete state.pending[key];
    if (result === 'sent') {
      state.seen.push(key);
      if (key === probe.key) stats.test = true;
      else stats.sent++;
    } else stats.rejected++;
    store.save(state);
  }
  stats.pending = Object.keys(state.pending).length;
  return stats;
}

const exec = promisify(execFile);
async function actions(args) {
  const { PATH, HOME, GH_TOKEN } = process.env;
  const { stdout } = await exec('gh', [...args, '--repo', process.env.GITHUB_REPOSITORY], {
    timeout: 15_000, killSignal: 'SIGKILL', env: { PATH, HOME, GH_TOKEN, GH_PROMPT_DISABLED: '1' }
  });
  return stdout;
}

// postedAt is Gmail's internalDate, not the age printed on a vacancy.
// Compare to the published feed and the scan clock, independently of ntfy's
// delivery ledger. A failed or delayed publication must not cause endless retries.
export async function refreshFeed({ jobs, feed, now = Date.now(), run = actions }) {
  const generated = Date.parse(feed.generatedAt);
  if (!Number.isFinite(generated) || generated > now) throw Error('Invalid feed timestamp');
  const published = new Set([...feed.jobs, ...(feed.unknownRemoteJobs ?? [])].map(j => j.id));
  let newest = 0;
  for (const job of jobs) {
    const received = Date.parse(job.postedAt);
    if (received > generated && received <= now && now - received < 3_600_000 &&
        !published.has(job.id) && !published.has('scheduled:' + job.id)) {
      notice(job); // Require the same canonical ID and URL used for delivery.
      newest = Math.max(newest, received);
    }
  }
  if (!newest) return 'no fresh matches';
  const runs = JSON.parse(await run(['run','list','--workflow','job-scan.yml','--branch','main',
    '--limit','100','--json','status,createdAt']));
  if (!Array.isArray(runs) || runs.some(r => !r?.status || !Number.isFinite(Date.parse(r.createdAt))))
    throw Error('Invalid scan status');
  // Job scan cancels its predecessor. Never dispatch into a queued or active scan.
  if (runs.some(r => r.status !== 'completed')) return 'scan active';
  const latest = Math.max(0, ...runs.map(r => Date.parse(r.createdAt)));
  if (latest >= newest || now - latest < 300_000) return 'scan already requested or cooling down';
  await run(['workflow','run','job-scan.yml','--ref','main','-f','force_digest=false']);
  return 'scan requested';
}

async function main() {
  const config = linkedInConfigFromEnv();
  if (!config) throw Error('Gmail is not configured');
  const {jobs, stats} = await fetchLinkedInAlertJobs(config, (url, opts) =>
    fetch(url, { ...opts, signal: AbortSignal.timeout(15000), redirect: 'error' }));
  const selected = linkedinMatches(jobs);
  console.log('LinkedIn emails: %d, unique jobs: %d, matches: %d', stats.messages, jobs.length, selected.length);
  const verify = process.argv.includes('--verify');
  if (!verify && process.argv.includes('--refresh-feed') && process.env.GITHUB_REF === 'refs/heads/main' &&
      ['schedule','workflow_dispatch'].includes(process.env.GITHUB_EVENT_NAME)) {
    try {
      const feed = JSON.parse(readFileSync(new URL('../public/automation/jobs.json', import.meta.url), 'utf8'));
      console.log('LinkedIn feed:', await refreshFeed({jobs:selected, feed}));
    } catch {
      console.error('LinkedIn feed refresh check failed. The regular scan remains scheduled.');
      process.exitCode = 1;
    }
  }
  const result = await deliver({jobs:selected,store:ledger(),topic:process.env.LINKEDIN_NTFY_TOPIC,verify});
  console.log(JSON.stringify(result));
  if (result.pending || result.rejected) process.exitCode = 1;
}

// Do not write topic, message content, request URLs, OAuth errors or credentials to public logs.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main().catch(() => { console.error('LinkedIn notification check failed. Check mail access, notification configuration and state branch permissions.'); process.exitCode = 1; });
