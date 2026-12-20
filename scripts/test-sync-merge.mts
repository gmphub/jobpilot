import { strict as assert } from 'node:assert';
import { useStore } from '../src/store/useStore.ts';
import { buildBackupPayload, leanJobsForSync } from '../src/lib/backup.ts';
import type { Job } from '../src/types/index.ts';

const job = (overrides: Partial<Job> = {}): Job => ({
  id: 'board:role-1',
  source: 'Test board',
  externalId: 'role-1',
  title: 'Learning Experience Designer',
  company: 'Example Learning',
  location: 'Remote',
  remoteScope: 'worldwide',
  remoteEvidence: 'Worldwide remote',
  url: 'https://example.test/role-1',
  description: 'Design learning experiences.',
  tags: ['learning'],
  fetchedAt: '2026-12-08T10:00:00.000Z',
  status: 'new',
  notes: '',
  research: '',
  timeline: [],
  contacts: [],
  ...overrides
});

// A fresh browser's placeholder profile must not overwrite an existing profile.
useStore.getState().resetAll();
const placeholderProfile = useStore.getState().profile;
assert.equal(placeholderProfile.updatedAt, '1970-01-01T00:00:00.000Z');
const savedProfile = { ...placeholderProfile, name: 'Existing User', email: 'existing@example.test', updatedAt: '2026-01-01T00:00:00.000Z' };
useStore.getState().mergeRemoteState({ profile: savedProfile });
assert.equal(useStore.getState().profile.name, 'Existing User', 'a fresh default must not outrank a saved profile');

// A confirmed restore is a new edit even if the backup predates the cloud copy.
const newerCloud = { ...savedProfile, name: 'Before restore', updatedAt: '2026-02-01T00:00:00.000Z' };
useStore.getState().mergeRemoteState({ profile: newerCloud });
useStore.getState().importState({ profile: savedProfile });
useStore.getState().mergeRemoteState({ profile: newerCloud });
assert.equal(useStore.getState().profile.name, savedProfile.name, 'restored profile must survive a stale snapshot');
useStore.getState().updateSettings({ theme: 'dark' });
const beforeRestore = { ...useStore.getState().settings, settingsUpdatedAt: '2025-01-01T00:00:00.000Z' };
useStore.getState().importState({ settings: { ...beforeRestore, theme: 'light', settingsUpdatedAt: '2024-01-01T00:00:00.000Z' } });
useStore.getState().mergeRemoteState({ settings: beforeRestore });
assert.equal(useStore.getState().settings.theme, 'light', 'restored preferences survive stale snapshots');
const restoredAt = useStore.getState().profile.updatedAt;
useStore.getState().importState({ profile: { ...useStore.getState().profile, updatedAt: savedProfile.updatedAt } });
assert.equal(useStore.getState().profile.updatedAt, restoredAt, 'unchanged backup cannot rewind the profile clock');
useStore.getState().mergeRemoteState({ profile: { ...newerCloud, updatedAt: '2099-01-01T00:00:00.000Z' } });
assert.equal(useStore.getState().profile.name, newerCloud.name, 'a later remote edit still wins');
for (const malformed of [{}, { version: 999, jobs: [] }, { jobs: [null] }, { profile: { name: 42 } }]) {
  const prior = useStore.getState();
  assert.throws(() => prior.importState(malformed));
  assert.equal(useStore.getState(), prior, 'invalid restore cannot mutate the workspace');
}

useStore.getState().resetAll();
useStore.setState({ cvs: [{ ...useStore.getState().cvs[0], localDataUrl: 'data:application/pdf;base64,private' }] });
const syncProjection = buildBackupPayload({ sync: true });
assert.equal('localDataUrl' in syncProjection.cvs[0], false, 'local CV binaries must not enter the Firebase projection');

