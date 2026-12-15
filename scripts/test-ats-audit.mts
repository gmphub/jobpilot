import assert from 'node:assert/strict';
// @ts-expect-error — legacy Node build ships without types here
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { auditPdfBytes, auditPages, keywordCoverage, type PdfPageLayout } from '../src/lib/atsAudit.ts';
import { buildCvPdf } from '../src/lib/cvPdf.ts';
import { tailorCV } from '../src/lib/tailoring.ts';
import { useStore } from '../src/store/useStore.ts';
import { cvBytesSource, downloadCv } from '../src/lib/cvStorage.ts';
import type { CVAsset } from '../src/types/index.ts';

const profile = { ...useStore.getState().profile, name: 'Test Owner', email: 'test.owner@example.org', phone: '+39 333 000 0000' };
const job: any = {
  title: 'Learning Architect',
  company: 'CodePath',
  description: 'Own the learner experience for AI courses: learner journeys, adult learning, Figma prototypes, LMS administration and storyboards. SCORM knowledge is a plus.',
  tags: []
};
const tailored = tailorCV(job, profile);
const bullets = new Map<string, string[]>();
for (const bullet of tailored.bullets) bullets.set(bullet.experienceId, [...(bullets.get(bullet.experienceId) ?? []), bullet.text]);
const options = { filename: 'cv.pdf', summaryOverride: tailored.summary, bulletsByExperience: bullets, skillsOverride: tailored.skills, toolsOverride: tailored.tools };
const bytesOf = (layout: 'ats' | 'designed') => new Uint8Array(buildCvPdf(profile, { ...options, layout }).output('arraybuffer'));
const status = (audit: Awaited<ReturnType<typeof auditPdfBytes>>, key: string) => audit.checks.find((check) => check.key === key)!.status;

// --- the generated ATS layout is clean ------------------------------------------------------
const ats = await auditPdfBytes(bytesOf('ats'), `${job.title} ${job.description}`, pdfjs);
for (const key of ['text-layer', 'columns', 'font-size', 'letter-spacing', 'headings', 'contact']) assert.equal(status(ats, key), 'pass', `ATS layout must pass ${key}: ${JSON.stringify(ats.checks.find((c) => c.key === key))}`);
assert.equal(ats.verdict, 'ready');
assert.ok(ats.score >= 85);

// --- the designed two-column layout is flagged for the problems it really has ----------------
const designed = await auditPdfBytes(bytesOf('designed'), undefined, pdfjs);
assert.equal(status(designed, 'columns'), 'fail', 'sidebar layout must be flagged');
assert.notEqual(status(designed, 'font-size'), 'pass', 'shrunk text must be flagged');
assert.notEqual(designed.verdict, 'ready');
assert.ok(designed.score < ats.score, 'designed layout scores lower than the ATS layout');
assert.match(designed.checks.find((check) => check.key === 'columns')!.detail, /interleave/);

// --- pure layout analysis: scanned, sidebar, plain -------------------------------------------
const page = (items: [string, number, number, number?][]): PdfPageLayout => ({ width: 595, height: 842, items: items.map(([str, x, y, size = 10.5]) => ({ str, x, y, size, width: str.length * 5 })) });
const scanned = auditPages([page([])]);
assert.equal(status(scanned, 'text-layer'), 'fail');
assert.equal(scanned.verdict, 'risky');
const sidebar = auditPages([page(Array.from({ length: 12 }, (_, i) => [[`Experience line number ${i}`, 50, 780 - i * 14], [`Skill item number ${i} here`, 380, 780 - i * 14]] as [string, number, number][]).flat())]);
assert.equal(status(sidebar, 'columns'), 'fail');
// right-aligned dates on a one-column CV must not look like a sidebar
const dates = auditPages([page(Array.from({ length: 12 }, (_, i) => [[`Role number ${i} at some company`, 50, 780 - i * 14], ['2019 - 2022', 500, 780 - i * 14]] as [string, number, number][]).flat())]);
assert.equal(status(dates, 'columns'), 'pass', 'flush-right dates are not columns');
// letter-spaced headings
const spaced = auditPages([page([['P R O F E S S I O N A L P R O F I L E'.slice(0, 20), 50, 700], ...Array.from({ length: 30 }, (_, i) => [`Body text line ${i} with some words in it`, 50, 680 - i * 12] as [string, number, number])])]);
assert.equal(status(spaced, 'letter-spacing'), 'warn');
// tiny text
const tiny = auditPages([page(Array.from({ length: 30 }, (_, i) => [`Body text line ${i} with some words in it ok`, 50, 780 - i * 8, 6.5] as [string, number, number, number]))]);
assert.equal(status(tiny, 'font-size'), 'fail');

