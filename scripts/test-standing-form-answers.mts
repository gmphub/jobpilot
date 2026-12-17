import assert from 'node:assert/strict';
import { buildStandingFormAnswers } from '../src/lib/formAnswers';
import type { Settings } from '../src/types';

const settings = (overrides: Partial<NonNullable<Settings['standingAnswers']>> = {}): Settings => ({
  enabledSources: {}, scanOnOpen: false, minScore: 40, searchTerms: [], proxyUrl: '',
  digestEmail: '', theme: 'light', onboardingComplete: true, includeUnknownRemote: true,
  notifyOnNewJobs: false,
  standingAnswers: {
    locationEligibility: 'pass', workAuthorisation: 'no', sponsorshipRequired: true,
    salaryNotStated: 'proceed', availability: 'immediate', ...overrides
  }
});

assert.deepEqual(buildStandingFormAnswers(settings()), [
  { question: 'Are you legally authorized to work in the country where this job is located?', answer: 'No' },
  { question: 'Will you now or in the future require visa sponsorship?', answer: 'Yes' },
  { question: 'When can you start?', answer: 'Immediately' }
]);
assert.deepEqual(buildStandingFormAnswers(settings({
  workAuthorisation: 'yes', sponsorshipRequired: false, availability: 'ask'
})), [
  { question: 'Are you legally authorized to work in the country where this job is located?', answer: 'Yes' },
  { question: 'Will you now or in the future require visa sponsorship?', answer: 'No' }
]);
assert.ok(!buildStandingFormAnswers(settings({ workAuthorisation: 'ask' }))
  .some((item) => /authorized to work/i.test(item.question)));
for (const forbidden of [/gender/i, /race/i, /ethnic/i, /hispanic/i, /transgender/i,
  /veteran/i, /disabilit/i, /orientation/i, /referral/i, /how did you hear/i]) {
  assert.ok(!buildStandingFormAnswers(settings()).some((item) => forbidden.test(item.question)));
}
console.log('Standing answers passed: only explicit work authorization, sponsorship and availability are mapped.');
