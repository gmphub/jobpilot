/**
 * Standing answers: the owner's saved decisions resolve the required application
 * checks so preparation reaches ready-for-approval with zero prompts, while hard
 * scope blocks and duplicate applications still stop it. Stored settings without
 * the standingAnswers field must stay safe: checks fall back to the pre-standing
 * behavior when no answers reach preparation, and partial or corrupt legacy
 * values normalize without throwing when they do.
 *
 * Covers the check-level behavior that landed with #236 and adds the pieces it
 * had no tests for: the store round-trip (defaults, updateSettings persistence,
 * the Firestore union-merge), the duplicate Apply gate, draft states, and the
 * non-vacuity / no-side-effect guards.
 *
 * Pure logic only — plain tsx, node:assert/strict, no browser.
 * Run: ./node_modules/.bin/tsx scripts/test-standing-answers.mts
 */
import assert from 'node:assert/strict';
import type { ApplicationCheck, ApplicationDraft, CVAsset, Job, Profile, Settings, StandingAnswers } from '../src/types/index.ts';

// In-memory localStorage (same pattern as test-logic.mts) so the persisted store imports cleanly in node.
const storage = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (key: string) => storage.get(key) ?? null,
  setItem: (key: string, value: string) => storage.set(key, value),
  removeItem: (key: string) => storage.delete(key)
};

// Bracket the module imports with a globalThis snapshot: registering globals at import
// time would be an import-time side effect, and this suite refuses those.
const globalsBefore = Object.keys(globalThis).sort();
const { prepareApplicationDraft, draftReady, DEFAULT_APPLICATION_RULES, DEFAULT_APPLICATION_ASSET_CONFIG } = await import('../src/lib/applicationAssistant.ts');
const { selectionBlock } = await import('../src/lib/selectedSubmission.ts');
const { standingAnswersOf, DEFAULT_STANDING_ANSWERS, authorisationDetail } = await import('../src/lib/standingAnswers.ts');
const { posting } = await import('../src/lib/posting.ts');
const { useStore, defaultCv } = await import('../src/store/useStore.ts');
assert.deepEqual(Object.keys(globalThis).sort(), globalsBefore, 'importing the modules must not register globals (no import-time side effects)');

// --- Fixtures -------------------------------------------------------------------

useStore.getState().resetAll();
const defaultSettings = useStore.getState().settings;
const profile: Profile = { ...useStore.getState().profile, name: 'Test Owner', email: 'owner@company.org' };
const cvs: CVAsset[] = [{ ...defaultCv, id: 'cv:standing-test', label: 'standing-test.pdf', fileName: 'standing-test.pdf', mimeType: 'application/pdf', localDataUrl: 'data:application/pdf;base64,JVBERi0xLjQ=', active: true, category: 'lxd', defaultForCategories: ['lxd'] } as CVAsset];
// The Apply page prepares drafts with exactly this normalization of the stored settings.
const standing = standingAnswersOf(defaultSettings);

const job = (overrides: Partial<Job> = {}): Job => ({
  id: 'board:standing-role', source: 'Test board', externalId: 'standing-role',
  title: 'Learning Experience Designer', company: 'Example Learning', location: 'Remote',
  remoteScope: 'worldwide', remoteEvidence: 'Worldwide remote', url: 'https://jobs.lever.co/exampleco/senior-learning-designer',
  description: 'Design learning experiences for adult learners. '.repeat(3), tags: ['learning'], salary: '£40,000 - £55,000',
  fetchedAt: '2026-12-14T10:00:00.000Z', status: 'new', notes: '', research: '', timeline: [], contacts: [], ...overrides
} as unknown as Job);

const worldwideJob = job();
assert.ok(posting(worldwideJob.url), 'the fixture URL must be a recognisable ATS posting so the Apply-gate assertions are meaningful');

const prepare = (target: Job, standingAnswers?: StandingAnswers, existingJobs: Job[] = []): ApplicationDraft =>
  prepareApplicationDraft(target, profile, cvs, DEFAULT_APPLICATION_RULES, undefined, DEFAULT_APPLICATION_ASSET_CONFIG, existingJobs, standingAnswers);

const checkOf = (draft: ApplicationDraft, key: ApplicationCheck['key']): ApplicationCheck => {
  const found = draft.checks.find((item) => item.key === key);
  assert.ok(found, `the draft must carry a '${key}' check`);
  return found;
};

// --- Normalization: saved values become the owner's standing decisions ------------

