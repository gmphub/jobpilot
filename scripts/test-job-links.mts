import assert from 'node:assert/strict';
import { directApplicationUrl, safeListingUrl } from '../src/lib/jobLinks.ts';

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

console.log('test-job-links: OK (safe listing URLs, paywall/search rejection, direct ATS-only Apply routing)');
