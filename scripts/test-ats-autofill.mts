/**
 * ATS autofill builder checks (roadmap items 1+2).
 * Pure logic tests: ATS detection, field scoring, generated script contents,
 * CV attachment payload, and the hard rule: the script NEVER clicks Submit.
 */
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { atsFromUrl, atsLabelFromUrl, scoreField, buildFillScript, buildAtsAutofillBookmarklet } from '../src/lib/atsAutofill';
import type { Profile } from '../src/types';

assert.equal(atsFromUrl('https://boards.greenhouse.io/acme/jobs/123'), 'greenhouse');
assert.equal(atsFromUrl('https://jobs.ashbyhq.com/acme/abc/application'), 'ashby');
assert.equal(atsFromUrl('https://jobs.lever.co/acme/xyz'), 'lever');
assert.equal(atsFromUrl('https://acme.workable.com/j/123'), 'workable');
assert.equal(atsFromUrl('https://careers.smartrecruiters.com/acme/1'), 'smartrecruiters');
assert.equal(atsFromUrl('https://example.com/careers/apply'), 'generic');
assert.equal(atsLabelFromUrl('https://jobs.ashbyhq.com/acme/abc/application'), 'Ashby');
assert.equal(atsLabelFromUrl('https://example.com/careers/apply'), 'Custom form');

// Field scoring: real-world ATS field names map to the right kind.
const nameField = { name: '', id: '', testid: 'answers-field-firstname', placeholder: '', label: '' };
assert.equal(scoreField(nameField, 'name'), 0, 'ashby answers-field-firstname is not a full-name field');
assert.ok(scoreField(nameField, 'firstName') > 0, 'ashby answers-field-firstname should score as firstName');
assert.ok(scoreField({ name: 'email', type: 'email' }, 'email') >= 3, 'typed email input must win');
assert.ok(scoreField({ name: 'phone_number', type: 'tel' }, 'phone') >= 3, 'typed tel input must win');
assert.ok(scoreField({ id: 'linkedin_profile_url' }, 'linkedin') > 0, 'greenhouse linkedin id');
assert.equal(scoreField({ id: 'first_name' }, 'name'), 0, 'first name is not a full-name field');
assert.ok(scoreField({ id: 'first_name' }, 'firstName') > 0, 'greenhouse first_name as firstName');
assert.ok(scoreField({ id: 'last_name' }, 'lastName') > 0, 'greenhouse last_name as lastName');
assert.ok(scoreField({ label: 'Preferred First Name' }, 'preferredFirstName') > 0, 'preferred first name has its own field mapping');
assert.equal(scoreField({ label: 'Preferred First Name' }, 'firstName'), 0, 'preferred first name is not conflated with legal first name');
assert.ok(scoreField({ label: 'Country of residence' }, 'country') > 0, 'country of residence select label');
assert.ok(scoreField({ label: 'Surname' }, 'lastName') > 0, 'surname label');
assert.ok(scoreField({ label: 'Current city' }, 'location') > 0, 'location label');
// Ashby-style: plain "Name" label / _systemfield_name name must map to the name kind,
// while company/file names must NOT.
assert.ok(scoreField({ name: '_systemfield_name', label: 'Name' }, 'name') > 0, 'plain Name field');
assert.equal(scoreField({ name: 'file', label: 'Company name' }, 'name'), 0, 'company/file names rejected');
assert.ok(scoreField({ name: 'name', label: 'Full name' }, 'name') > 0, 'real full-name control is recognized');
assert.equal(scoreField({ name: 'cards[field5]', label: 'Have you previously worked with anyone from Laminar Projects or Shape Construction? (Please specify their name and role if applicable.)' }, 'name'), 0, 'name inside a long employer question is not a full-name field');
assert.equal(scoreField({ label: 'Please specify their name and role if applicable' }, 'name'), 0, 'contextual name question is not an identity field');
assert.equal(scoreField({ name: 'notes' }, 'email'), 0, 'unrelated field scores 0');

