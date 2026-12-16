import assert from 'node:assert/strict';
import { jobChangedAt, mergeJobState, useStore } from '../src/store/useStore.ts';
import { mergeJobs } from '../src/lib/firebaseSync.ts';
import {
  AUTO_DRAFT_DEFAULT_MIN_SCORE,
  AUTO_DRAFT_LABEL,
  AUTO_DRAFT_PER_DAY,
  autoDraftedAt,
  autoDraftedTodayCount,
  coverLetterAuthor,
  hasDraftableDescription,
  hasUserCoverLetter,
  isEmptyCoverLetter,
  jobsNeedingDraft,
  planAutoDrafts
} from '../src/lib/autoDraft.ts';
import type { Job } from '../src/types/index.ts';

const long = 'We are hiring a learning experience designer to build onboarding programmes, storyboard courses and work with subject-matter experts. '.repeat(4);
const job = (id: string, total: number, over: Partial<Job> = {}): Job => ({
  id, source: 'Test', externalId: id, title: 'Learning Experience Designer', company: `Co ${id}`, location: 'Remote',
  remoteScope: 'worldwide', remoteEvidence: 'Worldwide', url: `https://example.test/${id}`, description: long, tags: [],
  fetchedAt: '2026-12-14T10:00:00.000Z', status: 'new', notes: '', research: '', timeline: [], contacts: [],
  score: { total, components: [], matchedKeywords: [], missingKeywords: [], verdict: '' }, ...over
} as unknown as Job);

/** Attach the (untyped, machine-only) auto-draft bookkeeping stamp a drafted job carries. */
const withBookkeeping = (job: Job, autoDraftAt?: string): Job =>
  autoDraftAt === undefined ? job : ({ ...job, autoDraftAt } as Job);

const settings = {};
const profile = { ...useStore.getState().profile, name: 'Test Owner' };

// Thresholds and defaults
assert.equal(AUTO_DRAFT_DEFAULT_MIN_SCORE, 70);
assert.deepEqual(jobsNeedingDraft([job('a', 69), job('b', 70), job('c', 95)], settings).map((j) => j.id), ['c', 'b'], 'score >= 70, best first');
assert.deepEqual(jobsNeedingDraft([job('a', 60), job('b', 65)], { autoDraftMinScore: 60 }).map((j) => j.id), ['b', 'a'], 'threshold is configurable');

// Never touches an existing letter, even whitespace-only counts as empty
assert.deepEqual(jobsNeedingDraft([job('a', 90, { coverLetter: 'My own words and my own letter' })], settings), [], "owner's letter is never overwritten");
assert.equal(jobsNeedingDraft([job('a', 90, { coverLetter: '   ' })], settings).length, 1, 'blank letter counts as none');

// Empty means missing, blank, whitespace-only, or a known stub — the hybrid rule: under the
// floor a slot is only a stub when it matches the fixed set, so a short letter the owner wrote
// on purpose is never mistaken for an empty slot.
for (const value of [undefined, '', '   \n\t ', 'Your Name', 'your name', 'YOUR NAME', 'Dear']) {
  assert.equal(isEmptyCoverLetter(value), true, `empty slot: ${JSON.stringify(value)}`);
  assert.equal(hasUserCoverLetter({ coverLetter: value }), false, `not a user letter: ${JSON.stringify(value)}`);
}
assert.equal(isEmptyCoverLetter('A real letter with plenty of words in it'), false, 'a real letter is never treated as empty');
assert.equal(jobsNeedingDraft([job('a', 90, { coverLetter: 'Your Name' })], settings).length, 1, 'the placeholder slot is drafted');
assert.equal(jobsNeedingDraft([job('a', 90, { coverLetter: 'Your name, sincerely' })], settings).length, 1, 'a stub is drafted, never read as the owner letter');

// A short-but-real owner letter survives: below the floor the stub set decides, and this is not in it
const shortOwnerLetter = 'My own letter for this job';
assert.equal(shortOwnerLetter.replace(/\s/g, '').length, 21);
assert.equal(isEmptyCoverLetter(shortOwnerLetter), false, 'a short real letter is not empty');
assert.equal(hasUserCoverLetter({ coverLetter: shortOwnerLetter }), true, 'a short real letter is the owner text');
assert.deepEqual(jobsNeedingDraft([job('a', 90, { coverLetter: shortOwnerLetter })], settings), [], 'a short real letter is never overwritten');

