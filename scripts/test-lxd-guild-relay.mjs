import { strict as assert } from 'node:assert';
import relay from '../worker/relay.mjs';

const originalFetch = globalThis.fetch;
globalThis.fetch = async (input) => {
  const url = new URL(String(input));
  if (url.hostname !== 'lxdmarketplace.lxdguild.com') return new Response('unexpected host', { status: 404 });
  if (url.pathname === '/jobs/remote-ld') {
    return new Response(`<a href="/jobs/instructional-designer-remote-italy-11111111-2222-4333-8444-555555555555">Instructional Designer</a><a href="/jobs/sales-trainer-us-only-11111111-2222-4333-8444-666666666666">Sales Trainer</a><a href="/jobs/freelance-elearning-onsite-11111111-2222-4333-8444-777777777777">Freelance E-Learning Developer</a><a href="/jobs/instructional-designer-hybrid-local-11111111-2222-4333-8444-888888888888">Instructional Designer</a><a href="/jobs/remote-india-training-11111111-2222-4333-8444-999999999999">Training Coordinator</a>`, { status: 200 });
  }
  if (url.pathname.includes('instructional-designer-remote-italy')) {
    return new Response(`<html><head><script type="application/ld+json">${JSON.stringify({
      '@context':'https://schema.org','@type':'JobPosting','title':'Instructional Designer',
      'description':'Design eLearning and instructional materials for adult learners.',
      'hiringOrganization':{'@type':'Organization','name':'LXD Guild Employer'},
      'jobLocationType':'TELECOMMUTE','applicantLocationRequirements':{'@type':'Country','name':'Italy'},
      'employmentType':'CONTRACT','datePosted':'2026-12-24'
    })}</script></head></html>`, { status: 200 });
  }
  if (url.pathname.includes('sales-trainer-us-only')) {
    return new Response(`<script type="application/ld+json">${JSON.stringify({
      '@context':'https://schema.org','@type':'JobPosting','title':'Sales Trainer',
      'description':'Sales training and quotas.',
      'hiringOrganization':{'@type':'Organization','name':'Example'},
      'jobLocationType':'TELECOMMUTE','applicantLocationRequirements':{'@type':'Country','name':'United States'}
    })}</script>`, { status: 200 });
  }
  if (url.pathname.includes('freelance-elearning-onsite')) {
    return new Response(`<html><body><span>Work mode: On-site</span><span>Contract</span><script type="application/ld+json">${JSON.stringify({
      '@context':'https://schema.org','@type':'JobPosting','title':'Freelance Articulate 360 E-Learning Developer',
      'description':'Develop interactive e-learning modules. Project type: Freelance / Remote / Project-Based.',
      'hiringOrganization':{'@type':'Organization','name':'Example'},
      'jobLocationType':'TELECOMMUTE','employmentType':'CONTRACT'
    })}</script></body></html>`, { status: 200 });
  }
  if (url.pathname.includes('instructional-designer-hybrid-local')) {
    return new Response(`<html><body><span>Location: Remote</span><span>Work mode: Hybrid</span><script type="application/ld+json">${JSON.stringify({
      '@context':'https://schema.org','@type':'JobPosting','title':'Instructional Designer',
      'description':'Local candidates only. Hybrid role with three days in office.',
      'hiringOrganization':{'@type':'Organization','name':'Example'},
      'jobLocationType':'TELECOMMUTE'
    })}</script></body></html>`, { status: 200 });
  }
  if (url.pathname.includes('remote-india-training')) {
    return new Response(`<html><body><span>Remote Full-time</span><script type="application/ld+json">${JSON.stringify({
      '@context':'https://schema.org','@type':'JobPosting','title':'L&D Training Coordinator',
      'description':'Remote position for candidates in India.',
      'hiringOrganization':{'@type':'Organization','name':'Example'},
      'jobLocationType':'TELECOMMUTE','applicantLocationRequirements':{'@type':'Country','name':'India'}
    })}</script></body></html>`, { status: 200 });
  }
  return new Response('not found', { status: 404 });
};
try {
  const response = await relay.fetch(new Request('https://relay.test/api/relay/lxd-guild'));
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(payload.source, 'LXD Guild');
  assert.equal(payload.jobs.length, 5);
  const italy = payload.jobs.find(job => job.title === 'Instructional Designer');
  assert.ok(italy);
  assert.equal(italy.remoteScope, 'region');
  assert.equal(italy.company, 'LXD Guild Employer');
  assert.equal(italy.employmentType, 'CONTRACT');
  assert.equal(italy.sourceUrl, 'https://lxdmarketplace.lxdguild.com/jobs/remote-ld');
  assert.ok(italy.url.includes('/jobs/instructional-designer-remote-italy-'));
  const us = payload.jobs.find(job => job.title === 'Sales Trainer');
  assert.ok(us);
  assert.equal(us.remoteScope, 'country');
  const onsiteFreelance = payload.jobs.find(job => job.title === 'Freelance Articulate 360 E-Learning Developer');
  assert.ok(onsiteFreelance);
  assert.equal(onsiteFreelance.remoteScope, 'onsite',
    'explicit On-site work-mode badge overrides contradictory Remote wording in the project description');
  assert.ok(onsiteFreelance.remoteEvidence.includes('on-site/hybrid'));
  const hybrid = payload.jobs.find(job => job.title === 'Instructional Designer' && job.remoteScope === 'onsite');
  assert.ok(hybrid, 'hybrid and local-candidate restrictions are not classified as remote');
  const india = payload.jobs.find(job => job.title === 'L&D Training Coordinator');
  assert.ok(india);
  assert.equal(india.remoteScope, 'country', 'remote roles restricted to India are not treated as worldwide');
  console.log('LXD Guild relay: JobPosting parsing, original job links and geographic restrictions passed.');
} finally {
  globalThis.fetch = originalFetch;
}
