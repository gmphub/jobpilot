import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { applicationTargetUrl, selectionBlock } from '../src/lib/selectedSubmission';
import { posting } from '../src/lib/posting';
import type { ApplicationDraft, CVAsset, Job } from '../src/types';

const sourceJob = {
  id: 'jobicy:168550', source: 'Jobicy', externalId: '168550',
  title: 'Learning Architect', company: 'CodePath', location: 'Remote',
  remoteScope: 'worldwide', remoteEvidence: 'Remote listing',
  url: 'https://jobicy.com/jobs/168550-learning-architect',
  description: 'Learning Architect role', tags: [], fetchedAt: '2026-12-16T00:00:00.000Z',
  status: 'saved', notes: '', research: '', timeline: [], contacts: []
} as Job;
const draft = {
  id: 'application:jobicy:168550', jobId: sourceJob.id, cvAssetId: 'cv:master',
  state: 'ready-for-approval', blockers: [],
  answers: [
    { id: 'name', label: 'Name', value: 'Verified Candidate', requiresApproval: false },
    { id: 'email', label: 'Email', value: 'verified.person@fixturelabs.org', requiresApproval: false }
  ],
  checks: [], evidence: []
} as ApplicationDraft;
const cv = { id: 'cv:master', active: true, fileName: 'master.pdf', label: 'Master CV', mimeType: 'application/pdf', localDataUrl: 'data:application/pdf;base64,JVBERi0xLjQ=' } as CVAsset;

const verifiedCodePathUrl = 'https://job-boards.greenhouse.io/codepath/jobs/5322306007';
assert.equal(applicationTargetUrl(sourceJob), verifiedCodePathUrl,
  'the exact verified Jobicy CodePath role must resolve directly to its Greenhouse application');
assert.equal(selectionBlock(sourceJob, draft, cv, []), undefined,
  'a verified employer destination must remove the manual employer-link blocker');
assert.equal(
  selectionBlock(sourceJob, draft, cv, [], { allowMissingDestination: true }),
  undefined,
  'job-board listings with a valid draft and CV must offer a preparation action'
);
assert.match(
  selectionBlock(sourceJob, draft, undefined, [], { allowMissingDestination: true }) ?? '',
  /real PDF CV|active.*résumé/i,
  'a missing active CV must remain a genuine launch blocker'
);
const greenhouseJob = { ...sourceJob, applyUrl: 'https://job-boards.greenhouse.io/codepath/jobs/5322306007' };
assert.equal(applicationTargetUrl(greenhouseJob), greenhouseJob.applyUrl);
assert.equal(selectionBlock(greenhouseJob, draft, cv, []), undefined);
const veriffCareerUrl = 'https://www.veriff.com/careers/position/8626079002?gh_jid=8626079002#apply-now';
const veriffGreenhouseCanonical = 'https://job-boards.greenhouse.io/veriff/jobs/8626079002';
assert.equal(posting(veriffCareerUrl)?.site, 'greenhouse', 'Veriff branded careers URL is a Greenhouse application');
assert.equal(
  posting(veriffCareerUrl)?.key,
  posting(veriffGreenhouseCanonical)?.key,
  'Veriff wrapper and canonical Greenhouse URL identify the same job after redirect'
);
assert.equal(
  selectionBlock({ ...sourceJob, applyUrl: veriffCareerUrl }, draft, cv, []),
  undefined,
  'the exact Veriff employer destination is launchable'
);
const invalidOverride = { ...sourceJob, applyUrl: 'https://jobicy.com/jobs/168550-learning-architect' };
assert.match(selectionBlock(invalidOverride, draft, cv, []) ?? '', /employer.*direct application link/i);
const alreadyApplied = { ...greenhouseJob, applicationUrl: greenhouseJob.applyUrl, status: 'applied' };
assert.match(selectionBlock(alreadyApplied, draft, cv, []) ?? '', /Pipeline/i);
assert.match(selectionBlock(greenhouseJob, draft, undefined, []) ?? '', /real PDF CV|active.*résumé/i);

const submitUi = readFileSync('src/components/SubmitSelection.tsx', 'utf8');
assert.equal((submitUi.match(/url: targetUrl,/g) ?? []).length, 2,
  'both runner request and persisted send attempt must use the resolved employer ATS URL');
assert.match(submitUi, /attempt\.url === targetUrl/,
  'pending-send guard must compare against the same employer ATS URL');
assert.doesNotMatch(submitUi, /url: job\.url,/,
  'the runner payload must not fall back to the original job-board source URL');


console.log('Application target URL checks passed: Jobicy source preserved, Greenhouse accepted, applied-history guard and CV blocker retained.');