// The regression the length floor caused: a deliberately short letter the owner typed
const briefOwnerLetter = 'My own words';
assert.equal(briefOwnerLetter.replace(/\s/g, '').length, 10);
assert.equal(isEmptyCoverLetter(briefOwnerLetter), false, 'a 10-char letter the owner wrote is not empty');
assert.equal(hasUserCoverLetter({ coverLetter: briefOwnerLetter }), true, 'it is owner text, not a stub');
assert.deepEqual(jobsNeedingDraft([job('a', 90, { coverLetter: briefOwnerLetter })], settings), [], 'a short owner letter is never drafted over');
assert.deepEqual(planAutoDrafts([job('a', 90, { coverLetter: briefOwnerLetter })], profile, settings), [], 'no draft is planned over a short owner letter');

// Below the floor only the fixed stub set counts as empty
const dearStub = 'Dear';
assert.equal(dearStub.replace(/\s/g, '').length, 4);
assert.equal(isEmptyCoverLetter(dearStub), true, 'a bare greeting is empty');
const signedStub = 'Your name, sincerely';
assert.equal(signedStub.replace(/\s/g, '').length, 18);
assert.equal(isEmptyCoverLetter(signedStub), true, 'the seeded placeholder with a valediction is empty');
assert.equal(jobsNeedingDraft([job('a', 90, { coverLetter: dearStub })], settings).length, 1, 'a stub slot is drafted');
assert.equal(jobsNeedingDraft([job('a', 90, { coverLetter: signedStub })], settings).length, 1, 'a stub slot is drafted');

// Non-string input is an empty slot, never a throw (a slot restored from a bad backup)
for (const value of [null, 42, {}, [], true] as unknown[]) {
  assert.equal(isEmptyCoverLetter(value as unknown as string), true, `non-string slot is empty: ${JSON.stringify(value)}`);
}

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

// Switch off, and per-day cap
assert.deepEqual(jobsNeedingDraft([job('a', 95)], { autoDraftLetters: false }), [], 'can be disabled');
const many = Array.from({ length: 12 }, (_, i) => job(`j${i}`, 80 + (i % 5)));
assert.equal(jobsNeedingDraft(many, settings).length, 5, 'at most 5 per UTC day by default');

// Malformed input is skipped or clamped, never thrown
assert.deepEqual(planAutoDrafts([job('a', 90)], undefined as unknown as typeof profile, settings), [], 'missing profile is skipped, no throw');
assert.deepEqual(planAutoDrafts([job('a', 90)], profile, undefined as unknown as typeof settings), [], 'missing settings are skipped, no throw');
assert.deepEqual(planAutoDrafts('nope' as unknown as Job[], profile, settings), [], 'malformed job list is skipped, no throw');
assert.equal(jobsNeedingDraft([job('a', 90)], { autoDraftMinScore: -5 }).length, 1, 'negative min score clamps to 0');
assert.equal(jobsNeedingDraft([job('a', 90)], { autoDraftMinScore: Number.NaN }).length, 1, 'NaN min score falls back to the default');
assert.equal(jobsNeedingDraft([job('a', 90)], { autoDraftMinScore: 'high' as unknown as number }).length, 1, 'non-numeric min score falls back to the default');

// Per-DAY budget: what was already drafted today, in any browser, is persisted bookkeeping
assert.equal(AUTO_DRAFT_PER_DAY, 5);
const now = new Date('2026-12-15T12:00:00.000Z');
const draftedToday = (id: string, at: string) => withBookkeeping(job(id, 90, { coverLetter: 'already drafted machine text' }), at);
assert.equal(autoDraftedTodayCount([draftedToday('a', '2026-12-15T09:00:00.000Z'), draftedToday('b', '2026-12-14T23:30:00.000Z')], now), 1, 'only the same UTC day counts, in any timezone');
assert.equal(
  planAutoDrafts([draftedToday('a', '2026-12-15T09:00:00.000Z'), ...Array.from({ length: 9 }, (_, i) => job(`n${i}`, 80 + i))], profile, settings, now).length,
  4,
  'the day budget is 5 minus what today already drafted'
);
const spent = Array.from({ length: 5 }, (_, i) => draftedToday(`d${i}`, `2026-12-15T0${i}:00:00.000Z`));
assert.deepEqual(planAutoDrafts([...spent, job('x', 99)], profile, settings, now), [], 'once the day budget is spent, nothing more is drafted');

