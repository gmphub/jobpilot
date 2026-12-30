import { strict as assert } from 'node:assert';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

const store = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => store.set(k, v),
  removeItem: (k: string) => store.delete(k)
};
const { STARTER_JOBS } = await import('../src/lib/starterJobs.ts');
const { defaultProfile, jobChangedAt, migratePersistedState, sanitizeImportedState, useStore } = await import('../src/store/useStore.ts');
const { scoreJob, detectRemoteScope, italyRemoteEligibility, isItalyEligibleRemote, isExcludedByProfile, isExcludedByFeedback, titleSignalsForFeedback, availableJobs, titleMatchScore } = await import('../src/lib/scoring.ts');
const { isItalyEligibleRemote: isScheduledItalyEligibleRemote, isUnknownRemoteCandidate: isScheduledUnknownRemoteCandidate, sourceVisibleCount } = await import('../public/automation/scan.mjs');
const { SOURCE_DIRECTORY } = await import('../src/lib/sourceCatalog.ts');
const { selectNewestScheduledSnapshot, scheduledJobsFromSnapshot } = await import('../src/lib/sources.ts');
const { isRelevantTitle, filterRelevant, resolveRelayBase, DEFAULT_SOURCE_RELAY_URL, classifyJobicyGeo, classifyHimalayasRestrictions } = await import('../src/lib/sources.ts');
const { safeExternalPostingUrl } = await import('../src/lib/posting.ts');
const { tailorCV } = await import('../src/lib/tailoring.ts');
const { generateCoverLetter, wordCount } = await import('../src/lib/coverLetter.ts');
const { buildQuestionBank } = await import('../src/lib/interview.ts');
const { defaultCv } = await import('../src/store/useStore.ts');
const { DEFAULT_APPLICATION_ASSET_CONFIG, DEFAULT_APPLICATION_RULES, findDuplicateApplication, markUploadUploaded, markSubmissionSent, markSubmissionOutcome, retryAllowed, detectSubmissionConfirmation, prepareApplicationDraft, draftReady, validateApplicationConfig, reconcileApplicationAssets, isUploadablePdfAsset } = await import('../src/lib/applicationAssistant.ts');

assert.equal(STARTER_JOBS.length, 8, 'starter fixtures should cover the complete logic sample set');
for (const title of [
  'Senior Learning Solutions Partner',
  'Europe Learning Partner',
  'AI Enablement and Learning Specialist',
  'Customer Education Program Manager',
  'Training Specialist',
  'Educational Consultant'
]) {
  assert.equal(isRelevantTitle(title), true, `${title} should pass the relevant-title gate`);
}
// Customer-support roles are no longer a relevance family (owner decision 2026-12-11).
for (const title of [
  'Customer Support Specialist, Italian/English',
  'Customer Success Manager, EMEA',
  'Suporte ao Cliente — remote',
  'Assistenza Clienti (remote)'
]) {
  assert.equal(isRelevantTitle(title), false, `${title} should not pass the relevant-title gate`);
}
assert.equal(isRelevantTitle('Warehouse Associate'), false, 'unrelated titles stay blocked');
assert.equal(isRelevantTitle('Learning Experience Designer Intern'), false, 'internships are excluded even when the title has a core LXD phrase');
assert.equal(isRelevantTitle('Instructional Designer Trainee'), false, 'trainee roles are excluded');
assert.equal(isRelevantTitle('International Learning Experience Designer'), true, 'international must not be mistaken for intern');
assert.equal(isRelevantTitle('Senior UX/UI Designer'), true, 'UX/UI target roles pass the relevance gate');
assert.equal(isRelevantTitle('Product Designer'), true, 'product design target roles pass the relevance gate');
assert.equal(isRelevantTitle('UX Researcher'), true, 'UX research target roles pass the relevance gate');
assert.equal(classifyJobicyGeo('USA', 'Remote role').scope, 'country', 'US-only Jobicy geography remains country-locked');
assert.equal(classifyHimalayasRestrictions([]).scope, 'worldwide', 'empty Himalayas restrictions mean worldwide');
assert.equal(classifyHimalayasRestrictions(['Italy']).scope, 'region', 'Himalayas explicitly permits candidates in Italy');
assert.equal(classifyHimalayasRestrictions(['Europe']).scope, 'region', 'Himalayas Europe-wide restrictions include Italy');
assert.equal(classifyHimalayasRestrictions(['United States']).scope, 'country', 'Himalayas US-only restrictions remain country-locked');
assert.equal(classifyHimalayasRestrictions(['Germany', 'France']).scope, 'country', 'a list of countries omitting Italy is not Europe-wide');
assert.equal(classifyJobicyGeo('Germany', 'Remote role').scope, 'country', 'a single European country is not automatically Italy-eligible');
assert.equal(classifyJobicyGeo('Czechia, Hungary, Poland, Romania, Slovakia', 'Remote role').scope, 'country', 'a list of allowed European countries that omits Italy remains restricted');
assert.equal(classifyJobicyGeo('Italy', 'Remote role').scope, 'region', 'Jobicy explicitly includes Italy');
assert.equal(classifyJobicyGeo('Europe', 'Remote role').scope, 'region', 'Jobicy explicitly includes Europe');
assert.equal(classifyJobicyGeo('Worldwide', 'Remote role').scope, 'worldwide', 'Jobicy explicitly permits worldwide work');
assert.equal(classifyJobicyGeo('Remote', 'Remote role').scope, 'unknown', 'generic remote without eligible countries remains unknown');
assert.equal(classifyJobicyGeo('USA', 'Hybrid, two days in office').scope, 'onsite', 'explicit hybrid/on-site requirement wins');
assert.equal(titleMatchScore('Instructional Designer', defaultProfile.targetTitles).value, 1, 'explicit target roles remain eligible');
assert.equal(titleMatchScore('Senior UX/UI Designer', defaultProfile.targetTitles).value, 1, 'explicit UX/UI roles remain eligible');
assert.equal(titleMatchScore('Product Designer', defaultProfile.targetTitles).value, 1, 'explicit product design roles remain eligible');
assert.equal(titleMatchScore('UX Researcher', defaultProfile.targetTitles).value, 1, 'explicit UX research roles remain eligible');
assert.equal(titleMatchScore('Senior Visual Designer', defaultProfile.targetTitles).value, 0.45, 'generic visual design does not become a target role');
assert.equal(titleMatchScore('Education Coordinator', defaultProfile.targetTitles).value, 0.45, 'generic education roles do not pass the direct-title gate');
assert.equal(titleMatchScore('Learning Assistant', defaultProfile.targetTitles).value, 0.45, 'generic learning support roles do not pass the direct-title gate');
assert.equal(titleMatchScore('Educational Content and Curriculum Intern', defaultProfile.targetTitles).value, 0.15, 'internships are excluded even when the title mentions curriculum');
assert.equal(titleMatchScore('International Learning Experience Designer', defaultProfile.targetTitles).value, 1, 'international roles are not mistaken for internships');
assert.equal(titleMatchScore('Sales Enablement Manager', defaultProfile.targetTitles).value, 0.15, 'sales roles remain excluded');
assert.equal(resolveRelayBase('', true), DEFAULT_SOURCE_RELAY_URL, 'browser scans use the deployed relay by default');
assert.equal(resolveRelayBase('  https://custom-relay.example/  ', true), 'https://custom-relay.example', 'an explicit relay override wins and is normalized');
assert.equal(resolveRelayBase('', false), 'http://127.0.0.1:3000', 'server-side development keeps the local relay default');
assert.equal(safeExternalPostingUrl('https://jobicy.com/jobs/123-role'), 'https://jobicy.com/jobs/123-role', 'external job listing URLs remain directly navigable');
assert.equal(safeExternalPostingUrl('http://jobicy.com/jobs/123-role'), undefined, 'insecure external URLs are not rendered as posting links');
assert.equal(safeExternalPostingUrl('javascript:alert(1)'), undefined, 'script URLs are never rendered as external posting links');
assert.equal(safeExternalPostingUrl('https://user:pass@example.com/job'), undefined, 'credential-bearing URLs are rejected');
assert.equal(safeExternalPostingUrl('not a URL'), undefined, 'malformed URLs are rejected');

assert.deepEqual(
  new Set(STARTER_JOBS.map((job) => job.remoteScope)),
  new Set(['worldwide', 'region', 'country', 'onsite']),
  'fixtures should cover worldwide, region, country and onsite roles'
);
assert.ok(STARTER_JOBS.some((job) => job.employmentType === 'Contract'), 'fixtures should include a contract role');

// Eligibility must stay explainable: every reason branch is asserted, and the thin
// predicate wrapper must keep exactly the old verdict (a job the app hides now says why).
const eligibilityJob = (
  remoteScope: Parameters<typeof italyRemoteEligibility>[0]['remoteScope'],
  location: string,
  description: string,
  remoteEvidence = ''
) => ({ remoteScope, location, description, remoteEvidence });

