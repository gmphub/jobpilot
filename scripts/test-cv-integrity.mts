import assert from 'node:assert/strict';
import { matchOriginalPdf, CV_WORKER_URL, isCvObjectUrl, cloudVerificationStatus, equalBytes } from '../src/lib/cvIntegrity';

const original = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x00, 0xff, 0x01]);
const exactCopy = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x00, 0xff, 0x01]);
const truncated = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x00, 0xff]);
const corrupted = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x00, 0xfe, 0x01]);

assert.equal(equalBytes(original, exactCopy), true, 'byte-identical PDF read-back is accepted');
assert.equal(equalBytes(original, truncated), false, 'truncated PDF is rejected');
assert.equal(equalBytes(original, corrupted), false, 'one changed byte is rejected');
assert.equal(equalBytes(new Uint8Array(), new Uint8Array()), true, 'empty arrays compare equal; upload layer rejects empty PDFs');
assert.equal(cloudVerificationStatus(true, false), 'cloud-verified', 'local original permits comparison');
assert.equal(cloudVerificationStatus(false, true), 'cloud-verified', 'trusted upload digest permits verification');
assert.equal(cloudVerificationStatus(false, false), 'cloud-available', 'legacy cloud object without original or trusted hash is never falsely marked verified');
console.log('CV byte-integrity checks passed: exact match, truncation and corruption detection.');

assert.ok(isCvObjectUrl(CV_WORKER_URL + '/cv/cvs/owner/fixture.pdf'));
for (const other of ['https://unrelated.invalid/cv/example', 'invalid', CV_WORKER_URL + '/cv/upload', CV_WORKER_URL + '/other']) {
  assert.equal(isCvObjectUrl(other),false);
}

const sample = new TextEncoder().encode('%PDF-1.4 example');
await matchOriginalPdf(sample, new Blob([sample]));
for (const other of [new Blob([sample.slice(2)]), new Blob(['%PDF-1.4 changed']), new Blob([])]) {
  await assert.rejects(matchOriginalPdf(sample,other), /exact original PDF/);
}
await assert.rejects(matchOriginalPdf(original, new Blob([original])), /exact original PDF/);
