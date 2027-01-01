import assert from 'node:assert/strict';
import { verifyFirst } from '../cloud/notice/first.mjs';
import { applicationHistory, applicationView } from '../src/lib/applicationHistory.ts';
import type { AgentRow } from '../src/lib/agentQueue.ts';
import type { Job } from '../src/types/index.ts';

const date = '2026-03-01T10:14:00.456Z';
const later = '2026-03-02T10:14:00.456Z';
const at = Date.parse(date);
const link = 'https://job-boards.greenhouse.io/academy/jobs/42';
const board = 'https://www.linkedin.com/jobs/view/1234567';
const event = { id: 'one-applied', date, label: 'Application sent — ' + link };
const job: Job = {
  id: 'a', source: 'LinkedIn', company: 'Academy', title: 'Designer', externalId: '1234567',
  url: board, applicationUrl: link, status: 'applied', location: 'Remote', remoteScope: 'unknown',
  remoteEvidence: '', description: '', tags: [], fetchedAt: later, notes: '', research: '',
  contacts: [], timeline: [event], applicationUpdatedAt: date
};
const row: AgentRow = {
  key: 'vacancy', jobId: job.id, uid: 'fixture-owner', company: job.company, title: job.title, url: link,
  started: at - 100, discovered: at - 50, updated: at + 0.125, generation: 'fixture', state: 'confirmed',
  questions: [], answers: {}, token: 'private-test-token', leaseUntil: 0, reason: 'Thank you for applying!'
};
const base = { ...job, applicationUrl: undefined, applyUrl: link, timeline: [] };
const evidence = (patch: Partial<Job> = {}, rows: AgentRow[] = [row]) =>
  applicationHistory([{ ...job, ...patch }], rows)[0]?.evidence;

// The employment pipeline survives feed expiry, score changes and stage moves.
for (const status of ['applied','interview','offer','rejected'] as const) {
  assert.equal(evidence({ status, active: false, expiresAt: date }), 'automated');
  assert.equal(evidence({ status }, []), 'recorded');
  assert.equal(applicationHistory([{ ...base, status }]).length, 1);
}
for (const status of ['new','saved','tailoring','dismissed'] as const) {
  assert.deepEqual(applicationHistory([{ ...base, status }], [row]), []);
  assert.equal(evidence({ status }), 'recorded', 'recorded link survives stage change, receipt needs Pipeline');
}
assert.deepEqual(applicationHistory([{ ...job, opportunityChannel: 'freelance' }], [row]), []);
assert.deepEqual(applicationHistory([], [row]), []);

const older = { ...job, timeline: [{ ...event, date: later }, event, { ...event, date: 'invalid' }], applicationUpdatedAt: later };
const undated = { ...base, id: 'b', url: 'https://example.org/1', applyUrl: undefined,
  firstSeenAt: later, postedAt: later, userStateUpdatedAt: later, applicationUpdatedAt: 'invalid',
  timeline: [{ id: 'pending', date: later, label: 'Application opened' }] };
const recorded = { ...base, id: 'c', url: 'https://example.org/2', applyUrl: undefined, applicationUpdatedAt: later };
const jobs = [older, undated, recorded];
const before = structuredClone(jobs);
const history = applicationHistory(jobs, [row]);
assert.deepEqual(history.map(e => [e.job.id, e.dateKind, e.date]), [
  ['c','recorded',later], ['a','applied',date], ['b','unknown',undefined]
]);
assert.equal(history[1].evidence, 'automated', 'exact timeline protects a later follow-up edit');
assert.equal(history[1].receipt, 'employer');
assert.equal(applicationHistory([base], [row])[0].receipt, undefined, 'manual Applied has no provider or employer receipt');
const emailJob = { ...job, applicationUrl:board };
const emailRow = { ...row, url:board, reason:'Gmail confirmed dispatch of the application.' };
assert.equal(applicationHistory([emailJob], [emailRow])[0].receipt, 'email-provider');
assert.equal(applicationHistory([emailJob], [{ ...emailRow, state:'uncertain' }])[0].receipt, undefined);
assert.equal(applicationHistory([job], [{ ...emailRow, url:link }])[0].receipt, undefined,
  'an email provider receipt cannot verify an unrelated destination');
assert.deepEqual(jobs, before);
assert(!JSON.stringify(history).includes(row.token));
assert.equal(applicationHistory([job])[0].link, link);
assert.equal(applicationHistory([{ ...base, url: 'javascript:bad()', applyUrl: 'https://u:p@employer.test/1' }])[0].link, undefined);

// Reprints share an employer identity. The same title and board can point to
// two genuine requisitions. Unknown portals can place IDs after ? or #.
const alias = { ...job, id: 'alias', url: board, applicationUrl: board, applyUrl: link };
const second = { ...job, id: 'second', applicationUrl: link + '3' };
const direct = { ...job, id: 'third', applicationUrl: 'https://boards.greenhouse.io/academy/jobs/42?ref=2' };
for (const group of [[job, alias, second, direct], [direct, second, alias, job]]) {
  const view = applicationHistory(group, [row]);
  assert.equal(view.length, 2);
  assert.equal(view.find(e => e.evidence === 'automated')?.job.id, job.id);
}
const oldBoard = { ...job, id: 'legacy', applicationUrl: board };
assert.equal(applicationHistory([oldBoard, job])[0].recordCount, 2);
assert.equal(applicationHistory([oldBoard, job]).length, 1, 'unique known source maps to its employer posting');
assert.equal(applicationHistory([oldBoard, job, second]).length, 3, 'a reused board URL cannot join two distinct employers');
const generic = { ...job, id: 'ambiguous', applicationUrl: 'https://other.invalid/apply', url: link };
assert.equal(applicationHistory([generic, { ...generic, id: 'another', url: link+'3' }]).length, 2);
const unknown = ['?job=2','?job=3','#one','#two'].map((suffix, index) =>
  ({ ...job, id: String(index), applicationUrl: 'https://other.invalid/apply' + suffix }));
