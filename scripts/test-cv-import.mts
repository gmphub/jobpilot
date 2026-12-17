import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
// @ts-expect-error — legacy Node build ships without types here
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { importCvFromLayout, importCvFromPdf, mergeImportedIntoProfile, suggestCategory, titleCase } from '../src/lib/cvImport.ts';
import { buildCvPdf } from '../src/lib/cvPdf.ts';
import type { PdfPageLayout } from '../src/lib/atsAudit.ts';
import { useStore } from '../src/store/useStore.ts';

const fixture = (name: string) => new Uint8Array(readFileSync(new URL(`./fixtures/cv/${name}.redacted.pdf`, import.meta.url)));
const flat = (text: string) => text.replace(/[’‘]/g, "'").replace(/[–—]/g, '-').replace(/\s+/g, ' ').trim();

// --- Capitals become readable text; text that already has case is left alone.
assert.equal(titleCase('LAURO DE FREITAS, BRAZIL'), 'Lauro de Freitas, Brazil');
assert.equal(titleCase('UK / ITALY / BRAZIL'), 'UK / Italy / Brazil');
assert.equal(titleCase('AI FOR LEARNING'), 'AI for Learning');
assert.equal(titleCase('Instructional Designer'), 'Instructional Designer');

// --- Real two-column CV (sidebar on the right, long headline above it): Instructional Design.
const id = await importCvFromPdf(fixture('instructional-design'), pdfjs);
assert.equal(id.profile.name, '', 'a redacted name is not imported');
assert.ok(id.warnings.some((w) => /name .* redacted/i.test(w)));
assert.equal(id.profile.headline, 'Instructional Design · Learning Experience Design · Educational Technology');
assert.match(id.profile.summary, /^Graduate in Graphic Information Design/);
assert.ok(!/:: |redacted/i.test(id.profile.summary), 'no sidebar or heading text in the summary');
assert.deepEqual(
  id.profile.experiences.map((e) => [e.role, e.organisation, e.period, e.location, e.bullets.length]),
  [
    ['Instructional Design, Learning Content & Digital Learning', 'Freelance', '2000 – Present', 'UK / Italy / Brazil', 5],
    ['Italian and English Teacher', '', '2006 – Present', 'Brazil / Italy', 3],
    ['Operations Manager', 'Grupo Nortesul', '2012 – 2014', 'Lauro de Freitas, Brazil', 3]
  ]
);
assert.deepEqual(id.profile.education.map((e) => [e.degree, e.institution, e.period]), [['BA (Hons) Graphic Information Design', 'University of Westminster, London', '1997 – 2000']]);
assert.equal(id.profile.skills.length, 10);
assert.ok(id.profile.skills.includes('Educational Content Development'), 'a skill wrapped over two lines is one skill');
assert.ok(id.profile.skills.includes('AI-Assisted Learning Workflows'));
assert.deepEqual(id.profile.tools, ['Figma', 'Adobe XD', 'Storyline 360']);
assert.deepEqual(id.profile.languages, [{ name: 'Italian', level: 'Native' }, { name: 'Portuguese', level: 'Native' }, { name: 'English', level: 'Native' }, { name: 'Spanish', level: 'Fluent' }]);
assert.deepEqual(id.profile.certifications, ['EF SET Certificate']);
assert.equal(id.interests.length, 8);
assert.equal(id.profile.location, 'Italy');
assert.equal(id.profile.email, '', 'a redacted email is not imported');

// --- Real two-column CV: Language Teacher.
const teacher = await importCvFromPdf(fixture('language-teacher'), pdfjs);
assert.equal(teacher.profile.headline, 'Italian & English Teacher · Language Trainer');
assert.deepEqual(
  teacher.profile.experiences.map((e) => [e.role, e.organisation, e.period, e.bullets.length]),
  [
    ['Italian and English Teacher', '', '2006 – Present', 5],
    ['Graphic, Web and Information Design', 'Freelance', '2000 – Present', 4],
    ['Operations Manager', 'Grupo Nortesul', '2012 – 2014', 4]
  ]
);
assert.ok(teacher.profile.skills.includes('Pronunciation and Practical Communication'));
assert.ok(teacher.profile.skills.includes('Information Organisation and Simplification'));
assert.deepEqual(teacher.profile.tools, ['Figma', 'Adobe XD', 'Adobe Photoshop']);
assert.equal(teacher.interests.length, 7);