const ELIGIBILITY_CASES: { name: string; job: Parameters<typeof italyRemoteEligibility>[0]; eligible: boolean; reason: string }[] = [
  { name: 'worldwide scope', job: eligibilityJob('worldwide', 'Remote — worldwide', 'Work from anywhere in the world.', 'worldwide'), eligible: true, reason: 'ok: worldwide' },
  { name: 'region covering Europe', job: eligibilityJob('region', 'EMEA', 'Remote across Europe, any location in the region.', 'EMEA region'), eligible: true, reason: 'ok: region covers Europe' },
  { name: 'EMEA remote with no onsite requirement', job: eligibilityJob('region', 'EMEA, Argentina, Brazil, Canada, USA', 'This is a distributed role with no onsite requirement. Work business hours with overlap across US time zones.', 'Jobicy remote listing explicitly includes Europe/EMEA: EMEA, Argentina, Brazil, Canada, USA.'), eligible: true, reason: 'ok: region covers Europe' },
  { name: 'region without Europe', job: eligibilityJob('region', 'US time zones', 'Remote within US time zones.', 'US time zones required'), eligible: false, reason: 'region-limited: Europe not confirmed' },
  { name: 'unknown scope with a remote signal but no eligible countries', job: eligibilityJob('unknown', 'Remote', 'Distributed team, work from home with flexible hours.', 'Marked remote, but the eligible locations are not stated.'), eligible: false, reason: 'unknown: remote geography not stated' },
  { name: 'unknown scope with explicit Europe remote eligibility', job: eligibilityJob('unknown', 'Remote', 'This role is remote and open to candidates across Europe.', 'Remote across Europe.'), eligible: true, reason: 'ok: region covers Europe' },
  { name: 'unknown scope with worldwide customer wording only', job: eligibilityJob('unknown', 'Remote', 'Remote role at a global product company serving users worldwide.', 'Marked remote, but eligible locations are not stated.'), eligible: false, reason: 'unknown: remote geography not stated' },
  { name: 'unknown scope without remote evidence', job: eligibilityJob('unknown', 'Austin, TX', 'Great team, great benefits, great coffee.', ''), eligible: false, reason: 'no remote evidence' },
  { name: 'onsite scope', job: eligibilityJob('onsite', 'Austin, TX', 'Hybrid, three days in office.', 'Location-bound role.'), eligible: false, reason: 'onsite' },
  { name: 'US-only posting', job: eligibilityJob('unknown', 'United States', 'Remote role. US only.', ''), eligible: false, reason: 'country-limited: US only' },
  { name: 'Canada-only posting', job: eligibilityJob('unknown', 'Canada', 'Remote. Canada only.', ''), eligible: false, reason: 'country-limited: Canada only' },
  { name: 'UK-only posting', job: eligibilityJob('unknown', 'London, UK', 'Remote. Must be based in the UK.', ''), eligible: false, reason: 'country-limited: UK only' },
  { name: 'India-only posting', job: eligibilityJob('unknown', 'India', 'Remote. India only.', ''), eligible: false, reason: 'country-limited: India only' },
  { name: 'Australia-only posting', job: eligibilityJob('unknown', 'Australia', 'Remote. Australia only.', ''), eligible: false, reason: 'country-limited: Australia only' },
  { name: 'single-country scope', job: eligibilityJob('country', 'Austin, TX', 'Authorized to work in the US required. Remote.', 'US work authorization required'), eligible: false, reason: 'country-limited: one country only' },
  { name: 'unnamed location limit', job: eligibilityJob('unknown', 'Remote', 'You must be located in the country to apply.', ''), eligible: false, reason: 'country-limited: one country only' },
  // "Remote (USA)" in the TITLE must count even when the location field just says Remote.
  { name: 'US-only title', job: { ...eligibilityJob('unknown', 'Remote', 'Join our distributed team.', ''), title: 'Learning Designer (Remote - USA)' }, eligible: false, reason: 'country-limited: US only' },
  { name: 'US-only title, parentheses', job: { ...eligibilityJob('unknown', 'Remote', 'Join our distributed team.', ''), title: 'Instructional Designer (Remote (US))' }, eligible: false, reason: 'country-limited: US only' },
  { name: 'US remote in title', job: { ...eligibilityJob('unknown', 'Remote', 'Join our distributed team.', ''), title: 'US Remote - Learning Architect' }, eligible: false, reason: 'country-limited: US only' },
  { name: 'Europe title stays eligible', job: { ...eligibilityJob('unknown', 'Remote', 'Join our distributed team.', ''), title: 'Learning Designer (Remote - Europe)' }, eligible: true, reason: 'ok: region covers Europe' },
  // A bare non-European country in the location is decisive, even without "only" wording.
  { name: 'USA location, remote only', job: eligibilityJob('unknown', 'USA', 'Join our distributed team.', ''), eligible: false, reason: 'country-limited: US only' },
  { name: 'USA location but worldwide wording', job: eligibilityJob('unknown', 'USA', 'Work from anywhere in the world.', ''), eligible: true, reason: 'ok: worldwide' },
  { name: 'Canada location', job: eligibilityJob('unknown', 'Toronto, Canada', 'Remote role.', ''), eligible: false, reason: 'country-limited: Canada only' },
  { name: 'UK location', job: eligibilityJob('unknown', 'London, UK', 'Remote role.', ''), eligible: false, reason: 'country-limited: UK only' }
];
for (const item of ELIGIBILITY_CASES) {
  const verdict = italyRemoteEligibility(item.job);
  assert.equal(verdict.eligible, item.eligible, `${item.name}: eligibility verdict must stay stable`);
  assert.equal(verdict.reason, item.reason, `${item.name}: the reason must explain the verdict`);
  assert.equal(isItalyEligibleRemote(item.job), item.eligible, `${item.name}: the thin wrapper must keep the predicate verdict`);
}
for(const [description,expected] of [
  ['Remote anywhere in the European Union.',true],
  ['Remote US, Canada, Europe and Italy.',true],
  ['Remote in Italy.',true],
  ['Remote in Europe except Italy.',false],
  ['Remote worldwide. Candidates must be based in the U.S.',false],
  ['Remote in Europe. Must be located in Canada.',false]
] as const){
  const job=eligibilityJob('unknown','Remote',description);
  assert.equal(isItalyEligibleRemote(job),expected,description);
  assert.equal(isScheduledItalyEligibleRemote(job),expected,'Scheduled scan · '+description);
}
for (const job of STARTER_JOBS) {
  assert.equal(isItalyEligibleRemote(job), italyRemoteEligibility(job).eligible, `${job.id}: wrapper and explainable decision must agree`);
}
// An unknown-scope alert needs positive evidence from the posting.
const alertScope = {
  remoteScope: 'unknown' as const,
  location: 'Austin, TX',
  description: 'LinkedIn job alert match: Learning Technology Analyst at Acme (Austin, TX). The alert email carries no job description — open the posting on LinkedIn for the full text.',
  remoteEvidence: 'No explicit remote statement found.'
};
const alertVerdict = italyRemoteEligibility(alertScope);
assert.equal(alertVerdict.eligible, false, 'a negative detector message cannot qualify a vacancy');
assert.equal(alertVerdict.reason, 'no remote evidence', 'an empty alert should explain why it was excluded');
console.log('Eligibility reason checks passed: every reason branch keeps its verdict and now explains it.');
assert.equal(
  jobChangedAt({ fetchedAt: '2026-12-08T07:00:00.000Z', timeline: [{ id: 'applied', date: '2026-12-08T07:05:00.000Z', label: 'Application sent' }] }),
  '2026-12-08T07:05:00.000Z',
  'job merge freshness must prefer the newest pipeline timeline event'
);

for (const job of STARTER_JOBS) {
  const score = scoreJob(job, defaultProfile, { remoteOnly: true });
  const tailor = tailorCV(job, defaultProfile);
  const letter = generateCoverLetter(job, defaultProfile, 'direct');
  const questions = buildQuestionBank(job);
  console.log(`${String(score.total).padStart(3)} | ${job.remoteScope.padEnd(9)} | ${job.title} @ ${job.company}`);
  console.log(`    comps: ${score.components.map((c) => `${c.key}:${c.points}`).join(' ')}`);
  console.log(`    matched ${score.matchedKeywords.length}, missing ${score.missingKeywords.length}, bullets ${tailor.bullets.length}, letter ${wordCount(letter)} words, questions ${questions.length}`);
  assert.ok(!Number.isNaN(score.total), `${job.id}: score must be numeric`);
  assert.doesNotMatch(tailor.summary,/with \d+ years of experience in/i);
  assert.doesNotMatch(letter,/someone who can instructional design/i);
  assert.ok(tailor.summary, `${job.id}: tailoring must produce a summary`);
  assert.ok(wordCount(letter) >= 150, `${job.id}: cover letter must be at least 150 words`);
  assert.ok(questions.length > 0, `${job.id}: interview question bank must not be empty`);
}
console.log('\n--- SAMPLE LETTER ---\n' + generateCoverLetter(STARTER_JOBS[0], defaultProfile, 'warm'));

