import { applicationView } from '../src/lib/applicationHistory.ts';
import { strict as assert } from 'node:assert';
import { useStore, mergeJobState, scoreSingle } from '../src/store/useStore.ts';
import { buildBackupPayload, leanJobsForSync, SYNC_DRAFT_BYTE_CAP } from '../src/lib/backup.ts';
import { mergeApplicationDrafts } from '../src/lib/workspaceData.ts';
import { mergeJobs, mergeSyncPayload } from '../src/lib/firebaseSync.ts';
import { applicationBoardKey, posting } from '../src/lib/posting.ts';
import { availableJobs } from '../src/lib/scoring.ts';
import { isSubmitted, submittedVacancies } from '../src/lib/vacancy.ts';
import type { CVAsset, InterviewPrep, Job, Profile, ScanReport } from '../src/types/index.ts';
import type { StoredApplicationBatch } from '../src/lib/batchApproval.ts';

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

// A private employer capture must survive a newer compact board refresh in
// either direction. A later owner edit to another field is independent.
{
  const time = '2026-12-08T11:00:00.000Z';
  const employer = 'https://jobs.lever.co/example/da5958ae-ff10-478b-b22b-fecda0349eb4';
  const captured = job({ applyUrl: employer, capturedDescriptionAt: time,
    description: 'Design interactive learning materials for international clients.',
    remoteEvidence: 'The employer accepts applications from Italy.' });
  const preview = job({ fetchedAt: '2026-12-09T10:00:00.000Z',
    description: 'Metadata-only listing. Read the full description on the job board.',
    notes: 'Owner note', userStateUpdatedAt: '2026-12-09T14:00:00.000Z' });
  const [compact] = leanJobsForSync([captured]);
  const [leanPreview] = leanJobsForSync([preview]);
  for (const merge of [mergeJobState, (a: Job, b: Job) => mergeJobs([a], [b])[0]]) {
    for (const [left, right] of [[preview, compact], [compact, preview], [leanPreview, compact], [compact, leanPreview]]) {
      const result = merge(left, right);
      assert.equal(result.description, captured.description);
      assert.equal(result.capturedDescriptionAt, time);
      assert.equal(result.applyUrl, employer);
      assert.equal(result.remoteEvidence, captured.remoteEvidence);
      assert.equal(result.fetchedAt, preview.fetchedAt);
      assert.equal(result.userStateUpdatedAt, preview.userStateUpdatedAt);
      assert.equal(leanJobsForSync([result])[0].description, captured.description);
    }
    assert.equal(merge(preview, compact).notes, preview.notes);
    const owner = { ...preview, description: 'Owner-provided job details.' };
    assert.equal(merge(owner, compact).description, owner.description);
    assert.equal(merge(compact, owner).description, owner.description);
    for (const applyUrl of ['', 'https://careers.example.org/other']) {
      const changed = { ...preview, applyUrl, description: 'Employer details entered by owner.' };
      for (const result of [merge(changed, compact), merge(compact, changed)]) {
        assert.equal(result.applyUrl, applyUrl, 'keep explicit owner choice or clear');
        assert.equal(result.description, changed.description);
        assert.equal(result.capturedDescriptionAt, undefined, 'never bind stale details to another destination');
      }
    }
    for (const patch of [{ title: 'Different role' }, { company: 'Different company' },
        { url: 'https://example.test/other' }, { externalId: 'other' }]) {
      const result = merge(preview, { ...compact, ...patch });
      assert.equal(result.applyUrl, undefined);
      assert.equal(result.description, preview.description);
      assert.equal(result.capturedDescriptionAt, undefined);
    }
    const bad = { ...compact, description: preview.description, fetchedAt: time,
      capturedDescriptionAt: '2026-12-09T11:30:00.000Z' };
    assert.equal(merge(captured, bad).description, captured.description);
    assert.equal(merge(captured, bad).capturedDescriptionAt, time);
  }
  useStore.getState().resetAll();
  useStore.setState({ jobs: [preview] });
  useStore.getState().mergeRemoteState({ jobs: [compact] });
  useStore.getState().upsertJobs([preview]);
  useStore.getState().upsertJobs([{...preview, url:'https://example.test/reused-id'}]);
  const persisted = buildBackupPayload({ sync: true }).jobs[0];
  assert.equal(persisted.url, captured.url);
  assert.equal(persisted.description, captured.description);
  assert.equal(persisted.applyUrl, employer);
  assert.equal(persisted.capturedDescriptionAt, time);
}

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

// Feedback about a board copy must not erase the employer submission.
// Reproduce it both on an empty browser and on a subsequent sync.
{
  const board=job({url:'https://jobicy.com/jobs/123-course-designer'});
  const target='https://job-boards.greenhouse.io/examplelearning/jobs/1234567';
  const employer=job({...applied,id:'employer:123',url:target,applicationUrl:target});
  for (const restore of ['mergeRemoteState','importState'] as const) {
    useStore.getState().resetAll();
    useStore.setState({jobs:[board]});
    useStore.getState().markJobNotRelevant(board.id,'location');
    const irrelevantFeedback=useStore.getState().irrelevantFeedback;
    useStore.getState().resetAll();
    const data={jobs:[board,employer],irrelevantFeedback};
    useStore.getState()[restore](data);
    for (let i=0;i<2;i++) {
      const {jobs,profile,irrelevantFeedback:feedback}=useStore.getState();
      assert.equal(feedback.length,1);
      assert.deepEqual(jobs.map(j=>j.id),[employer.id],restore);
      const {history,pipeline}=applicationView(jobs);
      assert.deepEqual([history.length,pipeline.length,history[0].evidence],[1,1,'recorded']);
      assert.equal(availableJobs(jobs,profile,feedback).length,0);
      assert.ok(isSubmitted(employer,submittedVacancies(jobs)));
      useStore.getState().mergeRemoteState(data);
    }
    useStore.getState().mergeRemoteState({...data,deletedJobIds:[employer.id]});
    assert.equal(useStore.getState().jobs.length,0,'explicit deletions win');
  }
  useStore.getState().resetAll();
}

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