// --- The columns never bleed into each other.
for (const cv of [id, teacher]) {
  const bullets = cv.profile.experiences.flatMap((e) => e.bullets).join(' ');
  assert.ok(!/\[redacted\]|\bNative\b|\bFluent\b|AREAS OF INTEREST|CORE SKILLS|EF SET/.test(bullets), 'sidebar text does not leak into experience bullets');
  assert.ok(cv.profile.skills.every((s) => !/Figma|Native|Fluent|\d{4}/.test(s)), 'experience text and tools do not leak into skills');
}

// --- Round trip on the app's own one-column ATS layout, with contact details on one line.
const base = { ...useStore.getState().profile, name: 'Sample Person', email: 'sample@example.org', phone: '+39 333 000 0000', location: 'Italy', linkedin: 'https://www.linkedin.com/in/sample', portfolio: 'https://example.org' };
const source = mergeImportedIntoProfile(base, id, '2026-01-01T00:00:00.000Z');
const bytes = new Uint8Array(buildCvPdf(source, { filename: 'x.pdf', layout: 'ats' }).output('arraybuffer'));
const back = await importCvFromPdf(bytes, pdfjs);
assert.equal(back.profile.name, 'Sample Person');
assert.equal(back.profile.headline, source.headline);
assert.equal(back.profile.email, 'sample@example.org');
assert.equal(back.profile.phone, '+39 333 000 0000');
assert.equal(back.profile.location, 'Italy');
assert.equal(back.profile.linkedin, 'https://www.linkedin.com/in/sample');
assert.equal(back.profile.portfolio, 'https://example.org');
assert.equal(flat(back.profile.summary), flat(source.summary));
assert.deepEqual(
  back.profile.experiences.map((e) => [e.role, e.organisation, flat(e.period), e.location, e.bullets.length]),
  source.experiences.map((e) => [e.role, e.organisation, flat(e.period), e.location, e.bullets.length])
);
assert.deepEqual(back.profile.experiences.map((e) => e.bullets.map(flat)), source.experiences.map((e) => e.bullets.map(flat)));
assert.deepEqual(back.profile.skills, source.skills);
assert.deepEqual(back.profile.tools, source.tools);
assert.deepEqual(back.profile.languages, source.languages);
assert.deepEqual(back.profile.certifications, source.certifications);
assert.deepEqual(back.profile.education.map((e) => [e.degree, e.institution, flat(e.period)]), source.education.map((e) => [e.degree, e.institution, flat(e.period)]));
assert.deepEqual(back.warnings, []);

// --- Synthetic one-column CVs that use other common conventions.
type Row = { text: string; size?: number; gap?: number };
function page(rows: Row[]): PdfPageLayout[] {
  let y = 800;
  const items = rows.map((row) => {
    y -= row.gap ?? 14;
    return { str: row.text, x: 50, y, size: row.size ?? 10.5, width: row.text.length * 5 };
  });
  return [{ width: 595, height: 842, items }];
}
const h = (text: string): Row => ({ text, size: 12, gap: 26 });
const mixed = importCvFromLayout(
  page([
    { text: 'Jane Example', size: 20 },
    { text: 'Learning Experience Designer', size: 11 },
    { text: 'jane@example.org  |  +44 20 7946 0000  |  London, UK  |  linkedin.com/in/jane-example' },
    h('Professional Experience'),
    { text: 'Instructional Designer | Acme Learning | Jan 2019 – Mar 2021', size: 11, gap: 22 },
    { text: '• Built a blended onboarding course that cut time to competence from six weeks to four.' },
    { text: '• Wrote assessments aligned to job tasks.' },
    { text: 'Learning Designer | Northwind | Berlin, Germany | 2015 - 2018', size: 11, gap: 22 },
    { text: '• Mapped learner journeys for a customer education programme.' },
    h('Education'),
    { text: 'MA Education, University of Example | 2013 - 2015', gap: 22 },
    h('Skills'),
    { text: 'Instructional design, Assessment design; Learning analytics', gap: 22 }
  ]),
  (kind, index) => `${kind}-${index}`
);
assert.equal(mixed.profile.name, 'Jane Example');
assert.equal(mixed.profile.headline, 'Learning Experience Designer');
assert.equal(mixed.profile.email, 'jane@example.org');
assert.equal(mixed.profile.phone, '+44 20 7946 0000');
assert.equal(mixed.profile.location, 'London, UK');
assert.equal(mixed.profile.linkedin, 'linkedin.com/in/jane-example');
assert.deepEqual(
  mixed.profile.experiences.map((e) => [e.id, e.role, e.organisation, e.period, e.location, e.bullets.length]),
  [
    ['exp-0', 'Instructional Designer', 'Acme Learning', 'Jan 2019 – Mar 2021', '', 2],
    ['exp-1', 'Learning Designer', 'Northwind', '2015 – 2018', 'Berlin, Germany', 1]
  ]
);
assert.equal(mixed.profile.education[0].degree, 'MA Education, University of Example');
assert.equal(mixed.profile.education[0].period, '2013 – 2015');
assert.deepEqual(mixed.profile.skills, ['Instructional design', 'Assessment design', 'Learning analytics']);