const worldwideDraft = prepareApplicationDraft(STARTER_JOBS[0], defaultProfile, [defaultCv]);
if (worldwideDraft.decision.fallback || worldwideDraft.decision.matchedRuleId !== 'learning-experience-design') throw new Error('Rule evaluator did not select the expected LXD rule');
if (!worldwideDraft.evidence.length || worldwideDraft.evidence.every((item) => item.kind !== 'decision')) throw new Error('Application draft has no decision evidence');
if (worldwideDraft.evidence.some((item) => item.kind === 'upload') || worldwideDraft.uploads.length) throw new Error('The built-in profile-editor placeholder must never create upload evidence or an upload');
if (!worldwideDraft.blockers.some((item) => /CV|résumé|resume/i.test(item))) throw new Error('A draft without a real PDF must have an explicit CV blocker');
if (draftReady(worldwideDraft)) throw new Error('Draft should not be ready before answer approval and required checks');
const previousApplication = {
  ...STARTER_JOBS[0],
  id: 'fixture:previous-application',
  url: `${STARTER_JOBS[0].url}?utm_source=old-browser#apply`,
  status: 'applied' as const,
  timeline: [{ id: 'previous-application', date: '2026-12-07T07:00:00.000Z', label: 'Application sent' }]
};
if (findDuplicateApplication(STARTER_JOBS[0], [previousApplication])?.id !== previousApplication.id) throw new Error('Canonical URL duplicate was not detected');
const uploadTestCv = { ...defaultCv, id: 'cv:upload-test', label: 'upload-test.pdf', fileName: 'upload-test.pdf', mimeType: 'application/pdf', localDataUrl: 'data:application/pdf;base64,JVBERi0xLjQ=', isMaster: true, category: 'lxd' as const, defaultForCategories: ['lxd' as const] };
const uploadTestDraft = prepareApplicationDraft(STARTER_JOBS[0], defaultProfile, [uploadTestCv]);
const uploadId = uploadTestDraft.uploads[0]?.id;
if (!uploadId) throw new Error('Expected an upload entry for a real PDF CV');
const confirmedDraft = markUploadUploaded(uploadTestDraft, uploadId);
if (confirmedDraft.uploads[0]?.status !== 'uploaded') throw new Error('Upload was not marked uploaded');
if (!confirmedDraft.evidence.some((item) => item.id.startsWith('upload:uploaded:'))) throw new Error('Upload confirmation evidence missing');
const sentDraft = markSubmissionSent(confirmedDraft);
if (sentDraft.state !== 'submitted') throw new Error('Sent draft must be recorded as submitted');
const confirmedSubmission = markSubmissionOutcome(sentDraft, 'confirmed');
if (confirmedSubmission.state !== 'confirmed' || !confirmedSubmission.evidence.some((item) => item.kind === 'confirmation')) throw new Error('Confirmed submission must be recorded with confirmation evidence');
if (!retryAllowed(confirmedSubmission)) throw new Error('A confirmed submission must not be treated as retry-blocked');
const uncertainSubmission = markSubmissionOutcome(sentDraft, 'uncertain');
if (uncertainSubmission.state !== 'submission-uncertain') throw new Error('Missing confirmation must create a submission-uncertain state');
if (retryAllowed(uncertainSubmission)) throw new Error('An uncertain submission must never be retried automatically');
if (markSubmissionSent(uncertainSubmission) !== uncertainSubmission) throw new Error('An uncertain submission must not be re-marked as sent');
if (!detectSubmissionConfirmation('Thank you for applying! Your application was received.') || detectSubmissionConfirmation('Please complete the form to continue')) throw new Error('Confirmation message detection is wrong');
const duplicateDraft = prepareApplicationDraft(STARTER_JOBS[0], defaultProfile, [defaultCv], DEFAULT_APPLICATION_RULES, undefined, DEFAULT_APPLICATION_ASSET_CONFIG, [previousApplication]);
if (duplicateDraft.state !== 'duplicate-suspected' || duplicateDraft.checks.find((item) => item.key === 'duplicateApplication')?.status !== 'blocker') throw new Error('Duplicate application did not block ATS preparation');
const invalidConfig = {
  ...DEFAULT_APPLICATION_ASSET_CONFIG,
  assets: { ...DEFAULT_APPLICATION_ASSET_CONFIG.assets, cvIds: [] },
  defaults: { ...DEFAULT_APPLICATION_ASSET_CONFIG.defaults, cvId: 'cv-does-not-exist' }
};
if (!validateApplicationConfig(invalidConfig, [defaultCv]).some((item) => item.includes('unavailable'))) throw new Error('Invalid asset references were not reported');
const blockedConfigDraft = prepareApplicationDraft(STARTER_JOBS[0], defaultProfile, [defaultCv], DEFAULT_APPLICATION_RULES, undefined, invalidConfig);
if (!blockedConfigDraft.blockers.some((item) => item.includes('ATS preparation'))) throw new Error('Invalid asset configuration did not block ATS preparation');

const restrictedDraft = prepareApplicationDraft(STARTER_JOBS.find((job) => job.remoteScope === 'country')!, defaultProfile, [defaultCv]);
const restrictedLocation = restrictedDraft.checks.find((item) => item.key === 'location');
if (!restrictedLocation || restrictedLocation.status !== 'blocker' || !restrictedLocation.required) throw new Error('Location block must be required');
if (!restrictedDraft.blockers.includes(restrictedLocation.detail)) throw new Error('Missing location blocker');

// The shipped rules point at the built-in placeholder id. With a library of uploaded
// CVs that id must resolve to the real master CV, otherwise every draft is invalid.
const uploadedCvs = [
  { ...defaultCv, id: 'cv:lxd', label: 'Gian_Mario_Pintus_LearningExperience_EN.pdf', fileName: 'Gian_Mario_Pintus_LearningExperience_EN.pdf', mimeType: 'application/pdf', localDataUrl: 'data:application/pdf;base64,JVBERi0xLjQ=', isMaster: true, category: 'lxd' as const, defaultForCategories: ['lxd' as const] },
  { ...defaultCv, id: 'cv:id', label: 'Gian_Mario_Pintus_InstructionalDesign_EN.pdf', fileName: 'Gian_Mario_Pintus_InstructionalDesign_EN.pdf', mimeType: 'application/pdf', localDataUrl: 'data:application/pdf;base64,JVBERi0xLjQ=', isMaster: false, category: 'instructional-design' as const, defaultForCategories: ['instructional-design' as const] }
];
assert.equal(isUploadablePdfAsset(defaultCv), false, 'the built-in profile-editor placeholder is not a real CV');
assert.equal(isUploadablePdfAsset({ ...defaultCv, id: 'cv:fake', fileName: 'profile-editor', mimeType: 'text/plain' }), false, 'text-only profile metadata cannot be uploaded as a CV');
assert.equal(isUploadablePdfAsset({ ...defaultCv, id: 'cv:pdf', fileName: 'verified.pdf', mimeType: 'application/pdf', localDataUrl: 'data:application/pdf;base64,JVBERi0xLjQ=' }), true, 'a real local PDF is uploadable');
const placeholderOnlyDraft = prepareApplicationDraft(STARTER_JOBS[0], defaultProfile, [defaultCv], DEFAULT_APPLICATION_RULES, undefined, DEFAULT_APPLICATION_ASSET_CONFIG);
if (placeholderOnlyDraft.uploads.length) throw new Error('The built-in profile placeholder must never be treated as an uploadable CV');
if (!placeholderOnlyDraft.blockers.some((item) => /CV|résumé|resume/i.test(item))) throw new Error('A missing real CV must be an explicit blocker');
const uploadedDraft = prepareApplicationDraft(STARTER_JOBS[0], defaultProfile, uploadedCvs, DEFAULT_APPLICATION_RULES, undefined, DEFAULT_APPLICATION_ASSET_CONFIG);
if (uploadedDraft.blockers.some((item) => item.includes('configuration'))) throw new Error('Uploaded CVs must satisfy the placeholder CV reference');
if (uploadedDraft.warnings.some((item) => item.includes('unavailable'))) throw new Error('Uploaded CVs must not report unavailable assets');
if (uploadedDraft.uploads.length !== 1 || uploadedDraft.uploads[0].assetId !== 'cv:lxd') throw new Error('Draft must attach the master uploaded CV');
if (!uploadedDraft.evidence.some((item) => item.kind === 'upload')) throw new Error('A real uploaded PDF must produce upload-ready evidence');
if (uploadedDraft.uploads[0].mimeType !== 'application/pdf') throw new Error('Attached CV must keep its PDF mime type');
const instructionalJob = { ...STARTER_JOBS[0], title: 'Instructional Designer', description: 'ADDIE, Articulate Storyline, SCORM and LMS curriculum design for adult learners.' };
const instructionalDraft = prepareApplicationDraft(instructionalJob, defaultProfile, uploadedCvs, DEFAULT_APPLICATION_RULES, undefined, DEFAULT_APPLICATION_ASSET_CONFIG);
if (instructionalDraft.uploads.length !== 1 || instructionalDraft.uploads[0].assetId !== 'cv:id') throw new Error('Instructional-design roles must attach the instructional-design CV');
const reconciled = reconcileApplicationAssets(DEFAULT_APPLICATION_ASSET_CONFIG, uploadedCvs);
if (reconciled.config.defaults.cvId !== 'cv:lxd') throw new Error('Default CV must resolve to the master uploaded CV');
if (!reconciled.config.assets.cvIds.includes('cv:id')) throw new Error('Reconciled assets must include the instructional-design CV');
if (reconcileApplicationAssets(DEFAULT_APPLICATION_ASSET_CONFIG, [defaultCv]).config.defaults.cvId !== 'cv-master-default') throw new Error('The built-in placeholder CV must stay untouched when it is the only CV');

console.log(`\nApplication assistant checks passed: ${worldwideDraft.evidence.length} evidence records; restricted role blocked safely.`);