const applied = job({
  status: 'applied',
  fetchedAt: '2026-12-08T10:00:00.000Z',
  userStateUpdatedAt: '2026-12-08T10:01:00.000Z',
  applicationUpdatedAt: '2026-12-08T10:01:00.000Z',
  applicationUrl: 'https://example.test/applied',
  timeline: [{ id: 'applied', date: '2026-12-08T10:01:00.000Z', label: 'Application sent' }]
});
useStore.setState({ jobs: [applied] });
useStore.getState().mergeRemoteState({
  jobs: [job({ fetchedAt: '2026-12-08T10:02:00.000Z', status: 'new', timeline: [] })]
});
assert.equal(useStore.getState().jobs[0]?.status, 'applied', 'a newer feed fetch must not undo Applied');
assert.equal(useStore.getState().jobs[0]?.applicationUrl, 'https://example.test/applied', 'application URL must survive a stale remote copy');

useStore.getState().resetAll();
useStore.setState({ jobs: [job()] });
useStore.getState().markJobNotRelevant('board:role-1');
const dismissed = useStore.getState().jobs[0];
assert.equal(dismissed?.status, 'dismissed');
useStore.getState().mergeRemoteState({
  jobs: [job({ fetchedAt: '2026-12-08T10:03:00.000Z', status: 'new', timeline: [] })],
  irrelevantFeedback: useStore.getState().irrelevantFeedback
});
assert.ok(useStore.getState().irrelevantFeedback.some((item) => item.jobId === 'board:role-1'), 'feedback must remain durable');
assert.equal(useStore.getState().jobs.length, 0, 'a feedback-excluded job must stay out of the feed after a scan merge');

useStore.getState().resetAll();
useStore.setState({ jobs: [job({ status: 'applied', applicationUrl: 'https://example.test/old', userStateUpdatedAt: '2026-12-08T10:01:00.000Z' })] });
useStore.getState().markJobApplied('board:role-1', { applicationUrl: 'https://example.test/new' });
const updated = useStore.getState().jobs[0];
assert.equal(updated?.applicationUrl, 'https://example.test/new');
assert.ok(updated?.applicationUpdatedAt, 'application metadata changes must carry mutation evidence');
assert.ok((updated?.timeline.length ?? 0) > 0, 'application metadata changes must be visible in the timeline');

useStore.getState().resetAll();
const employerTarget = job({
  id: 'jobicy:168550', source: 'Jobicy', externalId: '168550',
  url: 'https://jobicy.com/jobs/168550-learning-architect',
  applyUrl: 'https://job-boards.greenhouse.io/codepath/jobs/5322306007',
  userStateUpdatedAt: '2026-12-16T10:00:00.000Z'
});
useStore.setState({ jobs: [employerTarget] });
useStore.getState().mergeRemoteState({
  jobs: [job({ ...employerTarget, applyUrl: undefined, fetchedAt: '2026-12-16T11:00:00.000Z', userStateUpdatedAt: '2026-12-16T09:00:00.000Z' })]
});
assert.equal(useStore.getState().jobs[0]?.applyUrl, 'https://job-boards.greenhouse.io/codepath/jobs/5322306007',
  'owner-saved ATS URL survives a newer source refresh and stale browser snapshot');

useStore.getState().resetAll();
const liveJob = job({ id: 'jobicy:live-1', source: 'Jobicy', externalId: 'live-1' });
const scheduledJob = job({ id: 'scheduled:jobicy-1', source: 'Jobicy', externalId: 'scheduled-1' });
useStore.setState({ jobs: [liveJob, scheduledJob] });
useStore.getState().syncSourceActivity({
  Jobicy: ['jobicy:live-1', 'scheduled:jobicy-1'],
  'Scheduled feed': ['scheduled:jobicy-1']
});
assert.equal(useStore.getState().jobs.every((item) => item.active !== false), true, 'scheduled jobs must remain active under their original source');

