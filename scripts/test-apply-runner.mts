import assert from 'node:assert/strict';
import vm from 'node:vm';
import { spawnSync } from 'node:child_process';
import { createServer } from 'node:net';
import { cvFromAsset, fieldsFromProfile, normalizeAnswers, parseDataUrl, pickCv, toBase64 } from '../runner/input.mts';
import { attachToBrowser, cdpEndpoint, cdpHost, cdpPort, chooseDeskContext, endpointIsOpen, launchArgs, launchCommand, portIsOpen, profileDir, startBrowser, withTimeout } from '../runner/launcher.mts';
import type { BrowserContext, Page } from 'playwright';
import { buildExtrasScript } from '../runner/extras.mts';
import { bestMatcher, buildMatchers, scoreOption } from '../runner/match.mts';
import { looksLikeLoginWall, nextTexts, reviewTexts, submitSelectors, submitTexts } from '../runner/ats.mts';
import { hostOf, upsertSiteEntry } from '../runner/sites.mts';
import { answersFromDraft, coverLetterFromDraft, findDraft, mergeAnswers } from '../runner/draft.mts';
import { confirmationEvidence, detectConfirmation } from '../runner/confirm.mts';
import { applyOutcomeToBackup } from '../runner/outcome.mts';
import { toIsoDate } from '../runner/widgets.mts';
import { chooseSavedResume, waitMessage } from '../runner/selected.mts';
import type { ApplicationDraft, CVAsset } from '../src/types';

const cvs = [
  { id: 'cv:a', label: 'Learning Experience Design', isMaster: true, active: true, localDataUrl: 'data:application/pdf;base64,QUJD', fileName: 'lxd.pdf' },
  { id: 'cv:b', label: 'Instructional Design', active: true, localDataUrl: 'data:application/pdf;base64,REVG', fileName: 'id.pdf' },
  { id: 'cv:c', label: 'Cloud only', active: true, storageUrl: 'https://example.com/c.pdf' },
  { id: 'cv:d', label: 'Inactive', active: false }
] as unknown as CVAsset[];

assert.equal(pickCv(cvs)?.id, 'cv:a', 'master CV wins by default');
assert.equal(pickCv(cvs, 'master')?.id, 'cv:a');
assert.equal(pickCv(cvs, 'cv:b')?.id, 'cv:b', 'id selector');
assert.equal(pickCv(cvs, 'Instructional Design')?.id, 'cv:b', 'label selector');
assert.equal(pickCv(cvs, 'id.pdf')?.id, 'cv:b', 'filename selector');
assert.equal(pickCv(cvs, 'cv:d'), undefined, 'inactive CVs are never picked');
assert.equal(pickCv([]), undefined);

assert.deepEqual(parseDataUrl('data:application/pdf;base64,QUJD'), { mime: 'application/pdf', base64: 'QUJD' });
assert.equal(parseDataUrl('https://example.com/c.pdf'), null, 'cloud URL is not local bytes');
assert.equal(parseDataUrl(undefined), null);

assert.equal(cvFromAsset(cvs[0])?.base64, 'QUJD');
assert.equal(cvFromAsset(cvs[0])?.fileName, 'lxd.pdf');
assert.equal(cvFromAsset(cvs[2]), undefined, 'cloud-only asset has no local bytes');

const fields = fieldsFromProfile(
  { name: ' Gian Mario ', email: 'e@x', phone: ' 1 ', location: 'Rome', linkedin: 'li', portfolio: 'p' },
  { email: ' override@x ' }
);
assert.equal(fields.name, 'Gian Mario');
assert.equal(fields.firstName, 'Gian');
assert.equal(fields.lastName, 'Mario');
assert.equal(fields.email, 'override@x');
assert.equal(fields.phone, '1');
assert.equal(fields.portfolio, 'p');

assert.equal(toBase64(new Uint8Array([65, 66, 67])), 'QUJD');

assert.deepEqual(
  normalizeAnswers({ ' Country of residence ': ' Italy ', empty: '  ', bad: 3, yes: 'Yes' }),
  { 'Country of residence': 'Italy', yes: 'Yes' },
  'answers keep only non-empty strings and trim them'
);
assert.deepEqual(normalizeAnswers(null), {});
assert.deepEqual(normalizeAnswers(['no']), {});

