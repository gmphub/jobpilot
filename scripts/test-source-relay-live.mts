import assert from 'node:assert/strict';
import {DEFAULT_SOURCE_RELAY_URL} from '../src/lib/sources.ts';

const controller = new AbortController();
const timeout = setTimeout(() => controller.abort(), 12000);
try {
  const response = await fetch(`${DEFAULT_SOURCE_RELAY_URL}/api/health`, {
    signal: controller.signal,
    headers: {accept:'application/json'}
  });
  assert.equal(response.status, 200, 'deployed JobPilot source relay responds successfully');
  const payload = await response.json();
  assert.equal(payload.ok, true, 'relay health endpoint reports ok');
  assert.equal(payload.service, 'gmp-jobpilot-relay', 'the configured endpoint is the JobPilot relay, not an unrelated service');
  console.log('Live source relay health passed:', payload.service);
} finally {
  clearTimeout(timeout);
}