// --- A sentence that merely mentions two years is not read as a job.
const noise = importCvFromLayout(
  page([
    { text: 'Sam Test', size: 20 },
    h('Experience'),
    { text: 'Lead Teacher, Example School', size: 11, gap: 22 },
    { text: '2018 - 2020', size: 10.5 },
    { text: '• Ran a programme that grew enrolment between 2018 - 2020 by a third.' }
  ])
);
assert.equal(noise.profile.experiences.length, 1);
assert.equal(noise.profile.experiences[0].bullets.length, 1);

// --- The category suggestion follows the file name, then the first phrase of the headline.
assert.equal(suggestCategory(id, 'CV_Redacted_Instructional_Design.pdf'), 'instructional-design');
assert.equal(suggestCategory(id), 'instructional-design', 'the headline starts with Instructional Design');
assert.equal(suggestCategory(teacher), 'teacher');
assert.equal(suggestCategory(teacher, 'Gian_Mario_Pintus_LearningExperience_EN.pdf'), 'lxd', 'the file name wins over the headline');
assert.equal(suggestCategory(mixed), 'lxd');
assert.equal(suggestCategory(noise), undefined, 'no headline and no hint means no suggestion');

// --- Merging keeps what the PDF did not contain and never touches targeting.
const owner = { ...base, targetTitles: ['Learning Experience Designer'], excludeKeywords: ['sales'], timezone: 'Europe/Rome', remoteOnly: true };
const merged = mergeImportedIntoProfile(owner, id, '2026-02-02T00:00:00.000Z');
assert.equal(merged.name, 'Sample Person', 'redacted name keeps the owner name');
assert.equal(merged.email, 'sample@example.org');
assert.equal(merged.phone, owner.phone);
assert.deepEqual(merged.experiences, id.profile.experiences);
assert.deepEqual(merged.skills, id.profile.skills);
assert.deepEqual([merged.targetTitles, merged.excludeKeywords, merged.timezone, merged.remoteOnly], [owner.targetTitles, owner.excludeKeywords, owner.timezone, owner.remoteOnly]);
assert.equal(merged.updatedAt, '2026-02-02T00:00:00.000Z');
const kept = mergeImportedIntoProfile(owner, importCvFromLayout([]));
assert.deepEqual(kept.experiences, owner.experiences, 'an unreadable PDF leaves the profile as it was');
assert.deepEqual(kept.skills, owner.skills);

// --- Failure modes are reported, not thrown.
const blank = importCvFromLayout([{ width: 595, height: 842, items: [] }]);
assert.ok(blank.warnings.some((w) => /No selectable text/i.test(w)));
assert.deepEqual(blank.profile.experiences, []);
const noExperience = importCvFromLayout(page([{ text: 'Pat Nobody', size: 20 }, h('Skills'), { text: 'Writing, Editing', gap: 22 }]));
assert.ok(noExperience.warnings.some((w) => /No work experience/i.test(w)));
assert.deepEqual(noExperience.profile.skills, ['Writing', 'Editing']);

console.log('cv import: all checks passed');