const fixturePath = (name: string) => path.join(process.cwd(), 'scripts', 'fixtures', name);
const legacyFixture = JSON.parse(await readFile(fixturePath('persistence-legacy.json'), 'utf8')) as unknown;
const migrated = migratePersistedState(legacyFixture);
const legacyRoleProfile = migratePersistedState({ profile: { ...defaultProfile, targetTitles: ['Instructional Designer'] } }).profile!;
for (const title of ['UX Designer', 'UI Designer', 'UX/UI Designer', 'Product Designer', 'Interaction Designer', 'User Experience Designer']) assert.ok(legacyRoleProfile.targetTitles.includes(title), `existing saved profiles gain ${title} without losing prior targets`);
if (migrated.profile?.name !== 'Legacy profile') throw new Error('Legacy profile was not migrated');
if (migrated.profile?.headline !== defaultProfile.headline) throw new Error('Legacy migration dropped a default profile field');
if (migrated.profile?.excludeKeywords.filter((item) => item === 'Arabic').length !== 1) throw new Error('Legacy exclusions were not deduplicated');
if (migrated.jobs?.length !== 1 || migrated.jobs[0]?.id !== 'fixture:legacy-job') throw new Error('Legacy migration did not remove starter jobs while preserving user jobs');
if (migrated.settings?.scanOnOpen !== false || migrated.settings.enabledSources.Remotive !== false || migrated.settings.enabledSources.Himalayas !== true) throw new Error('Legacy settings migration did not preserve or backfill source settings');
if (!Array.isArray(migrated.cvs) || !migrated.applicationRules?.length) throw new Error('Legacy migration did not restore safe defaults for new persisted collections');

const backupFixture = JSON.parse(await readFile(fixturePath('persistence-backup.json'), 'utf8')) as unknown;
const imported = sanitizeImportedState(backupFixture);
if (imported.jobs?.length !== 1 || imported.jobs[0]?.id !== 'fixture:backup-job') throw new Error('Backup import did not filter starter jobs');
if (!imported.cvs?.length || imported.cvs[0]?.id !== 'cv:backup') throw new Error('Backup import dropped the CV library');
if (!imported.applicationDrafts?.['application:fixture:backup-job'] || imported.applicationRules?.[0]?.id !== 'backup-rule') throw new Error('Backup import dropped application assistant data');
if (imported.preps?.['fixture:backup-job']?.notes !== 'Keep this note') throw new Error('Backup import dropped interview notes');

useStore.getState().importState(backupFixture);
const restored = useStore.getState();
if (restored.profile.name !== 'Backup profile' || restored.profile.headline !== defaultProfile.headline) throw new Error('Store import did not merge profile data safely');
if (restored.jobs.length !== 1 || restored.cvs[0]?.id !== 'cv:backup' || !restored.applicationDrafts['application:fixture:backup-job']) throw new Error('Store import did not restore the complete local backup');
let malformedRejected = false;
try {
  sanitizeImportedState({ jobs: 'not-an-array' });
} catch {
  malformedRejected = true;
}
if (!malformedRejected) throw new Error('Malformed backup container was accepted');
console.log('Persistence migration and backup fixtures passed.');

// --- Relevance robustness fixtures -----------------------------------------
// Each check below failed before the matching rule was added: a clearly
// unrelated role family passed the relevance gate, weak "fully remote" wording
// beat a country-locked location, or a padded/malformed persisted value
// silently disabled an exclusion. The assertions above stay the ground truth
// for the intended LXD/ID families.
type FixtureJob = Parameters<typeof filterRelevant>[0][number];
const fixtureJob = (over: Record<string, unknown>): FixtureJob => ({
  id: 'fixture:job',
  source: 'Fixture',
  externalId: 'fixture-job',
  title: 'Role',
  company: 'Company',
  location: 'Remote',
  remoteScope: 'unknown' as const,
  remoteEvidence: '',
  url: 'https://example.test/job',
  description: '',
  tags: [],
  fetchedAt: '2026-12-20T00:00:00.000Z',
  status: 'new' as const,
  notes: '',
  research: '',
  timeline: [],
  contacts: [],
  ...over
} as FixtureJob);

// Dashboard, Feed and navigation must count only roles matching the owner's
// preferences: relevant title family, exclusions, location and the 40% score floor.
const availableFixtureJobs = Array.from({ length: 51 }, (_, index) => fixtureJob({
  id: `fixture:available-${index}`,
  title: index === 4 ? 'Sales Executive' : 'Instructional Designer',
  remoteScope: 'worldwide' as const,
  remoteEvidence: 'Worldwide remote',
  score: { total: index < 4 || index === 4 ? 60 : 20 }
}));
assert.equal(availableJobs(availableFixtureJobs, defaultProfile, [], { minScore: 40 }).length, 4,
  'only four roles meet the owner profile and 40% relevance threshold');
const unknownRemoteFixture = fixtureJob({
  id: 'fixture:unknown-remote',
  title: 'Instructional Designer',
  remoteScope: 'unknown',
  remoteEvidence: 'Marked remote.',
  description: 'Remote role with a distributed team and work-from-home arrangement.',
  score: { total: 80 }
});
assert.equal(availableJobs([unknownRemoteFixture], defaultProfile, [], { minScore: 40, includeUnknownRemote: false }).length, 0,
  'unknown remote candidates stay hidden when the owner disables include-unknown');
assert.equal(availableJobs([unknownRemoteFixture], defaultProfile, [], { minScore: 40, includeUnknownRemote: true }).length, 1,
  'unknown remote candidates are visible only when the owner enables include-unknown');

const freelanceFixture = fixtureJob({
  id: 'fixture:freelance-channel',
  title: 'Instructional Designer',
  opportunityChannel: 'freelance',
  compensationBasis: 'day-rate',
  remoteScope: 'worldwide' as const,
  remoteEvidence: 'Worldwide remote',
  score: { total: 80 }
});
const employmentFixture = fixtureJob({
  id: 'fixture:employment-channel',
  title: 'Instructional Designer',
  remoteScope: 'worldwide' as const,
  remoteEvidence: 'Worldwide remote',
  score: { total: 80 }
});
assert.equal(availableJobs([freelanceFixture, employmentFixture], defaultProfile, [], { minScore: 40 }).length, 1,
  'employment channel excludes freelance records by default');
assert.equal(availableJobs([freelanceFixture, employmentFixture], defaultProfile, [], { minScore: 40, channel: 'freelance' }).length, 1,
  'freelance channel includes only explicitly classified freelance records');
assert.equal(availableJobs([freelanceFixture, employmentFixture], defaultProfile, [], { minScore: 40 })[0].id, employmentFixture.id,
  'adding freelance projects cannot inflate employment counts');
assert.equal(availableJobs([freelanceFixture, employmentFixture], defaultProfile, [], { minScore: 40, channel: 'freelance' })[0].compensationBasis, 'day-rate',
  'freelance compensation basis is preserved separately');
assert.equal(availableJobs([fixtureJob({ id: 'fixture:legacy-no-channel', title: 'Instructional Designer', remoteScope: 'worldwide' as const, remoteEvidence: 'Worldwide remote', score: { total: 80 } })], defaultProfile, [], { minScore: 40 }).length, 1,
  'legacy jobs without a channel remain in employment');

const highScoringOffTarget = [
  fixtureJob({ id: 'fixture:ai-training', title: 'AI Training Specialist', remoteScope: 'worldwide' as const, remoteEvidence: 'Worldwide remote', score: { total: 95 } }),
  fixtureJob({ id: 'fixture:revenue-enablement', title: 'Director, Revenue Enablement', remoteScope: 'worldwide' as const, remoteEvidence: 'Worldwide remote', score: { total: 95 } })
];
assert.equal(availableJobs(highScoringOffTarget, defaultProfile, [], { minScore: 40 }).length, 0,
  'high keyword scores cannot admit AI training or revenue-enablement roles outside target titles');
assert.equal(availableJobs(availableFixtureJobs, defaultProfile, [], { minScore: 40 }).some((job) => /\bsales?\b/i.test(job.title)), false,
  'sales vacancies are excluded even when their score is high');
assert.ok(defaultProfile.excludeKeywords.some((keyword) => keyword.toLowerCase() === 'sales'),
  'Sales is visible in the default profile exclusions');
assert.equal(isExcludedByProfile(fixtureJob({
  title: 'Instructional Designer',
  description: 'Partner with the sales department to design learning.'
}), defaultProfile), false,
  'a learning-design role is not excluded just because its description mentions sales');
assert.equal(availableFixtureJobs.length, 51,
  'the broader scanned dataset remains intact; filtering does not delete jobs');
assert.equal((migratePersistedState({ settings: { minScore: 40 } }).settings as { minScore: number }).minScore, 40,
  'local persisted workspaces preserve the owner relevance threshold');

