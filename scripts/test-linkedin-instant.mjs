import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deliver, refreshFeed } from './linkedin-instant.mjs';
import { fingerprint, ledger, seed } from './linkedin-ledger.mjs';

const now = Date.parse('2026-01-03T08:05:00Z');
const job = (id, age = 0) => ({
  id: 'linkedin:' + id, url: 'https://www.linkedin.com/jobs/view/' + id,
  company: 'Classroom', title: 'Learning Designer', location: 'Europe (Remote)',
  postedAt: new Date(now - age).toISOString()
});
const topic = 'mock-topic';
const age = ms => new Date(now - ms).toISOString();
const feed = { generatedAt: age(900_000), jobs: [job(100000)], unknownRemoteJobs: [job(100001)] };
const recent = [job(100002, 120_000),job(100003, 60_000),job(100003, 60_000)];
const list = ['run','list','--workflow','job-scan.yml','--branch','main','--limit','100','--json','status,createdAt'];
const dispatch = ['workflow','run','job-scan.yml','--ref','main','-f','force_digest=false'];
const runInfo = (ms, status = 'completed') => ({createdAt:age(ms), status});
const calls = [];
const refresh = (jobs, runs, snapshot = feed) => {
  calls.length = 0;
  return refreshFeed({jobs, feed:snapshot, now, run:async args => {
    calls.push(args);
    if (runs === 'offline') throw Error('unavailable');
    return JSON.stringify(runs);
  }});
};
await refresh([job(100000),job(100001),job(100004,900_000),job(100005,-1),{...job(100006),postedAt:'invalid'}],[]);
assert.deepEqual(calls, []);
await refresh([job(100007,3_600_000)], [], {...feed,generatedAt:age(7_200_000)});
assert.deepEqual(calls, []);
await refresh(recent,[runInfo(300_000)]);
assert.deepEqual(calls,[list,dispatch]); // one batch even with multiple matches
await refresh(recent,[]);
assert.deepEqual(calls,[list,dispatch]);
for (const status of ['in_progress','queued','waiting','pending','requested']) {
  await refresh(recent,[runInfo(300_000),runInfo(600_000,status)]);
  assert.deepEqual(calls,[list]);
}
await refresh(recent,[runInfo(299_999)]);
assert.deepEqual(calls,[list]);
await refresh([job(100002,600_000)],[runInfo(400_000)]); // prior dispatch covered this alert
assert.deepEqual(calls,[list]);
await assert.rejects(refresh(recent,'offline'));
await assert.rejects(refresh(recent,[{status:'completed',createdAt:'bad'}]));
await assert.rejects(refresh(recent,[],{...feed,generatedAt:age(-1)}));
await assert.rejects(refresh([{...job(100008),url:'https://example.invalid/'}],[]));
console.log('LinkedIn refresh passed freshness, throttle, dispatch and active scan checks.');

const history = [];
let attempts = 0;
async function request(url, options) {
  if (!options.method) {
    assert.equal(url, 'https://ntfy.sh/' + topic + '/json?poll=1&since=all');
    return new Response(history.map(entry => JSON.stringify(entry)).join('\n'));
  }
  attempts++;
  const { headers, body } = options;
  assert.equal(url, 'https://ntfy.sh/' + topic);
  assert.match(headers['X-Sequence-ID'], /^jp-[a-f0-9]{24}$/);
  const event = { event: 'message', topic, id: 'msg' + attempts, title: headers.Title, click: headers.Click, message: body };
  history.push(event);
  return Response.json(event);
}

