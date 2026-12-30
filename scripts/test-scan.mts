/**
 * Relevance-mirror test for the scheduled scanner.
 *
 * public/automation/scan.mjs bundles the shared title gate
 * (src/lib/sources.ts isRelevantTitle) and the remote-scope rules
 * (src/lib/scoring.ts detectRemoteScope). These fixtures pin the generated artifact to the
 * same behaviour on synthetic postings so the hourly feed cannot quietly drift
 * back to the noisier rules.
 */
import assert from 'node:assert/strict';
import { italyRemoteEligibility, titleMatchScore } from '../src/lib/scoring.ts';
// @ts-expect-error - plain ESM script without type declarations.
import { dedupe, reconcileScan, relevant, detectScope, classifyJobicyGeo, classifyHimalayasRestrictions, isItalyEligibleRemote, isUnknownRemoteCandidate } from '../public/automation/scan.mjs';

const job = {
  id: 'remotive:1', source: 'Remotive', url: 'https://example.com/jobs/1',
  company: 'Example Co', title: 'UX Designer', description: 'Fully remote.',
  tags: [], location: 'Italy (remote)', remoteScope: 'region'
};
const usOnly = { ...job, id: 'remotive:2', url: 'https://example.com/jobs/2', location: 'US only', remoteScope: 'country' };
const another = { ...job, id: 'remotive:3', url: 'https://example.com/jobs/3' };
for (const rows of [[usOnly, job], [job, usOnly]]) {
  assert.deepEqual(dedupe(rows).filter(isItalyEligibleRemote), [job], 'a restricted opening cannot mask an eligible namesake');
}
assert.deepEqual(dedupe([job, another, job]), [job, another], 'same employer and title, distinct requisitions');

assert.deepEqual(dedupe([{ ...job, active: false }, job]), [job], 'an inactive cached copy cannot suppress an open job');
assert.deepEqual(dedupe([job, { ...job, url: job.url + '?utm_source=social' }]), [job]);
const query = (position: number) => ({ ...job, id: 'other:' + position, url: 'https://example.com/jobs?position=' + position });
assert.equal(dedupe([query(1),query(2)]).length, 2, 'unknown portals keep requisition selectors');
const target = 'https://jobs.lever.co/exampleco/ac05bd95-527f-4119-8d6a-7b64a020b169';
const direct = { ...job, id:'direct:1', source:'Employer', url:target + '?utm_source=alert' };
const alert = { ...job, id:'linkedin:123456', source:'LinkedIn alert', url:'https://www.linkedin.com/jobs/view/123456' };
const verified = { ...alert, applyUrl:target + '/apply' };
assert.deepEqual(dedupe([direct, verified]), [verified], 'board and direct URLs identify one verified employer opening');
assert.equal(dedupe([direct, { ...alert, applyUrl:target.replace('exampleco','unrelated') }]).length, 2);
const resolved = await reconcileScan([job, alert, direct], {
  resolve: (rows: typeof job[]) => rows.map(row => row.id === direct.id ? row : { ...row, applyUrl:target + '/apply' })
});
assert.equal(resolved.scored.length, 1, 'discovery can prove a cross-board duplicate after scoring');
assert.equal(resolved.counts.exclusions['same employer requisition'], 2);

// Use an injected resolver. Never contact job boards or employers in these tests.
const offline = { resolve: (rows: unknown[]) => rows, now: Date.parse('2026-12-01T12:00:00Z') };
const mixed = await reconcileScan([
  job, job, usOnly, another, { ...query(4), active:false }, { ...query(5), expiresAt:'2026-11-30T12:00:00Z' },
  { ...query(6), remoteScope:'unknown', location:'Remote' }, { ...query(7), title:'Warehouse Associate' },
  { ...query(8), url:'https://example.com/careers' }
], offline);
assert.deepEqual(mixed.counts, {
  raw:9, unique:8, open:6, eligible:4, unknown:1, relevant:3, unknownRelevant:1, visible:2, visibleUnknown:1,
  exclusions:{ 'duplicate listing':1, closed:1, expired:1, 'country-limited: one country only':1,
    'role outside target families':1, 'not a vacancy link':1 }
});
assert.deepEqual(mixed.scored.map(({id}: typeof job) => id), [job.id, another.id]);
assert.equal(mixed.scoredUnknown[0].id, 'other:6');
assert.equal((await reconcileScan([usOnly], offline)).counts.visible, 0);
const onFloor = { ...job, title:'UX Consultant', description:'Remote.', salary:'$50k' };
assert.equal((await reconcileScan([onFloor], { ...offline, minScore:40 })).scored[0].score, 40);
assert.equal((await reconcileScan([onFloor], { ...offline, minScore:41 })).scored.length, 0);
const restricted = await reconcileScan([job], { resolve: (rows: typeof job[]) => rows.map(j => ({ ...j, remoteScope:'country' })) });
assert.equal(restricted.counts.visible, 0);
assert.equal(restricted.restrictedJobs.length, 1);