const extras = buildExtrasScript({ answers: { Country: 'Italy', tricky: 'a "b" } c' } });
new vm.Script(extras); // must stay syntactically valid for any answer text
assert.ok(extras.includes('__jobpilotExtrasReport'), 'extras report is exposed for the runner');

const matchers = buildMatchers({ 'Country of residence': 'Italy', 'legally authorized': 'Yes' });
assert.equal(bestMatcher('Country of residence', matchers)?.answer, 'Italy', 'exact question label');
assert.equal(bestMatcher('Please enter your country of residence', matchers)?.answer, 'Italy', 'label contains the key');
assert.equal(bestMatcher('Are you legally authorized to work?', matchers)?.answer, 'Yes', 'token overlap on the key');
assert.equal(bestMatcher('What is your favourite colour?', matchers), null, 'unrelated questions do not match');
assert.equal(bestMatcher('Do you identify as transgender?', buildMatchers({ Gender: 'Male' })), null, '"gender" does not match "transgender"');
assert.equal(bestMatcher('Gender', buildMatchers({ Gender: 'Male' }))?.answer, 'Male', 'the plain Gender label still matches');
assert.equal(scoreOption('Italy', 'Italy'), 10);
assert.equal(scoreOption('Italy (Remote)', 'Italy'), 6, 'prefix option');
assert.equal(scoreOption('Yes', 'Yes'), 10);
assert.equal(scoreOption('No', 'Yes'), 0);
assert.equal(scoreOption('Non-binary', 'No'), 0, 'short answers need a word boundary');
assert.ok(scoreOption('No, not a veteran', 'No') > 0, 'a real prefix still matches');

assert.ok(submitSelectors('greenhouse').includes('#submit_app'), 'greenhouse submit selector');
assert.deepEqual(submitSelectors('unknown'), ['button[type="submit"]']);
assert.ok(submitTexts().includes('submit application'));
assert.ok(nextTexts().includes('next'));
assert.ok(reviewTexts().length > 0);

const draft = {
  id: 'd1',
  jobId: 'job-1',
  coverLetter: ' Dear team ',
  answers: [
    { label: 'Country', value: 'Italy', requiresApproval: false },
    { label: 'Authorized to work?', value: 'Yes', requiresApproval: true, approved: true },
    { label: 'Salary expectation', value: '50k', requiresApproval: true },
    { label: 'Empty', value: '  ', requiresApproval: false }
  ]
} as unknown as ApplicationDraft;
assert.equal(findDraft({ d1: draft }, 'job-1')?.id, 'd1', 'draft found by job id');
assert.equal(findDraft({ d1: draft }, 'd1')?.id, 'd1', 'draft found by its own id');
assert.equal(findDraft(undefined, 'd1'), undefined);
const fromDraft = answersFromDraft(draft);
assert.deepEqual(fromDraft.answers, { Country: 'Italy', 'Authorized to work?': 'Yes' }, 'approved/non-sensitive answers only');
assert.equal(fromDraft.skipped.length, 1);
assert.equal(fromDraft.skipped[0].label, 'Salary expectation');
assert.equal(coverLetterFromDraft(draft), 'Dear team');
assert.equal(coverLetterFromDraft(undefined), undefined);
assert.deepEqual(mergeAnswers({ a: '1', b: '2' }, { b: '3' }), { a: '1', b: '3' }, 'explicit answers win');

assert.equal(detectConfirmation('Thank you for applying! Your application was received.'), true);
assert.equal(detectConfirmation('We have received your application.'), true);
assert.equal(detectConfirmation('Please complete the form to continue'), false);
assert.equal(detectConfirmation(undefined), false);
assert.ok(confirmationEvidence('Thanks! Thank you for your application.') !== undefined);

