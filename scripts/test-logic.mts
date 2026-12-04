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