// Removing a duplicate preserves its verified board identity even on an older browser.
{
  const alternate = 'https://jobicy.com/jobs/990001-learning-designer';
  const employer = 'https://jobs.lever.co/example/abc123';
  const original = job({ ...applied, url: 'https://www.linkedin.com/jobs/view/901', applicationUrl: employer });
  const duplicate = job({ ...applied, id: 'alternate', url: alternate, applicationUrl: employer });
  const replay = job({ id: 'scheduled:alternate', url: 'https://jobicy.com/jobs/990001-new-slug/?ref=board' });
  const other = job({ id: 'other', url: 'https://jobicy.com/jobs/990002-learning-designer' });
  const alias = [alternate];
  assert.equal(applicationBoardKey(alternate), 'jobicy/990001');
  assert.equal(posting(alternate), undefined, 'recognizing a board must not authorize it as a destination');
  for (const board of [original.url, 'https://weworkremotely.com/remote-jobs/example-role',
    'https://himalayas.app/companies/example/jobs/designer', 'https://jobs.uxjobs.io/jobs/designer-abc123']) {
    assert.ok(applicationBoardKey(board));
    assert.equal(applicationBoardKey(board), posting(board)?.key);
  }
  for (const invalid of [employer, 'http://jobicy.com/jobs/1-role', 'https://jobicy.com:888/jobs/1-role',
    'https://user@jobicy.com/jobs/1-role', 'https://jobicy.com.example.test/jobs/1-role',
    'https://jobicy.com/jobs/1', 'https://jobicy.com/jobs/1-', 'https://jobicy.com/jobs/1-role/apply']) {
    assert.equal(applicationBoardKey(invalid), undefined);
  }
  assert.ok(isSubmitted(replay, submittedVacancies([duplicate])), 'a changed Jobicy slug still identifies the same listing');
  const invalidAlias = job({ ...duplicate, applicationUrl: alternate, applicationAliases: [employer] });
  assert.ok(!isSubmitted(job({ url: employer }), submittedVacancies([invalidAlias])),
    'an alternate board link must never claim a second employer target');
  assert.ok(!isSubmitted(replay, submittedVacancies([job({ applicationAliases: alias })])),
    'aliases only suppress applications that have actually been recorded');

  useStore.getState().resetAll();
  useStore.setState({ jobs: [original, duplicate] });
  const stale = buildBackupPayload({ sync: true });
  useStore.getState().updateJob(original.id, { applicationAliases: alias });
  useStore.getState().removeJob(duplicate.id);
  const cleaned = buildBackupPayload({ sync: true });
  assert.deepEqual(cleaned.deletedJobIds, [duplicate.id]);
  assert.deepEqual(cleaned.jobs[0].applicationAliases, alias);
  assert.deepEqual(leanJobsForSync([{ ...cleaned.jobs[0], status: 'dismissed' }])[0].applicationAliases, alias);
  for (const merged of [mergeSyncPayload(cleaned, stale), mergeSyncPayload(stale, cleaned)]) {
    assert.deepEqual(merged.jobs.map(item => item.id), [original.id], 'a stale client cannot revive a deleted duplicate');
    assert.deepEqual(merged.deletedJobIds, [duplicate.id]);
    assert.deepEqual(merged.jobs[0].applicationAliases, alias);
  }
  const sparse = { ...original, userStateUpdatedAt: '2099-01-01T00:00:00.000Z' };
  const clear = { ...sparse, applicationAliases: [] };
  for (const merge of [mergeJobState, (a: Job, b: Job) => mergeJobs([a], [b])[0]]) {
    assert.deepEqual(merge(sparse, cleaned.jobs[0]).applicationAliases, alias, 'a newer sparse edit keeps verified aliases');
    assert.deepEqual(merge(cleaned.jobs[0], clear).applicationAliases, [], 'an explicit owner clear wins');
  }

  const backup = buildBackupPayload();
  useStore.getState().resetAll();
  useStore.getState().importState(backup);
  useStore.getState().mergeRemoteState(stale);
  useStore.getState().upsertJobs([duplicate, { ...original, applicationAliases: [other.url] }, { ...replay, applicationAliases: [other.url] }]);
  const restored = useStore.getState().jobs;
  assert.deepEqual(restored.map(item => item.id), [original.id, replay.id], 'restore and re-scan honor deletion markers');
  assert.deepEqual(restored[0].applicationAliases, alias, 'a feed cannot overwrite verified aliases');
  assert.equal(restored[1].applicationAliases, undefined, 'a feed cannot add verified aliases');
  const submitted = submittedVacancies(restored);
  assert.ok(isSubmitted(replay, submitted), 'a new source ID cannot replay a verified alternate');
  assert.ok(!isSubmitted(other, submitted), 'a different requisition with the same title stays eligible');
  const available = availableJobs([...restored, other], useStore.getState().profile, []);
  assert.deepEqual(available.map(item => item.id), [other.id], 'only the separate opening reaches the dashboard and feed');
}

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

// --- Synced projection: compact feed jobs, rich pipeline jobs -----------------

const bulky = (seed: string, length: number): string => {
  let text = '';
  while (text.length < length) text += `${seed} `;
  return text.slice(0, length);
};

const largeScore = {
  total: 70,
  components: [{ key: 'role', label: 'Role', weight: 1, value: 1, points: 70, reason: 'x'.repeat(2000) }],
  matchedKeywords: ['learning'],
  missingKeywords: [],
  verdict: 'Strong match'
};

const feedFields = ['active', 'applyUrl', 'company', 'employmentType', 'externalId', 'fetchedAt', 'id', 'location', 'manualImportAt', 'remoteScope', 'source', 'status', 'title', 'url', 'userStateUpdatedAt'];

