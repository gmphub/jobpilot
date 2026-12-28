/**
 * Scorer parity test — the app (src/lib/scoring.ts) and the scheduled digest
 * (public/automation/scan.mjs) must produce IDENTICAL scores for the same
 * job + profile. This is the guard against the digest drifting from the app
 * (audit finding: the two scorers used different formulas).
 */
import assert from 'node:assert/strict';
import { scoreJob as appScoreJob, detectRemoteScope, italyRemoteEligibility } from '../src/lib/scoring';
// @ts-expect-error — plain ESM script without type declarations.
import { scoreJob as digestScoreJob, detectScope, isItalyEligibleRemote, isUnknownRemoteCandidate } from '../public/automation/scan.mjs';
import type { Job, Profile } from '../src/types';

const profile: Profile = {
  name: 'Test User',
  headline: 'Learning Experience Designer',
  email: 'test@example.com',
  phone: '+39 000 000 0000',
  location: 'Italy',
  linkedin: 'test',
  portfolio: 'https://example.com',
  summary: 'Learning experience designer with instructional design, curriculum and e-learning background.',
  skills: ['instructional design', 'learning experience design', 'curriculum', 'storyboarding', 'assessment'],
  tools: ['Articulate Storyline', 'Figma', 'Moodle'],
  languages: [{ name: 'English', level: 'Native' }],
  targetTitles: ['Learning Experience Designer', 'Instructional Designer'],
  excludeKeywords: ['sales'],
  timezone: 'CET',
  remoteOnly: true,
  experiences: [
    {
      id: 'exp-1',
      role: 'Learning Experience Designer',
      organisation: 'Test Co',
      period: '2020–present',
      location: 'Remote',
      bullets: ['Designed blended curriculum', 'Built Storyline courses']
    }
  ],
  education: [],
  certifications: [],
  updatedAt: '2026-01-01T00:00:00.000Z'
};

const jobs: Job[] = [
  {
    id: 'parity:1',
    source: 'Remotive',
    title: 'Senior Learning Experience Designer',
    company: 'Northwind Learning',
    location: 'Worldwide',
    url: 'https://example.com/1',
    description:
      'We need an instructional designer for curriculum and e-learning. Fully remote, work from anywhere. You will use Articulate Storyline, SCORM and Moodle. Salary $70,000–$90,000. Asynchronous team.',
    tags: ['e-learning', 'lms'],
    postedAt: new Date(Date.now() - 2 * 86_400_000).toISOString(),
    salary: '$70,000–$90,000',
    remoteScope: 'worldwide',
    status: 'new',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  } as unknown as Job,
  {
    id: 'parity:2',
    source: 'Arbeitnow',
    title: 'Warehouse Operations Manager',
    company: 'LogiCo',
    location: 'Berlin',
    url: 'https://example.com/2',
    description: 'On-site warehouse role in Germany. Must be based in Europe. Forklift certificate required.',
    tags: ['logistics'],
    postedAt: new Date(Date.now() - 40 * 86_400_000).toISOString(),
    remoteScope: 'onsite',
    status: 'new',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  } as unknown as Job,
  {
    id: 'parity:3',
    source: 'Jobicy',
    title: 'Instructional Designer (EMEA)',
    company: 'Lumen Skills',
    location: 'EMEA',
    url: 'https://example.com/3',
    description:
      'Instructional design for compliance training and microlearning. EMEA only. CET hours. Salary £48,000. Addie and Kirkpatrick experience required.',
    tags: ['instructional design'],
    postedAt: new Date(Date.now() - 10 * 86_400_000).toISOString(),
    salary: '£48,000',
    remoteScope: 'region',
    status: 'new',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  } as unknown as Job,
  {
    id: 'parity:4',
    source: 'Remote OK',
    title: 'Customer Support Specialist',
    company: 'HelpDesk Inc',
    location: 'Remote',
    url: 'https://example.com/4',
    description: 'Remote customer support. US only. Shift work covering Pacific time.',
    tags: ['support'],
    postedAt: new Date(Date.now() - 25 * 86_400_000).toISOString(),
    remoteScope: 'country',
    status: 'new',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  } as unknown as Job
];

for (const [location,description] of [
  ['Italy',''],['Remote','Work remotely. Eligible countries not stated.'],
  ['United States','US only.'],['EMEA','Candidates across Europe may work remotely.'],
  ['Remote','Work worldwide except Italy.'],['Rome','Hybrid, in office twice a week.']
]) {
  const scope=detectRemoteScope(description,location);
  assert.deepEqual(detectScope(description,location),scope);
  const job={...jobs[0],id:'geo:'+jobs.length,description,location,remoteScope:scope.scope,remoteEvidence:scope.evidence};
  const decision=italyRemoteEligibility(job);
  assert.equal(isItalyEligibleRemote(job),decision.eligible);
  assert.equal(isUnknownRemoteCandidate(job),decision.reason==='unknown: remote geography not stated');
  jobs.push(job);
}

let checked = 0;
for (const job of jobs) {
  for (const settings of [{ remoteOnly: true }, { remoteOnly: false }]) {
    const appResult = appScoreJob(job, profile, settings);
    const digestResult = digestScoreJob(job, profile, settings);
    assert.equal(digestResult.score, appResult.total, `total mismatch for ${job.id} (${JSON.stringify(settings)})`);
    assert.deepEqual(
      digestResult.matchedKeywords,
      appResult.matchedKeywords,
      `matched keywords mismatch for ${job.id}`
    );
    assert.deepEqual(
      digestResult.missingKeywords,
      appResult.missingKeywords,
      `missing keywords mismatch for ${job.id}`
    );
    assert.equal(digestResult.verdict, appResult.verdict, `verdict mismatch for ${job.id}`);
    assert.ok(digestResult.score >= 0 && digestResult.score <= 100);
    checked += 1;
  }
}

// The digest's own PII-free profile must also produce sane scores.
const digestOwn = digestScoreJob(jobs[0]);
assert.ok(digestOwn.score >= 0 && digestOwn.score <= 100, 'digest default profile score out of range');

console.log(`Scorer parity checks passed: ${checked} job/settings combinations, identical app vs digest scores.`);
