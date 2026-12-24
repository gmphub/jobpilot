import { strict as assert } from 'node:assert';
import relay from '../worker/relay.mjs';

const originalFetch = globalThis.fetch;
const jsonld = (title, company, location) => `<html><head><script type="application/ld+json">${JSON.stringify({
  '@context':'https://schema.org','@type':'JobPosting',title,
  description:'Design instructional learning experiences and eLearning content.',
  hiringOrganization:{'@type':'Organization',name:company},
  jobLocation:{'@type':'Place',address:{addressLocality:location}},
  employmentType:'FULL_TIME',datePosted:'2026-12-24'
})}</script></head></html>`;
globalThis.fetch = async (input) => {
  const url = new URL(String(input));
  if (url.hostname === 'www.edtech.com') {
    if (url.pathname === '/jobs/instructional-design-jobs' || url.pathname === '/jobs/learning-development-jobs') {
      return new Response('<a href="/jobs/instructional-designer-12345">ID</a>',{status:200});
    }
    if (url.pathname === '/jobs/instructional-designer-12345') return new Response(jsonld('Instructional Designer','Example EdTech','Remote - US'),{status:200});
  }
  if (url.hostname === 'edtechjobs.io') {
    if (url.pathname.startsWith('/jobs/instructional-design') || url.pathname.startsWith('/jobs/learning-design') || url.pathname.startsWith('/jobs/elearning-development')) {
      return new Response('<a href="/jobs/12345678-1234-4234-8234-123456789012-learning-experience-designer">LXD</a>',{status:200});
    }
    if (url.pathname.includes('12345678-1234-4234-8234-123456789012')) return new Response(jsonld('Learning Experience Designer','Example Learning','Europe'),{status:200});
  }
  return new Response('not found',{status:404});
};
try {
  const edtech = await relay.fetch(new Request('https://relay.test/api/relay/edtech-com'));
  assert.equal(edtech.status,200);
  const a = await edtech.json();
  assert.equal(a.source,'EdTech.com');
  assert.equal(a.jobs.length,1);
  assert.equal(a.jobs[0].title,'Instructional Designer');
  assert.equal(a.jobs[0].remoteScope,'country');
  const edtechJobs = await relay.fetch(new Request('https://relay.test/api/relay/edtechjobs-io'));
  assert.equal(edtechJobs.status,200);
  const b = await edtechJobs.json();
  assert.equal(b.source,'EdTechJobs.io');
  assert.equal(b.jobs.length,1);
  assert.equal(b.jobs[0].title,'Learning Experience Designer');
  assert.equal(b.jobs[0].remoteScope,'region');
  console.log('EdTech specialist relays: listing discovery, JobPosting extraction and geo classification passed.');
} finally { globalThis.fetch = originalFetch; }