const dashboardSource = await readFile('src/pages/Dashboard.tsx', 'utf8');
const pipelineSource = await readFile('src/pages/Pipeline.tsx', 'utf8');
const scanHookSource = await readFile('src/hooks/useScan.ts', 'utf8');
const feedSource = await readFile('src/pages/Feed.tsx', 'utf8');
assert.ok(feedSource.includes('Payment basis:') && feedSource.includes("'day-rate': 'Day rate'"), 'freelance detail displays the source payment basis without converting it to guaranteed income');
assert.ok(feedSource.includes('Mark proposal sent') && feedSource.includes('onApplied={markJobApplied}'), 'freelance feed lets the user record a sent proposal in the separate pipeline');
const layoutSource = await readFile('src/components/Layout.tsx', 'utf8');
const jobRowSource = await readFile('src/components/JobRow.tsx', 'utf8');
const feedCssSource = await readFile('src/styles/global.css', 'utf8');
const textUtilsSource = await readFile('src/lib/text.ts', 'utf8');
const applicationAssistantSource = await readFile('src/pages/ApplicationAssistant.tsx', 'utf8');
const coverLetterSource = await readFile('src/pages/CoverLetter.tsx', 'utf8');
const storeSource = await readFile('src/store/useStore.ts', 'utf8');
assert.ok(feedSource.includes('stripHtml(job.description)') && jobRowSource.includes('truncate(stripHtml(job.description)'),
  'Feed preview and row snippets render HTML descriptions as clean readable text');
assert.ok(feedCssSource.includes('grid-template-columns: minmax(0, 1fr) minmax(320px, 0.85fr)') &&
  feedCssSource.includes('display: block;') && !feedCssSource.includes('display: none;\n  }\n\n  .star-grid'),
  'Right-hand review pane remains visible at desktop and compact desktop widths');
assert.ok(feedSource.includes('FULL JOB DESCRIPTION') && feedSource.includes('Apply ↗') && feedSource.includes('href={employerUrl}'),
  'Feed right pane shows the full description and opens the employer application directly');
assert.ok(feedSource.includes('<NotRelevantMenu onSelect={onNotRelevant} />'),
  'Feed right pane can dismiss a role without opening another page');
assert.ok(!feedSource.includes('onApply={() => navigate(\x60/apply/'),
  'Feed Apply no longer routes through the extra JobPilot application page');
assert.ok(jobRowSource.includes('selectable ? (') && jobRowSource.includes('Apply ↗'),
  'Feed row selection stays in the reading pane and its Apply action opens the source link');
assert.ok(!jobRowSource.includes('>Details</Link>') && !feedSource.includes('Open workspace'),
  'Feed selection and review do not force navigation to an extra job-details page');
assert.ok(applicationAssistantSource.includes('Edit full letter in Cover Letter Studio'),
  'Application page links to the editable cover-letter studio');
assert.ok(coverLetterSource.includes('draft?.coverLetter ?? job?.coverLetter'),
  'Cover Letter Studio edits the same saved application draft letter');
assert.ok(storeSource.includes('applicationDrafts: canUpdateDraft'),
  'Saving a cover letter updates the unsent application draft');
assert.ok(scanHookSource.includes('const combined = dedupeJobs(results.flatMap((result) => result.jobs));') && !scanHookSource.includes('filterRelevant(dedupeJobs'),
  'scan retains fetched source jobs in the workspace; dashboard/feed apply the single canonical eligibility selector');
assert.ok(dashboardSource.includes('availableJobs(jobs, profile, irrelevantFeedback, { includeUnknownRemote, minScore })'),
  'Dashboard uses the canonical available-role selector');
const pickerSource = await readFile('src/hooks/useFeedJobs.ts', 'utf8');
assert.ok(feedSource.includes('useFeedJobs(') && coverLetterSource.includes('useFeedJobs(') &&
  pickerSource.includes('inbox.select(availableJobs(jobs, profile, feedback'),
  'Feed and letter picker share eligibility and queue filtering');
assert.ok(layoutSource.includes('availableJobs(jobs, profile, irrelevantFeedback, { includeUnknownRemote, minScore })'),
  'navigation badge uses the canonical available-role selector');
assert.ok(feedSource.includes("location.pathname === '/freelance' ? 'freelance' : 'employment'"),
  'the dedicated freelance route selects the freelance opportunity channel');
assert.ok(feedSource.includes('opportunityChannel: channel as OpportunityChannel'),
  'manual imports inherit the currently selected channel');
assert.ok(dashboardSource.includes("channel: 'freelance'") && dashboardSource.includes('Freelance & contracts'),
  'Dashboard reports freelance opportunities in a separate metric');
assert.ok(layoutSource.includes("channel: 'freelance'") && layoutSource.includes("item.path === '/freelance'"),
  'navigation exposes an independent freelance count');
assert.ok(pipelineSource.includes("job.opportunityChannel === 'freelance'") &&
  pipelineSource.includes('applications.pipeline') && pipelineSource.includes('Freelance project'),
  'pipeline separates employment records and labels freelance projects');
assert.ok(pipelineSource.includes("params.get('channel') === 'freelance'") && pipelineSource.includes("setParams({ channel: 'freelance' })"),
  'pipeline has independent employment and freelance proposal views');
assert.ok(pipelineSource.includes("label: 'Proposal sent'") && pipelineSource.includes("label: 'Client discussion'") && pipelineSource.includes("label: 'Project won'"),
  'freelance pipeline stages describe proposal and client outcomes rather than employment applications');
assert.ok(pipelineSource.includes("const items = channelJobs.filter((job) => job.status === column.key)"),
  'pipeline columns only count records in the selected channel');


assert.ok(dashboardSource.includes('useWorkspaceHydration(false)') && dashboardSource.includes('workspaceReady ? open.length :'),
  'Dashboard waits for the signed-in workspace before displaying relevant-role counts');
assert.ok(feedSource.includes('useWorkspaceHydration(false)') && feedSource.includes('Restoring your synced workspace'),
  'Feed waits for the signed-in workspace before displaying role counts');
assert.ok(feedSource.includes('useState(settings.minScore)'),
  'Feed uses the owner preference after legacy default migration');
const robustness: string[] = [];
const check = (name: string, assertion: () => void) => {
  try {
    assertion();
  } catch (error) {
    robustness.push(`${name}: ${error instanceof Error ? error.message.split('\n')[0] : String(error)}`);
  }
};

// Wrong role family: a learning word is not enough on its own.
check('AI data-annotation roles are not L&D', () => assert.equal(isRelevantTitle('AI Training Specialist - Data Annotation Expert'), false));
check('AI model-training roles are not L&D', () => assert.equal(isRelevantTitle('JavaScript AI Training Specialist'), false));
check('a software engineer in AI enablement is not L&D', () => assert.equal(isRelevantTitle('Senior Software Engineer AI Enablement'), false));
check('revenue enablement is not L&D', () => assert.equal(isRelevantTitle('Director, Revenue Enablement - Consultative Skills Enablement'), false));
check('partner enablement without a learning word is not L&D', () => assert.equal(isRelevantTitle('Head of Partner Enablement'), false));
check('golf course manager is not L&D', () => assert.equal(isRelevantTitle('Golf Course Manager'), false));
check('clinical training is not L&D', () => assert.equal(isRelevantTitle('Clinical Training Specialist'), false));
check('AI enablement for learning stays L&D', () => assert.equal(isRelevantTitle('AI Enablement and Learning Specialist'), true));
check('instructional designer stays L&D', () => assert.equal(isRelevantTitle('Instructional Designer'), true));

// The description fallback must not rescue a title from the wrong family.
check('a sales title is not rescued by enablement boilerplate', () =>
  assert.deepEqual(filterRelevant([fixtureJob({ title: 'Sales Development Representative', description: 'We provide world-class enablement and customer education.' })]), []));
check('weak description words do not rescue an unrelated title', () =>
  assert.deepEqual(filterRelevant([fixtureJob({ title: 'Program Manager', description: 'You will partner with sales enablement.' })]), []));
check('a learning-design description does not rescue enablement-only sales titles', () =>
  assert.deepEqual(filterRelevant([fixtureJob({ title: 'Director, Revenue Enablement', description: 'Instructional design and learning design for our revenue team.' })]), []));
check('a strong learning-design description still rescues a generic title', () =>
  assert.equal(filterRelevant([fixtureJob({ title: 'Program Manager', description: 'Instructional design for compliance training.' })]).length, 1));
check('manual imports bypass the relevance gate', () =>
  assert.equal(filterRelevant([fixtureJob({ title: 'Sales Development Representative', manualImportAt: '2026-12-20T00:00:00.000Z' })]).length, 1));

// Remote scope: weak wording never upgrades a country-locked location; a
// declared worldwide scope never overrides an explicit country restriction.
check('weak worldwide wording loses to a US location', () =>
  assert.equal(detectRemoteScope('Fully remote. Join our distributed team.', 'USA').scope, 'country'));
check('explicit worldwide wording still beats a US location', () =>
  assert.equal(detectRemoteScope('Work from anywhere in the world.', 'USA').scope, 'worldwide'));
check('two days a week in the office is onsite', () =>
  assert.equal(detectRemoteScope('You will spend two days a week in the office.', 'Remote').scope, 'onsite'));
check('on site (two words) is onsite', () =>
  assert.equal(detectRemoteScope('On site in Milan three days a week.', 'Milan').scope, 'onsite'));
check('onsite evidence outranks a region signal', () =>
  assert.equal(detectRemoteScope('Hybrid role, EU only.', 'Remote').scope, 'onsite'));
