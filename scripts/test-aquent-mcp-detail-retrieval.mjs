import assert from 'node:assert/strict';
import relay from '../worker/relay.mjs';

const originalFetch = globalThis.fetch;
const requests = [];
let mixed = false;
let documents = false;
let localized = false;
const fullPosting = {
  jobPostingId: 48124,
  title: 'Learning Experience Designer',
  companyName: 'Aquent client',
  location: 'Italy',
  countryCode: 'IT',
  offSitePreference: 'remote',
  description: 'Design and develop digital learning experiences for international teams.',
  applyUrl: 'https://jobs.aquent.com/job/48124',
  placementType: 'Project',
  postedAt: '2026-12-24T10:00:00Z'
};

globalThis.fetch = async (url, init = {}) => {
  const body = init.body ? JSON.parse(init.body) : null;
  requests.push({ url: String(url), body });
  if (String(url) !== 'https://jobs.mcp.skill.com/mcp') throw new Error('Unexpected upstream URL: ' + url);
  if (body?.method === 'initialize') {
    return new Response(JSON.stringify({
      jsonrpc: '2.0', id: body.id,
      result: { protocolVersion: '2025-03-26', capabilities: {}, serverInfo: { name: 'aquent-jobs', version: '1.0.0' } }
    }), { status: 200, headers: { 'Content-Type': 'application/json', 'mcp-session-id': 'detail-test-session' } });
  }
  if (body?.method === 'notifications/initialized') return new Response(null, { status: 202 });
  if (body?.method === 'tools/call' && body.params?.name === 'jobs_search_postings') {
    if (localized) return Response.json({ result: { structuredContent: { postings: [{
      jobPostingId: 48124, jobTitle: 'Learning designer', url: fullPosting.applyUrl,
      location: 'Italy', offSitePreference: 'remote'
    }] } } });
    return new Response(JSON.stringify({
      jsonrpc: '2.0', id: body.id,
      result: { structuredContent: { jobs: documents ? [] : mixed ? [
        { jobPostingId: 48125, title: 'Closed posting' },
        { jobPostingId: 48124, title: 'First summary' },
        fullPosting,
        { jobPostingId: 48126, title: 'Incomplete posting' }
      ] : [{ jobPostingId: 48124, title: 'Learning Experience Designer', location: 'Italy', offSitePreference: 'remote' }] } }
    }), { status: 200, headers: { 'Content-Type': 'application/json', 'mcp-session-id': 'detail-test-session' } });
  }
  if (body?.method === 'tools/call' && body.params?.name === 'jobs_get_details') {
    if (body.params.arguments.jobPostingId === 48125) return new Response(null, { status: 404 });
    if (body.params.arguments.jobPostingId === 48126) {
      return Response.json({ result: { isError: true, content: [] } });
    }
    assert.equal(body.params.arguments.jobPostingId, 48124);
    if (localized) return Response.json({ result: { structuredContent: { posting: {
      jobPostingId: 48124, url: fullPosting.applyUrl, location: 'Italy', offSitePreference: 'remote',
      localizedPostings: [
        { jobPostingId: 999, langCode: 'en', jobDescription: 'Wrong posting' },
        { jobPostingId: 48124, langCode: 'fr', jobDescription: 'Programme de formation' },
        { jobPostingId: 48124, langCode: 'en', countryCode: 'US', jobTitle: 'Learning designer',
          jobDescription: '<p>Design training.</p>', otherReqs: 'Must live in Italy.', salary: 'EUR 45000' }
      ]
    } } } });
    return new Response(JSON.stringify({
      jsonrpc: '2.0', id: body.id,
      result: { structuredContent: { job: fullPosting } }
    }), { status: 200, headers: { 'Content-Type': 'application/json', 'mcp-session-id': 'detail-test-session' } });
  }
  if (documents && body.params.name === 'search') {
    return Response.json({ result: { content: [{ type: 'text', text: JSON.stringify({
      results: ['it-role', 'hybrid', 'unsafe', 'wrong', 'missing', 'it-role'].map(id => ({ id, title: 'Learning designer' }))
    }) }] } });
  }
  if (documents && body.params.name === 'fetch') {
    const { id } = body.params.arguments;
    return Response.json({ result: { structuredContent: {
      id: id === 'wrong' ? 'different' : id,
      url: id === 'unsafe' ? 'javascript:void(0)' : 'https://jobs.aquent.com/' + id,
      text: id === 'hybrid' ? 'Hybrid, some remote work' : id === 'missing' ? 'Design training' : 'Remote design work in Italy',
      location: 'Italy'
    } } });
  }
  throw new Error('Unexpected MCP request: ' + JSON.stringify(body));
};

try {
  const response = await relay.fetch(new Request('https://relay.test/api/relay/aquent?terms=detail-retrieval-regression'));
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(payload.source, 'Aquent');
  assert.equal(payload.jobs.length, 1, 'summary-only search result is enriched through jobs_get_details');
  assert.equal(payload.jobs[0].title, fullPosting.title);
  assert.equal(payload.jobs[0].description, fullPosting.description);
  assert.equal(payload.jobs[0].url, fullPosting.applyUrl);
  assert.equal(payload.jobs[0].remoteScope, 'region');
  assert.equal(payload.jobs[0].employmentType, 'Project');
  assert.ok(requests.some(r => r.body?.params?.name === 'jobs_get_details'), 'numeric posting ID triggers full-detail retrieval');
  mixed = true;
  requests.length = 0;
  const mixedUrl = 'https://relay.test/api/relay/aquent?terms=mixed-retrieval';
  const mixedResponse = await relay.fetch(new Request(mixedUrl));
  assert.equal(mixedResponse.status, 200, 'a stale detail must not discard complete search results');
  const mixedPayload = await mixedResponse.json();
  assert.deepEqual(mixedPayload.jobs.map(job => job.externalId), ['48124']);
  assert.equal(mixedPayload.incompleteCount, 2);
  assert.deepEqual(requests.filter(r => r.body?.params?.name === 'jobs_get_details')
    .map(r => r.body.params.arguments.jobPostingId), [48125, 48126]);
  requests.length = 0;
  await relay.fetch(new Request(mixedUrl));
  assert.ok(requests.length > 0, 'incomplete results do not poison the cache');
  documents = true;
  requests.length = 0;
  const indexed = await relay.fetch(new Request('https://relay.test/api/relay/aquent?terms=document-regression'));
  assert.equal(indexed.status, 200);
  const indexedJobs = (await indexed.json()).jobs;
  assert.deepEqual(indexedJobs.map(job => job.externalId), ['it-role']);
  assert.equal(indexedJobs[0].remoteScope, 'region');
  assert.equal(requests.filter(r => r.body.params?.name === 'fetch').length, 5);
  assert.ok(!requests.some(r => r.body.params?.name === 'jobs_get_details'));
  localized = true;
  documents = false;
  requests.length = 0;
  const localResponse = await relay.fetch(new Request('https://relay.test/api/relay/aquent?terms=localized-regression'));
  assert.equal(localResponse.status, 200);
  const localJobs = (await localResponse.json()).jobs;
  assert.equal(localJobs.length, 1);
  assert.equal(localJobs[0].remoteScope, 'region', 'translation locale does not override location');
  assert.match(localJobs[0].description, /Design training\.\s+Must live in Italy\./);
  assert.equal(localJobs[0].salary, 'EUR 45000');
  assert.ok(!requests.some(r => r.body.params?.name === 'search'));
  console.log('Aquent MCP detail retrieval regression passed.');
} finally {
  globalThis.fetch = originalFetch;
}
