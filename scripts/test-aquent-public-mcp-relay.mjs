import assert from 'node:assert/strict';
import relay from '../worker/relay.mjs';

const originalFetch = globalThis.fetch;
const requests = [];
const posting = {
  jobPostingId: 48123,
  title: 'Senior Instructional Designer',
  companyName: 'Aquent client',
  location: 'Italy',
  countryCode: 'IT',
  offSitePreference: 'remote',
  description: 'Design remote learning programmes and instructional materials.',
  applyUrl: 'https://jobs.aquent.com/job/48123',
  placementType: 'Permanent',
  postedAt: '2026-12-20T10:00:00Z'
};

globalThis.fetch = async (url, init = {}) => {
  requests.push({ url: String(url), init, body: init.body ? JSON.parse(init.body) : null });
  if (String(url) !== 'https://jobs.mcp.skill.com/mcp') {
    throw new Error('Unexpected upstream URL: ' + url);
  }
  if (init.body?.includes('"method":"initialize"')) {
    return new Response(JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      result: { protocolVersion: '2025-03-26', capabilities: {}, serverInfo: { name: 'aquent-jobs', version: '1.0.0' } }
    }), { status: 200, headers: { 'Content-Type': 'application/json', 'mcp-session-id': 'test-session' } });
  }
  if (init.body?.includes('"method":"notifications/initialized"')) {
    return new Response(null, { status: 202 });
  }
  if (init.body?.includes('"method":"tools/call"')) {
    return new Response(JSON.stringify({
      jsonrpc: '2.0',
      id: 2,
      result: { structuredContent: { jobs: [posting] } }
    }), { status: 200, headers: { 'Content-Type': 'application/json', 'mcp-session-id': 'test-session' } });
  }
  throw new Error('Unexpected MCP request');
};

try {
  const response = await relay.fetch(new Request('https://relay.test/api/relay/aquent?terms=instructional%20designer'));
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(payload.source, 'Aquent');
  assert.equal(payload.jobs.length, 1);
  assert.equal(payload.jobs[0].title, posting.title);
  assert.equal(payload.jobs[0].company, posting.companyName);
  assert.equal(payload.jobs[0].url, posting.applyUrl);
  assert.equal(payload.jobs[0].remoteScope, 'region');
  assert.equal(payload.jobs[0].employmentType, 'Permanent');
  assert.equal(requests.length, 3);
  assert.equal(requests[0].body.method, 'initialize');
  assert.equal(requests[1].body.method, 'notifications/initialized');
  assert.equal(requests[2].body.method, 'tools/call');
  assert.equal(requests[2].body.params.name, 'jobs_search_postings');
  assert.equal(requests[2].body.params.arguments.offSitePreference, 'remote');
  assert.equal(requests[2].init.headers['mcp-session-id'], 'test-session');
  console.log('Aquent public MCP relay passed.');
} finally {
  globalThis.fetch = originalFetch;
}