check('a declared region cannot hide hybrid work', () =>
  assert.equal(isItalyEligibleRemote({ remoteScope: 'region', location: 'EMEA', description: 'Hybrid, two days in the office. Remote across Europe.', remoteEvidence: 'EMEA' }), false));
  assert.equal(isItalyEligibleRemote({ remoteScope: 'region', location: 'Italy', description: 'Remote role.', remoteEvidence: 'Jobicy remote listing explicitly includes Italy.' }), true, 'Italy is an explicit Europe-eligible location');
check('a declared worldwide scope cannot override US-only text', () =>
  assert.equal(isItalyEligibleRemote({ remoteScope: 'worldwide', location: 'Remote', description: 'Remote role, but US only.', remoteEvidence: 'worldwide' }), false));
check('Brazil-located remote is country-limited', () =>
  assert.equal(isItalyEligibleRemote({ remoteScope: 'unknown', location: 'São Paulo, Brazil', description: 'Remote role.', remoteEvidence: '' }), false));
check('a bare US location is country-limited', () =>
  assert.equal(isItalyEligibleRemote({ remoteScope: 'unknown', location: 'US', description: 'Fully remote.', remoteEvidence: '' }), false));
check('Canada in the title is country-limited', () =>
  assert.equal(isItalyEligibleRemote({ remoteScope: 'unknown', location: 'Remote', description: 'Join our team.', remoteEvidence: '', title: 'Learning Designer (Remote - Canada)' }), false));
check('Europe in the title stays eligible', () =>
  assert.equal(isItalyEligibleRemote({ remoteScope: 'unknown', location: 'Remote', description: 'Join our team.', remoteEvidence: '', title: 'Learning Designer (Remote - Europe)' }), true));

// Persisted exclusions: padding, line breaks, missing arrays and non-strings
// must not silently turn an exclusion off.
check('a padded exclusion keyword still excludes', () =>
  assert.equal(isExcludedByProfile({ title: 'Remote First Culture', description: '', tags: [] }, { excludeKeywords: ['  Remote   First '] }), true));
check('a multi-word exclusion crosses a line break', () =>
  assert.equal(isExcludedByProfile({ title: 'Role', description: 'Remote\nFirst culture', tags: [] }, { excludeKeywords: ['remote first'] }), true));
check('a non-string exclusion is ignored, not a crash', () =>
  assert.equal(isExcludedByProfile({ title: 'Arabic Language Specialist', description: '', tags: [] }, { excludeKeywords: [null as never] }), false));
check('a job without tags does not crash the exclusion check', () =>
  assert.equal(isExcludedByProfile({ title: 'Arabic Language Specialist', description: '', tags: undefined as never }, { excludeKeywords: ['Arabic'] }), true));

// Persisted feedback: malformed entries must not crash the filter, and role
// feedback must generalise beyond the old hard-coded subject list.
check('malformed feedback entries are skipped while valid ones still hide', () =>
  assert.equal(isExcludedByFeedback({ id: 'j1', title: 'Role', company: 'Company' }, [null as never, { jobId: 'j1' } as never]), true));
check('AI-training feedback generalises', () =>
  assert.ok(titleSignalsForFeedback('AI Training Specialist').includes('ai training')));
check('relevant teaching feedback stays conservative', () =>
  assert.deepEqual(titleSignalsForFeedback('Online English Teacher'), []));

const paddedMigration = migratePersistedState({ profile: { excludeKeywords: [' Arabic ', 'arabic', 'Sales'] } });
check('persisted exclusion keywords are trimmed and de-duplicated case-insensitively', () =>
  assert.equal((paddedMigration.profile?.excludeKeywords ?? []).filter((item) => item.trim().toLowerCase() === 'arabic').length, 1));
const importedProfile = sanitizeImportedState({ profile: { excludeKeywords: [' Arabic ', 'arabic', 'Sales'] } });
check('imported exclusion keywords are normalized too', () =>
  assert.equal((importedProfile.profile?.excludeKeywords ?? []).filter((item) => item.trim().toLowerCase() === 'arabic').length, 1));
const feedbackMigration = migratePersistedState({
  irrelevantFeedback: [null, { jobId: 'j1', title: 'Role', company: 'Company', titleSignals: ['ai training'], createdAt: '2026-01-01T00:00:00.000Z' }]
});
check('persisted feedback drops malformed entries', () =>
  assert.deepEqual((feedbackMigration.irrelevantFeedback ?? []).map((item) => item.jobId), ['j1']));

// A stricter relevance rule must never delete a job the owner already saved.
const savedIrrelevant = fixtureJob({ id: 'fixture:saved-irrelevant', title: 'AI Training Specialist', status: 'saved' as const });
useStore.setState({ jobs: [savedIrrelevant], irrelevantFeedback: [], deletedJobIds: [], deletedCvIds: [] });
useStore.getState().upsertJobs([fixtureJob({ id: 'fixture:new-relevant', title: 'Instructional Designer' })]);
check('a stricter filter never deletes a saved pipeline job', () =>
  assert.ok(useStore.getState().jobs.some((item) => item.id === 'fixture:saved-irrelevant')));
useStore.setState({ jobs: [], irrelevantFeedback: [], deletedJobIds: [], deletedCvIds: [] });
const fetchedOffTarget = fixtureJob({ id: 'fixture:fetched-off-target', title: 'AI Training Specialist' });
useStore.getState().upsertJobs([fetchedOffTarget]);
check('fetched source candidates are persisted for audit even when not display-relevant', () =>
  assert.ok(useStore.getState().jobs.some((item) => item.id === 'fixture:fetched-off-target')));
check('persisting off-target source candidates does not make them visible in the feed', () =>
  assert.equal(availableJobs(useStore.getState().jobs, defaultProfile, [], { minScore: 40 }).some((item) => item.id === 'fixture:fetched-off-target'), false));


if (robustness.length) throw new Error(`Relevance robustness fixtures failed (${robustness.length}):\n${robustness.join('\n')}`);
console.log('Relevance robustness fixtures passed.');

// A missing deep-link job is not declared missing until local persistence and the
// first Firebase workspace snapshot have settled. A timeout is unavailable, not missing.
const { applyRouteGate } = await import('../src/lib/workspaceHydration.ts');
assert.equal(applyRouteGate({ localReady: false, jobPresent: false, remote: 'waiting', timedOut: false }).state, 'loading');
assert.equal(applyRouteGate({ localReady: true, jobPresent: false, remote: 'waiting', timedOut: false }).state, 'loading');
assert.equal(applyRouteGate({ localReady: true, jobPresent: true, remote: 'waiting', timedOut: false }).state, 'ready');
assert.equal(applyRouteGate({ localReady: true, jobPresent: false, remote: 'settled', timedOut: false }).state, 'missing');
assert.equal(applyRouteGate({ localReady: true, jobPresent: false, remote: 'signed-out', timedOut: false }).state, 'missing');
assert.equal(applyRouteGate({ localReady: true, jobPresent: false, remote: 'error', timedOut: false }).state, 'unavailable');
assert.equal(applyRouteGate({ localReady: true, jobPresent: false, remote: 'waiting', timedOut: true }).state, 'unavailable');


const parityCases = [
  {
    name: 'deep applicant residency restriction',
    job: {
      remoteScope: 'unknown' as const,
      location: 'Remote',
      description: 'Remote Instructional Designer. ' + 'General role information. '.repeat(120) + 'Applicants must reside in the United States because customer visits are required.',
      remoteEvidence: 'Marked remote.',
      title: 'Instructional Designer'
    },
    eligible: false,
    unknownCandidate: false
  },
  {
    name: 'incidental US recruiting vendor mention with Europe applicants allowed',
    job: {
      remoteScope: 'unknown' as const,
      location: 'Remote',
      description: 'Remote role. Applicants are welcome across Europe, including Italy. The recruiting software vendor is based in the United States.',
      remoteEvidence: 'Marked remote.',
      title: 'Instructional Designer'
    },
    eligible: true,
    unknownCandidate: false
  },
  {
    name: 'remote with unknown applicant geography remains separately controlled',
    job: {
      remoteScope: 'unknown' as const,
      location: 'Remote',
      description: 'Distributed team, work from home with flexible hours.',
      remoteEvidence: 'Marked remote.',
      title: 'Learning Experience Designer'
    },
    eligible: false,
    unknownCandidate: true
  },
  {
    name: 'US location plus incidental Europe customer mention is not eligible',
    job: {
      remoteScope: 'unknown' as const,
      location: 'United States',
      description: 'Remote role. Our customers are across Europe, but this position is for US-based applicants.',
      remoteEvidence: 'Marked remote.',
      title: 'Instructional Designer'
    },
    eligible: false,
    unknownCandidate: false
  }
];
for (const item of parityCases) {
  assert.equal(italyRemoteEligibility(item.job).eligible, item.eligible, item.name + ': app confirmed-eligibility verdict');
  assert.equal(isScheduledItalyEligibleRemote(item.job), item.eligible, item.name + ': scheduled confirmed-eligibility verdict');
  assert.equal(isScheduledUnknownRemoteCandidate(item.job), item.unknownCandidate, item.name + ': scheduled unknown-remote classification');
}
assert.equal(
  isScheduledItalyEligibleRemote({ remoteScope: 'unknown', location: 'Remote', description: 'Remote role. ' + 'General details. '.repeat(120) + 'Applicants must reside in the United States.', remoteEvidence: 'Marked remote.', title: 'Instructional Designer' }),
  false,
  'scheduled scanner reads deep applicant residency restrictions'
);
assert.equal(
  isScheduledUnknownRemoteCandidate({ remoteScope: 'unknown', location: 'Remote', description: 'Remote role. ' + 'General details. '.repeat(120) + 'Applicants must reside in the United States.', remoteEvidence: 'Marked remote.', title: 'Instructional Designer' }),
  false,
  'a country-restricted role is not admitted into the unknown-remote subset'
);