const outcomeBackup = {
  applicationDrafts: {
    d1: {
      id: 'd1', jobId: 'job-1', state: 'approved', updatedAt: 'old', ats: 'generic',
      evidence: [{ id: 'e1', kind: 'field', label: 'x', source: 'profile', confidence: 'high', capturedAt: 'old' }],
      answers: [], checks: [], decision: {}, uploads: [], blockers: [], warnings: [], selectedReason: '', createdAt: 'old'
    }
  },
  jobs: [{ id: 'job-1', status: 'new', timeline: [], title: 'Role' }]
} as unknown as Parameters<typeof applyOutcomeToBackup>[0];
const outcome = { jobId: 'job-1', url: 'https://x', at: '2026-12-12T00:00:00Z', ats: 'greenhouse', result: 'confirmed' as const, evidence: 'Thank you for appl', pageUrl: 'https://x/done' };
const updated = applyOutcomeToBackup(outcomeBackup, outcome);
assert.equal(updated.applicationDrafts?.d1.state, 'confirmed');
assert.equal(updated.applicationDrafts?.d1.evidence.length, 2);
assert.equal(updated.applicationDrafts?.d1.evidence[1].kind, 'confirmation');
assert.equal(updated.jobs?.[0].status, 'applied');
assert.equal(updated.jobs?.[0].timeline.length, 1);
assert.equal(outcomeBackup.applicationDrafts?.d1.state, 'approved', 'input backup is not mutated');
const uncertain = applyOutcomeToBackup(outcomeBackup, { ...outcome, result: 'submission-uncertain', evidence: null });
assert.equal(uncertain.applicationDrafts?.d1.state, 'submission-uncertain');
assert.equal(uncertain.jobs?.[0].status, 'new', 'uncertain submission does not mark the job applied');
assert.equal(uncertain.applicationDrafts?.d1.evidence[1].confidence, 'low');
const orphan = applyOutcomeToBackup(outcomeBackup, { ...outcome, jobId: null });
assert.equal(orphan.jobs?.[0].status, 'new', 'no job touched without a job id');

assert.equal(toIsoDate('2027-01-15'), '2027-01-15');
assert.equal(toIsoDate('15/01/2027'), '2027-01-15', 'day-first when the day is > 12');
assert.equal(toIsoDate('01/15/2027'), '2027-01-15', 'month-first when the second number is > 12');
assert.equal(toIsoDate('03/04/2027'), null, 'ambiguous day/month is never guessed');
assert.equal(toIsoDate('January 2027'), null);

assert.equal(looksLikeLoginWall('Sign in to continue'), true);
assert.equal(looksLikeLoginWall('Create an account to apply'), true);
assert.equal(looksLikeLoginWall('Sign in and upload your resume'), false, 'a real form is not a wall');
assert.equal(looksLikeLoginWall('Learning Architect application'), false);

// The human-wait receipt states the wait that actually applies, never a constant (#209).
assert.equal(
  waitMessage(1_800_000),
  'Prepared, but not submitted within 30 minutes. Nothing was sent.',
  'the default wait reads as before'
);
assert.equal(waitMessage(600_000), 'Prepared, but not submitted within 10 minutes. Nothing was sent.');
assert.equal(
  waitMessage(7_200_000),
  'Prepared, but not submitted within 120 minutes. Nothing was sent.',
  'a two-hour wait is not stated as 30 minutes'
);
assert.equal(waitMessage(90_000), 'Prepared, but not submitted within 2 minutes. Nothing was sent.', 'rounded, not truncated');
assert.equal(
  waitMessage(1500),
  'Prepared, but not submitted within 1 minute. Nothing was sent.',
  'a sub-minute wait is never stated as 0'
);
assert.equal(waitMessage(0), 'Prepared, but not submitted within 1 minute. Nothing was sent.');

// The LinkedIn saved-resume pick (#210): the exact name first, then a normalised name, then a single
// saved resume. Anything else stops the run, and no file is ever uploaded to LinkedIn.
assert.deepEqual(
  chooseSavedResume('Sample.pdf', [
    { index: 0, name: 'Sample.pdf' },
    { index: 1, name: 'Other CV.pdf' }
  ]),
  { kind: 'exact' },
  'a resume saved under the exact name is used unchanged'
);
const normalised = chooseSavedResume('Sample_CV.pdf', [
  { index: 0, name: 'sample cv.pdf' },
  { index: 1, name: 'Other CV.pdf' }
]);
assert.equal(normalised.kind, 'substitute', 'case, spaces and underscores are ignored');
assert.equal('resume' in normalised ? normalised.resume.index : -1, 0, 'the normalised name is preferred');
assert.equal('why' in normalised ? normalised.resume.name : '', 'sample cv.pdf');
const onlyOne = chooseSavedResume('Sample.pdf', [{ index: 0, name: 'Gian Mario Pintus CV.pdf' }]);
assert.equal(onlyOne.kind, 'substitute', 'a single saved resume is the only unambiguous choice');
assert.equal('why' in onlyOne ? onlyOne.why : '', 'the only resume saved on LinkedIn');
const ambiguous = chooseSavedResume('Sample.pdf', [
  { index: 0, name: 'Gian Mario Pintus CV.pdf' },
  { index: 1, name: 'Other CV.pdf' }
]);
assert.equal(ambiguous.kind, 'blocked', 'several differently named resumes are never guessed between');
assert.match('message' in ambiguous ? ambiguous.message : '', /named "Sample\.pdf"/);
assert.match('message' in ambiguous ? ambiguous.message : '', /rename the CV in JobPilot/);
assert.match('message' in ambiguous ? ambiguous.message : '', /save this resume on LinkedIn/);
assert.equal(chooseSavedResume('Sample.pdf', []).kind, 'blocked', 'no saved resume at all also stops the run');