assert.equal(applicationHistory(unknown).length, 4);

// Copies must share one stage across both views, even if a stale browser
// restores a board record after the employer application has progressed.
const mirrorUrl = 'https://jobicy.com/jobs/12345-academy-designer';
const original = { ...job, applicationAliases: [mirrorUrl], userStateUpdatedAt: date };
const mirror: Job = {
  ...job, id: 'alternate', url: mirrorUrl, applicationUrl: mirrorUrl + '?ref=email',
  timeline: [{ ...event, date: later }], userStateUpdatedAt: later, status: 'interview'
};
const bookmark: Job = { ...base, id: 'bookmark', status: 'saved', userStateUpdatedAt: later };
const draft: Job = { ...base, id: 'draft', status: 'tailoring', applyUrl: link + '4', url: board + '4' };
const closed: Job = { ...job, id: 'closed', status: 'rejected', applicationUrl: link + '5', url: board + '5' };
const proposal: Job = { ...job, id: 'project', opportunityChannel: 'freelance', applicationUrl: link + '6' };
const mixed = [original, mirror, bookmark, draft, closed, proposal, second];
for (const group of [mixed, [...mixed].reverse()]) {
  const view = applicationView(group, [row]);
  assert.equal(view.appliedCount, 1);
  assert.deepEqual(view.pipeline.filter(j => j.status === 'applied'), [second]);
  assert.deepEqual(view.history.filter(e => e.job.status === 'applied').map(e => e.job), [second]);
  assert.deepEqual(view.active.map(j => j.id).sort(), [mirror.id, draft.id, second.id].sort());
  assert.equal(view.history.length, 3);
  assert.equal(view.byId.get(mirror.id)?.date, date, 'the first submission sets the date');
  assert.equal(view.byId.get(mirror.id)?.evidence, 'automated', 'the original receipt survives a stage move');
  assert.equal(view.byId.get(mirror.id)?.receipt, 'employer');
  assert.equal(view.byId.get(mirror.id)?.recordCount, 2, 'bookmarks do not inflate history');
  assert.equal(view.byId.get(mirror.id)?.link, link, 'prefer the verified employer link');
}
assert.equal(applicationView([original, bookmark]).appliedCount, 1);
assert.equal(applicationView([original, mirror, { ...second, applicationAliases: [mirrorUrl] }]).history.length, 3,
  'an ambiguous board alias cannot merge distinct employer requisitions');
assert.equal(applicationView([job, { ...job, id: 'scheduled:a' }]).appliedCount, 1);
assert.equal(applicationView([draft, { ...draft, id: 'scheduled:draft' }]).active.length, 1);
assert.equal(applicationView([draft]).history.length, 0);
assert.equal(applicationView([proposal]).appliedCount, 0);
assert.equal(applicationView([]).appliedCount, 0);

for (const label of ['Assisted application. Employer receipt seen.', 'Sent. Submitted with assistance.']) {
  assert.equal(evidence({timeline:[event, { id:'receipt-confirmation', date, label }]}), 'assisted');
  assert.equal(evidence({timeline:[event, { id:'note', date, label }]}, []), 'recorded');
}
assert.equal(evidence({timeline:[{ id:'selection', date, label:'Application confirmed by employer site' }]}, []), 'assisted');
assert.equal(evidence({}, [{ ...row, answers: { followup: 'reviewed' } }]), 'assisted');
assert.equal(evidence({}, [row, row]), 'recorded');
assert.equal(evidence({}, [row, { ...row, key: 'other', state: 'blocked' }]), 'recorded');
assert.equal(applicationHistory([job, { ...job, id: 'copy' }], [row])[0].evidence, 'recorded');
for (const state of ['queued','preparing','reserved','uncertain','blocked','review','excluded'] as const)
  assert.equal(evidence({}, [{ ...row, state }]), 'recorded');
for (const patch of [{ jobId:'another' }, { company:'Elsewhere' }, { title:'Another' },
  { url:link + '?different' }, { updated:at+1 }, { started:row.discovered }, { discovered:at+2 },
  { reason:'Clicked submit' }, { reason:'Thank you for applying! Check the form for errors.' }])
  assert.equal(evidence({}, [{ ...row, ...patch }]), 'recorded');

// Keep positive receipt cases aligned with the unattended notification verifier.
for (const reason of ['We have received your application and will contact you shortly!',
    'Thank you for applying!', 'Candidatura ricevuta.', 'Application successfully submitted.',
    'Your application was successfully submitted. We’ll contact you if there are next steps.']) {
  const rows = [{ ...row, reason }];
  const { uid, started } = row;
  assert.equal(verifyFirst({ policy:{uid,started}, jobs:[job], rows, uid, started }).verified, true);
  assert.equal(evidence({}, rows), 'automated');
}
assert.equal(evidence({},[{...row,reason:'We have received your application and will contact you shortly! Error.'}]),'recorded');
console.log('Application history passed date, scope, safe links, alias, stage and receipt checks.');
