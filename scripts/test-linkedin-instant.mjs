import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, realpathSync, readFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deliver, refreshFeed } from './linkedin-instant.mjs';
import { requestScan, scanDue } from './scan-dispatch.mjs';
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

// Empty LinkedIn alerts must not starve other job sources. The same guard
// protects both independent timers and checks from active workflows.
const hourly = [...dispatch,'-f','check_freshness=true'];
const stale = {generatedAt:age(55 * 60_000)};
async function heartbeat(snapshot, runs) {
  calls.length = 0;
  return requestScan({feed:snapshot,now,run:async args=>{
    calls.push(args);
    return JSON.stringify(runs);
  }});
}
for (const snapshot of [feed,{generatedAt:age(55 * 60_000 - 1)}]) {
  assert.equal(await heartbeat(snapshot,[]),'feed fresh');
  assert.deepEqual(calls,[]);
}
for (const snapshot of [undefined,{},stale,{generatedAt:age(-1)},{generatedAt:'unreadable'}]) {
  assert.equal(await heartbeat(snapshot,[]),'scan requested');
  assert.deepEqual(calls,[list,hourly]);
}
for (const status of ['in_progress','queued','waiting','pending','requested']) {
  assert.equal(await heartbeat(stale,[runInfo(400_000,status)]),'scan active');
  assert.deepEqual(calls,[list]);
}
await heartbeat(stale,[runInfo(299_999)]);
assert.deepEqual(calls,[list]);
await assert.rejects(heartbeat(stale,[{status:'completed',createdAt:'bad'}]));
assert.deepEqual(calls,[list]);
assert.equal(scanDue(stale,now),true);
assert.equal(scanDue(feed,now),false);

// A second queued run reads main after the first has published. Exercise
// the actual preflight on an isolated checkout with no external commands.
const slot = realpathSync(mkdtempSync(join(tmpdir(),'jobpilot-scan-gate-')));
try {
  const script=join(slot,'scripts/scan-dispatch.mjs');
  const snapshot=join(slot,'public/automation/jobs.json');
  const output=join(slot,'gate');
  mkdirSync(join(slot,'scripts'));
  mkdirSync(join(slot,'public/automation'),{recursive:true});
  copyFileSync(new URL('./scan-dispatch.mjs',import.meta.url),script);
  const gate=()=>execFileSync(process.execPath,[script,'--gate'],{
    cwd:slot,env:{GITHUB_REF:'refs/heads/main',GITHUB_OUTPUT:output},stdio:'pipe'
  });
  gate();
  writeFileSync(snapshot,'invalid');
  gate();
  writeFileSync(snapshot,JSON.stringify({generatedAt:new Date().toISOString()}));
  gate();
  assert.equal(readFileSync(output,'utf8'),'due=true\ndue=true\ndue=false\n');
} finally { rmSync(slot,{recursive:true,force:true}); }

const workflow = file => readFileSync(new URL('../.github/workflows/'+file+'.yml',import.meta.url),'utf8');
const alertWorkflow = workflow('linkedin-instant');
assert.match(alertWorkflow, /needs: notify[\s\S]+!cancelled\(\).*github.event_name != 'push'.*!inputs.verify/);
assert.match(alertWorkflow, /uses: \.\/\.github\/workflows\/scan-heartbeat\.yml/);
assert.match(workflow('scan-heartbeat'), /!startsWith\(github.event.workflow_run.head_commit.message, 'chore\(data\): scheduled feed snapshot'\)/);
assert.match(workflow('job-scan'), /cancel-in-progress: false/);
assert.match(workflow('job-scan'), /github.event_name == 'schedule' \|\| inputs.check_freshness/);
assert.match(workflow('job-scan'), /needs.freshness.outputs.due == 'true'/);
console.log('Hourly fallback passed active-scan checks, cooldown, verified publication and duplicate prevention.');

const scanner = workflow('job-scan');
assert.equal(scanner, readFileSync(new URL('../public/automation/job-scan.yml',import.meta.url),'utf8'));
const step = id => scanner.split(/\n      - /).find(text => text.includes('\n        id: '+id+'\n'));
assert.match(step('notify'), /if: success\(\) && steps\.scan\.outcome == 'success' && steps\.receipts\.outcome == 'success'/);
assert.match(step('scan'), /node scripts\/validate-feed\.mjs data\/jobs\.json[\s\S]+node scripts\/validate-himalayas\.mjs data\/himalayas\.json/);
assert.match(step('publish'), /if: "!cancelled\(\) && steps\.scan\.outcome == 'success' && steps\.current\.outcome == 'success'"/);
assert.doesNotMatch(step('receipts'), /continue-on-error/);
assert.match(scanner, /name: Notify on failure\n        if: failure\(\)/);