const original = process.cwd();
const temp = mkdtempSync(join(tmpdir(), 'linkedin-ledger-'));
const git = (...args) => execFileSync('git', args, { stdio: 'pipe', encoding: 'utf8' });
try {
  process.chdir(temp);
  git('init', '--bare', 'remote.git');
  git('init', 'scanner');
  process.chdir('scanner');
  git('config', 'user.name', 'JobPilot test');
  git('config', 'user.email', 'test@example.invalid');
  git('config', 'commit.gpgsign', 'false');
  git('remote', 'add', 'origin', join(temp, 'remote.git'));
  mkdirSync('public/automation', {recursive:true});
  for (const feed of [{jobs:[job(100000)]}, {jobs:[], unknownRemoteJobs:[job(100001)]}]) {
    writeFileSync('public/automation/jobs.json', JSON.stringify(feed));
    git('add', 'public/automation/jobs.json');
    git('commit', '-m', 'History');
  }
  const scan = (jobs, overrides = {}) => deliver({jobs, store:ledger(), topic, request, now, ...overrides});
  await assert.rejects(scan([job(100005)]));
  assert.equal(attempts, 0);
  assert.equal(seed(now - 300000), 2);
  assert.throws(() => seed(now));
  const left = ledger(), right = ledger();
  const a = left.load(), b = right.load();
  assert.ok(a.seen.includes(fingerprint('100001')));
  left.save(a);
  assert.throws(() => right.save(b)); // Even simultaneous identical writes must conflict.
  await assert.rejects(scan([job(100005)], {topic:'bad/topic'}));
  await assert.rejects(scan([{...job(100005), url:'https://example.invalid/'}]));
  const jobs = [job(100000),job(100001),job(100002,300001),job(100003),job(100003),{...job(100004),remoteScope:'unknown'}];
  assert.deepEqual(await scan(jobs, {verify:true}), {matches:6,skipped:4,sent:2,recovered:0,rejected:0,pending:0,test:true});
  assert.equal(history[0].click, job(100003).url);
  assert.equal(history[0].message, 'Classroom\nLearning Designer\nEurope (Remote)\n' + job(100003).url);
  assert.match(history[1].message, /Check country eligibility/);
  assert.match(history[2].title, /alert test/);
  await scan([]);
  assert.equal((await scan([...jobs,{...job(100003),title:'Revised title'}], {verify:true})).test, false);
  assert.equal(attempts, 3);

  // A definite refusal is safe to retry, an unanswered request is not.
  assert.equal((await scan([job(100005)], {request:async () => new Response(null,{status:429})})).rejected,1);
  assert.equal((await scan([job(100005)])).sent,1);
  const lost = async (...args) => { await request(...args); throw Error('timeout after acceptance'); };
  assert.equal((await scan([job(100006)], {request:lost})).pending,1);
  assert.equal((await scan([job(100006)])).recovered,1);
  assert.equal(attempts,5);
  const crashing = ledger();
  let writes = 0;
  await assert.rejects(scan([job(100007)], {store:{load:crashing.load, save(state) {
    if (++writes === 2) throw Error('interrupted');
    crashing.save(state);
  }}}));
  assert.equal((await scan([])).recovered,1);
  assert.equal((await scan([job(100007)])).sent,0);
  assert.equal(attempts,6);
  assert.equal((await scan([job(100008)], {request:async () => new Response(null,{status:503})})).pending,1);
  const next = await scan([job(100008),job(100009)]);
  assert.equal(next.pending,1);
  assert.equal(next.sent,1);
  assert.equal(attempts,7);
  const later = now + 300_000;
  assert.equal((await scan([job(100008)], {now:later,request:async () => new Response(null,{status:503})})).pending,1);
  assert.equal((await scan([job(100008)], {now:later})).sent,1);
  assert.equal((await scan([job(100008)], {now:later})).sent,0);
  assert.equal(attempts,8);
  assert.doesNotMatch(JSON.stringify(ledger().load()),/Classroom|https:|Learning Designer|mock-topic/);
  console.log('LinkedIn instant delivery passed history, concurrent claims, replay, rejection and crash recovery checks.');
} finally {
  process.chdir(original);
  rmSync(temp,{recursive:true,force:true});
}