useStore.getState().resetAll();
useStore.getState().updateSettings({ theme: 'dark' });
const darkSettings = useStore.getState().settings;
useStore.getState().mergeRemoteState({
  settings: { ...darkSettings, theme: 'light', settingsUpdatedAt: '2026-12-08T09:00:00.000Z' }
});
assert.equal(useStore.getState().settings.theme, 'dark', 'a stale browser must not revert a newer theme');
assert.ok(useStore.getState().settings.settingsUpdatedAt, 'settings mutations must carry conflict evidence');

useStore.getState().resetAll();
const cvB = {
  id: 'cv:test-b',
  label: 'Test CV B',
  category: 'teacher',
  fileName: 'b.pdf',
  isMaster: false,
  profile: 'lxd',
  active: true,
  defaultForCategories: [],
  createdAt: '2026-12-10T10:00:00.000Z',
  updatedAt: '2026-12-10T10:00:00.000Z'
};
const cvA = {
  id: 'cv:test-a',
  label: 'Test CV A',
  category: 'lxd',
  fileName: 'a.pdf',
  isMaster: false,
  profile: 'lxd',
  active: true,
  defaultForCategories: [],
  createdAt: '2026-12-10T10:00:00.000Z',
  updatedAt: '2026-12-10T10:00:00.000Z'
};
useStore.setState({ cvs: [cvA, cvB] });
useStore.getState().removeCv('cv:test-a');
assert.equal(useStore.getState().cvs.some((cv) => cv.id === 'cv:test-a'), false, 'removing a CV removes it locally');
assert.ok(useStore.getState().deletedCvIds.includes('cv:test-a'), 'removing a CV records a tombstone');
useStore.getState().mergeRemoteState({ cvs: [cvA] });
assert.equal(useStore.getState().cvs.some((cv) => cv.id === 'cv:test-a'), false, 'a remote copy of a deleted CV must not resurrect it');
assert.ok(useStore.getState().deletedCvIds.includes('cv:test-a'), 'tombstone survives a remote merge');

// The latest draft and CV win independently. Keep local-only bytes across metadata updates.
const localCv = { ...cvB, profile: savedProfile, localDataUrl: 'data:application/pdf;base64,fixture' };
const draft = { id: 'draft:fixture', jobId: 'fixture', state: 'prepared', updatedAt: cvB.updatedAt };
useStore.setState({ cvs: [localCv], applicationDrafts: { [draft.id]: draft } });
const later = '2026-12-11T09:00:00.000Z';
const earlier = '2026-12-09T09:00:00.000Z';
useStore.getState().mergeRemoteState({
  cvs: [{ ...cvB, profile: savedProfile, updatedAt: later, fileName: 'latest.pdf' }],
  applicationDrafts: { [draft.id]: { ...draft, state: 'created', updatedAt: earlier } }
});
assert.equal(useStore.getState().cvs[0].fileName, 'latest.pdf');
assert.equal(useStore.getState().cvs[0].localDataUrl, localCv.localDataUrl);
assert.equal(useStore.getState().applicationDrafts[draft.id].state, 'prepared');
useStore.getState().mergeRemoteState({
  cvs: [{ ...cvB, profile: savedProfile, updatedAt: earlier }],
  applicationDrafts: { [draft.id]: { ...draft, state: 'submission-uncertain', updatedAt: later } }
});
assert.equal(useStore.getState().cvs[0].fileName, 'latest.pdf');
assert.equal(useStore.getState().applicationDrafts[draft.id].state, 'submission-uncertain');
const explicitFormAnswers = [{ id: 'answer:work-location', question: 'Work location?', answer: 'Europe' }];
const draftWithFormAnswers = { ...draft, formAnswers: explicitFormAnswers, updatedAt: later };
useStore.setState({ applicationDrafts: { [draft.id]: draftWithFormAnswers } });
useStore.getState().mergeRemoteState({
  applicationDrafts: { [draft.id]: { ...draft, updatedAt: earlier } }
});
assert.deepEqual(
  useStore.getState().applicationDrafts[draft.id].formAnswers,
  explicitFormAnswers,
  'application-specific employer answers survive an older cloud draft'
);
assert.deepEqual(
  buildBackupPayload({ sync: true }).applicationDrafts[draft.id].formAnswers,
  explicitFormAnswers,
  'application-specific employer answers are included in backup/sync payload'
);


