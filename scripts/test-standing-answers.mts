import assert from 'node:assert/strict';
import { draftReady, prepareApplicationDraft } from '../src/lib/applicationAssistant.ts';
import { DEFAULT_STANDING_ANSWERS, authorisationDetail, standingAnswersOf } from '../src/lib/standingAnswers.ts';
import { STARTER_JOBS } from '../src/lib/starterJobs.ts';
import { selectionBlock } from '../src/lib/selectedSubmission.ts';
import { useStore } from '../src/store/useStore.ts';
import type { CVAsset, Job } from '../src/types/index.ts';

const profile = { ...useStore.getState().profile, name: 'Test Owner', email: 'owner@example.org' };
const cv: CVAsset = {
  id: 'cv', label: 'Master', category: 'lxd', fileName: 'master.pdf', active: true, isMaster: true,
  defaultForCategories: ['lxd'], profile, createdAt: '', updatedAt: ''
} as unknown as CVAsset;
const base = STARTER_JOBS.find((job) => job.remoteScope === 'worldwide')!;
const make = (over: Partial<Job>): Job => ({ ...base, id: `t-${Math.random()}`, applicationUrl: undefined, ...over }) as Job;
const draftFor = (job: Job, standing?: Parameters<typeof prepareApplicationDraft>[7]) =>
  prepareApplicationDraft(job, profile, [cv], undefined, undefined, undefined, [], standing);
const status = (draft: ReturnType<typeof draftFor>, key: string) => draft.checks.find((c) => c.key === key)?.status;

// Defaults are the owner's decisions, and old saved settings without the field get them too
assert.deepEqual(standingAnswersOf({}), DEFAULT_STANDING_ANSWERS);
assert.deepEqual(DEFAULT_STANDING_ANSWERS, { locationEligibility: 'pass', workAuthorisation: 'no', sponsorshipRequired: true, salaryNotStated: 'proceed' });
assert.deepEqual(standingAnswersOf({ standingAnswers: { locationEligibility: 'ask', workAuthorisation: 'yes', sponsorshipRequired: false, salaryNotStated: 'ask' } }), { locationEligibility: 'ask', workAuthorisation: 'yes', sponsorshipRequired: false, salaryNotStated: 'ask' });
assert.deepEqual(standingAnswersOf({ standingAnswers: { locationEligibility: 'bogus', workAuthorisation: 7, sponsorshipRequired: 'x', salaryNotStated: null } as never }), DEFAULT_STANDING_ANSWERS, 'corrupt saved values fall back safely');

for (const value of ['needs-input', 'blocker'] as const) {
  const saved = standingAnswersOf({ standingAnswers: { locationEligibility: value, workAuthorisation: 'no', sponsorshipRequired: true } });
  assert.notEqual(saved.locationEligibility, 'pass', `legacy ${value} must not silently become pass`);
  assert.notEqual(status(draftFor(make({ remoteScope: 'region' }), saved), 'location'), 'pass');
}

const standing = DEFAULT_STANDING_ANSWERS;

// Without standing answers the old behaviour is unchanged (nothing is decided for the owner)
const legacy = draftFor(make({ remoteScope: 'worldwide', salary: undefined }));
assert.equal(status(legacy, 'workAuthorization'), 'needs-user-input');
assert.equal(draftReady(legacy), false);

// With them, a worldwide remote posting needs zero decisions
const worldwide = draftFor(make({ remoteScope: 'worldwide', salary: undefined }), standing);
assert.equal(worldwide.checks.every((check) => check.status === 'pass'), true, JSON.stringify(worldwide.checks.filter((c) => c.status !== 'pass')));
assert.equal(worldwide.state, 'ready-for-approval');
assert.equal(draftReady(worldwide), false, 'answers are approved by the Apply click, not beforehand');
assert.equal(draftReady({ ...worldwide, answers: worldwide.answers.map((a) => ({ ...a, approved: true })) }), true, 'once the click approves them, nothing else is outstanding');
assert.match(worldwide.checks.find((c) => c.key === 'workAuthorization')!.detail, /Your standing answer: not authorised.*sponsorship required/);

// Region / unclear-but-remote scopes pass only while the owner says so
for (const scope of ['region', 'unknown'] as const) {
  assert.equal(status(draftFor(make({ remoteScope: scope }), standing), 'location'), 'pass', scope);
  assert.equal(status(draftFor(make({ remoteScope: scope }), { ...standing, locationEligibility: 'ask' }), 'location'), 'needs-user-input', `${scope} asks when switched off`);
}

// Country-limited and on-site postings are blockers no matter what
for (const scope of ['country', 'onsite'] as const) {
  const blocked = draftFor(make({ remoteScope: scope }), standing);
  assert.equal(status(blocked, 'location'), 'blocker', scope);
  assert.equal(draftReady(blocked), false);
  assert.ok(blocked.blockers.length > 0);
}

// Work authorisation: asks again only when the owner wants to be asked
assert.equal(status(draftFor(make({ remoteScope: 'worldwide' }), { ...standing, workAuthorisation: 'ask' }), 'workAuthorization'), 'needs-user-input');
assert.equal(status(draftFor(make({ remoteScope: 'worldwide' }), { ...standing, workAuthorisation: 'yes', sponsorshipRequired: false }), 'workAuthorization'), 'pass');
assert.match(authorisationDetail({ ...standing, workAuthorisation: 'yes', sponsorshipRequired: false }), /authorised to work; sponsorship not required/);

// Salary: not-stated proceeds only by the owner's choice; a stated salary always passes
assert.equal(status(draftFor(make({ remoteScope: 'worldwide', salary: undefined }), { ...standing, salaryNotStated: 'ask' }), 'salary'), 'needs-user-input');
assert.equal(status(draftFor(make({ remoteScope: 'worldwide', salary: '€60k' }), { ...standing, salaryNotStated: 'ask' }), 'salary'), 'pass');

// A duplicate application is never waved through by a standing answer
const duplicate = draftFor(make({ remoteScope: 'worldwide' }), standing);
const existing = make({ remoteScope: 'worldwide', status: 'applied', applicationUrl: 'https://example.test/x', url: duplicate ? base.url : base.url, title: base.title, company: base.company, externalId: base.externalId });
const dup = prepareApplicationDraft(make({ remoteScope: 'worldwide', url: base.url, externalId: base.externalId, title: base.title, company: base.company }), profile, [cv], undefined, undefined, undefined, [existing], standing);
assert.equal(status(dup, 'duplicateApplication'), 'blocker');
assert.equal(draftReady(dup), false);

// The single Apply button enables with zero prior approvals: the click itself is the approval
const lever = make({ remoteScope: 'worldwide', salary: undefined, url: 'https://jobs.lever.co/acme/11111111-1111-1111-1111-111111111111', status: 'new' });
const ready = draftFor(lever, standing);
assert.equal(ready.answers.every((a) => !a.approved), true, 'nothing is pre-approved');
assert.equal(selectionBlock(lever, ready, cv, [lever]), undefined, 'Apply is enabled with no extra clicks');
assert.match(selectionBlock(lever, draftFor(lever), cv, [lever]) ?? '', /resolve all required checks/, 'without standing answers it still asks');
assert.match(selectionBlock(make({ remoteScope: 'onsite', url: lever.url, status: 'new' }), draftFor(make({ remoteScope: 'onsite', url: lever.url, status: 'new' }), standing), cv, []) ?? '', /resolve all required checks|Check the Pipeline/, 'on-site jobs stay blocked');

console.log('standing answers checks passed');
