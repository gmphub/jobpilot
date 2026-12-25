/**
 * Relevance-mirror test for the scheduled scanner.
 *
 * public/automation/scan.mjs keeps its own plain-JS copies of the title gate
 * (src/lib/sources.ts isRelevantTitle) and the remote-scope rules
 * (src/lib/scoring.ts detectRemoteScope). These fixtures pin the copies to the
 * same behaviour on synthetic postings so the hourly feed cannot quietly drift
 * back to the noisier rules.
 */
import assert from 'node:assert/strict';
// @ts-expect-error - plain ESM script without type declarations.
import { relevant, detectScope, classifyJobicyGeo, classifyHimalayasRestrictions, isItalyEligibleRemote, isUnknownRemoteCandidate } from '../public/automation/scan.mjs';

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