const automaticEntries = SOURCE_DIRECTORY.filter((entry) => entry.access === 'automatic');
const appSourcesCode = await readFile('src/lib/sources.ts', 'utf8');
const scheduledSourcesCode = await readFile('public/automation/scan.mjs', 'utf8');
const adapterNames = (sourceCode: string, marker: string) => sourceCode.split('\n').flatMap((line) => {
  const start = line.indexOf(marker);
  if (start < 0) return [];
  const rest = line.slice(start + marker.length);
  const end = rest.indexOf("'");
  return end < 0 ? [] : [rest.slice(0, end)];
});
const appAdapterNames = adapterNames(appSourcesCode, "tasks.push({ name: '");
const scheduledAdapterNames = adapterNames(scheduledSourcesCode, "{ name: '").filter((name) =>
  scheduledSourcesCode.split('\n').some((line) => line.includes(`{ name: '${name}', run:`))
);
for (const name of ['EdTech.com', 'EdTechJobs.io']) {
  assert.equal(SOURCE_DIRECTORY.find(entry => entry.name === name)?.access, 'public-link');
  assert.ok(!appAdapterNames.includes(name) && !scheduledAdapterNames.includes(name));
}
const remoteRocketshipEntry = SOURCE_DIRECTORY.find((entry) => entry.name === 'Remote Rocketship');
assert.ok(remoteRocketshipEntry, 'Remote Rocketship remains available as a manual discovery link');
assert.equal(remoteRocketshipEntry.access, 'public-link', 'Remote Rocketship must not be presented as an automated feed under its anti-scraping terms');
assert.equal(remoteRocketshipEntry.automatedIn, undefined, 'Remote Rocketship has no automatic app or scheduled adapter');
assert.ok(!appAdapterNames.includes('Remote Rocketship'), 'app does not automatically collect Remote Rocketship');
assert.ok(!scheduledAdapterNames.includes('Remote Rocketship'), 'scheduled scanner does not automatically collect Remote Rocketship');
for (const entry of automaticEntries) {
  assert.ok(entry.automatedIn?.length, `automatic source must declare its concrete adapter coverage: ${entry.name}`);
  if (entry.automatedIn?.includes('app')) {
    assert.ok(appAdapterNames.includes(entry.name), `app adapter exists for ${entry.name}`);
  }
  if (entry.automatedIn?.includes('scheduled')) {
    assert.ok(scheduledAdapterNames.includes(entry.name), `scheduled adapter exists for ${entry.name}`);
  }
}
for (const name of appAdapterNames.filter((value) => value !== 'Scheduled feed')) {
  assert.ok(automaticEntries.some((entry) => entry.name === name && entry.automatedIn?.includes('app')),
    `every live app adapter is represented as automatic in the source directory: ${name}`);
}
for (const name of scheduledAdapterNames.filter((value) => value !== 'Curated verified listings')) {
  assert.ok(automaticEntries.some((entry) => entry.name === name && entry.automatedIn?.includes('scheduled')),
    `every scheduled external adapter is represented as automatic in the source directory: ${name}`);
}
assert.ok(!SOURCE_DIRECTORY.some((entry) => entry.name === 'Remote.co' && entry.access === 'automatic'),
  'Remote.co is not advertised as automatic until an adapter exists');

for (const source of ['Aquent', 'Teamed listing']) {
  const ambiguous = {
    title: 'UX Researcher', location: 'US - California (North) - San Francisco',
    description: 'Remote research for customers worldwide.', remoteScope: 'unknown' as const,
    remoteEvidence: source + ' says remote but does not state whether Italy is eligible: US - California.'
  };
  assert.equal(isItalyEligibleRemote(ambiguous), false, 'a disclaimer cannot grant Italy eligibility');
  assert.equal(isScheduledItalyEligibleRemote(ambiguous), false);
  assert.equal(isScheduledUnknownRemoteCandidate(ambiguous), false, 'US location stays out of the uncertain queue');
  const generic = { ...ambiguous, location: 'Remote', remoteEvidence: source + ' says remote but does not state whether Italy is eligible: Remote.' };
  assert.equal(isItalyEligibleRemote(generic), false);
  assert.equal(isScheduledItalyEligibleRemote(generic), false);
  assert.equal(isScheduledUnknownRemoteCandidate(generic), true);
  const explicit = { ...generic, location: 'Remote - Italy' };
  assert.equal(isItalyEligibleRemote(explicit), true);
  assert.equal(isScheduledItalyEligibleRemote(explicit), true);
}

for (const remoteEvidence of [
  'UX Jobs does not confirm this role as fully remote.',
  'Aquent lists Italy but does not confirm that the role is remote.',
  'Teamed listing does not establish remote eligibility.',
  'No explicit remote geography found on the listing.'
]) {
  const unconfirmed = { title: 'Learning Designer', location: 'Italy', description: 'Design new courses.', remoteScope: 'unknown' as const, remoteEvidence };
  assert.equal(isItalyEligibleRemote(unconfirmed), false);
  assert.equal(isScheduledItalyEligibleRemote(unconfirmed), false);
  assert.equal(isScheduledUnknownRemoteCandidate(unconfirmed), false);
  const supported = { ...unconfirmed, description: 'Fully remote position designing courses.', location: 'Remote - Italy' };
  assert.equal(isItalyEligibleRemote(supported), true);
  assert.equal(isScheduledItalyEligibleRemote(supported), true);
}

const { needsGmailReconnect } = await import('../src/lib/sourceHealth.ts');
const gmailFailure = { name: 'LinkedIn alert', status: 'error' as const, message: 'Gmail token refresh failed: invalid_grant' };
assert.equal(needsGmailReconnect(gmailFailure), true);
assert.equal(needsGmailReconnect({ ...gmailFailure, message: 'Gmail API HTTP 503' }), false);
assert.equal(needsGmailReconnect({ ...gmailFailure, message: 'invalid_client' }), false);
assert.equal(needsGmailReconnect({ ...gmailFailure, name: 'Aquent' }), false);
assert.equal(needsGmailReconnect({ ...gmailFailure, status: 'ok' }), false);

const olderSnapshot = { source: 'pages' as const, data: { generatedAt: '2026-12-25T18:00:00Z', jobs: [] } };
const newerSnapshot = { source: 'scheduled-feed-branch' as const, data: { generatedAt: '2026-12-25T20:00:00Z', jobs: [] } };
assert.equal(selectNewestScheduledSnapshot([olderSnapshot, newerSnapshot]).source, 'pages');
assert.equal(selectNewestScheduledSnapshot([newerSnapshot, olderSnapshot]).source, 'pages');
assert.throws(() => selectNewestScheduledSnapshot([newerSnapshot]), /No valid published/);

const malformedSnapshot = { ...newerSnapshot, data: { ...newerSnapshot.data, unknownRemoteJobs: {} } };
assert.equal(selectNewestScheduledSnapshot([olderSnapshot, malformedSnapshot as unknown as typeof newerSnapshot]).source,
  'pages', 'a malformed secondary list cannot displace a usable snapshot');
const scheduledRole = {
  title: 'Learning designer', url: 'https://example.org/role', description: 'Design learning programmes',
  companyLogo: 'https://example.org/logo.png', employmentType: 'Freelance', remoteScope: 'region' as const
};
const scheduledRecords = scheduledJobsFromSnapshot({
  jobs: [scheduledRole], unknownRemoteJobs: [{ ...scheduledRole, id: 'other', remoteScope: 'unknown' }]
});
assert.equal(scheduledRecords.length, 2);
for (const record of scheduledRecords) {
  assert.equal(record.employmentType, 'Freelance', 'scheduled roles retain their employment type');
  assert.equal(record.companyLogo, scheduledRole.companyLogo, 'publisher logo survives ingestion');
}
assert.equal(scheduledRecords[1].remoteScope, 'unknown', 'uncertain geography stays uncertain');

assert.equal(sourceVisibleCount('Curated verified listings', [{ source: 'Indeed', curatedVerifiedAt: '2026-12-25T18:00:00Z' }]), 1,
  'curated listings count under the curated source health row while retaining publisher attribution');
assert.equal(sourceVisibleCount('Indeed', [{ source: 'Indeed', curatedVerifiedAt: '2026-12-25T18:00:00Z' }]), 1,
  'publisher source health still counts the original publisher');

const jobScanWorkflow = await readFile('.github/workflows/job-scan.yml', 'utf8');
const qualityWorkflow = await readFile('.github/workflows/quality-gates.yml', 'utf8');
const scannerCode = await readFile('public/automation/scan.mjs', 'utf8');
assert.ok(jobScanWorkflow.includes("default: '40'"),
  'manual scan default threshold matches the scheduled scanner default');
assert.ok(scannerCode.includes('const DEFAULT_MIN_SCORE = 40;'),
  'scheduled scanner default score floor remains 40');
