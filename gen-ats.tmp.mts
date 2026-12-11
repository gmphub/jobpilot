import { writeFileSync } from 'node:fs';
import { buildAtsAutofillBookmarklet } from './src/lib/atsAutofill';
const profile = {
  name: 'Gian Mario Pintus',
  email: 'gmpintus@gmail.com',
  phone: '+39 350 163 5770',
  location: 'Sennori (SS), Italy',
  linkedin: 'linkedin.com/in/gian-mario-pintus',
  portfolio: 'professorparticular.info/LXD/index.html',
} as never;
// 1x1 tiny valid PDF-ish dummy payload (not a real CV; structure test only)
const dummyPdf = 'JVBERi0xLjQKJcTl8uXrp/Og0MTGCjEgMCBvYmoKPDwvVHlwZS9DYXRhbG9nL1BhZ2VzIDIgMCBSPj4KZW5kb2JqCjIgMCBvYmoKPDwvVHlwZS9QYWdlcy9LaWRzWzMgMCBSXS9Db3VudCAxPj4KZW5kb2JqCjMgMCBvYmoKPDwvVHlwZS9QYWdlL01lZGlhQm94WzAgMCA2MTIgNzkyXS9QYXJlbnQgMiAwIFI+PgplbmRvYmoKdHJhaWxlcgo8PC9Sb290IDEgMCBSPj4=';
const bm = buildAtsAutofillBookmarklet('greenhouse-test', profile, { cv: { fileName: 'test-cv.pdf', base64: dummyPdf } });
const body = bm.slice('javascript:'.length);
writeFileSync(process.env.TMPDIR + '/ats-gh.js', body);
writeFileSync(process.env.TMPDIR + '/ats-gh.b64', Buffer.from(body).toString('base64'));
console.log('written', body.length);
