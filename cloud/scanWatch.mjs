import { watchScan } from '../scripts/scan-watch.mjs';

// A separate fine-grained Actions credential. Never fall back to another
// GitHub token or propagate it to a redirect, browser, queue, status or log.
const configured = token => /^github_pat_[A-Za-z0-9_]{40,}$/.test(token ?? '');
export function scanStatus(token, state) {
  return configured(token) ? state ?? { result: 'waiting' } : { result: 'disabled' };
}

export async function cloudScanWatch(store, token, send = fetch, now = Date.now) {
  if (!configured(token)) return;
  const previous = await store.get('scanClock');
  const request = async (path, body) => {
    const response = await send('https://api.github.com' + path, {
      method: body ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(8000),
      headers: {
        'User-Agent': 'JobPilot-ScanWatch',
        Accept: path.includes('/contents/') ? 'application/vnd.github.raw+json' : 'application/vnd.github+json',
        Authorization: 'Bearer ' + token,
        ...(body && { 'Content-Type': 'application/json' })
      },
      ...(body && { body: JSON.stringify(body) })
    });
    if (!response.ok) throw Error();
    if (!body) return response.json();
  };
  return watchScan({ request, previous, now, save: state => store.put('scanClock', state) });
}