assert.ok(scannerCode.includes('minScore: MIN_SCORE'),
  'published snapshot records the score threshold used for this run');
assert.equal(qualityWorkflow.split('pnpm run test:batch').length - 1, 1,
  'immutable batch tests execute once in quality gates');
assert.ok(jobScanWorkflow.includes('Snapshot PR was not merged; the feed is not published to main'),
  'a scan cannot report successful publication while its snapshot PR remains unmerged');

{
  const { dedupeJobs, scanSources } = await import('../src/lib/sources.ts');
  const source = 'eLearning Industry';
  const original = globalThis.fetch;
  const scan = async (payload: unknown) => {
    globalThis.fetch = async (url) => {
      assert.equal(String(url), 'https://fixture.test/api/relay/elearning-industry?term=design');
      return Response.json(payload);
    };
    const [result] = await scanSources({ ...useStore.getState().settings, proxyUrl: 'https://fixture.test',
      searchTerms: ['design'], enabledSources: new Proxy({}, { get: (_, name) => name === source }) });
    assert.equal(result.name, source);
    return result;
  };
  try {
    const modern = {
      id: 'eLearningIndustry:8001203', externalId: '8001203', source, sourceUrl: 'https://jobs.elearningindustry.com/',
      company: 'Fixture Studio', title: 'Instructional Designer', url: 'https://dynamitejobs.com/apply/fixture-only',
      description: 'Fully remote.', location: 'Europe', remoteScope: 'region' as const,
      remoteEvidence: 'eLearning Industry explicitly lists Europe/EMEA: Europe.', tags: ['Design'], active: true
    };
    const restricted = { ...modern, id: 'eLearningIndustry:8001204', externalId: '8001204',
      url: 'https://jobs.elearningindustry.com/job/8001204-designer-studio', remoteScope: 'country',
      location: 'Germany', remoteEvidence: 'Remote within Germany only.', active: false };
    const result = await scan({ source, jobs: [
      { ...modern, applyUrl: 'https://example.test/other', status: 'applied' }, restricted,
      { id: 8001205, slug: 'training', title: 'Learning Designer', description_html: '<p>Remote in Europe</p>',
        company_name: 'Legacy Studio', remote_only: true, is_filled: true }
    ] });
    assert.equal(result.status, 'ok');
    assert.deepEqual(result.jobs.map(job => job.id), [modern.id, restricted.id, 'elearning-industry:8001205']);
    const [live, closed, legacy] = result.jobs;
    for (const [key, value] of Object.entries(modern)) assert.deepEqual(live[key as keyof typeof live], value, key);
    assert.equal(live.applyUrl, undefined);
    assert.equal(live.status, 'new');
    assert.equal(italyRemoteEligibility(live).eligible, true);
    assert.equal(italyRemoteEligibility(closed).eligible, false);
    assert.equal(closed.active, false);
    assert.equal(legacy.url, 'https://jobs.elearningindustry.com/job/8001205-training');
    assert.equal(legacy.active, false);
    assert.equal(dedupeJobs([live, ...scheduledJobsFromSnapshot({ jobs: [modern] })]).length, 1);
    const mixed = await scan({ status: 'live', jobs: [null, { ...modern, active: 'false' },
      { ...modern, remoteScope: 'unknown', location: 'Remote', remoteEvidence: 'Eligible countries not stated.' }] });
    assert.equal(mixed.status, 'error');
    assert.equal(mixed.jobs.length, 1, 'a malformed row cannot mask another valid result');
    assert.equal(italyRemoteEligibility(mixed.jobs[0]).eligible, false);
    assert.equal((await scan({ status: 'live', jobs: [] })).status, 'ok');
    for (const payload of [{ status: 'partial', jobs: [] }, {}, { jobs: [{ ...modern, externalId: '9' }] },
      { jobs: [{ ...modern, url: restricted.url }] }, { jobs: [{ ...modern, url: 'javascript:void(0)' }] }]) {
      assert.equal((await scan(payload)).status, 'error', 'invalid responses cannot retire older vacancies');
    }
  } finally { globalThis.fetch = original; }
}

{
  const { dedupeJobs, fetchHimalayas } = await import('../src/lib/sources.ts');
  const { buildScanSourceRows, buildSourceActivity } = await import('../src/hooks/useScan.ts');
  const original = globalThis.fetch;
  const previous = useStore.getState();
  try {
    for (const partial of [true, false]) {
      const jobs = [{ title: 'Learning designer', description: 'Remote role', applicationLink: 'https://example.test/role' }];
      globalThis.fetch = async () => Response.json({ jobs, status: partial ? 'partial' : 'ok' });
      const result = await fetchHimalayas(['design'], 'https://fixture.test');
      assert.equal(result.jobs.length, 1);
      const [row] = buildScanSourceRows([result],result.jobs);
      assert.equal(row.status, partial ? 'error' : 'ok');
      if (partial) assert.match(row.message ?? '',/rate limit/);
    }
    const raw = {title:'Learning designer',companyName:'Studio',description:'Remote role',
      guid:'role',applicationLink:'https://example.test/role',pubDate:1700000000,expiryDate:4102444800};
    for (const [reason, explanation] of [
      ['rate-limit',/rate limit/],['stale',/out of date/],['invalid',/invalid response/],['unavailable',/unavailable/]
    ] as const) {
      globalThis.fetch = async () => Response.json({status:'partial',reason,jobs:[raw],
        fetchedAt:reason === 'invalid' ? null : '2026-03-01T04:30:00Z',retryAt:'2099-12-01T01:15:00Z'});
      const partial = await fetchHimalayas([], 'https://fixture.test');
      assert.equal(partial.status,'error');
      assert.equal(partial.jobs[0].postedAt,'2023-11-14T22:13:20.000Z');
      assert.equal(partial.jobs[0].active,true);
      assert.match(partial.message!,explanation);
      if (reason !== 'rate-limit') assert.doesNotMatch(partial.message!,/rate limit/);
      assert.equal(partial.message!.includes('2026-03-01 04:30'),reason !== 'invalid');
      assert.match(partial.message!,/2099-12-01 01:15/);
    }

    globalThis.fetch = async () => Response.json({status:'ok',jobs:[raw]});
    const live = await fetchHimalayas([], 'https://fixture.test');
    const published = {id:'himalayas:role',source:'Himalayas',company:raw.companyName,
      title:raw.title,description:raw.description,url:raw.applicationLink,expiresAt:'2100-01-01T00:00:00Z'};
    const scheduled = {name:'Scheduled feed',status:'ok' as const,
      jobs:scheduledJobsFromSnapshot({generatedAt:'2026-01-01T00:00:00Z',jobs:[published]})};
    const unique = dedupeJobs([...live.jobs,...scheduled.jobs]);
    assert.equal(unique.length,1);
    assert.equal(unique[0].firstSeenAt,'2026-01-01T00:00:00Z');
    const [row] = buildScanSourceRows([live,scheduled],unique);
    assert.equal(row.count,1);
    assert.equal(row.visibleCount,1);
    const degraded = {name:'Himalayas',status:'error' as const,message:'Himalayas unavailable.'};
    const old = {...live.jobs[0],id:'older',url:'https://example.test/older'};
    for(const [results,health] of [
      [[live,scheduled],[degraded]],
      [[{...live,...degraded},scheduled],[]],
      [[live,{...scheduled,status:'error',jobs:[]}],[]]
    ] as const) {
      useStore.setState({jobs:[old,...scheduled.jobs]});
      const state=useStore.getState();
      state.upsertJobs(dedupeJobs(results.flatMap(result=>result.jobs)));
      state.syncSourceActivity(buildSourceActivity([...results],[...health],useStore.getState().jobs));
      assert.equal(useStore.getState().jobs.length,2);
      assert.ok(useStore.getState().jobs.every(j=>j.active),'No closure from either degraded channel');
    }
    const state=useStore.getState();
    state.syncSourceActivity(buildSourceActivity([live,scheduled],[],state.jobs));
    assert.equal(useStore.getState().jobs.find(j=>j.id==='older')?.active,false,'A complete refresh can retire missing jobs');
    assert.equal(useStore.getState().jobs.find(j=>j.id===scheduled.jobs[0].id)?.active,true);

    const expired = {jobs:[{...published,expiresAt:'2000-01-01T00:00:00Z'}]};
    assert.equal(scheduledJobsFromSnapshot(expired).length,0,'History must not rediscover expired roles');
    const closed = scheduledJobsFromSnapshot(expired,true);
    assert.equal(closed[0].active,false);
    useStore.setState({jobs:[old,{...closed[0],active:true}]});
    state.syncSourceActivity(buildSourceActivity([{...live,...degraded,jobs:[]}],[],useStore.getState().jobs));
    assert.deepEqual(useStore.getState().jobs.map(j=>j.active),[true,false],'Explicit cached expiry survives partial refresh');
    state.upsertJobs(dedupeJobs([...live.jobs,...closed]));
    state.syncSourceActivity(buildSourceActivity([live,{...scheduled,jobs:closed}],[],useStore.getState().jobs));
    assert.equal(useStore.getState().jobs.find(j=>j.id===closed[0].id)?.active,false,'The other adapter cannot reactivate an expired duplicate');
  } finally { globalThis.fetch = original; useStore.setState(previous); }
}
