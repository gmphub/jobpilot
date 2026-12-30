import { matchReceipt } from '../src/lib/employerReceipt.ts';
import type { Job } from '../src/types';
import assert from 'node:assert/strict';
import { directApplicationUrl, safeListingUrl, vacancyListingUrl } from '../src/lib/jobLinks.ts';

for (const path of ['/', '/jobs', '/careers?utm_source=board', '/positions', '/jobs/search?q=design', '/sign-up?next=123', '/account/login']) {
  assert.equal(vacancyListingUrl('https://example.com' + path), undefined, path);
}
for (const path of ['/jobs?id=26', '/careers?gh_jid=678912', '/jobs?position=2', '/#/jobs/ux-designer']) {
  assert.equal(vacancyListingUrl('https://example.com' + path), 'https://example.com' + path, path);
}
assert.equal(safeListingUrl('https://example.com/'), 'https://example.com/', 'portfolio links retain their original semantics');

assert.equal(safeListingUrl('https://job-boards.greenhouse.io/acme/jobs/123'), 'https://job-boards.greenhouse.io/acme/jobs/123');
assert.equal(safeListingUrl('https://jobs.ashbyhq.com/acme/123/application'), 'https://jobs.ashbyhq.com/acme/123/application');
assert.equal(safeListingUrl('https://my.greenhouse.io/jobs/search?query=learning'), undefined, 'candidate search pages are not job listings');
assert.equal(
  safeListingUrl('https://gmphub.github.io/jobpilot/apply/scheduled%3Ahimalayas%3Ahttps%3A%2F%2Fhimalayas.app%2Fcompanies%2Foakode%2Fjobs%2Feducational-content-and-curriculum-intern-remote-position-fortune-100-brand'),
  'https://himalayas.app/companies/oakode/jobs/educational-content-and-curriculum-intern-remote-position-fortune-100-brand',
  'scheduled JobPilot runner URLs resolve to the original Himalayas listing, never the internal capture route'
);
assert.equal(safeListingUrl('https://remoteok.com/premium?skip_url=https%3A%2F%2Fremoteok.com%2Fl%2F123'), undefined, 'premium redirects are rejected');
assert.equal(safeListingUrl('javascript:alert(1)'), undefined, 'non-HTTPS links are rejected');
assert.equal(safeListingUrl(''), undefined, 'missing links are rejected');

assert.equal(directApplicationUrl({ url: 'https://jobs.ashbyhq.com/acme/123/application' }), 'https://jobs.ashbyhq.com/acme/123/application');
assert.equal(directApplicationUrl({ url: 'https://himalayas.app/companies/acme/jobs/123' }), undefined, 'job-board listing pages do not start an ATS runner capture');
assert.equal(directApplicationUrl({ url: 'https://remoteok.com/remote-jobs/123' }), undefined, 'Remote OK listings are not treated as direct ATS forms');
assert.equal(directApplicationUrl({ url: 'https://example.com/job', applyUrl: 'https://boards.greenhouse.io/acme/jobs/123' }), 'https://boards.greenhouse.io/acme/jobs/123');

const uuid = '11111111-2222-4333-8444-555555555555';
const externalId = 'example:' + uuid;
const board = { source: 'UX Jobs', id: 'UXJobs:' + externalId, externalId, url: 'https://jobs.uxjobs.io/jobs/designer/' } as Job;
const posting = 'https://jobs.ashbyhq.com/example/' + uuid;
assert.equal(matchReceipt([board], posting + '/application?utm_source=board'), board);
assert.equal(matchReceipt([board], posting.replace('/example/', '/another/')), undefined);
assert.equal(matchReceipt([board], posting.slice(0, -1) + '6'), undefined);
assert.equal(matchReceipt([board], posting.replace('ashbyhq.com', 'lever.co')), undefined);
assert.equal(matchReceipt([{ ...board, externalId: 'stale' }], posting), undefined);
assert.equal(matchReceipt([{ ...board, applyUrl: posting + '9' }], posting), undefined);
assert.equal(matchReceipt([board, { ...board, id: 'other', url: posting }], posting), undefined);

console.log('test-job-links: OK (safe listing URLs, paywall/search rejection, direct ATS-only Apply routing)');

const aquent = {url:'https://aquent.com/find-work/123'} as Job;
const quick = 'https://talent.aquent.com/quick-apply/';
for (const step of ['start','submit','confirmation','success','thanks','thank-you']) {
  assert.equal(matchReceipt([aquent], quick + '123/' + step + '?ref=test'), aquent);
}
for (const path of ['1234/submit','123/account','123','confirmation','123/submit/other']) {
  assert.equal(matchReceipt([aquent], quick + path), undefined);
}
assert.equal(matchReceipt([aquent,{...aquent}],quick+'123/submit'),undefined);
