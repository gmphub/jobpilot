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
import { relevant, detectScope } from '../public/automation/scan.mjs';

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

console.log('scan relevance-mirror fixtures passed.');
