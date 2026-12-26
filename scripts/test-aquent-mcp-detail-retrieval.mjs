import assert from 'node:assert/strict';
import relay from '../worker/relay.mjs';

const originalFetch = globalThis.fetch;
let crowded = false;
let throttle = false;
const requests = [];
let mixed = false;
let documents = false;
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
  if (body?.params?.name === 'jobs_get_details' && crowded) {
    return throttle ? new Response(null, { status: 429 }) : Response.json({ result: { isError: true } });
  }
  if (body?.method === 'initialize') {
    return new Response(JSON.stringify({
      jsonrpc: '2.0', id: body.id,
      result: { protocolVersion: '2025-03-26', capabilities: {}, serverInfo: { name: 'aquent-jobs', version: '1.0.0' } }
    }), { status: 200, headers: { 'Content-Type': 'application/json', 'mcp-session-id': 'detail-test-session' } });
  }
  if (body?.method === 'notifications/initialized') return new Response(null, { status: 202 });
  if (body?.method === 'tools/call' && body.params?.name === 'jobs_search_postings') {
    return new Response(JSON.stringify({
      jsonrpc: '2.0', id: body.id,
      result: { structuredContent: { jobs: crowded ? Array.from({ length: 41 }, (_, i) => ({ jobPostingId: 60000 + i })) : documents ? [] : mixed ? [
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
  crowded = true;
  requests.length = 0;
  const crowdedResponse = await relay.fetch(new Request('https://relay.test/api/relay/aquent?terms=id,learning,ux,design,product,training'));
  assert.equal(crowdedResponse.status, 200, '41 incomplete IDs must leave room for document recovery');
  const recovered = await crowdedResponse.json();
  assert.equal(recovered.incompleteCount, 41);
  assert.deepEqual(recovered.jobs.map(job => job.externalId), ['it-role']);
  assert.ok(requests.length <= 44, 'keep room for RSS under the worker subrequest limit');
  throttle = true;
  requests.length = 0;
  const limited = await relay.fetch(new Request('https://relay.test/api/relay/aquent?terms=rate-limited'));
  assert.equal(limited.status, 502);
  assert.equal(requests.filter(r => r.body?.params?.name === 'jobs_get_details').length, 1);
  assert.ok(!requests.some(r => r.body?.params?.name === 'search'));
  crowded = throttle = false;
  requests.length = 0;
  const indexed = await relay.fetch(new Request('https://relay.test/api/relay/aquent?terms=document-regression'));
  assert.equal(indexed.status, 200);
  const indexedJobs = (await indexed.json()).jobs;
  assert.deepEqual(indexedJobs.map(job => job.externalId), ['it-role']);
  assert.equal(indexedJobs[0].remoteScope, 'region');
  assert.equal(requests.filter(r => r.body.params?.name === 'fetch').length, 5);
  assert.ok(!requests.some(r => r.body.params?.name === 'jobs_get_details'));
  console.log('Aquent MCP detail retrieval regression passed.');
} finally {
  globalThis.fetch = originalFetch;
}