const newJob = job({
  id: 'board:new',
  employmentType: 'Part time',
  manualImportAt: '2026-12-08T10:04:00.000Z',
  status: 'new',
  active: true,
  userStateUpdatedAt: '2026-12-08T10:05:00.000Z',
  applyUrl: 'https://example.test/apply',
  notes: 'unfinished thought',
  research: 'owner research',
  coverLetter: 'owner letter',
  contacts: [{ id: 'contact-new', name: 'Someone', role: 'Recruiter', email: 's@example.test' }],
  timeline: [{ id: 'new-note', date: '2026-12-08T10:05:00.000Z', label: 'Note added' }],
  score: largeScore
});
const pipelineJob = job({
  ...newJob,
  id: 'board:pipeline',
  status: 'applied',
  applicationUrl: 'https://example.test/application',
  timeline: [{ id: 'applied', date: '2026-12-08T10:06:00.000Z', label: 'Application sent' }]
});
const dismissedJob = job({ ...newJob, id: 'board:dismissed', status: 'dismissed', title: 'Old role', company: 'Old co' });

// Hydrated older clients can send an empty source ID at the same fetch time.
const blankSource = { ...newJob, externalId: '' };
for (const [left, right] of [[newJob, blankSource], [blankSource, newJob]]) {
  assert.equal(mergeJobState(left, right).externalId, newJob.externalId);
  assert.equal(mergeJobs([left], [right])[0].externalId, newJob.externalId);
}

// A draft can exist before a job enters the pipeline. A fresh client needs its exact CV.
const linkedFeedJob = { ...newJob, sourceUrl: 'https://jobs.uxjobs.io/remote/', applicationDraftId: 'draft:custom', selectedCvId: 'cv:custom' };
const [linkedCopy] = leanJobsForSync([linkedFeedJob]);
assert.equal(linkedCopy.externalId, newJob.externalId);
assert.equal(linkedCopy.sourceUrl, linkedFeedJob.sourceUrl, 'publisher attribution URL must survive lean cross-device sync');
assert.equal(linkedCopy.applicationDraftId, linkedFeedJob.applicationDraftId);
assert.equal(linkedCopy.selectedCvId, linkedFeedJob.selectedCvId);

const projected = leanJobsForSync([newJob, pipelineJob, dismissedJob], []);
const [leanNew, leanPipeline, leanDismissed] = projected;

// A plain 'new' job is reduced to what another device needs to filter and display it.
assert.deepEqual(Object.keys(leanNew).sort(), [...feedFields, 'coverLetter', 'timeline'].sort(), 'non-application job keeps exactly the feed allowlist');
assert.equal(leanNew.title, newJob.title);
assert.equal(leanNew.employmentType, newJob.employmentType);
assert.equal(leanNew.company, newJob.company);
assert.equal(leanNew.url, newJob.url);
assert.equal(leanNew.status, 'new');
assert.equal(leanNew.userStateUpdatedAt, newJob.userStateUpdatedAt);
for (const field of ['notes', 'research', 'contacts', 'score', 'tags', 'description', 'remoteEvidence'] as const) {
  assert.equal((leanNew as Record<string, unknown>)[field], undefined, `non-application job drops ${field}`);
}
assert.equal(newJob.notes, 'unfinished thought', 'sync projection must not mutate local data');

// Application-linked jobs stay rich: notes, letters, contacts and history are user data.
assert.equal(leanPipeline.notes, 'unfinished thought');
assert.equal(leanPipeline.research, 'owner research');
assert.equal(leanPipeline.coverLetter, 'owner letter');
assert.deepEqual(leanPipeline.timeline, pipelineJob.timeline);
assert.deepEqual(leanPipeline.contacts, pipelineJob.contacts);
assert.equal(leanPipeline.applicationUrl, 'https://example.test/application');
assert.equal(leanPipeline.description, '', 'pipeline job still drops the re-fetchable description');
assert.equal(leanPipeline.score, undefined, 'derived score never syncs');

// Dismissed jobs keep identity and status only; their content stays in the browser.
assert.equal(leanDismissed.id, 'board:dismissed');
assert.equal(leanDismissed.status, 'dismissed');
assert.equal(leanDismissed.title, 'Old role');
assert.equal(leanDismissed.company, 'Old co');
assert.equal(leanDismissed.fetchedAt, dismissedJob.fetchedAt);
assert.equal(leanDismissed.userStateUpdatedAt, dismissedJob.userStateUpdatedAt);
for (const field of ['notes', 'coverLetter', 'timeline', 'contacts', 'score'] as const) {
  assert.equal((leanDismissed as Record<string, unknown>)[field], undefined, `dismissed job drops ${field} from the synced copy`);
}
assert.equal(dismissedJob.notes, 'unfinished thought', 'dismissed job keeps its local content');

// A fresh browser receives only the compact wire format. It must still be
// possible to score a job and open its detail view before the next feed scan.
useStore.getState().resetAll();
useStore.getState().mergeRemoteState({ jobs: [leanNew] });
const freshJob = useStore.getState().jobs[0];
assert.ok(scoreSingle(freshJob).score);
assert.deepEqual(freshJob.tags, []);
assert.deepEqual(freshJob.contacts, []);
assert.deepEqual(freshJob.timeline, newJob.timeline);
assert.equal(freshJob.coverLetter, newJob.coverLetter);
assert.equal(freshJob.description, '');
assert.equal(freshJob.location, newJob.location);
assert.equal(freshJob.applyUrl, newJob.applyUrl);
assert.equal(freshJob.manualImportAt, newJob.manualImportAt);
assert.equal(leanNew.tags, undefined, 'hydrating a job must not mutate the projection');

// A lean remote copy must never erase the richer local copy on merge.
useStore.getState().resetAll();
useStore.setState({ jobs: [newJob] });
const leanRemote = leanJobsForSync(
  [{ ...newJob, fetchedAt: '2026-12-09T10:00:00.000Z', userStateUpdatedAt: '2026-12-09T10:00:00.000Z' }],
  []
)[0];
assert.ok((leanRemote.userStateUpdatedAt ?? '') > (newJob.userStateUpdatedAt ?? ''), 'fixture: the remote copy wins the user clock');
useStore.getState().mergeRemoteState({ jobs: [leanRemote] });
const mergedNew = useStore.getState().jobs[0];
assert.equal(mergedNew.notes, 'unfinished thought', 'a lean remote job cannot erase local notes');
assert.equal(mergedNew.research, 'owner research', 'a lean remote job cannot erase local research');
assert.equal(mergedNew.applyUrl, newJob.applyUrl, 'a lean remote job cannot erase a saved apply URL');
assert.deepEqual(mergedNew.contacts, newJob.contacts, 'a lean remote job cannot erase local contacts');