// Application-specific employer answers are user data and must survive cloud merge and backup.
const appAnswerDraft = {
  id: 'draft:explicit-form-answers',
  jobId: 'job:explicit-form-answers',
  ats: 'lever',
  state: 'prepared',
  formAnswers: [{ id: 'form-answer:1', question: 'Work location?', answer: 'Europe' }],
  answers: [],
  checks: [],
  decision: { selectedCoverLetterId: '', ruleScore: 0, fallback: true, reasons: [], warnings: [] },
  uploads: [],
  evidence: [],
  blockers: [],
  warnings: [],
  selectedReason: '',
  createdAt: '2026-12-17T00:00:00.000Z',
  updatedAt: '2026-12-17T00:00:00.000Z'
};
useStore.setState({ applicationDrafts: { [appAnswerDraft.id]: appAnswerDraft } });
useStore.getState().mergeRemoteState({
  applicationDrafts: {
    [appAnswerDraft.id]: { ...appAnswerDraft, formAnswers: [], updatedAt: '2026-12-16T00:00:00.000Z' }
  }
});
assert.deepEqual(
  useStore.getState().applicationDrafts[appAnswerDraft.id]?.formAnswers,
  appAnswerDraft.formAnswers,
  'a stale remote draft cannot erase application-specific answers'
);
assert.deepEqual(
  buildBackupPayload({ sync: true }).applicationDrafts[appAnswerDraft.id]?.formAnswers,
  appAnswerDraft.formAnswers,
  'application-specific answers are included in backup/sync payload'
);

console.log('sync merge checks passed');

// Excluded source scores are expendable computed data, while user content must survive.
const largeScore = { total: 70, components: [{ reason: 'x'.repeat(2000) }] };
const preservedJob = { id: 'excluded', description: 'source text', score: largeScore, notes: 'owner note', coverLetter: 'owner letter', timeline: [{ id: 'event' }] };
const untouchedJob = { ...preservedJob, id: 'active' };
const lean = leanJobsForSync([preservedJob, untouchedJob], ['excluded']);
assert.equal(lean[0].score, undefined);
assert.equal(lean[0].notes, 'owner note');
assert.equal(lean[0].coverLetter, 'owner letter');
assert.deepEqual(lean[0].timeline, preservedJob.timeline);
assert.deepEqual(lean[1].score, largeScore);
assert.equal(preservedJob.score, largeScore, 'sync projection must not mutate local data');

// Closed jobs keep filtering identity in the synced copy but not their bulky content.
const closedJob = {
  ...preservedJob,
  id: 'closed',
  status: 'dismissed',
  title: 'Old role',
  company: 'Old co',
  fetchedAt: '2026-12-01T00:00:00.000Z',
  userStateUpdatedAt: '2026-12-02T00:00:00.000Z'
};
const openJob = { ...preservedJob, id: 'open', status: 'saved' };
const closedLean = leanJobsForSync([closedJob, openJob], []);
assert.equal(closedLean[0].id, 'closed');
assert.equal(closedLean[0].status, 'dismissed');
assert.equal(closedLean[0].title, 'Old role');
assert.equal(closedLean[0].company, 'Old co');
assert.equal(closedLean[0].fetchedAt, closedJob.fetchedAt);
assert.equal(closedLean[0].userStateUpdatedAt, closedJob.userStateUpdatedAt);
assert.equal(closedLean[0].description, '');
for (const field of ['notes', 'coverLetter', 'timeline', 'score'] as const) {
  assert.equal((closedLean[0] as Record<string, unknown>)[field], undefined, `closed job drops ${field} from the synced copy`);
}
assert.equal(closedJob.notes, 'owner note', 'sync projection must not mutate local data');
assert.equal(openJob.notes, 'owner note');
assert.equal(closedLean[1].notes, 'owner note', 'open jobs keep their notes');