assert.equal(hostOf('https://job-boards.greenhouse.io/codepath/jobs/1'), 'job-boards.greenhouse.io');
assert.equal(hostOf('nonsense'), 'nonsense');
const registry = upsertSiteEntry({}, { host: 'a.com', url: 'https://a.com', lastResult: 'filled', note: 'account x' });
assert.equal(registry['a.com'].lastResult, 'filled');
const mergedRegistry = upsertSiteEntry(registry, { host: 'a.com', url: 'https://a.com/2', lastResult: 'confirmed' });
assert.equal(mergedRegistry['a.com'].note, 'account x', 'note survives later runs');
assert.equal(mergedRegistry['a.com'].lastResult, 'confirmed');
assert.equal(registry['a.com'].lastResult, 'filled', 'registry input is not mutated');

// The launcher that opens the one window the owner signs into (runner/start-browser.command).
// Every value is driven by the environment, so the defaults are asserted by unsetting it.
const launcherKeys = [
  'JOBPILOT_CDP_ENDPOINT',
  'JOBPILOT_CDP_PORT',
  'JOBPILOT_PROFILE',
  'JOBPILOT_BROWSER_PATH',
  'JOBPILOT_BROWSER_CHANNEL'
] as const;
const launcherEnv = { ...process.env };
for (const key of launcherKeys) delete process.env[key];
delete process.env.JOBPILOT_CDP_PORT;
delete process.env.JOBPILOT_PROFILE;
delete process.env.JOBPILOT_BROWSER_PATH;
delete process.env.JOBPILOT_BROWSER_CHANNEL;
assert.equal(cdpPort(), 9222, 'the debugging port defaults to 9222');
assert.equal(cdpEndpoint(), 'http://127.0.0.1:9222');
assert.match(profileDir(), /\.cache\/jobpilot-playwright$/, 'the launcher opens the runner profile');
assert.deepEqual(launchArgs().slice(-1), ['https://gmphub.github.io/jobpilot/'], 'the window opens on JobPilot');
assert.equal(
  launchArgs()[0],
  '--remote-debugging-port=9222',
  'an ordinary window becomes attachable through the debugging port'
);
assert.equal(launchArgs()[1], `--user-data-dir=${profileDir()}`);
process.env.JOBPILOT_CDP_PORT = 'not-a-number';
assert.equal(cdpPort(), 9222, 'a nonsense port falls back instead of NaN');
process.env.JOBPILOT_CDP_PORT = '9333';
assert.equal(cdpEndpoint(), 'http://127.0.0.1:9333', 'JOBPILOT_CDP_PORT moves the port');
assert.equal(launchArgs()[0], '--remote-debugging-port=9333', 'JOBPILOT_CDP_PORT opens the launcher port too');
delete process.env.JOBPILOT_CDP_PORT;
process.env.JOBPILOT_CDP_ENDPOINT = 'http://127.0.0.1:9444/';
assert.equal(cdpEndpoint(), 'http://127.0.0.1:9444', 'an explicit endpoint wins and a trailing slash is dropped');
assert.equal(cdpPort(), 9444, 'the endpoint names the port the runner reports');
assert.equal(cdpHost(), '127.0.0.1', 'the endpoint names the host the runner checks');
assert.equal(launchArgs()[0], '--remote-debugging-port=9444', 'the endpoint opens the launcher on the same port');
process.env.JOBPILOT_CDP_PORT = '9333';
assert.equal(cdpPort(), 9444, 'an explicit endpoint wins over a conflicting JOBPILOT_CDP_PORT');
assert.equal(cdpEndpoint(), 'http://127.0.0.1:9444', 'the attach target is not moved by the conflicting port');
assert.equal(launchArgs()[0], '--remote-debugging-port=9444', 'the launcher opens the attach port, not the conflicting one');
delete process.env.JOBPILOT_CDP_PORT;
process.env.JOBPILOT_CDP_ENDPOINT = 'https://cdp.example.test';
assert.equal(cdpPort(), 443, 'a scheme default port is the target port');
assert.equal(cdpHost(), 'cdp.example.test');
assert.equal(launchArgs()[0], '--remote-debugging-port=443', 'launch and attach share the same resolved port');
assert.throws(() => startBrowser(), /not this machine/, 'a remote endpoint never opens a local window');
process.env.JOBPILOT_CDP_ENDPOINT = 'http://127.0.0.1:9444';
process.env.JOBPILOT_PROFILE = '/tmp/jobpilot-laucher-profile';
assert.equal(profileDir(), '/tmp/jobpilot-laucher-profile');
process.env.JOBPILOT_BROWSER_PATH = '/tmp/not-a-real-browser';
assert.equal(launchCommand(), '/tmp/not-a-real-browser ' + launchArgs().join(' '), 'the dry run prints the real command');
assert.equal(await portIsOpen(1), false, 'a closed port is reported closed, so the runner falls back');
assert.equal(await endpointIsOpen('http://127.0.0.1:1'), false, 'a closed endpoint is not reachable');
assert.equal(await attachToBrowser('http://127.0.0.1:1'), undefined, 'no browser: the caller launches its own');

