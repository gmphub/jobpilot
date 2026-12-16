import assert from 'node:assert/strict';
// @ts-expect-error — legacy Node build ships without types here
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { attachTailoredEnabled, buildTailoredCv, canTailorPdf, tailoredFileName } from '../src/lib/tailoredCv.ts';
import { masterCvAsset } from '../src/lib/applicationAssistant.ts';
import { auditPdfBytes } from '../src/lib/atsAudit.ts';
import { useStore } from '../src/store/useStore.ts';
import type { CVAsset, Job } from '../src/types/index.ts';

const profile = { ...useStore.getState().profile, name: 'Gian Mario Pintus', email: 'owner@example.org', phone: '+39 333 000 0000' };
const cv = (id: string, category: CVAsset['category'], extra: Partial<CVAsset> = {}): CVAsset => ({
  id, label: id, category, fileName: `Gian_Mario_Pintus_${category}_EN.pdf`, active: true, defaultForCategories: [category], profile, createdAt: '', updatedAt: '', ...extra
});
const cvs = [cv('master', 'lxd', { isMaster: true }), cv('id', 'instructional-design'), cv('teacher', 'teacher')];
const job = { id: 'j', title: 'Learning Architect', company: 'Code Path (Nonprofit)', description: 'Own the learner experience, learner journeys, adult learning, Figma, LMS and storyboards.', tags: [], tailoredBullets: undefined } as unknown as Job;

// Only the master, or a CV the owner confirmed, may be generated from its structured profile
assert.equal(canTailorPdf(cvs[0], cvs), true);
assert.equal(canTailorPdf(cvs[1], cvs), false, 'ID CV holds a copy of the master profile until confirmed');
assert.equal(canTailorPdf(cvs[2], cvs), false);
assert.equal(canTailorPdf({ ...cvs[2], profileConfirmed: true }, cvs), true);
assert.equal(canTailorPdf({ ...cvs[0], active: false }, cvs), false);
assert.equal(canTailorPdf(undefined, cvs), false);

// A library with no master and no Learning Experience CV: the first active CV is NOT a master. It still
// holds a copy of the master profile, so tailoring from it would send LXD content under its own label.
const noMaster = [cv('only-teacher', 'teacher'), cv('only-id', 'instructional-design')];
assert.equal(canTailorPdf(noMaster[0], noMaster), false, 'the first active CV is not a master by position');
assert.equal(canTailorPdf(noMaster[1], noMaster), false);
assert.equal(canTailorPdf({ ...noMaster[0], profileConfirmed: true }, noMaster), true, 'a confirmed profile still allows tailoring');
// Each master signal counts on its own
const flagged = cv('flagged', 'teacher', { isMaster: true });
assert.equal(canTailorPdf(flagged, [flagged]), true, 'the owner flag marks the master');
const plainLxd = cv('plain-lxd', 'lxd', { defaultForCategories: [] });
assert.equal(canTailorPdf(plainLxd, [plainLxd]), true, 'the Learning Experience category marks the master');
const lxdDefault = cv('lxd-default', 'teacher', { defaultForCategories: ['teacher', 'lxd'] });
assert.equal(canTailorPdf(lxdDefault, [lxdDefault]), true, 'a default for LXD marks the master');
// The placeholder alias no longer silently resolves to the first active CV
assert.equal(masterCvAsset(noMaster), undefined, 'no master CV means no master — configuration must report it');

// Filename: ASCII, carries the company, and can never equal the stored original
const name = tailoredFileName(cvs[0], job);
assert.match(name, /^Gian_Mario_Pintus_LearningExperience_Code_Path_Nonprofit\.pdf$/);
assert.notEqual(name, cvs[0].fileName);
assert.match(tailoredFileName({ ...cvs[0], profile: { ...profile, name: 'José Ñandú' } }, { company: 'Société Générale' }), /^Jose_Nandu_LearningExperience_Soci/);
assert.match(tailoredFileName(cvs[0], { company: '' }), /^Gian_Mario_Pintus_LearningExperience\.pdf$/);

// A missing or unknown category (older sync, import) must never print "undefined"
assert.match(tailoredFileName({ ...cvs[0], category: undefined as unknown as CVAsset['category'] }, { company: 'GitLab' }), /^Gian_Mario_Pintus_General_GitLab\.pdf$/);
assert.doesNotMatch(tailoredFileName({ ...cvs[0], category: 'legacy' as never }, job), /undefined/);

// Setting defaults to on, can be switched off
assert.equal(attachTailoredEnabled({}), true);
assert.equal(attachTailoredEnabled({ attachTailoredCv: false }), false);

// The built file is a valid, ATS-clean PDF containing the tailored text
const built = buildTailoredCv(job, cvs[0]);
assert.equal(built.fileName, name);
assert.equal(Buffer.from(built.bytes.subarray(0, 5)).toString(), '%PDF-');
assert.ok(built.bytes.length > 2000 && built.bytes.length < 400_000);
const audit = await auditPdfBytes(built.bytes, `${job.title} ${job.description}`, pdfjs);
assert.equal(audit.verdict, 'ready', JSON.stringify(audit.checks.filter((c) => c.status !== 'pass')));

// The owner's saved edits always win over generated text
const edited = buildTailoredCv({ ...job, tailoredSummary: 'My own hand-written summary for this job.' } as Job, cvs[0]);
assert.equal(edited.summary, 'My own hand-written summary for this job.');
const pages = await (await import('../src/lib/atsAudit.ts')).readPdfLayout(edited.bytes, pdfjs);
assert.match(pages.flatMap((page) => page.items).map((item) => item.str).join(' '), /My own hand-written summary/);

console.log('tailored CV checks passed');