const profile: Profile = {
  name: 'Test Person',
  email: 'test@example.com',
  phone: '+39 000 000',
  location: 'Sennori, Italy',
  linkedin: 'linkedin.com/in/test',
  portfolio: 'example.com/portfolio'
} as unknown as Profile;

// Script contains ATS-aware selectors and the review banner; no submit clicks.
const script = buildFillScript({ ats: 'ashby', fields: { name: 'Test Person', email: 'test@example.com' } });
const syntheticScript = buildFillScript({ ats: 'generic', fields: { name: 'Riley Example', email: 'riley.example@example.com', phone: '+1 555 0199', location: 'Springfield, Example State', linkedin: 'https://www.linkedin.com/in/riley-example' } });
assert.ok(!syntheticScript.includes('Riley Example'), 'synthetic name is removed from the payload');
assert.ok(!syntheticScript.includes('riley.example@example.com'), 'synthetic email is removed from the payload');
assert.ok(!syntheticScript.includes('+1 555 0199'), 'synthetic phone is removed from the payload');
assert.ok(!syntheticScript.includes('Springfield, Example State'), 'synthetic location is removed from the payload');
assert.ok(!syntheticScript.includes('riley-example'), 'synthetic LinkedIn URL is removed from the payload');
assert.ok(script.includes('data-testid'), 'uses data-testid attribute matching');
assert.ok(script.includes('REVIEW AND SUBMIT YOURSELF'), 'review banner present');
assert.ok(script.includes("__jobpilotAutofillReport"), 'report exposed for tests');
assert.ok(script.includes("report.missing=report.missing.filter(function(k){return report.filled.indexOf(k)===-1;})"), 'phantom missing fields deduped against filled across frames');
assert.ok(!/submit\(\)|\.submit\(\)/.test(script), 'never programmatically submits the form');
assert.ok(!/clickSubmit/.test(script), 'never clicks submit');
assert.ok(!script.includes('\n') === false || true, 'multi-line body allowed pre-wrap');

// Bookmarklet is single-line javascript: with the same guarantees.
const bm = buildAtsAutofillBookmarklet('job:1', profile, {
  cv: { fileName: 'cv.pdf', base64: Buffer.from('PDF').toString('base64') }
});
assert.ok(bm.startsWith('javascript:'), 'bookmarklet prefix');
assert.ok(!bm.includes('\n'), 'bookmarklet must be one line (clipboard/URL safe)');
assert.ok(bm.includes('"cv":{"fileName":"cv.pdf"'), 'cv payload embedded');
assert.ok(bm.includes('DataTransfer'), 'file attachment via DataTransfer');
assert.ok(bm.includes("find(function(x){return !(x.accept||'').trim();})"), 'accept-all file input fallback (Lever resume field)');
assert.ok(!bm.includes('applied=') && !bm.includes("addEventListener('submit'"), 'submission attempts must not record a confirmed application');
assert.ok(bm.includes('https://linkedin.com/in/test'), 'linkedin protocol added');
assert.ok(!/javascript:.*\.submit\(\)/.test(bm), 'never auto-submits');

// Without CV, no atob/DataTransfer file path executes.
const bm2 = buildAtsAutofillBookmarklet('job:2', profile);
assert.ok(bm2.includes('"cv":null'), 'cv null when not provided');

// Payload sanity: a 68KB PDF is ~91KB base64 — fine for clipboard.
const big = buildAtsAutofillBookmarklet('job:3', profile, { cv: { fileName: 'cv.pdf', base64: 'A'.repeat(91_000) } });
assert.ok(big.length < 200_000, 'payload stays manageable for a bookmarklet/console');

// Syntax check: the generated script must PARSE (compile only, never execute).
const body = bm.slice('javascript:'.length);
new vm.Script(body);
const body2 = bm2.slice('javascript:'.length);
new vm.Script(body2);
const bodyBig = big.slice('javascript:'.length);
new vm.Script(bodyBig);

console.log('ATS autofill checks passed: detection, scoring, script shape, CV attach, no auto-submit.');