for (const title of [
  'Junior UI Designer', 'Mid-level User Interface Designer', 'UX/UI Designer', 'Senior UI/UX Designer',
  'Learning Content Developer', 'Digital Learning Developer', 'eLearning Developer',
  'UX Research', 'Digital Learning Specialist', 'eLearning Specialist', 'E-Learning Specialist',
  'Senior L&D Manager', 'IT Training Specialist',
  'LX Designer', 'LXD Designer', 'ID Designer', 'Instructional Design Manager', 'Head of Learning',
  'Director of Learning Experience Design', 'Learning Experience Designer, Sales'
]) {
  assert.equal(relevant(title), true, title);
  assert.equal(titleMatchScore(title, []).value, 1, title);
}
for (const title of [
  'Linux Designer', 'Senior Sales Manager for UX Design', 'Customer Support Specialist, Product Design',
  'Hospitality Operations Manager for Learning Design', 'Revenue Management Specialist, Product Designer'
]) {
  assert.equal(relevant(title), false, title);
  assert.ok(titleMatchScore(title, []).value < 0.6, title);
}

// --- title gate: unrelated role families are rejected ----------------------
for (const title of [
  'AI Training Specialist - Data Annotation Expert',
  'JavaScript AI Training Specialist',
  'Golf Course Manager',
  'Clinical Training Specialist',
  'Warehouse Associate',
  'Sales Development Representative',
  'Head of Partner Enablement',
  'Director, Revenue Enablement - Consultative Skills Enablement'
]) {
  assert.equal(relevant(title), false, `${title} must not pass the title gate`);
}

// A core LXD/ID phrase outranks an exclusion word; learning enablement stays in.
assert.equal(relevant('Learning Experience Designer, Sales'), true, 'a core phrase outranks an exclusion');
assert.equal(relevant('AI Enablement and Learning Specialist'), true, 'enablement next to learning is L&D');
assert.equal(relevant('Instructional Designer'), true);
assert.equal(relevant('Educational Content and Curriculum Intern'), false, 'internships must be excluded even when the title matches curriculum');
assert.equal(relevant('International Learning Experience Designer'), true, 'international must not be mistaken for intern');
assert.equal(relevant('Senior UX/UI Designer'), true, 'UX/UI is an explicit target family');
assert.equal(relevant('Product Designer'), true, 'product design is an explicit target family');
assert.equal(relevant('UX Researcher'), true, 'UX research is an explicit target family');
assert.equal(relevant('Sales Enablement Manager'), false, 'sales enablement remains excluded');
assert.equal(relevant('Customer Education Program Manager'), true);

// Bare "course" is not course design; course-specific phrases still count.
assert.equal(relevant('Course Designer'), true);
assert.equal(relevant('Courseware Developer'), true);
assert.equal(relevant('Online Course Designer'), true);

// --- remote scope: mirror of detectRemoteScope -----------------------------
assert.equal(
  detectScope('Fully remote. Join our distributed team.', 'USA').scope,
  'country',
  'weak worldwide wording must not upgrade a US location'
);
assert.equal(detectScope('Work from anywhere in the world.', 'USA').scope, 'worldwide', 'explicit worldwide wording wins');
assert.equal(detectScope('Hybrid role, EU only.', 'Remote').scope, 'onsite', 'on-site evidence outranks a region signal');
assert.equal(detectScope('Hybrid role, US only.', 'Remote').scope, 'onsite', 'on-site evidence outranks a country signal');
assert.equal(detectScope('You will spend two days a week in the office.', 'Remote').scope, 'onsite');
assert.equal(detectScope('Office based in Berlin.', 'Berlin').scope, 'onsite');