// --- Application drafts: capped summaries, never applied over a full draft ----

const draftBase = {
  jobId: 'job:draft',
  ats: 'greenhouse',
  state: 'prepared',
  cvAssetId: 'cv:test-a',
  checks: [],
  decision: { selectedCoverLetterId: '', ruleScore: 0, fallback: true, reasons: [], warnings: [] },
  uploads: [],
  evidence: [],
  blockers: [],
  warnings: [],
  selectedReason: '',
  createdAt: '2026-12-18T00:00:00.000Z'
};
const bigDraft = {
  ...draftBase,
  id: 'draft:big',
  updatedAt: '2026-12-18T10:00:00.000Z',
  answers: Array.from({ length: 40 }, (_, index) => ({
    id: `answer:${index}`,
    label: `Question ${index}`,
    value: bulky('a long answer', 900),
    source: 'user-entered',
    confidence: 'high',
    sensitive: false,
    requiresApproval: true
  })),
  formAnswers: [{ id: 'form:1', question: 'Work location?', answer: 'Europe' }]
};
const smallDraft = {
  ...draftBase,
  id: 'draft:small',
  updatedAt: '2026-12-18T09:00:00.000Z',
  answers: [{ id: 'answer:small', label: 'Q', value: 'A', source: 'user-entered', confidence: 'high', sensitive: false, requiresApproval: false }],
  formAnswers: []
};
assert.ok(new TextEncoder().encode(JSON.stringify(bigDraft)).byteLength > SYNC_DRAFT_BYTE_CAP, 'fixture: the big draft exceeds the cap');

const warnings: string[] = [];
const realWarn = console.warn;
console.warn = (...args: unknown[]) => { warnings.push(args.map(String).join(' ')); };
useStore.getState().resetAll();
useStore.setState({ applicationDrafts: { [bigDraft.id]: bigDraft, [smallDraft.id]: smallDraft } });
const draftPayload = buildBackupPayload({ sync: true });
console.warn = realWarn;

const syncedBig = draftPayload.applicationDrafts[bigDraft.id];
assert.equal(syncedBig.syncedSummary, true, 'an oversized draft syncs as a marked summary');
assert.equal(syncedBig.id, bigDraft.id);
assert.equal(syncedBig.updatedAt, bigDraft.updatedAt);
assert.equal(syncedBig.cvAssetId, 'cv:test-a');
assert.equal(syncedBig.answerCount, 41, 'the summary counts answers and employer form answers');
assert.equal((syncedBig as Record<string, unknown>).answers, undefined, 'the summary carries no answer text');
assert.deepEqual(draftPayload.applicationDrafts[smallDraft.id], smallDraft, 'a draft under the cap travels whole');
assert.ok(warnings.some((warning) => warning.includes('draft:big')), 'summarizing an oversized draft is logged');
assert.equal(buildBackupPayload().applicationDrafts[bigDraft.id].answers.length, 40, 'the local JSON backup keeps the full draft');

// Merge safety: a summary is a stand-in, never a replacement for the full draft.
useStore.getState().resetAll();
useStore.setState({ applicationDrafts: { [bigDraft.id]: bigDraft } });
useStore.getState().mergeRemoteState({ applicationDrafts: { [bigDraft.id]: syncedBig } });
assert.equal(useStore.getState().applicationDrafts[bigDraft.id].answers.length, 40, 'a summary never replaces the full draft in the browser');
assert.deepEqual(mergeApplicationDrafts({ [bigDraft.id]: bigDraft }, { [bigDraft.id]: syncedBig })[bigDraft.id], bigDraft, 'the save path never downgrades a full draft');
const newerSummary = { ...syncedBig, updatedAt: '2026-12-22T00:00:00.000Z' };
for (const [left, right] of [[newerSummary, bigDraft], [bigDraft, newerSummary]]) {
  const resolved = mergeApplicationDrafts({ [bigDraft.id]: left }, { [bigDraft.id]: right });
  assert.deepEqual(resolved[bigDraft.id], bigDraft, 'a newer summary cannot displace or mark a full draft in either order');
}
assert.deepEqual(mergeApplicationDrafts({}, { [bigDraft.id]: syncedBig })[bigDraft.id], syncedBig, 'a summary survives when it is all there is');

// --- 500-job synthetic workspace: the synced document stays well under 900 KB ---

