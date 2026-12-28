import assert from 'node:assert/strict';
import { applicationInbox } from '../src/lib/applicationInbox.ts';
import type { Job } from '../src/types/index.ts';

type Snapshot = NonNullable<Parameters<typeof applicationInbox>[1]>;
type Row = Snapshot['rows'][number];
const uid = 'fixture-owner';
const policy = { uid, started: 100, enabled: true, filterKey: 'scope', generation: 'current' };
const base: Job = {
  id: 'scheduled:linkedin:1234567', source: 'LinkedIn alert', externalId: '1234567',
  company: 'Academy', title: 'Instructional Designer', url: 'https://www.linkedin.com/jobs/view/1234567',
  location: 'Remote', remoteScope: 'unknown', remoteEvidence: '', status: 'new',
  description: '', tags: [], fetchedAt: '2026-12-28T11:00:00Z', notes: '', research: '', timeline: [], contacts: []
};
const employer = 'https://job-boards.greenhouse.io/academy/jobs/42';
const verified = { ...base, applyUrl: employer };
const alias = { ...base, id: 'other', url: 'https://boards.greenhouse.io/academy/jobs/42?ref=mail' };
const other = { ...base, id: 'third', url: 'https://job-boards.greenhouse.io/academy/jobs/43' };
const raw = { ...base, id: 'ux:1', source: 'UX Jobs', url: 'https://jobs.uxjobs.io/jobs/designer-abc/' };
const duplicate = { ...raw, id: 'scheduled:ux:1' };
const row = (state: Row['state'], overrides: Partial<Row> = {}): Row => ({
  key: 'vacancy', jobId: base.id, uid, started: policy.started, company: base.company,
  title: base.title, url: base.url, state, ...overrides
});
const queue = (rows: Row[], patch: Partial<Snapshot> = {}): Snapshot =>
  ({ uid, policy, scope: policy.filterKey, rows, covered: new Set<string>(), ...patch });
const select = (jobs: Job[], snapshot?: Snapshot) => applicationInbox(jobs, snapshot).select(jobs);

for (const state of ['confirmed','excluded','reserved','uncertain'] as const) {
  const snapshot = queue([row(state, { url: employer, started: 50 })], { policy: null });
  const inbox = applicationInbox([verified, alias, other], snapshot);
  assert.deepEqual(inbox.select([verified, alias, other]), [other], state + ' survives grant change across ATS aliases');
  assert.equal(inbox.receipts, Number(state === 'reserved' || state === 'uncertain'));
  assert.equal(inbox.progress + inbox.review, 0);
}
for (const state of ['queued', 'preparing', 'blocked', 'review'] as const) {
  const inbox = applicationInbox([base], queue([row(state)]));
  assert.deepEqual(inbox.select([base]), []);
  assert.equal(inbox.progress, Number(['queued','preparing'].includes(state)));
  assert.equal(inbox.review, Number(['blocked','review'].includes(state)));
  assert.deepEqual(select([base], queue([row(state, { started: 99 })])), [base]);
  assert.deepEqual(select([base], queue([row(state, { uid: 'not-this-owner' })])), [base]);
  assert.deepEqual(select([base], queue([row(state)], { policy: { ...policy, uid: 'another' } })), [base]);
}
for (const state of ['queued','preparing'] as const) {
  assert.deepEqual(select([base], queue([row(state)], { policy: { ...policy, enabled: false } })), [base]);
  assert.deepEqual(select([base], queue([row(state)], { scope: 'different' })), [base]);
}
const upgraded = queue([row('blocked')]);
assert.deepEqual(select([verified], upgraded), [verified], 'stale LinkedIn warning must not hide a verified employer target');
assert.deepEqual(select([verified], queue([row('blocked', { url: employer })])), []);
assert.deepEqual(select([{ ...other, id: base.id }], upgraded), [{ ...other, id: base.id }], 'a reused ID is insufficient');
assert.deepEqual(select([raw], queue([row('blocked', { jobId: raw.id, url: raw.url, title: 'Old title' })])), []);
assert.deepEqual(select([duplicate], queue([row('blocked', { jobId: raw.id, url: raw.url })])), []);
const dismiss = { ...raw, status: 'dismissed' as const };
assert.deepEqual(select([dismiss, duplicate]), [], 'a dismissed scheduled copy must not return under another ID');
assert.deepEqual(applicationInbox([dismiss, duplicate]).select([dismiss, duplicate], true), [dismiss]);
assert.deepEqual(select([duplicate, raw]), [duplicate]);
assert.deepEqual(select([duplicate, { ...raw, status: 'applied' }]), []);
assert.deepEqual(select([{ ...raw, applicationUrl: raw.url }]), []);
const differentQuery = { ...duplicate, url: raw.url + '?job=2' };
assert.deepEqual(select([dismiss, differentQuery]), [differentQuery], 'unknown boards must retain queries');
const reimport = { ...duplicate, manualImportAt: '2026-12-28T11:00:15Z' };
assert.deepEqual(select([dismiss, reimport]), [reimport], 'manual re-import remains actionable');
const proposal = { ...base, opportunityChannel: 'freelance' as const };
assert.deepEqual(select([proposal], upgraded), [proposal]);
assert.deepEqual(select([base]), [base], 'manual view does not require the private queue');
const covered = applicationInbox([base], queue([row('blocked')], { covered: new Set(['vacancy']) }));
assert.equal(covered.summary, '');
const mixed = applicationInbox([], queue([row('queued'),row('review'),row('reserved'),row('uncertain')]));
assert.equal(mixed.summary, '1 in progress · 1 for daily review · 2 receipts to check');
console.log('Application inbox passed alias, scope, lock, review, dismissal, upgrade and manual checks.');