// Obsolete stamps are not budget spent: a stamp whose letter the owner edited or cleared no
// longer describes a draft on offer, so it cannot deadlock drafting until midnight.
const ownerEditedToday = withBookkeeping(job('edit', 90, {
  coverLetter: 'the owner rewrote this draft today',
  userStateUpdatedAt: '2026-12-15T10:00:00.000Z'
}), '2026-12-15T09:00:00.000Z');
const clearedToday = withBookkeeping(job('cleared', 90, {
  coverLetter: '',
  userStateUpdatedAt: '2026-12-15T11:00:00.000Z'
}), '2026-12-15T09:30:00.000Z');
assert.equal(coverLetterAuthor(ownerEditedToday), 'user', 'a draft the owner rewrote reads as owner text again');
assert.equal(coverLetterAuthor(clearedToday), 'none', 'a cleared slot reads as empty again');
assert.equal(autoDraftedTodayCount([ownerEditedToday, clearedToday], now), 0, 'stamps on owner-edited or cleared letters do not count');
assert.deepEqual(
  planAutoDrafts([ownerEditedToday, clearedToday, job('fresh', 95)], profile, settings, now).map((draft) => draft.id),
  ['fresh', 'cleared'],
  'an obsolete stamp frees the day budget: the cleared slot is drafted again, the rewritten one is not'
);
assert.equal(autoDraftedTodayCount([draftedToday('a', '2026-12-15T09:00:00.000Z'), ...spent, job('fresh', 95)], now), 6, 'only machine-owned stamps count, whatever the total');

// Plan: letter text is produced for the right jobs; blank profile name produces nothing
const plan = planAutoDrafts([job('a', 90), job('b', 50)], profile, settings);
assert.equal(plan.length, 1);
assert.equal(plan[0].id, 'a');
assert.match(plan[0].letter, /Test Owner/);
assert.deepEqual(planAutoDrafts([job('a', 90)], { ...profile, name: '  ' }, settings), [], 'no signature name, no draft');

// Who wrote the letter: machine stamp vs owner mutation
const ownerWords = 'the words the owner wrote himself';
assert.equal(coverLetterAuthor(job('r', 90, { coverLetter: ownerWords, userStateUpdatedAt: '2026-12-15T10:00:00.000Z' })), 'user');
assert.equal(coverLetterAuthor(withBookkeeping(job('r', 90, { coverLetter: ownerWords, userStateUpdatedAt: '2026-12-15T10:00:00.000Z' }), '2026-12-15T12:00:00.000Z')), 'auto');
assert.equal(coverLetterAuthor(withBookkeeping(job('r', 90, { coverLetter: ownerWords, userStateUpdatedAt: '2026-12-15T13:00:00.000Z' }), '2026-12-15T12:00:00.000Z')), 'user', 'a draft the owner then edited is the owner letter again');
assert.equal(coverLetterAuthor(job('r', 90, { coverLetter: '  ' })), 'none');

// Auto-draft bookkeeping never counts as a user mutation for the cross-browser clock
assert.equal(
  jobChangedAt({ userStateUpdatedAt: '2026-12-15T08:00:00.000Z', timeline: [{ id: 'z', date: '2026-12-15T12:00:00.000Z', label: AUTO_DRAFT_LABEL }] }),
  '2026-12-15T08:00:00.000Z',
  'auto-draft timeline entries never count as a user mutation'
);
assert.equal(jobChangedAt({ timeline: [{ id: 'z', date: '2026-12-15T08:00:00.000Z', label: 'Cover letter drafted' }] }), '2026-12-15T08:00:00.000Z', 'real timeline entries still count');