const statuses: Job['status'][] = ['new', 'saved', 'tailoring', 'applied', 'interview', 'offer', 'dismissed', 'rejected'];
const scopes: Job['remoteScope'][] = ['worldwide', 'region', 'country', 'onsite', 'unknown'];
const syntheticJobs: Job[] = Array.from({ length: 500 }, (_, index) => {
  // A normal workspace: most jobs are unread feed entries; about a tenth is in the
  // application pipeline; the rest is dismissed or rejected.
  const status: Job['status'] =
    index % 10 === 0
      ? statuses[1 + ((index / 10) % 5)]
      : index % 7 === 0
        ? 'dismissed'
        : index % 11 === 0
          ? 'rejected'
          : 'new';
  const pipeline = ['saved', 'tailoring', 'applied', 'interview', 'offer'].includes(status);
  const stamp = new Date(Date.UTC(2026, 11, 1, index % 24, index % 60)).toISOString();
  return job({
    id: `synthetic:${index}`,
    source: index % 2 ? 'Jobicy' : 'Himalayas',
    externalId: `ext-${index}`,
    title: `Learning Experience Designer ${index}`,
    company: `Example Learning ${index}`,
    location: index % 3 ? 'Remote' : 'Berlin, Germany',
    remoteScope: scopes[index % scopes.length],
    remoteEvidence: bulky('Remote evidence', 200),
    url: `https://example.test/jobs/${index}`,
    applyUrl: pipeline ? `https://boards.example.test/apply/${index}` : undefined,
    description: bulky('Design and deliver learning experiences across teams.', 2400),
    tags: Array.from({ length: 12 }, (_, tag) => `tag-${tag}`),
    salary: 'EUR 60,000',
    employmentType: 'Full-time',
    postedAt: stamp,
    fetchedAt: stamp,
    status,
    userStateUpdatedAt: status === 'new' ? undefined : stamp,
    applicationUrl: pipeline ? `https://boards.example.test/application/${index}` : undefined,
    score: {
      total: 70,
      components: Array.from({ length: 5 }, (_, component) => ({
        key: `component-${component}`,
        label: `Component ${component}`,
        weight: 1,
        value: 1,
        points: 14,
        reason: bulky('Matched evidence', 300)
      })),
      matchedKeywords: Array.from({ length: 20 }, (_, word) => `keyword-${word}`),
      missingKeywords: Array.from({ length: 20 }, (_, word) => `missing-${word}`),
      verdict: bulky('Verdict', 120)
    },
    notes: pipeline ? bulky('Owner note', 500) : '',
    research: pipeline ? bulky('Owner research', 700) : '',
    tailoredSummary: pipeline ? bulky('Tailored summary', 400) : undefined,
    tailoredBullets: pipeline
      ? Array.from({ length: 4 }, (_, bullet) => ({
          id: `bullet:${bullet}`,
          experienceId: 'exp:1',
          role: 'LXD',
          text: bulky('Tailored bullet', 200),
          matchedKeywords: ['learning'],
          relevance: 80
        }))
      : undefined,
    coverLetter: pipeline ? bulky('Dear hiring manager,', 1200) : undefined,
    timeline: pipeline
      ? Array.from({ length: 5 }, (_, event) => ({ id: `event:${event}`, date: stamp, label: `Event ${event}`, detail: bulky('Detail', 150) }))
      : [],
    contacts: pipeline
      ? Array.from({ length: 3 }, (_, contact) => ({ id: `contact:${contact}`, name: 'Contact', role: 'Recruiter', email: `contact${contact}@example.test` }))
      : []
  });
});

useStore.getState().resetAll();
useStore.setState({ jobs: syntheticJobs });
const workspace = buildBackupPayload({ sync: true });
const workspaceBytes = new TextEncoder().encode(JSON.stringify(workspace)).byteLength;
console.log(`sync projection: 500-job synthetic workspace = ${workspaceBytes} bytes (${(workspaceBytes / 1024).toFixed(1)} KB)`);
assert.equal(workspace.jobs.length, 500);
assert.ok(workspaceBytes < 900 * 1024, `500-job synced workspace must stay under 900 KB (measured ${workspaceBytes})`);
const appliedSample = workspace.jobs.find((item) => item.id === 'synthetic:20');
assert.equal(appliedSample?.status, 'applied');
assert.ok((appliedSample?.notes ?? '').length > 0, 'pipeline jobs keep their notes in the big fixture');
assert.equal(appliedSample?.description, '');
assert.equal(appliedSample?.score, undefined);
const newSample = workspace.jobs.find((item) => item.id === 'synthetic:1');
assert.equal(newSample?.status, 'new');
for (const key of Object.keys(newSample ?? {})) {
  assert.ok(feedFields.includes(key), `compact fixture job only syncs allowlisted ${key}`);
}

console.log('sync merge checks passed');

// Scores never travel. Pipeline content survives even when the source is excluded.
const preservedJob = { id: 'excluded', status: 'applied', description: 'source text', score: largeScore, notes: 'owner note', coverLetter: 'owner letter', timeline: [{ id: 'event' }] };
const untouchedJob = { ...preservedJob, id: 'active' };
const lean = leanJobsForSync([preservedJob, untouchedJob], ['excluded']);
assert.equal(lean[0].score, undefined);
assert.equal(lean[0].notes, 'owner note');
assert.equal(lean[0].coverLetter, 'owner letter');
assert.deepEqual(lean[0].timeline, preservedJob.timeline);
assert.deepEqual(lean[1].score, undefined);
assert.equal(preservedJob.score, largeScore, 'sync projection must not mutate local data');

// A sparse equal-time remote record must not erase local user content, in either
// merge path; an explicit newer empty value is a real clear and still wins.
for (const status of ['dismissed', 'rejected'] as const) {
  const stub = { id: `guard-${status}`, status, title: 'T', company: 'C', fetchedAt: '2026-12-01T00:00:00Z', userStateUpdatedAt: '2026-12-02T00:00:00Z', timeline: [] };
  const full = { ...stub, notes: 'keep', research: 'r', contacts: [] };
  assert.equal(mergeJobState(full as never, stub as never).notes, 'keep', `store: sparse ${status} stub keeps local notes`);
  assert.equal(mergeJobs([full], [stub])[0].notes, 'keep', `firebase: sparse ${status} stub keeps local notes`);
  const cleared = { ...stub, notes: '', userStateUpdatedAt: '2026-12-03T00:00:00Z' };
  assert.equal(mergeJobState(full as never, cleared as never).notes, '', `store: newer explicit clear wins for ${status}`);
  assert.equal(mergeJobs([full], [cleared])[0].notes, '', `firebase: newer explicit clear wins for ${status}`);
}