// --- keyword coverage ------------------------------------------------------------------------
const cvText = 'Learning Experience Design, learner journeys, Figma prototypes, ADDIE, adult learning';
const coverage = keywordCoverage(cvText, 'Instructional designer: ADDIE, SCORM, Articulate Storyline, adult learning, LMS');
assert.ok(coverage.matched.includes('ADDIE'));
assert.ok(coverage.missing.includes('SCORM'));
assert.ok(coverage.ratio > 0 && coverage.ratio < 1);
assert.equal(keywordCoverage('anything', 'no recognisable skills here').ratio, 1);
assert.ok(ats.coverage && ats.coverage.matched.length > 0, 'coverage is computed against the real PDF text');

// --- the auditor runs with no posting at all -------------------------------------------------
const noPosting = await auditPdfBytes(bytesOf('ats'), undefined, pdfjs);
assert.equal(noPosting.coverage, null, 'no posting means coverage is not computed — never a 0%');
for (const key of ['text-layer', 'columns', 'font-size', 'letter-spacing', 'headings', 'contact']) assert.equal(status(noPosting, key), 'pass', `without a posting the mechanical checks still run: ${key}`);
assert.equal(noPosting.verdict, 'ready');
assert.equal(noPosting.score, ats.score, 'a missing posting never looks like a worse CV');

// --- which copy of the bytes a CV can reach ---------------------------------------------------
const cvOf = (extra: Partial<CVAsset>): CVAsset => ({
  id: 'cv:1', label: 'CV', category: 'lxd', profile, active: true, defaultForCategories: ['lxd'], createdAt: '', updatedAt: '', ...extra
});
assert.equal(cvBytesSource(cvOf({ localDataUrl: 'data:application/pdf;base64,AA' })), 'local');
assert.equal(cvBytesSource(cvOf({ localDataUrl: 'data:application/pdf;base64,AA', storageUrl: 'https://cv/1' })), 'local', 'an in-browser copy is tried before the cloud one');
assert.equal(cvBytesSource(cvOf({ storageUrl: 'https://cv/1' })), 'cloud');
assert.equal(cvBytesSource(cvOf({ source: 'folder', fileName: 'Gian_Mario_Pintus_LXD_EN.pdf' })), 'folder', 'a folder CV has neither a data URL nor a cloud copy');
assert.equal(cvBytesSource(cvOf({ source: 'folder' })), 'none', 'a folder CV with no file name has nothing to read');
assert.equal(cvBytesSource(cvOf({})), 'none');
assert.equal(cvBytesSource(cvOf({ source: 'upload' })), 'none', 'an upload with no bytes left is not a folder CV');

// A folder CV without a connected folder fails by name, so the panel can say what to reconnect
// instead of the old "no stored PDF on this device".
const folderCv = cvOf({ id: 'cvfolder:x.pdf', source: 'folder', fileName: 'x.pdf' });
const folderRead = await downloadCv(folderCv);
assert.equal(folderRead.ok, false);
assert.equal(folderRead.source, 'folder');
assert.equal(folderRead.reason, 'folder-unavailable');

// A CV with no bytes anywhere says exactly that.
const emptyRead = await downloadCv(cvOf({}));
assert.equal(emptyRead.ok, false);
assert.equal(emptyRead.source, 'none');
assert.equal(emptyRead.reason, 'no-bytes');

console.log('ATS audit checks passed');
