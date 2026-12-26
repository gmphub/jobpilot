// Read-only upstream check. Only field names and types appear in the report.
import relay from '../worker/relay.mjs';
const request = globalThis.fetch;
const seen = new Set();
function shape(value, depth = 0) {
  if (depth > 5 || value == null) return typeof value;
  if (Array.isArray(value)) return value.length ? [shape(value[0], depth + 1)] : [];
  if (typeof value !== 'object') return typeof value;
  return Object.fromEntries(Object.entries(value).slice(0, 60)
    .filter(([key]) => /^[a-zA-Z][a-zA-Z0-9_-]{0,48}$/.test(key))
    .map(([key, child]) => [key, shape(child, depth + 1)]));
}
globalThis.fetch = async (url, init) => {
  const response = await request(url, init);
  if (url !== 'https://jobs.mcp.skill.com/mcp' || !init?.body) return response;
  const tool = JSON.parse(init.body).params?.name;
  if (!tool || seen.has(tool)) return response;
  seen.add(tool);
  try {
    const raw = await response.clone().text();
    const data = raw.split(/\r?\n/).filter(line => line.startsWith('data:')).at(-1)?.slice(5);
    const result = JSON.parse(data || raw).result;
    let payload = result?.structuredContent;
    if (!payload && result?.content?.[0]?.text) {
      try { payload = JSON.parse(result.content[0].text); } catch { /* non-JSON */ }
    }
    console.log(tool, response.status, 'toolError', Boolean(result?.isError), JSON.stringify(shape(payload ?? result)).slice(0, 3500));
  } catch { console.warn('Unrecognized public response format'); }
  return response;
};
try {
  const response = await relay.fetch(new Request('https://relay.test/api/relay/aquent?term=instructional%20designer'));
  const { jobs } = await response.json();
  console.log('Relay status', response.status, 'complete jobs', jobs?.length ?? 0);
  if (!response.ok || !jobs?.length) console.warn('::warning::No complete public Aquent results for this sample');
} finally {
  globalThis.fetch = request;
}