// Whole-record newest-wins merges must merge per key: a newer-but-sparse remote
// record (pruned payload or older client) keeps every field only the local copy
// defines, while fields the remote does define still win. Same fixtures through
// both merge paths: the cross-browser store merge and the Firebase reconcile.
useStore.getState().resetAll();
const baseProfile = useStore.getState().profile;
const older = '2026-12-19T00:00:00.000Z';
const newer = '2026-12-20T00:00:00.000Z';
const profileLocal: Profile = { ...baseProfile, name: 'Local Name', headline: 'Local headline', summary: 'Local summary', updatedAt: older };
const draftLocal = {
  id: 'draft:sparse', jobId: 'job:sparse', ats: 'lever' as const, state: 'prepared' as const,
  formAnswers: [{ id: 'answer:1', question: 'Work location?', answer: 'Europe' }],
  coverLetter: 'owner letter',
  answers: [], checks: [],
  decision: { selectedCoverLetterId: '', ruleScore: 0, fallback: true, reasons: [], warnings: [] },
  uploads: [], evidence: [], blockers: [], warnings: [], selectedReason: '',
  createdAt: older, updatedAt: older
};
const prepLocal: InterviewPrep = {
  jobId: 'job:sparse',
  notes: 'local notes',
  stories: [{ id: 'story:1', question: 'q', situation: 's', task: 't', action: 'a', result: 'r' }],
  questionsToAsk: ['local question'],
  updatedAt: older
};
const scanLocal: ScanReport = {
  startedAt: older, finishedAt: older, fetched: 1, added: 2, updated: 3,
  sources: [{ name: 'Jobicy', status: 'ok', count: 4 }]
};
const cvLocal = {
  id: 'cv:sparse', label: 'Local CV', category: 'lxd' as const, profile: profileLocal,
  active: true, defaultForCategories: [], createdAt: older, updatedAt: older,
  extractedText: 'local extraction', mimeType: 'application/pdf',
  storageUrl: 'https://storage.test/cv.pdf', localDataUrl: 'data:application/pdf;base64,fixture'
};
const remoteProfile = { summary: 'Remote summary', updatedAt: newer };
const remoteCv = {
  id: cvLocal.id, label: 'Remote label', category: cvLocal.category, profile: baseProfile,
  active: true, defaultForCategories: [], createdAt: older, updatedAt: newer
};
const remoteDraft = {
  id: draftLocal.id, jobId: draftLocal.jobId, ats: 'lever' as const, state: 'submitted' as const,
  answers: [], checks: [], decision: draftLocal.decision, uploads: [], evidence: [],
  blockers: [], warnings: [], selectedReason: '', createdAt: older, updatedAt: newer
};
const remotePrep = { jobId: prepLocal.jobId, questionsToAsk: ['remote question'], updatedAt: newer };
const remoteScan = { finishedAt: newer, fetched: 9 };

useStore.setState({
  profile: profileLocal,
  cvs: [cvLocal],
  applicationDrafts: { [draftLocal.id]: draftLocal },
  preps: { [prepLocal.jobId]: prepLocal },
  lastScan: scanLocal
});
useStore.getState().mergeRemoteState({
  profile: remoteProfile as never,
  cvs: [remoteCv],
  applicationDrafts: { [remoteDraft.id]: remoteDraft },
  preps: { [remotePrep.jobId]: remotePrep as never },
  lastScan: remoteScan as never
});
const mergedStore = useStore.getState();
assert.equal(mergedStore.profile.name, 'Local Name', 'store: sparse newer profile keeps local fields');
assert.equal(mergedStore.profile.summary, 'Remote summary', 'store: defined newer profile field wins');
assert.equal(mergedStore.cvs[0].extractedText, 'local extraction', 'store: sparse newer CV keeps local content');
assert.equal(mergedStore.cvs[0].storageUrl, cvLocal.storageUrl, 'store: sparse newer CV keeps local storage URL');
assert.equal(mergedStore.cvs[0].localDataUrl, cvLocal.localDataUrl, 'store: sparse newer CV keeps local bytes');
assert.equal(mergedStore.cvs[0].label, 'Remote label', 'store: defined newer CV field wins');
assert.deepEqual(mergedStore.applicationDrafts[draftLocal.id].formAnswers, draftLocal.formAnswers, 'store: sparse newer draft keeps local answers');
assert.equal(mergedStore.applicationDrafts[draftLocal.id].coverLetter, 'owner letter', 'store: sparse newer draft keeps local letter');
assert.equal(mergedStore.applicationDrafts[draftLocal.id].state, 'submitted', 'store: defined newer draft field wins');
assert.equal(mergedStore.preps[prepLocal.jobId].notes, 'local notes', 'store: sparse newer prep keeps local notes');
assert.deepEqual(mergedStore.preps[prepLocal.jobId].stories, prepLocal.stories, 'store: sparse newer prep keeps local stories');
assert.deepEqual(mergedStore.preps[prepLocal.jobId].questionsToAsk, ['remote question'], 'store: defined newer prep field wins');
assert.deepEqual(mergedStore.lastScan?.sources, scanLocal.sources, 'store: sparse newer scan keeps local sources');
assert.equal(mergedStore.lastScan?.fetched, 9, 'store: defined newer scan field wins');

useStore.getState().mergeRemoteState({
  applicationDrafts: { [draftLocal.id]: { ...remoteDraft, coverLetter: '', updatedAt: '2026-12-21T00:00:00.000Z' } }
});
assert.equal(useStore.getState().applicationDrafts[draftLocal.id].coverLetter, '', 'store: explicit newer clear wins');
assert.deepEqual(useStore.getState().applicationDrafts[draftLocal.id].formAnswers, draftLocal.formAnswers, 'store: clearing one field keeps the rest');

useStore.setState({
  profile: profileLocal,
  cvs: [cvLocal],
  applicationDrafts: { [draftLocal.id]: draftLocal },
  preps: { [prepLocal.jobId]: prepLocal },
  lastScan: scanLocal
});
const reconciled = mergeSyncPayload(buildBackupPayload({ sync: true }), {
  profile: remoteProfile as never,
  cvs: [remoteCv],
  applicationDrafts: { [remoteDraft.id]: remoteDraft },
  preps: { [remotePrep.jobId]: remotePrep as never },
  lastScan: remoteScan as never
});
assert.equal(reconciled.profile.name, 'Local Name', 'firebase: sparse newer profile keeps local fields');
assert.equal(reconciled.profile.summary, 'Remote summary', 'firebase: defined newer profile field wins');
assert.equal(reconciled.cvs[0].extractedText, 'local extraction', 'firebase: sparse newer CV keeps local content');
assert.equal(reconciled.cvs[0].storageUrl, cvLocal.storageUrl, 'firebase: sparse newer CV keeps local storage URL');
assert.equal(reconciled.cvs[0].label, 'Remote label', 'firebase: defined newer CV field wins');
assert.deepEqual(reconciled.applicationDrafts[draftLocal.id].formAnswers, draftLocal.formAnswers, 'firebase: sparse newer draft keeps local answers');
assert.equal(reconciled.applicationDrafts[draftLocal.id].coverLetter, 'owner letter', 'firebase: sparse newer draft keeps local letter');
assert.equal(reconciled.applicationDrafts[draftLocal.id].state, 'submitted', 'firebase: defined newer draft field wins');
assert.equal(reconciled.preps[prepLocal.jobId].notes, 'local notes', 'firebase: sparse newer prep keeps local notes');
assert.deepEqual(reconciled.preps[prepLocal.jobId].stories, prepLocal.stories, 'firebase: sparse newer prep keeps local stories');
assert.deepEqual(reconciled.preps[prepLocal.jobId].questionsToAsk, ['remote question'], 'firebase: defined newer prep field wins');
assert.deepEqual(reconciled.lastScan?.sources, scanLocal.sources, 'firebase: sparse newer scan keeps local sources');