for (const description of ['Fully remote.', 'Remote first, international team.', 'Our customers are worldwide. Fully remote.']) {
  const geo = detectScope(description, 'Remote');
  assert.equal(geo.scope, 'unknown', description);
  assert.equal(isItalyEligibleRemote({ ...job, location:'Remote', description, remoteScope:geo.scope, remoteEvidence:geo.evidence }), false);
  const cached = { ...job, location:'Remote', description, remoteScope:'worldwide' as const, remoteEvidence:description };
  assert.equal(italyRemoteEligibility(cached).reason, 'unknown: remote geography not stated');
  assert.equal(isItalyEligibleRemote(cached), false);
  assert.equal(isUnknownRemoteCandidate(cached), true);
}
for (const description of ['Work from anywhere in Germany.', 'Work from anywhere within the United States.', 'Remote within Germany only.',
  'This position can only be performed from Germany.', 'This job is open to candidates in Brazil only.']) {
  assert.equal(detectScope(description,'Remote').scope, 'country', description);
  assert.equal(isItalyEligibleRemote({ ...job, description, remoteScope:'worldwide' }), false);
  const cached = { ...job, location:'Remote', description, remoteScope:'worldwide' as const, remoteEvidence:description };
  assert.match(italyRemoteEligibility(cached).reason, /^country-limited:/);
  assert.equal(isUnknownRemoteCandidate(cached), false);
}
for (const location of ['Worldwide', 'Global', 'Worldwide, remote', 'Remote Europe']) {
  const verified = { ...job, location, description:'Fully remote.', remoteScope:'worldwide' as const };
  assert.equal(italyRemoteEligibility(verified).eligible, true, location);
  assert.equal(isItalyEligibleRemote(verified), true, location);
}
for (const description of ['Remote within Germany or Italy only.', 'Remote within Europe only.']) {
  const mixed = { ...job, location:'Remote', description, remoteScope:'worldwide' as const };
  assert.equal(italyRemoteEligibility(mixed).eligible, true, description);
  assert.equal(isItalyEligibleRemote(mixed), true, description);
}
assert.equal(classifyHimalayasRestrictions(['Anywhere in Canada']).scope,'country');
assert.equal(classifyHimalayasRestrictions(['Worldwide except Italy']).scope,'country');
assert.equal(classifyJobicyGeo('Worldwide except Italy','Remote').scope,'country');
assert.equal(isItalyEligibleRemote({ ...job, location:'Remote',remoteScope:'unknown',description:'Work from anywhere in Europe.' }),true);

// Country lock: non-European locations, the extended country list and a bare US token.
assert.equal(detectScope('Remote role.', 'São Paulo, Brazil').scope, 'country', 'non-European location is a country lock');
assert.equal(detectScope('Remote role.', 'Canada').scope, 'country');
assert.equal(detectScope('Join our team.', 'US').scope, 'country', 'a bare US location counts');
assert.equal(detectScope('Remote role.', 'Columbus, Ohio').scope, 'unknown', 'a city containing the letters US is not a US abbreviation');
assert.equal(detectScope('Remote role, US time zones.', 'Remote').scope, 'region', 'US time zones is a region signal, not a country lock');
assert.notEqual(detectScope('Remote role.', 'Europe').scope, 'country', 'a European location is not country-locked');

assert.equal(classifyJobicyGeo('USA', 'Remote role').scope, 'country');
assert.equal(classifyHimalayasRestrictions([]).scope, 'worldwide');
assert.equal(classifyHimalayasRestrictions(['Italy']).scope, 'region');
assert.equal(classifyHimalayasRestrictions(['Europe']).scope, 'region');
assert.equal(classifyHimalayasRestrictions(['United States']).scope, 'country');
assert.equal(classifyHimalayasRestrictions(['Germany', 'France']).scope, 'country');
assert.equal(classifyJobicyGeo('Germany', 'Remote role').scope, 'country', 'a single European country is not automatically Italy-eligible');
assert.equal(classifyJobicyGeo('Czechia, Hungary, Poland, Romania, Slovakia', 'Remote role').scope, 'country', 'country lists omitting Italy remain restricted');
assert.equal(classifyJobicyGeo('Italy', 'Remote role').scope, 'region');
assert.equal(classifyJobicyGeo('Europe', 'Remote role').scope, 'region');
assert.equal(classifyJobicyGeo('Worldwide', 'Remote role').scope, 'worldwide');
assert.equal(classifyJobicyGeo('Remote', 'Remote role').scope, 'unknown');
assert.equal(classifyJobicyGeo('USA', 'Hybrid, two days in office').scope, 'onsite');
const trmDescription = 'This is a distributed role with no onsite requirement. Work business hours with overlap across US time zones. The US base salary is listed for transparency.';
const trmGeo = classifyJobicyGeo('EMEA, Argentina, Brazil, Canada, USA', trmDescription);
assert.equal(trmGeo.scope, 'region', 'explicitly negated onsite wording must not override EMEA remote eligibility');
assert.equal(isItalyEligibleRemote({
  remoteScope: trmGeo.scope,
  location: 'EMEA, Argentina, Brazil, Canada, USA',
  title: 'Instructional Designer, OSINT Training – TRM Academy',
  description: trmDescription,
  remoteEvidence: trmGeo.evidence
}), true, 'Jobicy EMEA roles with no onsite requirement are eligible from Italy');