// Attached mode picks the context that owns the JobPilot tab, not blindly contexts()[0].
const fakeContext = (urls: string[]) => {
  const context = { pages: () => pages } as unknown as BrowserContext;
  const pages = urls.map((url) => ({ url: () => url, context: () => context }) as unknown as Page);
  return context;
};
const emptyCtx = fakeContext([]);
const blankCtx = fakeContext(['about:blank']);
const jobPilotCtx = fakeContext(['about:blank', 'https://gmphub.github.io/jobpilot/apply/x']);
const picked = chooseDeskContext([emptyCtx, blankCtx, jobPilotCtx]);
assert.equal(picked?.context, jobPilotCtx, 'the context owning the JobPilot tab wins over contexts()[0]');
assert.equal(picked?.existing?.url(), 'https://gmphub.github.io/jobpilot/apply/x');
const pickedNonEmpty = chooseDeskContext([emptyCtx, blankCtx]);
assert.equal(pickedNonEmpty?.context, blankCtx, 'with no JobPilot tab, a context with a real page is preferred');
assert.equal(chooseDeskContext([]), undefined, 'no contexts means no window to attach to');

// Bounded waits: a stalled browser promise rejects with its explicit message instead of hanging.
assert.equal(await withTimeout(Promise.resolve('ok'), 100, 'never'), 'ok', 'withTimeout passes through a normal result');
const timeoutStarted = Date.now();
await assert.rejects(
  () => withTimeout(new Promise(() => {}), 50, 'bounded wait expired'),
  /bounded wait expired/,
  'withTimeout rejects with the caller message'
);
assert.ok(Date.now() - timeoutStarted < 1000, 'withTimeout respects its deadline');

// A reachable port that never completes the CDP handshake fails explicitly and bounded instead of
// returning undefined (which used to trigger a second browser launch on the same profile).
const silentSockets: import('node:net').Socket[] = [];
const silentServer = createServer((socket) => silentSockets.push(socket));
await new Promise<void>((done) => silentServer.listen(0, '127.0.0.1', done));
const silentPort = (silentServer.address() as { port: number }).port;
const silentEndpoint = `http://127.0.0.1:${silentPort}`;
try {
  assert.equal(await endpointIsOpen(silentEndpoint), true, 'the silent endpoint accepts TCP connections');
  const startedAt = Date.now();
  await assert.rejects(
    () => attachToBrowser(silentEndpoint, { timeoutMs: 250 }),
    /listening but did not accept the runner within 250ms/,
    'a reachable but non-CDP endpoint reports an explicit bounded error'
  );
  assert.ok(Date.now() - startedAt < 3000, 'the CDP attach timeout is bounded');
} finally {
  for (const socket of silentSockets) socket.destroy();
  await new Promise<void>((done) => silentServer.close(() => done()));
}
for (const key of launcherKeys) {
  const value = launcherEnv[key];
  if (value === undefined) delete process.env[key];
  else process.env[key] = value;
}

