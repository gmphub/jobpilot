import assert from 'node:assert/strict';
import { useStore } from '../src/store/useStore.ts';
import { AUTO_DRAFT_DEFAULT_MIN_SCORE, hasDraftableDescription, jobsNeedingDraft, planAutoDrafts } from '../src/lib/autoDraft.ts';
import type { Job } from '../src/types/index.ts';

const long = 'We are hiring a learning experience designer to build onboarding programmes, storyboard courses and work with subject-matter experts. '.repeat(4);
const job = (id: string, total: number, over: Partial<Job> = {}): Job => ({
  id, source: 'Test', externalId: id, title: 'Learning Experience Designer', company: `Co ${id}`, location: 'Remote',
  remoteScope: 'worldwide', remoteEvidence: 'Worldwide', url: `https://example.test/${id}`, description: long, tags: [],
  fetchedAt: '2026-12-14T10:00:00.000Z', status: 'new', notes: '', research: '', timeline: [], contacts: [],
  score: { total, components: [], matchedKeywords: [], missingKeywords: [], verdict: '' }, ...over
} as unknown as Job);

const settings = {};
const profile = { ...useStore.getState().profile, name: 'Test Owner' };

// Thresholds and defaults
assert.equal(AUTO_DRAFT_DEFAULT_MIN_SCORE, 70);
assert.deepEqual(jobsNeedingDraft([job('a', 69), job('b', 70), job('c', 95)], settings).map((j) => j.id), ['c', 'b'], 'score >= 70, best first');
assert.deepEqual(jobsNeedingDraft([job('a', 60), job('b', 65)], { autoDraftMinScore: 60 }).map((j) => j.id), ['b', 'a'], 'threshold is configurable');

// Never touches an existing letter, even whitespace-only counts as empty
assert.deepEqual(jobsNeedingDraft([job('a', 90, { coverLetter: 'My own words' })], settings), [], "owner's letter is never overwritten");
assert.equal(jobsNeedingDraft([job('a', 90, { coverLetter: '   ' })], settings).length, 1, 'blank letter counts as none');

// Only open leads, only active
for (const status of ['dismissed', 'rejected', 'applied', 'interview', 'offer', 'tailoring'] as const) {
  assert.deepEqual(jobsNeedingDraft([job('a', 90, { status })], settings), [], `no draft for status ${status}`);
}
assert.equal(jobsNeedingDraft([job('a', 90, { status: 'saved' })], settings).length, 1);
assert.deepEqual(jobsNeedingDraft([job('a', 90, { active: false })], settings), [], 'inactive jobs are skipped');

// Real text only: LinkedIn alert placeholders and snippets are not enough to write from
const placeholder = 'LinkedIn job alert match: Role at Co. The alert email carries no job description — open the posting on LinkedIn for the full text.';
assert.equal(hasDraftableDescription({ description: placeholder }), false);
assert.equal(hasDraftableDescription({ description: 'Short blurb.' }), false);
assert.equal(hasDraftableDescription({ description: long }), true);
assert.deepEqual(jobsNeedingDraft([job('a', 95, { description: placeholder })], settings), []);

// Switch off, and per-scan cap
assert.deepEqual(jobsNeedingDraft([job('a', 95)], { autoDraftLetters: false }), [], 'can be disabled');
const many = Array.from({ length: 12 }, (_, i) => job(`j${i}`, 80 + (i % 5)));
assert.equal(jobsNeedingDraft(many, settings).length, 5, 'at most 5 per scan by default');

// Plan: letter text is produced for the right jobs; blank profile name produces nothing
const plan = planAutoDrafts([job('a', 90), job('b', 50)], profile, settings);
assert.equal(plan.length, 1);
assert.equal(plan[0].id, 'a');
assert.match(plan[0].letter, /Test Owner/);
assert.deepEqual(planAutoDrafts([job('a', 90)], { ...profile, name: '  ' }, settings), [], 'no signature name, no draft');

// Through the real store: saved with a distinguishing timeline label, status untouched, second pass is a no-op
useStore.getState().resetAll();
useStore.setState({ jobs: [job('a', 90), job('b', 40)], profile });
for (const draft of planAutoDrafts(useStore.getState().jobs, useStore.getState().profile, useStore.getState().settings)) {
  useStore.getState().saveCoverLetter(draft.id, draft.letter, 'Cover letter auto-drafted (review before use)');
}
const a = useStore.getState().jobs.find((item) => item.id === 'a')!;
assert.ok(a.coverLetter && a.coverLetter.length > 200);
assert.equal(a.status, 'new', 'drafting never changes pipeline status');
assert.match(a.timeline.at(-1)!.label, /auto-drafted/);
assert.equal(useStore.getState().jobs.find((item) => item.id === 'b')!.coverLetter, undefined);
assert.deepEqual(planAutoDrafts(useStore.getState().jobs, useStore.getState().profile, useStore.getState().settings), [], 'idempotent: drafted jobs are not drafted again');
useStore.getState().saveCoverLetter('a', 'manual');
assert.equal(useStore.getState().jobs.find((item) => item.id === 'a')!.timeline.at(-1)!.label, 'Cover letter drafted', 'default timeline label unchanged');

console.log('auto-draft checks passed');