assert.equal(isItalyEligibleRemote({ remoteScope:'worldwide', location:'Remote', title:'Instructional Designer', description:'Work from anywhere in the world.', remoteEvidence:'Worldwide' }), true);
assert.equal(isItalyEligibleRemote({ remoteScope:'country', location:'USA', title:'Instructional Designer', description:'Remote role.', remoteEvidence:'USA only' }), false);
assert.equal(isItalyEligibleRemote({ remoteScope:'unknown', location:'Remote', title:'Instructional Designer', description:'Distributed team, work from home with flexible hours.', remoteEvidence:'Eligible countries not stated.' }), false, 'unknown remote without eligible geography must not enter the Italy digest');
assert.equal(isUnknownRemoteCandidate({ remoteScope:'unknown', location:'Remote', title:'Instructional Designer', description:'Distributed team, work from home with flexible hours.', remoteEvidence:'Eligible countries not stated.' }), true, 'unknown remote candidates are retained separately from confirmed Italy eligibility');
assert.equal(isUnknownRemoteCandidate({ remoteScope:'unknown', location:'Remote', title:'Instructional Designer', description:'Remote role. Applicants must reside in the United States.', remoteEvidence:'Marked remote.' }), false, 'US-restricted roles are not admitted to the unknown-remote subset');
assert.equal(isUnknownRemoteCandidate({ remoteScope:'unknown', location:'United States', title:'Instructional Designer', description:'Remote role. Our customers are across Europe.', remoteEvidence:'Marked remote.' }), false, 'incidental Europe customer references do not override a US job location');
assert.equal(isItalyEligibleRemote({ remoteScope:'unknown', location:'Remote', title:'Instructional Designer', description:'This role is remote and open to candidates across Europe.', remoteEvidence:'Remote across Europe.' }), true, 'unknown scope with explicit Europe remote eligibility is allowed');
assert.equal(isItalyEligibleRemote({ remoteScope:'unknown', location:'Remote', title:'Instructional Designer', description:'Remote role at a global product company serving users worldwide.', remoteEvidence:'Eligible countries not stated.' }), false, 'worldwide customer wording is not worldwide work eligibility');
assert.equal(isItalyEligibleRemote({ remoteScope:'region', location:'Remote job · Poland', title:'UX Designer', description:'Remote role.', remoteEvidence:'Country-specific remote listing.' }), false, 'a Poland-only listing must not be treated as Europe-wide');
assert.equal(isItalyEligibleRemote({ remoteScope:'region', location:'EMEA', title:'Product Designer', description:'Remote across EMEA.', remoteEvidence:'Europe/EMEA eligibility.' }), true, 'explicit EMEA scope is eligible');
assert.equal(isItalyEligibleRemote({ remoteScope:'onsite', location:'Milan', title:'Instructional Designer', description:'Hybrid role.', remoteEvidence:'Onsite' }), false);
assert.equal(isItalyEligibleRemote({ remoteScope:'unknown', location:'Remote', title:'Instructional Designer', description:'Remote role.', remoteEvidence:'Jobicy remote jobs API; eligible countries not specified' }), false, 'Jobicy unknown geography is not eligible until Europe/Italy or worldwide is explicit');
assert.equal(isItalyEligibleRemote({ remoteScope:'unknown', location:'USA', title:'Instructional Designer', description:'Remote role.', remoteEvidence:'Remote' }), false);

console.log('scan relevance-mirror fixtures passed.');
