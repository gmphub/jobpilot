import assert from 'node:assert/strict';
import relay from '../worker/relay.mjs';

const originalFetch = globalThis.fetch;
const requests = [];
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
    return new Response(JSON.stringify({
      jsonrpc: '2.0', id: body.id,
      result: { structuredContent: { jobs: [{ jobPostingId: 48124, title: 'Learning Experience Designer', location: 'Italy', offSitePreference: 'remote' }] } }
    }), { status: 200, headers: { 'Content-Type': 'application/json', 'mcp-session-id': 'detail-test-session' } });
  }
  if (body?.method === 'tools/call' && body.params?.name === 'jobs_get_details') {
    assert.equal(body.params.arguments.jobPostingId, 48124);
    return new Response(JSON.stringify({
      jsonrpc: '2.0', id: body.id,
      result: { structuredContent: { job: fullPosting } }
    }), { status: 200, headers: { 'Content-Type': 'application/json', 'mcp-session-id': 'detail-test-session' } });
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
  console.log('Aquent MCP detail retrieval regression passed.');
} finally {
  globalThis.fetch = originalFetch;
}