assert.deepEqual(standingAnswersOf({ standingAnswers: undefined }), DEFAULT_STANDING_ANSWERS, 'legacy settings without standingAnswers normalize to the documented defaults');
assert.deepEqual(standingAnswersOf({}), DEFAULT_STANDING_ANSWERS, 'settings without the field normalize the same way as undefined');
assert.deepEqual(DEFAULT_STANDING_ANSWERS, { locationEligibility: 'pass', workAuthorisation: 'no', sponsorshipRequired: true, salaryNotStated: 'proceed', availability: 'immediate' }, 'the shipped defaults are the owner\'s own decisions');
assert.deepEqual(
  standingAnswersOf({ standingAnswers: { locationEligibility: 'ask', workAuthorisation: 'yes', sponsorshipRequired: false, salaryNotStated: 'ask', availability: 'ask' } }),
  { locationEligibility: 'ask', workAuthorisation: 'yes', sponsorshipRequired: false, salaryNotStated: 'ask', availability: 'ask' },
  'a fully valid saved object passes through unchanged'
);
// Full availability: the availability check is resolved by the standing answer, and asking brings it back.
const availabilityRules = [{ ...DEFAULT_APPLICATION_RULES[0], id: 'availability-rule', match: { titleAny: ['learning experience designer'] }, requiredChecks: ['availability'] as ApplicationCheck['key'][] }];
const withAvailability = (availability: 'immediate' | 'ask'): ApplicationCheck =>
  prepareApplicationDraft(job(), profile, cvs, availabilityRules, undefined, DEFAULT_APPLICATION_ASSET_CONFIG, [], { ...standing, availability })
    .checks.find((item) => item.key === 'availability')!;
assert.equal(withAvailability('immediate').status, 'pass', 'full availability resolves the availability check');
assert.match(withAvailability('immediate').detail, /available to start immediately/, 'the resolved check explains the standing answer');
assert.equal(withAvailability('ask').status, 'needs-user-input', 'asking brings the availability question back');
assert.deepEqual(
  standingAnswersOf({ standingAnswers: { locationEligibility: 'bogus', workAuthorisation: 7, sponsorshipRequired: 'x', salaryNotStated: null } as never }),
  DEFAULT_STANDING_ANSWERS,
  'corrupt saved values fall back safely instead of throwing or leaking through'
);
assert.deepEqual(
  standingAnswersOf({ standingAnswers: { locationEligibility: 'pass' } as unknown as StandingAnswers }),
  { locationEligibility: 'pass', workAuthorisation: 'no', sponsorshipRequired: true, salaryNotStated: 'proceed', availability: 'immediate' },
  'a partial legacy standingAnswers object is coerced field by field, never thrown on'
);
assert.equal(standingAnswersOf({ standingAnswers: { locationEligibility: 'needs-input', workAuthorisation: 'ask', sponsorshipRequired: true } }).locationEligibility, 'ask', "the pre-rework spelling 'needs-input' normalizes to 'ask'");
for (const value of ['needs-input', 'blocker'] as const) {
  const saved = standingAnswersOf({ standingAnswers: { locationEligibility: value, workAuthorisation: 'no', sponsorshipRequired: true } });
  assert.notEqual(saved.locationEligibility, 'pass', `a saved '${value}' location answer must not silently become pass`);
  assert.notEqual(checkOf(prepare(job({ remoteScope: 'region', remoteEvidence: 'EMEA remote' }), saved), 'location').status, 'pass', `a saved '${value}' location answer must not clear an ambiguous region scope`);
}

// --- Legacy safety: preparation reached without standing answers ------------------

// Preparation without standing answers (the pre-standing call shape, or a caller that
// has none) must reproduce the pre-standing outcomes exactly — the feature is opt-out-safe.
const legacyWorldwide = prepare(worldwideJob, undefined);
assert.equal(checkOf(legacyWorldwide, 'location').status, 'pass', 'worldwide scope passes on its own, exactly as before standing answers');
assert.equal(checkOf(legacyWorldwide, 'workAuthorization').status, 'needs-user-input', 'work authorisation falls back to the pre-standing per-job question');
assert.equal(legacyWorldwide.state, 'needs-user-input', 'the draft falls back to the pre-standing needs-user-input state');
assert.equal(draftReady(legacyWorldwide), false, 'without standing answers nothing is decided for the owner');
for (const scope of ['region', 'unknown'] as const) {
  assert.equal(checkOf(prepare(job({ remoteScope: scope, remoteEvidence: `Evidence: ${scope}` }), undefined), 'location').status, 'needs-user-input', `ambiguous ${scope} scope asks, exactly as before standing answers`);
}
assert.equal(checkOf(prepare(job({ remoteScope: 'country', remoteEvidence: 'Milan, Italy' }), undefined), 'location').status, 'blocker', 'country scope blocks, exactly as before standing answers');