// H1: the merge must never let an auto-drafted letter clobber the owner's letter
const owner = job('h1', 90, {
  coverLetter: 'The letter I wrote in another browser',
  userStateUpdatedAt: '2026-12-15T10:00:00.000Z',
  timeline: [{ id: 'h1-u', date: '2026-12-15T10:00:00.000Z', label: 'Cover letter drafted' }]
});
const staleDraft = withBookkeeping(job('h1', 90, {
  coverLetter: 'Dear Madam or Sir, machine text',
  fetchedAt: '2026-12-15T12:00:00.000Z',
  timeline: [{ id: 'h1-a', date: '2026-12-15T12:00:00.000Z', label: AUTO_DRAFT_LABEL }]
}), '2026-12-15T12:00:00.000Z');
const mergedH1 = mergeJobState(owner, staleDraft);
assert.equal(mergedH1.coverLetter, 'The letter I wrote in another browser', "the owner's letter beats a stale auto-draft push");
assert.equal(autoDraftedAt(mergedH1), undefined, "the losing draft's bookkeeping is dropped with it");
assert.equal(mergedH1.userStateUpdatedAt, '2026-12-15T10:00:00.000Z', 'the user-mutation clock stays the owner');

// An empty slot may be filled by the other side's draft, bookkeeping and all
const emptySlot = job('fill', 90, { status: 'saved', userStateUpdatedAt: '2026-12-15T09:00:00.000Z' });
const incomingDraft = withBookkeeping(job('fill', 90, { coverLetter: 'Dear Madam or Sir, machine text' }), '2026-12-15T11:00:00.000Z');
const filled = mergeJobState(emptySlot, incomingDraft);
assert.equal(filled.coverLetter, 'Dear Madam or Sir, machine text', 'an empty slot is filled by the other side draft');
assert.equal(autoDraftedAt(filled), '2026-12-15T11:00:00.000Z', 'the bookkeeping travels with the letter');
assert.equal(filled.status, 'saved', 'merging a draft never changes pipeline status');

// A placeholder letter never beats the owner letter
assert.equal(mergeJobState(owner, job('h1', 90, { coverLetter: 'YOUR NAME', fetchedAt: '2026-12-15T13:00:00.000Z' })).coverLetter, 'The letter I wrote in another browser');

// Two letters of the same kind resolve by when they were written
const older = job('two', 90, { coverLetter: 'my older letter that I wrote', userStateUpdatedAt: '2026-12-15T08:00:00.000Z' });
const newer = job('two', 90, { coverLetter: 'my newer letter that I wrote', userStateUpdatedAt: '2026-12-15T09:00:00.000Z' });
assert.equal(mergeJobState(older, newer).coverLetter, 'my newer letter that I wrote', 'two owner letters resolve by the user clock');
assert.equal(mergeJobState(newer, older).coverLetter, 'my newer letter that I wrote', 'regardless of which side it arrives on');