assert.equal(reconciled.lastScan?.fetched, 9, 'firebase: defined newer scan field wins');

// Immutable batch records sync as owner data, and an approval is accepted only
// when it binds to the exact stored manifest digest and owner identity.
const batchManifest = {
  version: 1 as const,
  ownerId: 'owner-1',
  createdAt: older,
  items: [{
    jobId: 'batch-job-1', employer: 'Example Learning', title: 'Learning Designer',
    sourceUrl: 'https://jobs.example.test/1', employerUrl: 'https://jobs.lever.co/example/1',
    employerUrlVerified: true, cvAssetId: 'cv-1', cvSha256: 'a'.repeat(64),
    coverLetterSha256: 'b'.repeat(64), answers: [{ question: 'Why?', answer: 'Evidence-backed', source: 'cv' as const, confidence: 'high' as const }],
    answersComplete: true, eligibility: [
      { key: 'location' as const, value: 'Worldwide remote', source: 'employer-posting' as const, confirmed: true },
      { key: 'workAuthorization' as const, value: 'Owner confirmed yes', source: 'owner-profile' as const, confirmed: true },
      { key: 'sponsorship' as const, value: 'No sponsorship required', source: 'owner-profile' as const, confirmed: true },
      { key: 'salary' as const, value: 'Owner salary decision confirmed', source: 'owner-entered' as const, confirmed: true },
      { key: 'availability' as const, value: 'Immediate', source: 'owner-profile' as const, confirmed: true },
      { key: 'consent' as const, value: 'Owner approved exact batch', source: 'owner-entered' as const, confirmed: true }
    ], eligible: true, readyForApproval: true, blockers: []
  }]
};
const batchRecord: StoredApplicationBatch = {
  id: 'batch-1', manifest: batchManifest, manifestSha256: 'c'.repeat(64),
  state: 'draft', execution: {}, createdAt: older, updatedAt: older
};
const remoteBatch = { ...batchRecord, state: 'approved' as const, updatedAt: newer, approval: { manifestSha256: 'c'.repeat(64), ownerId: 'owner-1', approvedAt: newer } };
const firebaseBatchMerge = mergeSyncPayload(
  { ...buildBackupPayload({ sync: true }), applicationBatches: { 'batch-1': batchRecord } },
  { applicationBatches: { 'batch-1': remoteBatch } }
);
assert.equal(firebaseBatchMerge.applicationBatches['batch-1'].state, 'approved', 'firebase: newer batch execution state wins');
useStore.getState().resetAll();
useStore.setState({ applicationBatches: { 'batch-1': batchRecord } });
useStore.getState().mergeRemoteState({ applicationBatches: { 'batch-1': remoteBatch } });
assert.equal(useStore.getState().applicationBatches['batch-1'].state, 'approved', 'store: newer batch execution state wins');
useStore.getState().resetAll();
useStore.getState().createApplicationBatch(batchRecord);
assert.equal(useStore.getState().approveApplicationBatch('batch-1', { manifestSha256: 'wrong', ownerId: 'owner-1', approvedAt: newer }), false, 'wrong digest cannot approve a batch');
assert.equal(useStore.getState().approveApplicationBatch('batch-1', { manifestSha256: 'c'.repeat(64), ownerId: 'other-owner', approvedAt: newer }), false, 'another owner cannot approve a batch');
assert.equal(useStore.getState().approveApplicationBatch('batch-1', { manifestSha256: 'c'.repeat(64), ownerId: 'owner-1', approvedAt: newer }), true, 'the manifest owner can approve the exact digest');
assert.equal(useStore.getState().applicationBatches['batch-1'].state, 'approved');


// Nested plain objects merge one level deeper in both merge paths: a newer
// sparse record that defines a nested object keeps the sibling nested fields
// the other copy holds, a defined nested value still wins, and arrays still
// replace wholesale instead of being concatenated or merged item by item.
useStore.getState().resetAll();
const nestedLocalCv: CVAsset = {
  ...cvLocal,
  profile: { ...profileLocal, name: 'Nested local name', headline: 'Nested local headline', skills: ['local skill'] },
  defaultForCategories: ['lxd'],
  updatedAt: older
};
const nestedRemoteCv = {
  id: nestedLocalCv.id,
  profile: { summary: 'Nested remote summary', skills: ['remote skill'] },
  defaultForCategories: [],
  updatedAt: newer
};
useStore.setState({ cvs: [nestedLocalCv] });
useStore.getState().mergeRemoteState({ cvs: [nestedRemoteCv as never] });
const nestedStoreCv = useStore.getState().cvs[0];
assert.equal(nestedStoreCv.profile.name, 'Nested local name', 'store: sparse newer nested profile keeps sibling nested fields');
assert.equal(nestedStoreCv.profile.headline, 'Nested local headline', 'store: sparse newer nested profile keeps every sibling field');
assert.equal(nestedStoreCv.profile.summary, 'Nested remote summary', 'store: defined nested value wins');
assert.deepEqual(nestedStoreCv.profile.skills, ['remote skill'], 'store: nested arrays replace wholesale');
assert.deepEqual(nestedStoreCv.defaultForCategories, [], 'store: top-level arrays replace wholesale');
assert.equal(nestedStoreCv.label, cvLocal.label, 'store: absent top-level fields still survive the nested merge');