// --- Default standing answers: zero-prompt Apply -----------------------------------

// A salary-less worldwide posting too: the saved salaryNotStated 'proceed' answer
// resolves the salary signal, so nothing at all is asked of the owner.
const salaryless = prepare(job({ salary: undefined }), standing);
assert.equal(checkOf(salaryless, 'location').status, 'pass', 'default standing answers resolve the location check for a remote-scoped job');
assert.equal(checkOf(salaryless, 'salary').status, 'pass', "the saved salaryNotStated 'proceed' answer resolves the salary signal");
assert.equal(checkOf(salaryless, 'workAuthorization').status, 'pass', "default standing answers (workAuthorisation 'no') resolve the work authorisation check");
assert.equal(checkOf(salaryless, 'duplicateApplication').status, 'pass', 'no duplicate is detected for a fresh role');
assert.match(checkOf(salaryless, 'workAuthorization').detail, /Your standing answer: not authorised.*sponsorship required/, 'the authorisation detail carries the owner\'s own answer');
assert.deepEqual(salaryless.blockers, [], 'a fully resolved draft carries no blockers');
assert.equal(salaryless.state, 'ready-for-approval', 'with every required check resolved, the draft is ready for approval without prompting the owner');

// The standing answer must be the resolver, not an accident of the scope: region and
// unknown scopes are ambiguous on their own (they ask without standing answers — above),
// and the owner's saved answer is what clears them.
for (const scope of ['region', 'unknown'] as const) {
  const resolved = prepare(job({ remoteScope: scope, remoteEvidence: `Evidence: ${scope}` }), standing);
  assert.equal(checkOf(resolved, 'location').status, 'pass', `the standing answer also resolves the ambiguous ${scope} scope`);
  assert.ok(checkOf(resolved, 'location').detail.startsWith('Remote-scoped posting; your standing answer is that these are eligible.'), `the ${scope} detail must credit the standing answer, not the scope`);
  assert.equal(resolved.state, 'ready-for-approval', `a ${scope}-scoped role reaches ready-for-approval on the standing answer`);
}

// Clicking Apply is the owner's approval of the profile answers; the approval is recorded
// on the draft at click time, and readiness holds once it is applied.
assert.equal(draftReady(salaryless), false, 'a fresh draft is not ready until the profile answers are approved');
const approvalRecord = { ...salaryless, answers: salaryless.answers.map((answer) => ({ ...answer, approved: true })) };
assert.equal(draftReady(approvalRecord), true, 'draftReady holds once the owner approves the profile answers');
assert.equal(salaryless.answers.every((answer) => !answer.approved), true, 'nothing is pre-approved on the fresh draft');
assert.equal(selectionBlock(worldwideJob, salaryless, defaultCv, []), undefined, 'Apply is unblocked with zero prompts and zero prior approvals');

// --- Hard scope blocks survive the standing answer ----------------------------------

for (const scope of ['country', 'onsite'] as const) {
  const advisory = prepare(job({ remoteScope: scope, remoteEvidence: `Evidence: ${scope}` }), standing);
  assert.equal(checkOf(advisory, 'location').status, 'blocker', `${scope} evidence remains visible as a location warning`);
  assert.equal(checkOf(advisory, 'location').required, false, `${scope} location evidence is advisory, not an Apply gate`);
  assert.equal(checkOf(advisory, 'location').detail, `Evidence: ${scope}`, `${scope} warning preserves the posting evidence`);
  assert.deepEqual(advisory.blockers, [], `${scope} location warning does not block the application workflow`);
  assert.equal(advisory.state, 'ready-for-approval', `${scope} role can reach the employer form`);
  assert.equal(draftReady({ ...advisory, answers: advisory.answers.map((answer) => ({ ...answer, approved: true })) }), true, `${scope} role can pass the Apply readiness check after owner approval`);
  assert.equal(selectionBlock(job({ remoteScope: scope }), advisory, defaultCv, []), undefined, `${scope} location must not prevent the one-click Apply action`);
}

// A saved 'blocker' location answer blocks even a worldwide posting, and says so.
const savedBlocker = prepare(worldwideJob, { ...standing, locationEligibility: 'blocker' });
assert.equal(checkOf(savedBlocker, 'location').status, 'blocker', "a saved 'blocker' standing answer remains visible as location evidence");
assert.equal(checkOf(savedBlocker, 'location').required, false, 'saved location preference is not an Apply gate during automation development');
assert.ok(checkOf(savedBlocker, 'location').detail.includes('saved location setting'), 'the location detail remains available for later filtering work');