// Through the real store: saved with a distinguishing timeline label, status untouched, second pass is a no-op
useStore.getState().resetAll();
useStore.setState({ jobs: [job('a', 90), job('b', 40)], profile });
for (const draft of planAutoDrafts(useStore.getState().jobs, useStore.getState().profile, useStore.getState().settings)) {
  useStore.getState().saveCoverLetter(draft.id, draft.letter, AUTO_DRAFT_LABEL, true);
}
const a = useStore.getState().jobs.find((item) => item.id === 'a')!;
assert.ok(a.coverLetter && a.coverLetter.length > 200);
assert.equal(a.status, 'new', 'drafting never changes pipeline status');
assert.match(a.timeline.at(-1)!.label, /auto-drafted/);
assert.equal(a.userStateUpdatedAt, undefined, 'a machine draft never moves the user-mutation clock');
assert.ok(autoDraftedAt(a), 'a machine draft stamps its bookkeeping');
assert.equal(coverLetterAuthor(a), 'auto', 'the stamped job reads back as machine-drafted');
assert.equal(useStore.getState().jobs.find((item) => item.id === 'b')!.coverLetter, undefined);
assert.deepEqual(planAutoDrafts(useStore.getState().jobs, useStore.getState().profile, useStore.getState().settings), [], 'idempotent: drafted jobs are not drafted again');
// The owner edit must be strictly newer than the machine stamp, or the ownership read is a
// same-millisecond race: wait for the clock to tick before saving the owner's text.
await new Promise((resolve) => setTimeout(resolve, 5));
useStore.getState().saveCoverLetter('a', 'manual text the owner typed');
assert.equal(useStore.getState().jobs.find((item) => item.id === 'a')!.timeline.at(-1)!.label, 'Cover letter drafted', 'default timeline label unchanged');
assert.equal(useStore.getState().jobs.find((item) => item.id === 'a')!.coverLetter, 'manual text the owner typed');
assert.equal(coverLetterAuthor(useStore.getState().jobs.find((item) => item.id === 'a')!), 'user', 'once the owner edits, the letter is the owner again');
useStore.getState().saveCoverLetter('a', 'machine attempt', AUTO_DRAFT_LABEL, true);
assert.equal(useStore.getState().jobs.find((item) => item.id === 'a')!.coverLetter, 'manual text the owner typed', 'an auto-draft save never overwrites existing text');
// The same guard through the store for a deliberately short owner letter: the save path reads
// the same emptiness rule, so a 10-char letter the owner typed survives an auto-draft save.
await new Promise((resolve) => setTimeout(resolve, 5));
useStore.getState().saveCoverLetter('a', briefOwnerLetter);
useStore.getState().saveCoverLetter('a', 'machine attempt on a short slot', AUTO_DRAFT_LABEL, true);
assert.equal(useStore.getState().jobs.find((item) => item.id === 'a')!.coverLetter, briefOwnerLetter, 'the store guard keeps a short owner letter');
assert.equal(coverLetterAuthor(useStore.getState().jobs.find((item) => item.id === 'a')!), 'user', 'a short owner letter still reads as owner text');

// Through the real sync merge: a letter the owner wrote locally survives a stale remote snapshot
useStore.getState().resetAll();
useStore.setState({
  jobs: [job('m', 90, {
    coverLetter: 'my own letter for this role',
    coverLetterTone: 'warm',
    userStateUpdatedAt: '2026-12-15T10:00:00.000Z',
    timeline: [{ id: 'm1', date: '2026-12-15T10:00:00.000Z', label: 'Cover letter drafted' }]
  })],
  profile
});
useStore.getState().mergeRemoteState({
  jobs: [withBookkeeping(job('m', 90, {
    coverLetter: 'Dear Madam or Sir, machine text here',
    fetchedAt: '2026-12-15T12:00:00.000Z',
    timeline: [{ id: 'm2', date: '2026-12-15T12:00:00.000Z', label: AUTO_DRAFT_LABEL }]
  }), '2026-12-15T12:00:00.000Z')]
});
assert.equal(useStore.getState().jobs.find((item) => item.id === 'm')!.coverLetter, 'my own letter for this role', 'mergeRemoteState keeps the owner letter');

// A locally set tone is not dropped when the winning side has none: the tone travels with the
// letter when that side has one, and otherwise falls back to the user mutation and the local copy.
const toneLocal = job('t', 90, { coverLetter: 'my older local letter text', coverLetterTone: 'warm', userStateUpdatedAt: '2026-12-15T08:00:00.000Z' });
const toneRemote = job('t', 90, { coverLetter: 'my newer remote letter text', coverLetterTone: undefined, userStateUpdatedAt: '2026-12-15T09:00:00.000Z' });
assert.equal(mergeJobState(toneLocal, toneRemote).coverLetter, 'my newer remote letter text');
assert.equal(mergeJobState(toneLocal, toneRemote).coverLetterTone, 'warm', 'a locally set tone survives a winning letter that has none');
assert.equal(mergeJobState(toneLocal, { ...toneRemote, coverLetterTone: 'direct' }).coverLetterTone, 'direct', 'the tone travels with the winning letter when it has one');
assert.equal(mergeJobState({ ...toneLocal, coverLetterTone: undefined }, toneRemote).coverLetterTone, undefined, 'no tone anywhere stays none');