// The one-click launcher (runner/jobpilot-apply.command): with JOBPILOT_LAUNCHER_DRY_RUN=1 it
// prints the command it would run WITHOUT opening Edge, for both paths — nothing listening (it
// would open the sign-in window first) and something listening (it would just attach).
const freeTestPort = () =>
  new Promise<number>((done) => {
    const server = createServer();
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as { port: number };
      server.close(() => done(port));
    });
  });
const dryRunLauncher = async (env: Record<string, string>) => {
  const childEnv = { ...process.env, ...env };
  // The port under test is named by JOBPILOT_CDP_PORT alone unless the case sets an endpoint.
  if (!('JOBPILOT_CDP_ENDPOINT' in env)) delete childEnv.JOBPILOT_CDP_ENDPOINT;
  return spawnSync('bash', ['runner/jobpilot-apply.command'], { encoding: 'utf8', env: childEnv });
};
// The Edge preflight is skipped by naming another channel; the dry run opens no browser either way.
const dryRunBase = { JOBPILOT_LAUNCHER_DRY_RUN: '1', JOBPILOT_BROWSER_CHANNEL: 'chromium' };

// Path 1: nothing is listening, so the launcher would open the sign-in window first, then attach.
const closedPort = await freeTestPort();
const dryClosed = await dryRunLauncher({ ...dryRunBase, JOBPILOT_CDP_PORT: String(closedPort) });
assert.equal(dryClosed.status, 0, dryClosed.stderr);
assert.match(dryClosed.stdout, /would start the runner with: .*runner\/selected\.mts/, 'the runner command is printed');
assert.match(
  dryClosed.stdout,
  new RegExp(`no browser on port ${closedPort}: it would open the JobPilot window first`),
  'the closed-port path says the window would be opened first: ' + dryClosed.stdout
);
assert.match(dryClosed.stdout, /would open the browser with: .*--remote-debugging-port=/, 'the browser command is printed too');
assert.ok(
  dryClosed.stdout.includes(`--remote-debugging-port=${closedPort}`),
  'the browser command carries the port under test'
);

// Path 2: something is already listening, so the launcher would attach straight away.
const openPort = await freeTestPort();
const listener = createServer();
await new Promise<void>((done) => listener.listen(openPort, '127.0.0.1', done));
try {
  const dryOpen = await dryRunLauncher({ ...dryRunBase, JOBPILOT_CDP_PORT: String(openPort) });
  assert.equal(dryOpen.status, 0, dryOpen.stderr);
  assert.match(dryOpen.stdout, /would start the runner with: .*runner\/selected\.mts/, 'the runner command is printed');
  assert.match(
    dryOpen.stdout,
    new RegExp(`a browser is already listening on port ${openPort}: the runner would attach to it`),
    'the listening path says the runner would attach: ' + dryOpen.stdout
  );
} finally {
  await new Promise<void>((done) => listener.close(() => done()));
}

// An explicit endpoint wins over JOBPILOT_CDP_PORT in the shell launcher too.
const endpointPort = await freeTestPort();
const conflictingPort = await freeTestPort();
const dryEndpoint = await dryRunLauncher({
  ...dryRunBase,
  JOBPILOT_CDP_ENDPOINT: `http://127.0.0.1:${endpointPort}`,
  JOBPILOT_CDP_PORT: String(conflictingPort)
});
assert.equal(dryEndpoint.status, 0, dryEndpoint.stderr);
assert.match(
  dryEndpoint.stdout,
  new RegExp(`no browser on port ${endpointPort}: it would open the JobPilot window first`),
  'the endpoint port is the one checked: ' + dryEndpoint.stdout
);
assert.ok(!dryEndpoint.stdout.includes(`port ${conflictingPort}`), 'the conflicting port is never used');
console.log('One-click launcher dry runs: both paths print the chosen command and open nothing.');

console.log('Apply runner checks passed: field mapping, CV selection, data-URL parsing, base64, answers, extras script, question matching, ATS signals, draft answers, confirmation detection, outcome write-back, widget dates, login wall, site registry, human-wait message, LinkedIn saved-resume pick, launcher endpoint/profile/command, one-click launcher dry runs.');
