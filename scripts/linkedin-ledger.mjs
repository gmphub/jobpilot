// The isolated state branch contains fingerprints only. Never check out or execute its contents.
// Each write must fast-forward the exact revision read by this run, even across workflow retries.
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';

const ref = 'refs/heads/automation/linkedin-notifications';
const git = (args, input) => execFileSync('git', args, {
  encoding: 'utf8', input, stdio: ['pipe', 'pipe', 'pipe'], timeout: 30000, maxBuffer: 8 * 1024 * 1024
}).trim();

export const fingerprint = id => createHash('sha256').update('jobpilot:linkedin:v1:' + id).digest('hex');

function validate(data) {
  if (data.version !== 1 || !Number.isFinite(Date.parse(data.since)) || !Array.isArray(data.seen) ||
      !data.pending || typeof data.pending !== 'object' || Array.isArray(data.pending) ||
      ![...data.seen, ...Object.keys(data.pending)].every(key => /^[a-f0-9]{64}$/.test(key)) ||
      Object.values(data.pending).some(at => !Number.isSafeInteger(at) || at <= 0))
    throw Error('Invalid LinkedIn alert state');
  return data;
}

export function ledger() {
  let parent;
  function load() {
    git(['fetch', '--no-tags', 'origin', ref]);
    parent = git(['rev-parse', 'FETCH_HEAD']);
    return validate(JSON.parse(git(['show', parent + ':state.json'])));
  }
  function save(state) {
    validate(state);
    const blob = git(['hash-object', '-w', '--stdin'], JSON.stringify(state) + '\n');
    const tree = git(['mktree'], '100644 blob ' + blob + '\tstate.json\n');
    // Different writers must never create byte-identical commits (Git accepts an up-to-date push).
    const commit = git(['commit-tree', tree, ...(parent ? ['-p', parent] : []), '-m', 'Update LinkedIn alert delivery state', '-m', randomUUID()]);
    // Never force. A stale writer must stop before it can notify.
    git(['push', 'origin', commit + ':' + ref]);
    parent = commit;
  }
  return { load, save };
}

// Only run explicitly, against the complete trusted main history at activation.
// Missing state during normal checks is an error, never a reason to announce the backlog.
export function seed(since) {
  if (git(['rev-parse','--is-shallow-repository']) !== 'false') throw Error('Full feed history required');
  if (git(['ls-remote','--heads','origin',ref])) throw Error('State already exists');
  const path = 'public/automation/jobs.json';
  const seen = new Set();
  for (const sha of git(['log','--first-parent','--format=%H','--',path]).split('\n').filter(Boolean)) {
    const feed = JSON.parse(git(['show', sha + ':' + path]));
    for (const job of [...feed.jobs, ...(feed.unknownRemoteJobs ?? [])]) {
      const match = /^(?:scheduled:)?linkedin:(\d{6,})$/.exec(job.id);
      if (match) seen.add(fingerprint(match[1]));
    }
  }
  ledger().save({ version: 1, since: new Date(since).toISOString(), seen: [...seen].sort(), pending: {} });
  return seen.size;
}
