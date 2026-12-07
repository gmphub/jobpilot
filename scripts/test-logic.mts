const store = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => store.set(k, v),
  removeItem: (k: string) => store.delete(k)
};
const { STARTER_JOBS } = await import('../src/lib/starterJobs.ts');
const { defaultProfile } = await import('../src/store/useStore.ts');
const { scoreJob } = await import('../src/lib/scoring.ts');
const { tailorCV } = await import('../src/lib/tailoring.ts');
const { generateCoverLetter, wordCount } = await import('../src/lib/coverLetter.ts');
const { buildQuestionBank } = await import('../src/lib/interview.ts');
const { defaultCv } = await import('../src/store/useStore.ts');
const { prepareApplicationDraft, draftReady } = await import('../src/lib/applicationAssistant.ts');

for (const job of STARTER_JOBS) {
  const score = scoreJob(job, defaultProfile, { remoteOnly: true });
  const tailor = tailorCV(job, defaultProfile);
  const letter = generateCoverLetter(job, defaultProfile, 'direct');
  console.log(`${String(score.total).padStart(3)} | ${job.remoteScope.padEnd(9)} | ${job.title} @ ${job.company}`);
  console.log(`    comps: ${score.components.map((c) => `${c.key}:${c.points}`).join(' ')}`);
  console.log(`    matched ${score.matchedKeywords.length}, missing ${score.missingKeywords.length}, bullets ${tailor.bullets.length}, letter ${wordCount(letter)} words, questions ${buildQuestionBank(job).length}`);
  if (Number.isNaN(score.total) || !tailor.summary || wordCount(letter) < 150) console.log('    !! PROBLEM');
}
console.log('\n--- SAMPLE LETTER ---\n' + generateCoverLetter(STARTER_JOBS[0], defaultProfile, 'warm'));

const worldwideDraft = prepareApplicationDraft(STARTER_JOBS[0], defaultProfile, [defaultCv]);
if (worldwideDraft.decision.fallback || worldwideDraft.decision.matchedRuleId !== 'learning-experience-design') throw new Error('Rule evaluator did not select the expected LXD rule');
if (!worldwideDraft.evidence.length || worldwideDraft.evidence.every((item) => item.kind !== 'decision')) throw new Error('Application draft has no decision evidence');
if (draftReady(worldwideDraft)) throw new Error('Draft should not be ready before answer approval and required checks');

const restrictedDraft = prepareApplicationDraft(STARTER_JOBS.find((job) => job.remoteScope === 'country')!, defaultProfile, [defaultCv]);
if (!restrictedDraft.blockers.length || restrictedDraft.checks.every((item) => item.status !== 'blocker')) throw new Error('Restricted role should create an eligibility blocker');
console.log(`\nApplication assistant checks passed: ${worldwideDraft.evidence.length} evidence records; restricted role blocked safely.`);
