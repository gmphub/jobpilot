import assert from 'node:assert/strict';
import { verifiedEmployerApplicationUrl } from '../src/lib/verifiedEmployerLinks';
import { applicationTargetUrl } from '../src/lib/selectedSubmission';
import { detectATS } from '../src/lib/applicationAssistant';
import { posting } from '../src/lib/posting';

const job = {
  id: 'jobicy:168822',
  source: 'Jobicy',
  externalId: '168822',
  title: 'Senior Director of Product Marketing',
  company: 'Veriff',
  url: 'https://jobicy.com/jobs/168822-senior-director-of-product-marketing-2',
  description: 'Veriff Senior Director of Product Marketing',
  location: 'UK, USA, Spain',
  remoteScope: 'region',
  remoteEvidence: 'Jobicy listing',
  tags: [],
  fetchedAt: '2026-12-17T00:00:00.000Z',
  status: 'saved',
  notes: '',
  research: ''
} as const;

const employerUrl = 'https://www.veriff.com/careers/position/8626079002?gh_jid=8626079002#apply-now';
assert.equal(verifiedEmployerApplicationUrl(job), employerUrl);
assert.equal(applicationTargetUrl(job), employerUrl, 'Apply must use the verified employer URL while preserving job.url');
assert.equal(posting(employerUrl)?.site, 'greenhouse');
assert.equal(detectATS(employerUrl), 'greenhouse', 'branded Veriff URL must prepare a Greenhouse draft');

assert.equal(verifiedEmployerApplicationUrl({ ...job, company: 'Different company' }), undefined);
assert.equal(verifiedEmployerApplicationUrl({ ...job, title: 'Different title' }), undefined);
assert.equal(verifiedEmployerApplicationUrl({ ...job, url: 'https://jobicy.com/jobs/other' }), undefined);
assert.equal(verifiedEmployerApplicationUrl({ ...job, source: 'Other board' }), undefined);
assert.equal(
  applicationTargetUrl({ ...job, applyUrl: 'https://job-boards.greenhouse.io/veriff/jobs/8626079002' }),
  'https://job-boards.greenhouse.io/veriff/jobs/8626079002',
  'an owner-supplied URL takes precedence over the verified registry'
);

const codePathJob = {
  id: 'jobicy:168550',
  source: 'Jobicy',
  externalId: '168550',
  title: 'Learning Architect',
  company: 'CodePath',
  url: 'https://jobicy.com/jobs/168550-learning-architect',
  description: 'CodePath Learning Architect',
  location: 'Remote, United States',
  remoteScope: 'country',
  remoteEvidence: 'Remote, United States only',
  tags: [],
  fetchedAt: '2026-12-12T05:33:29.000Z',
  status: 'saved',
  notes: '',
  research: ''
} as const;
const codePathUrl = 'https://job-boards.greenhouse.io/codepath/jobs/5322306007';
assert.equal(verifiedEmployerApplicationUrl(codePathJob), codePathUrl);
assert.equal(applicationTargetUrl(codePathJob), codePathUrl, 'one-click Apply must bypass the Jobicy source page');
assert.equal(posting(codePathUrl)?.site, 'greenhouse');
assert.equal(detectATS(codePathUrl), 'greenhouse');
assert.equal(verifiedEmployerApplicationUrl({ ...codePathJob, company: 'Other employer' }), undefined);
assert.equal(verifiedEmployerApplicationUrl({ ...codePathJob, url: 'https://jobicy.com/jobs/other' }), undefined);

console.log('Verified employer link registry passed: exact source identity, safe mismatch rejection, Apply target and Greenhouse draft detection.');