// Through the save path (Firebase saveWorkspace merge): a stale device must not push its
// auto-draft letter over the owner's letter, nor make the owner letter read as machine-written.
const staleDevice = withBookkeeping(job('save', 90, {
  status: 'saved',
  coverLetter: 'Dear Madam or Sir, machine text',
  fetchedAt: '2026-12-15T12:00:00.000Z',
  userStateUpdatedAt: '2026-12-15T11:00:00.000Z',
  notes: 'stale device note',
  timeline: [{ id: 'save-stale', date: '2026-12-15T11:00:00.000Z', label: 'Saved to pipeline' }]
}), '2026-12-15T12:00:00.000Z');
const cloudOwner = job('save', 90, {
  coverLetter: 'The letter the owner wrote in another browser',
  coverLetterTone: 'warm',
  fetchedAt: '2026-12-15T09:00:00.000Z',
  userStateUpdatedAt: '2026-12-15T10:00:00.000Z',
  notes: 'the owner note',
  timeline: [{ id: 'save-owner', date: '2026-12-15T10:00:00.000Z', label: 'Cover letter drafted' }]
});
const saved = mergeJobs([staleDevice], [cloudOwner]);
assert.equal(saved.length, 1);
assert.equal(saved[0].coverLetter, 'The letter the owner wrote in another browser', 'the save path keeps the owner letter over a stale auto-draft');
assert.equal(autoDraftedAt(saved[0]), undefined, 'the losing draft stamp is dropped with its letter on the save path');
assert.equal(coverLetterAuthor(saved[0]), 'user', 'the owner letter does not inherit the stale stamp');
assert.equal(saved[0].coverLetterTone, 'warm', 'the tone travels with the winning letter');
assert.equal(saved[0].status, 'saved', 'the other user fields still follow the last mutation');
assert.equal(saved[0].notes, 'stale device note', 'the other user fields still follow the last mutation');

// The mirror save path: the owner letter in the saving browser must not inherit a newer
// fetchedAt side's stamp, which would misread it as machine-written on the next merge.
const ownerLocal = job('save2', 90, {
  coverLetter: 'The letter the owner wrote locally today',
  fetchedAt: '2026-12-15T10:00:00.000Z',
  userStateUpdatedAt: '2026-12-15T10:00:00.000Z',
  timeline: [{ id: 'save2-local', date: '2026-12-15T10:00:00.000Z', label: 'Cover letter drafted' }]
});
const staleRemote = withBookkeeping(job('save2', 90, {
  coverLetter: 'Dear Madam or Sir, machine text again',
  fetchedAt: '2026-12-15T12:00:00.000Z',
  userStateUpdatedAt: '2026-12-15T08:00:00.000Z',
  timeline: [{ id: 'save2-remote', date: '2026-12-15T12:00:00.000Z', label: AUTO_DRAFT_LABEL }]
}), '2026-12-15T12:00:00.000Z');
const saved2 = mergeJobs([ownerLocal], [staleRemote]);
assert.equal(saved2[0].coverLetter, 'The letter the owner wrote locally today', 'the owner letter survives a stale remote draft on the save path');
assert.equal(autoDraftedAt(saved2[0]), undefined, 'the fetch-newer side cannot graft its stamp onto the owner letter');
assert.equal(coverLetterAuthor(saved2[0]), 'user', 'the saved owner letter still reads as the owner text');


// The direct employer ATS destination is owner-managed state, not feed metadata.
// A newer job-board refresh must not erase the saved Greenhouse URL on Firestore save.
const atsSource = job('ats-target', 90, {
  url: 'https://jobicy.com/jobs/168550-learning-architect',
  applyUrl: 'https://job-boards.greenhouse.io/codepath/jobs/5322306007',
  fetchedAt: '2026-12-16T10:00:00.000Z',
  userStateUpdatedAt: '2026-12-16T10:00:00.000Z'
});
const newerBoardRefresh = job('ats-target', 90, {
  url: 'https://jobicy.com/jobs/168550-learning-architect',
  applyUrl: undefined,
  fetchedAt: '2026-12-16T12:00:00.000Z',
  userStateUpdatedAt: '2026-12-16T09:00:00.000Z'
});
const atsMerged = mergeJobs([atsSource], [newerBoardRefresh]);
assert.equal(
  atsMerged[0].applyUrl,
  'https://job-boards.greenhouse.io/codepath/jobs/5322306007',
  'Firestore merge preserves the owner-saved employer ATS destination'
);

console.log('auto-draft checks passed');