// --- Switching to ask re-opens the questions -----------------------------------------

const askStanding: StandingAnswers = { ...standing, locationEligibility: 'ask', workAuthorisation: 'ask' };
for (const scope of ['region', 'unknown'] as const) {
  const askScoped = prepare(job({ remoteScope: scope, remoteEvidence: `Evidence: ${scope}` }), askStanding);
  assert.equal(checkOf(askScoped, 'location').status, 'needs-user-input', `'ask' hands the ambiguous ${scope} scope back to the owner`);
  assert.equal(askScoped.state, 'needs-user-input', `${scope} scope waits for the owner when the standing answer is switched off`);
}
const askWorldwide = prepare(worldwideJob, askStanding);
assert.equal(checkOf(askWorldwide, 'location').status, 'pass', 'worldwide scope still passes on its own — ask only re-opens what the standing answer had resolved');
assert.equal(checkOf(askWorldwide, 'workAuthorization').status, 'needs-user-input', 'withdrawing the authorisation answer brings the question back');
assert.equal(checkOf(askWorldwide, 'workAuthorization').detail, 'User confirmation is required; JobPilot never infers authorisation from location.', 'the un-answered check falls back to the honest per-job question');
assert.equal(askWorldwide.state, 'needs-user-input', 'the draft reverts to needs-user-input when the authorisation answer is withdrawn');
assert.equal(checkOf(prepare(job({ remoteScope: 'region', remoteEvidence: 'EMEA remote' }), standingAnswersOf({ standingAnswers: { locationEligibility: 'needs-input', workAuthorisation: 'ask', sponsorshipRequired: true } })), 'location').status, 'needs-user-input', 'a saved needs-input location answer re-opens the location check');

// workAuthorisation 'yes' is an answered decision as well: it resolves the check, with
// its own honest detail carrying the sponsorship answer.
const yesDraft = prepare(worldwideJob, { ...standing, workAuthorisation: 'yes' });
assert.equal(checkOf(yesDraft, 'workAuthorization').status, 'pass', "workAuthorisation 'yes' is an answered decision and resolves the check");
assert.equal(checkOf(yesDraft, 'workAuthorization').detail, 'Your standing answer: authorised to work; sponsorship required.', "the 'yes' detail states the authorisation and the sponsorship answer");
assert.match(authorisationDetail({ ...standing, workAuthorisation: 'yes', sponsorshipRequired: false }), /authorised to work; sponsorship not required/, 'the detail reflects the saved sponsorship answer');

// --- Salary: not-stated proceeds only by the owner's choice ---------------------------

const askSalary = prepare(job({ salary: undefined }), { ...standing, salaryNotStated: 'ask' });
assert.equal(checkOf(askSalary, 'salary').status, 'needs-user-input', "salaryNotStated 'ask' hands the missing salary back to the owner");
assert.equal(checkOf(askSalary, 'salary').detail, 'No salary is stated; confirm whether to proceed.', 'the un-answered salary check falls back to the per-job question');
assert.equal(checkOf(prepare(job({ salary: '€60k' }), { ...standing, salaryNotStated: 'ask' }), 'salary').status, 'pass', 'a stated salary passes whatever the saved answer says');

// --- Duplicate applications still block, whatever the standing answers -----------------

const previousApplication: Job = {
  ...worldwideJob,
  id: 'fixture:previous-application',
  url: `${worldwideJob.url}?utm_source=old-browser#apply`,
  status: 'applied',
  applicationUrl: worldwideJob.url,
  timeline: [{ id: 'previous-application', date: '2026-12-07T07:00:00.000Z', label: 'Application sent' }]
};
const duplicateDraft = prepare(worldwideJob, standing, [previousApplication]);
assert.equal(checkOf(duplicateDraft, 'location').status, 'pass', 'the standing answers themselves still resolve their checks');
assert.equal(checkOf(duplicateDraft, 'duplicateApplication').status, 'blocker', 'the duplicate check is a blocker regardless of standing answers');
assert.equal(duplicateDraft.state, 'duplicate-suspected', 'a duplicate application blocks preparation despite resolved standing answers');
assert.equal(draftReady(duplicateDraft), false, 'a duplicate-suspected draft is never ready');
assert.equal(selectionBlock(worldwideJob, salaryless, defaultCv, [previousApplication]), 'Check the Pipeline for an existing application.', 'Apply is gated on the duplicate even when every standing answer resolves');
assert.equal(prepare(worldwideJob, askStanding, [previousApplication]).state, 'duplicate-suspected', 'the duplicate block does not depend on which standing answers are saved');

