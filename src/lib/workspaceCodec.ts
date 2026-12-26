// Keep the existing document path and transaction. A distinct envelope version
// makes old clients reject compressed data before they can overwrite it.
const limit = 900 * 1024;
const expandedLimit = 32 * 1024 * 1024;
export async function encodeWorkspace(state: unknown) {
  const bytes = new TextEncoder().encode(JSON.stringify(state));
  if (bytes.length <= limit) return { version: 2, state };
  if (bytes.length > expandedLimit || typeof CompressionStream === 'undefined' || typeof DecompressionStream === 'undefined') {
    throw new Error('Cannot compress this workspace here. Changes remain local. Try an updated browser.');
  }
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'));
  const packed = new Uint8Array(await new Response(stream).arrayBuffer());
  let binary = '';
  for (let i = 0; i < packed.length; i += 8192) binary += String.fromCharCode(...packed.subarray(i, i + 8192));
  const gzip = btoa(binary);
  if (gzip.length > limit) throw new Error('Compressed workspace exceeds the sync limit. Changes remain local. Export a backup.');
  return { version: 3, gzip };
}

export async function decodeWorkspace(data: unknown): Promise<unknown> {
  if (!data || typeof data !== 'object' || !('version' in data) || data.version !== 3) return data;
  if (!('gzip' in data) || typeof data.gzip !== 'string' || data.gzip.length > limit) throw new Error('Invalid compressed workspace');
  const bytes = Uint8Array.from(atob(data.gzip), c => c.charCodeAt(0));
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')).getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let json = '', size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > expandedLimit) {
      await reader.cancel();
      throw new Error('Expanded workspace exceeds the supported size');
    }
    json += decoder.decode(value, { stream: true });
  }
  const state = JSON.parse(json + decoder.decode());
  if (!state || !Array.isArray(state.jobs) || !state.profile || !state.settings) throw new Error('Incomplete compressed workspace');
  return { version: 2, state };
}