useStore.setState({ cvs: [nestedLocalCv] });
const nestedReconciled = mergeSyncPayload(buildBackupPayload({ sync: true }), { cvs: [nestedRemoteCv as never] } as never);
const nestedFirebaseCv = nestedReconciled.cvs[0];
assert.equal(nestedFirebaseCv.profile.name, 'Nested local name', 'firebase: sparse newer nested profile keeps sibling nested fields');
assert.equal(nestedFirebaseCv.profile.headline, 'Nested local headline', 'firebase: sparse newer nested profile keeps every sibling field');
assert.equal(nestedFirebaseCv.profile.summary, 'Nested remote summary', 'firebase: defined nested value wins');
assert.deepEqual(nestedFirebaseCv.profile.skills, ['remote skill'], 'firebase: nested arrays replace wholesale');
assert.deepEqual(nestedFirebaseCv.defaultForCategories, [], 'firebase: top-level arrays replace wholesale');
assert.equal(nestedFirebaseCv.label, cvLocal.label, 'firebase: absent top-level fields still survive the nested merge');
// The 40% relevance threshold is an intentional owner preference. It must
// survive local restore and cloud reconciliation rather than being reset.
useStore.getState().resetAll();
const ownerSettings = { ...useStore.getState().settings, minScore: 40, settingsUpdatedAt: older };
useStore.getState().mergeRemoteState({ settings: ownerSettings });
assert.equal(useStore.getState().settings.minScore, 40, 'store restore preserves the relevance threshold');
const firebaseSettings = mergeSyncPayload(buildBackupPayload({ sync: true }), { settings: ownerSettings });
assert.equal(firebaseSettings.settings.minScore, 40, 'Firebase reconciliation preserves the relevance threshold');

console.log('nested merge checks passed');

import { encodeWorkspace, decodeWorkspace } from '../src/lib/workspaceCodec.ts';
import { fitOrder } from '../src/lib/fitOrder.ts';
{
  const small = { profile: {}, settings: {}, jobs: [] };
  assert.deepEqual(await encodeWorkspace(small), { version: 2, state: small });
  const large = { ...small, cvs: [{ text: 'Italiano português 📚'.repeat(50000) }], jobs: [{ status: 'applied', notes: 'keep' }] };
  const compressed = await encodeWorkspace(large);
  assert.equal(compressed.version, 3);
  assert.deepEqual(await decodeWorkspace(compressed), { version: 2, state: large });
  await assert.rejects(decodeWorkspace({version: 3, gzip: 'broken'}));
  const roles = ['Product Designer','Instructional Designer','Learning Experience Designer'].map((title,i)=>({title,score:{total:[90,50,80][i]}}));
  assert.deepEqual(roles.sort(fitOrder).map(r=>r.score.total),[80,50,90]);
}


import { workspaceStorage } from '../src/lib/localWorkspace';
{
  let saved = '{"version":8}';
  let limit = 2048;
  const warnings: boolean[] = [];
  const memory = {
    getItem: () => saved,
    setItem: (_key: string, value: string) => {
      if (value.length > limit) throw new DOMException('Full','QuotaExceededError');
      saved = value;
    }
  } as unknown as Storage;
  const storage = workspaceStorage(memory, v => warnings.push(v));
  assert.equal(storage.getItem('test'), saved);
  const large = JSON.stringify({state:{jobs:[{description:'Lavoro · experiência 📚'.repeat(5000)}],cvs:[{localDataUrl:'keep'}],notes:'keep'}});
  storage.setItem('test',large);
  assert.ok(saved.length < limit);
  assert.equal(workspaceStorage(memory,()=>{}).getItem('test'),large);
  limit = 1;
  storage.setItem('test','new');
  assert.equal(storage.getItem('test'),large);
  assert.deepEqual(warnings,[true]);
  limit = 2048;
  storage.setItem('test',large);
  assert.deepEqual(warnings,[true,false]);
  console.log('Quota fallback and full local workspace recovery passed');
}
{
  // A busy feed can outgrow the remaining origin quota even with fast gzip.
  const jobs = Array.from({length:600}, (_,id) => ({
    id:'board:'+id, title:'Instructional Designer '+id, company:'Team '+(id%41),
    url:'https://example.test/jobs/'+id, status:'new',
    description:'Create self-paced training for team '+(id%41)+' using '+(id%13)+' practical exercises. Practice · exercício 📚.'
  }));
  const payload = JSON.stringify({state:{jobs,cvs:[{localDataUrl:'keep'}],notes:'keep'}});
  let saved = '{"previous":true}';
  let limit = 12800;
  const attempts: number[] = [];
  const warnings: boolean[] = [];
  const memory = {
    getItem: () => saved,
    setItem: (_key: string, value: string) => {
      attempts.push(value.length);
      if (value.length > limit) throw new DOMException('Full','QuotaExceededError');
      saved = value;
    }
  } as unknown as Storage;
  const storage = workspaceStorage(memory, v => warnings.push(v));
  storage.setItem('test',payload);
  assert.equal(attempts.length,3,'raw and fast gzip exceed the remaining quota, dense gzip fits');
  assert.ok(attempts[1] > limit && attempts[2] <= limit);
  assert.deepEqual(warnings,[]);
  assert.ok(saved.startsWith('jp-gzip-1:'));
  assert.equal(workspaceStorage(memory,()=>{}).getItem('test'),payload);
  const previous = saved;
  const updated = payload.replace('"notes":"keep"', '"notes":"revised"');
  limit = 1;
  storage.setItem('test',updated);
  assert.equal(attempts.length,4,'reuse dense gzip on the next save');
  assert.equal(saved,previous,'a failed write must leave the previous workspace intact');
  assert.deepEqual(warnings,[true]);
  limit = 12800;
  storage.setItem('test',updated);
  assert.equal(attempts.length,5);
  assert.equal(storage.getItem('test'),updated);
  assert.deepEqual(warnings,[true,false]);
  console.log('Dense gzip quota fallback and session reuse passed');
}