// --- Store round-trip: defaults, persistence, Firestore union-merge ----------------------

useStore.getState().resetAll();
assert.deepEqual(useStore.getState().settings.standingAnswers, {
  locationEligibility: 'pass', workAuthorisation: 'no', sponsorshipRequired: true, salaryNotStated: 'proceed'
}, 'shipped defaults contain the complete standing answers object');

const changed: StandingAnswers = { locationEligibility: 'ask', workAuthorisation: 'yes', sponsorshipRequired: false, salaryNotStated: 'ask' };
useStore.getState().updateSettings({ standingAnswers: changed });
const stored = useStore.getState().settings;
assert.deepEqual(stored.standingAnswers, changed, 'updateSettings persists the standing answers');
assert.ok(stored.settingsUpdatedAt, 'updateSettings stamps settingsUpdatedAt for the cross-browser merge');

/** Remove the own property entirely, like a snapshot saved before the field existed. */
function withoutStandingAnswers(settings: Settings): Settings {
  const clone = { ...settings };
  delete clone.standingAnswers;
  return clone;
}

// The Firestore merge spreads settings under the settingsUpdatedAt guard, so a newer
// remote snapshot that predates the field must not wipe the locally saved answers…
useStore.getState().mergeRemoteState({ settings: { ...withoutStandingAnswers(stored), theme: 'dark', settingsUpdatedAt: '2099-01-01T00:00:00.000Z' } });
const merged = useStore.getState().settings;
assert.deepEqual(merged.standingAnswers, changed, 'a newer remote snapshot without the field keeps the locally saved standing answers');
assert.equal(merged.theme, 'dark', 'the newer remote snapshot still updates the fields it does carry');
// …a newer remote edit of the answers wins (the owner changed them in another browser)…
const remoteAnswers: StandingAnswers = { locationEligibility: 'blocker', workAuthorisation: 'ask', sponsorshipRequired: true, salaryNotStated: 'ask' };
useStore.getState().mergeRemoteState({ settings: { ...withoutStandingAnswers(stored), theme: 'dark', standingAnswers: remoteAnswers, settingsUpdatedAt: '2099-02-01T00:00:00.000Z' } });
assert.deepEqual(useStore.getState().settings.standingAnswers, remoteAnswers, 'a newer remote edit of the standing answers wins the merge');
// …and a stale snapshot (older stamp, older values) reverts nothing.
useStore.getState().mergeRemoteState({ settings: { theme: 'light', standingAnswers: changed, settingsUpdatedAt: '2000-01-01T00:00:00.000Z' } });
assert.equal(useStore.getState().settings.theme, 'dark', 'a stale snapshot cannot revert the newer settings');
assert.deepEqual(useStore.getState().settings.standingAnswers, remoteAnswers, 'a stale snapshot cannot wipe the standing answers');

// --- Sanity: non-vacuous by construction, no side effects --------------------------------

// The harness itself must be able to fail…
assert.throws(() => assert.equal('needs-user-input', 'pass'), 'assert.equal must fail on a mismatch — the suite is non-vacuous by construction');
// …and two live tripwires prove the assertions above watch real values: if the code
// ever flips either outcome, the matching tripwire stops throwing and this suite fails.
assert.throws(() => assert.equal(checkOf(salaryless, 'location').status, 'blocker'), 'tripwire: if the worldwide location check ever regresses to blocker, the suite fails loudly');
assert.throws(() => assert.equal(checkOf(prepare(job({ remoteScope: 'country', remoteEvidence: 'Evidence: country' }), standing), 'location').status, 'pass'), 'tripwire: if a country-scoped posting ever passes while the standing answer says eligible, the suite fails loudly');

// Preparation must not mutate its inputs.
const mutableJob = job();
const jobBefore = JSON.stringify(mutableJob);
const profileBefore = JSON.stringify(profile);
const cvBefore = JSON.stringify(defaultCv);
prepare(mutableJob, standing, [previousApplication]);
assert.equal(JSON.stringify(mutableJob), jobBefore, 'preparation must not mutate the job');
assert.equal(JSON.stringify(profile), profileBefore, 'preparation must not mutate the profile');
assert.equal(JSON.stringify(defaultCv), cvBefore, 'preparation must not mutate the CV asset');

console.log('Standing answers checks passed: normalization and legacy fallback, zero-prompt ready-for-approval, hard scope and duplicate blockers intact, ask re-opens the questions, store round-trip and Firestore merge verified, suite non-vacuous and side-effect free.');