// Execute the workflow's actual read-only preflight against a detached push
// while main already contains a later digest. No GitHub or external sender.
const queued = realpathSync(mkdtempSync(join(tmpdir(),'jobpilot-queued-digest-')));
try {
  const run = (cmd, ...args) => execFileSync(cmd, args, {cwd:queued,stdio:'pipe',encoding:'utf8',
    env:{ PATH:process.env.PATH, HOME:queued, GITHUB_STEP_SUMMARY:join(queued,'summary'), GIT_CONFIG_NOSYSTEM:'1', GIT_ALLOW_PROTOCOL:'file' }});
  const localGit = (...args) => run('git',...args);
  const runStep = id => run('bash','-eo','pipefail','-c',step(id)
    .match(/^        run: \|\n((?:          [^\n]*\n|\n)+)/m)[1].replace(/^          /gm,''));
  const save = (path, data) => writeFileSync(join(queued,path),JSON.stringify(data));
  const read = path => JSON.parse(readFileSync(join(queued,path),'utf8'));
  localGit('init','-b','main');
  localGit('config','user.name','JobPilot test');
  localGit('config','user.email','test@example.invalid');
  localGit('remote','add','origin',queued);
  for (const dir of ['public/automation','scripts','data']) mkdirSync(join(queued,dir),{recursive:true});
  for (const file of ['scripts/validate-feed.mjs','public/automation/scan.mjs'])
    copyFileSync(new URL('../'+file,import.meta.url),join(queued,file));
  const at = delta => new Date(Date.now() - delta).toISOString();
  const published = {generatedAt:at(3 * 3_600_000), minScore:40, fetched:1, eligible:0, count:0, unknownRemoteCount:0,
    unknownRemoteCandidates:0, sourceErrorCount:0, sourceErrors:[], sources:[{name:'Board',status:'ok',count:1}],
    jobs:[], unknownRemoteJobs:[]};
  for (const snapshot of [{...published,generatedAt:at(86_400_000)}, published]) {
    const date = snapshot.generatedAt.slice(0,10);
    save('public/automation/jobs.json',snapshot);
    save('public/automation/last-digest-jobs.json',snapshot);
    save('public/automation/last-digest.json',{date,at:snapshot.generatedAt});
    localGit('add','public','scripts');
    localGit('commit','-m','Receipt '+date);
  }
  localGit('checkout','--detach','HEAD~1');
  save('data/jobs.json',{...published,generatedAt:at(0)});
  runStep('current');
  assert.match(readFileSync(join(queued,'summary'),'utf8'), /Hourly feed overdue/);
  runStep('receipts');
  assert.deepEqual(read('data/previous-jobs.json'),published);
  assert.equal(read('data/last-digest.json').at,published.generatedAt);
  save('data/jobs.json',published);
  assert.throws(() => runStep('current'), /Feed must advance/);
  localGit('checkout','main');
  save('public/automation/last-digest.json',{date:'invalid'});
  localGit('commit','-am','Incomplete receipt');
  localGit('checkout','--detach','HEAD~1');
  save('data/jobs.json',{...published,generatedAt:at(0)});
  runStep('current');
  assert.throws(() => runStep('receipts'));
  localGit('checkout','main');
  save('public/automation/curated-jobs.json',[]);
  localGit('add','public');
  localGit('commit','-m','New source revision');
  localGit('checkout','--detach','HEAD~1');
  assert.throws(() => runStep('current'), /Source revision changed/);
} finally { rmSync(queued,{recursive:true,force:true}); }
console.log('Queued scan guards passed missing scan, main receipt, stale publication, bad state and changed-source checks.');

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
  const jobs = [job(100000),job(100001),job(100002,300001),job(100003),job(100003),{...job(100004),remoteScope:'unknown',tags:['LinkedIn Easy Apply']}];
  assert.deepEqual(await scan(jobs, {verify:true}), {matches:6,skipped:4,sent:2,recovered:0,rejected:0,pending:0,test:true});
  assert.equal(history[0].click, job(100003).url);
  assert.equal(history[0].message, 'Classroom\nLearning Designer\nEurope (Remote)\n' + job(100003).url);
  assert.match(history[1].message, /Check country eligibility/);
  assert.match(history[1].message, /Easy Apply shown in alert/);
  assert.equal((await scan([job(100004)])).sent,0,'badge changes must not repeat a notification');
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
