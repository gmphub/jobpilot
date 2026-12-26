import assert from 'node:assert/strict';
import {
  isWorkdayContactLink,
  discoverEmployerApplicationUrl,
  discoveredEmployerApplicationUrl,
  employerApplicationTargetUrl,
  verifiedEmployerApplicationUrl
} from '../src/lib/verifiedEmployerLinks';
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

// ---- Safe discovery from the job's own description (no guessing) ----
const discoveredUrl = 'https://job-boards.greenhouse.io/fixturelabs/jobs/555';
const discoveryJob = {
  ...codePathJob,
  id: 'jobicy:900001',
  externalId: '900001',
  source: 'Jobicy',
  title: 'Learning Designer',
  company: 'Fixture Labs',
  url: 'https://jobicy.com/jobs/900001-learning-designer',
  description: `<p>Join us. <a href="${discoveredUrl}">Apply for Learning Designer at Fixture Labs</a></p>`
};
assert.equal(discoveredEmployerApplicationUrl(discoveryJob), discoveredUrl);
assert.equal(applicationTargetUrl(discoveryJob), discoveredUrl,
  'Apply may use a safely discovered canonical ATS link while job.url stays the source listing');
assert.equal(employerApplicationTargetUrl(discoveryJob), discoveredUrl);
assert.equal(detectATS(discoveredUrl), 'greenhouse');
assert.equal(discoveryJob.url, 'https://jobicy.com/jobs/900001-learning-designer');

// The anchor's own label attributes the title even when the previous sentence also mentions it:
// segments are judged separately, so "directly:" cannot poison the neighbour of the label's title.
const titleBeforeAndInLabel = {
  ...discoveryJob,
  description: `<p>Fixture Labs is hiring a Learning Designer for adult learning programmes. Apply for this Learning Designer role directly: <a href="${discoveredUrl}">Learning Designer at Fixture Labs</a>.</p>`
};
assert.equal(discoveredEmployerApplicationUrl(titleBeforeAndInLabel), discoveredUrl);

// A title only in an earlier sentence (never in the link's own sentence or label) is still rejected.
const titleOnlyEarlier = {
  ...discoveryJob,
  description: `<p>We are hiring a Learning Designer. Apply now: <a href="${discoveredUrl}">Open the form</a></p>`
};
assert.equal(discoveredEmployerApplicationUrl(titleOnlyEarlier), undefined);

// Plain-text descriptions work, and Lever/Ashby canonical hosts share the same slug + title gate.
const leverUrl = 'https://jobs.lever.co/fixturelabs/abc-123';
const leverJob = {
  ...discoveryJob,
  description: `Learning Designer at Fixture Labs — apply here ${leverUrl} before Friday.`
};
assert.equal(discoveredEmployerApplicationUrl(leverJob), leverUrl);
assert.equal(discoverEmployerApplicationUrl(leverJob).reason, 'Canonical ATS link matches employer slug and job title.');
const ashbyJob = {
  ...discoveryJob,
  description: `<a href="https://jobs.ashbyhq.com/fixturelabs/role-1/application">Learning Designer application</a>`
};
assert.equal(discoveredEmployerApplicationUrl(ashbyJob), 'https://jobs.ashbyhq.com/fixturelabs/role-1/application');

// Reject wrong slug, wrong title, insecure/credentialed URLs and aggregator redirects.
const wrongSlug = {
  ...discoveryJob,
  description: `<a href="https://job-boards.greenhouse.io/otherco/jobs/555">Apply for Learning Designer</a>`
};
assert.equal(discoveredEmployerApplicationUrl(wrongSlug), undefined);
assert.match(discoverEmployerApplicationUrl(wrongSlug).reason, /ATS slug does not match employer/);
const wrongTitle = {
  ...discoveryJob,
  description: `<a href="${discoveredUrl}">Apply now</a>`
};
assert.equal(discoveredEmployerApplicationUrl(wrongTitle), undefined);
assert.match(discoverEmployerApplicationUrl(wrongTitle).reason, /does not name this job title/);
for (const unsafe of [
  'http://job-boards.greenhouse.io/fixturelabs/jobs/555',
  'https://user:pass@job-boards.greenhouse.io/fixturelabs/jobs/555',
  'https://job-boards.greenhouse.io.evil.test/fixturelabs/jobs/555',
  'https://jobicy.com/redirect?to=https://job-boards.greenhouse.io/fixturelabs/jobs/555',
  'https://www.linkedin.com/jobs/view/555/',
  'https://job-boards.greenhouse.io/boards/jobs/555'
]) {
  assert.equal(
    discoveredEmployerApplicationUrl({
      ...discoveryJob,
      description: `Learning Designer at Fixture Labs <a href="${unsafe}">Apply for Learning Designer</a>`
    }),
    undefined,
    unsafe + ' must never be accepted by discovery'
  );
}

// Two distinct verified postings are ambiguous: never pick the first one.
// Both slugs must be attributable to the employer, so the second one uses its exact slug.
const ambiguousJob = {
  ...discoveryJob,
  description:
    `<a href="${discoveredUrl}">Learning Designer at Fixture Labs</a>` +
    '<a href="https://jobs.lever.co/fixturelabs/jobs-2">Learning Designer at Fixture Labs</a>'
};
assert.equal(discoveredEmployerApplicationUrl(ambiguousJob), undefined);
assert.match(discoverEmployerApplicationUrl(ambiguousJob).reason, /Several employer application links matched/);

// Explicit precedence stays: owner URL, then exact registry, then discovery, then source listing.
assert.equal(
  employerApplicationTargetUrl({ ...discoveryJob, applyUrl: 'https://jobs.lever.co/fixturelabs/owner-choice' }),
  'https://jobs.lever.co/fixturelabs/owner-choice'
);
assert.equal(
  employerApplicationTargetUrl({
    ...codePathJob,
    description: `<a href="${discoveredUrl}">Apply for Learning Architect at CodePath</a>`
  }),
  codePathUrl,
  'exact verified registry wins over a discovered link'
);
assert.equal(
  discoveredEmployerApplicationUrl({ ...discoveryJob, description: 'No link here, just Learning Designer at Fixture Labs.' }),
  undefined
);

console.log('Verified employer link registry passed: exact source identity, mismatch rejection, safe description discovery, ambiguity block, Apply target and Greenhouse draft detection.');


const psu = {
  ...job, source:'HigherEdJobs',
  id:'HigherEdJobs:https://www.higheredjobs.com/details.cfm?JobCode=179639281',
  url:'https://www.higheredjobs.com/details.cfm?JobCode=179639281',
  title:'Assistant Professor of Learning, Design, and Technology (AI and Learning Technologies)',
  company:'Penn State (University Park, PA)'
};
const workday='https://psu.wd1.myworkdayjobs.com/en-US/PSU_Academic/job/Penn-State-University-Park/Assistant-Professor-of-Learning--Design--and-Technology--AI-and-Learning-Technologies-_REQ_0000084684/apply/autofillWithResume?source=HigherEdJobs';
assert.equal(applicationTargetUrl(psu),workday);
assert.equal(verifiedEmployerApplicationUrl({...psu,company:'Other'}),undefined);
assert.equal(isWorkdayContactLink(workday),true);
assert.equal(isWorkdayContactLink(workday.replace('.com/', '.com.example.org/')),false);
assert.equal(isWorkdayContactLink(workday+'&token=test'),false);
assert.ok(!posting(workday),'Workday contact matching must not enable the runner');
