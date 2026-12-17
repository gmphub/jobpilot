import assert from 'node:assert/strict';
import { detectRemoteScope } from '../src/lib/scoring.ts';
import { plainEvidence } from '../src/lib/text.ts';

assert.equal(plainEvidence('<img src="https://we-work-remotely.'), '');
assert.equal(plainEvidence('<p>Remote, <b>EU</b> only</p>'), 'Remote, EU only');
assert.equal(plainEvidence(undefined), '');
const scope = detectRemoteScope('<p><img src="https://we-work-remotely.com/a.png"> This role is US only.</p>', 'Remote');
assert.ok(!/[<>]/.test(scope.evidence), scope.evidence);
console.log('evidence checks passed');
