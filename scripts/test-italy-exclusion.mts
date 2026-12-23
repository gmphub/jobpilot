import assert from 'node:assert/strict';
import { detectRemoteScope, italyRemoteEligibility } from '../src/lib/scoring.ts';
// @ts-ignore scan.mjs has no type declarations
import { detectScope, isItalyEligibleRemote } from '../public/automation/scan.mjs';

const sentence = 'Please note that we are unable to consider applications from candidates based in France, Italy, or Germany for this role.';
const escaped = '&lt;p&gt;&lt;em&gt;&lt;strong&gt;' + sentence + '&lt;/strong&gt;&lt;/em&gt;&lt;/p&gt; Money is moving onto the internet.';

const metamask = {
  title: 'Product Designer, Money',
  location: 'Anywhere in the World',
  description: escaped,
  remoteScope: 'worldwide' as const,
  remoteEvidence: 'anywhere in the world'
};

// App: a "worldwide" location label must not beat an explicit Italy exclusion.
const scope = detectRemoteScope(sentence, 'Anywhere in the World');
assert.equal(scope.scope, 'country');
assert.match(scope.evidence, /italy/i);
assert.doesNotMatch(scope.evidence, /[<>]/);
const verdict = italyRemoteEligibility(metamask);
assert.equal(verdict.eligible, false);
assert.equal(verdict.reason, 'excludes Italy');

const except = { ...metamask, title: 'Learning Designer', description: 'Fully remote worldwide, except Italy and Spain.' };
assert.equal(italyRemoteEligibility(except).reason, 'excludes Italy');

// Controls: roles that welcome Italy, or that require Italy, are not "excluded".
const welcome = { ...metamask, title: 'Learning Designer', location: 'Worldwide', description: 'We hire in Italy, Spain and Portugal. Remote worldwide.', remoteEvidence: '' };
assert.equal(italyRemoteEligibility(welcome).eligible, true);
const italyOnly = { ...welcome, description: "We will not consider candidates who aren't based in Italy." };
assert.notEqual(italyRemoteEligibility(italyOnly).reason, 'excludes Italy');

// Hourly scan: same decision, and the country limits the app already applies.
assert.equal(detectScope(sentence, 'Anywhere in the World').scope, 'country');
assert.equal(isItalyEligibleRemote(metamask), false);
assert.equal(isItalyEligibleRemote(welcome), true);
const mercury = {
  title: 'Senior Product Designer',
  location: 'Anywhere in the World',
  description: 'Headquarters: San Francisco, CA, or Remote within Canada or United States. Join us.',
  remoteScope: 'worldwide',
  remoteEvidence: 'anywhere in the world'
};
assert.equal(isItalyEligibleRemote(mercury), false);
const gitlab = { ...mercury, location: 'EMEA Only', description: 'Headquarters: Remote, Israel; Remote, Poland; Remote, United Kingdom.', remoteScope: 'region' };
assert.equal(isItalyEligibleRemote(gitlab), false);

console.log('italy exclusion checks passed');
