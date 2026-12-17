import type { Education, Experience, Profile } from '../types';
import { readPdfLayout, type LayoutItem, type PdfPageLayout } from './atsAudit';

/**
 * Reads a CV PDF into a structured profile, using where the text sits on the page, not just the
 * order pdf.js returns it. A sidebar CV (skills, tools and languages in a second column) otherwise
 * interleaves with the experience column, so this splits the columns first and then reads each
 * one on its own.
 *
 * Only what the PDF says is imported. Nothing is inferred, translated or filled in; fields the
 * PDF does not contain stay empty so the caller can keep what it already has (a redacted CV has
 * no name or email, for example).
 */

export interface ImportedCv {
  profile: Pick<
    Profile,
    'name' | 'headline' | 'email' | 'phone' | 'location' | 'linkedin' | 'portfolio' | 'summary' | 'skills' | 'tools' | 'languages' | 'experiences' | 'education' | 'certifications'
  >;
  interests: string[];
  /** Plain-language notes for the person reviewing the import. */
  warnings: string[];
}

interface Line {
  text: string;
  x: number;
  y: number;
  size: number;
  /** Vertical gap to the line above, 0 for the first line. */
  gap: number;
}

type SectionKey = 'values' | 'profile' | 'experience' | 'education' | 'skills' | 'tools' | 'languages' | 'certifications' | 'interests' | 'contact' | 'online';

const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/;
const PHONE = /(?:\+?\d[\d\s().-]{7,}\d)/;
const URLISH = /(?:https?:\/\/|www\.)\S+|\b[\w-]+(?:\.[\w-]+)*\.(?:com|net|org|io|dev|me|co|it|br|uk|app|design)\b(?:\/\S*)?/i;
const REDACTED = /^\[?\s*redacted\s*\]?$/i;
const BULLET = /^[•▪●◦·\-–]\s*/;
const MONTH = '(?:[A-Za-z]{3,9}\\.?\\s+)?';
const PERIOD_ANY = new RegExp(`(${MONTH}\\d{4})\\s*[–—-]\\s*(${MONTH}\\d{4}|present|current|now|today|ongoing)`, 'i');
const PLACE = /\/|,|\b(brazil|brasil|italy|italia|uk|united kingdom|england|usa|united states|portugal|spain|germany|france|remote|worldwide|london|salvador)\b/i;
const DEGREE = /\b(BA|B\.A\.|BSc|B\.Sc\.|MA|M\.A\.|MSc|M\.Sc\.|MBA|PhD|Bachelor|Master|Diploma|Degree|Licen[cz]iatura|Laurea|Certificate)\b/i;

const HEADINGS: [RegExp, SectionKey][] = [
  [/^values$/, 'values'],
  [/^(professional profile|profile|summary|professional summary|about( me)?)$/, 'profile'],
  [/^(professional experience|work experience|experience|employment( history)?|career history)$/, 'experience'],
  [/^(education|education and training|academic background)$/, 'education'],
  [/^(core skills|key skills|skills|technical skills|competencies|core competencies)$/, 'skills'],
  [/^(digital tools|tools|software|tools and technologies|technologies)$/, 'tools'],
  [/^languages?$/, 'languages'],
  [/^(certifications?|certificates?|licenses and certifications)$/, 'certifications'],
  [/^(areas of interest|interests|hobbies|hobbies and interests)$/, 'interests'],
  [/^(contact|contacts|contact details)$/, 'contact'],
  [/^(online|links|profiles|online presence|social)$/, 'online']
];

const SMALL_WORDS = new Set(['and', 'of', 'in', 'for', 'the', 'to', 'at', 'a', 'an', 'on', 'with', '&', 'e', 'de', 'da', 'do']);
const KEEP_UPPER = new Set(['UK', 'US', 'USA', 'UAE', 'EU', 'AI', 'UX', 'UI', 'HR', 'IT', 'XD', 'EF', 'SET', 'LMS', 'SEO']);

/** Title-cases text a CV printed in capitals; text that already has lowercase letters is left alone. */
export function titleCase(text: string): string {
  if (!text || /[a-z]/.test(text)) return text;
  return text
    .toLowerCase()
    .split(/(\s+|\/|\()/)
    .map((part, index) => {
      if (!part.trim() || part === '/' || part === '(') return part;
      if (KEEP_UPPER.has(part.toUpperCase())) return part.toUpperCase();
      if (index > 0 && SMALL_WORDS.has(part)) return part;
      return part.charAt(0).toUpperCase() + part.slice(1);
    })
    .join('');
}

const clean = (text: string) => text.replace(/\s+/g, ' ').trim();

/** Groups text items into lines, left to right, top to bottom. */
function toLines(items: LayoutItem[]): Line[] {
  const real = items.filter((item) => item.str.trim()).sort((a, b) => b.y - a.y || a.x - b.x);
  const rows: LayoutItem[][] = [];
  for (const item of real) {
    const row = rows[rows.length - 1];
    if (row && Math.abs(row[0].y - item.y) <= Math.max(2, item.size * 0.35)) row.push(item);
    else rows.push([item]);
  }
  const lines: Line[] = [];
  for (const row of rows) {
    row.sort((a, b) => a.x - b.x);
    const first = row[0];
    lines.push({
      text: clean(row.map((item) => item.str).join(' ')),
      x: first.x,
      y: first.y,
      size: Math.max(...row.map((item) => item.size)),
      gap: lines.length ? lines[lines.length - 1].y - first.y : 0
    });
  }
  return lines;
}

/**
 * Finds a second text column: a left edge shared by several lines, well to the side of the main
 * left edge, that no text from the other column runs into. Works for a sidebar on either side.
 */
function splitColumns(page: PdfPageLayout): { main: LayoutItem[]; side: LayoutItem[] } | undefined {
  // Dates lined up at a fixed x are not a column, so they are left out when looking for left edges.
  const items = page.items.filter((item) => item.str.trim().length >= 3 && !PERIOD_ANY.test(item.str.trim()) && !/^\d{4}\b/.test(item.str.trim()));
  const edges = new Map<number, number>();
  for (const item of items) {
    const key = Math.round(item.x / 3) * 3;
    edges.set(key, (edges.get(key) ?? 0) + 1);
  }
  const clusters = [...edges.entries()].filter(([, count]) => count >= 5).map(([x]) => x).sort((a, b) => a - b);
  if (!clusters.length) return undefined;
  const first = clusters[0];
  const second = clusters.find((x) => x >= first + page.width * 0.25 && x <= page.width * 0.85);
  if (second === undefined) return undefined;
  const side = page.items.filter((item) => item.x >= second - 3);
  const rest = page.items.filter((item) => item.x < second - 3);
  // A full-width header (a long headline) can run over the sidebar's x range, so only text beside the sidebar counts.
  const sideTop = Math.max(...side.filter((item) => item.str.trim()).map((item) => item.y));
  const crosses = rest.some((item) => item.y <= sideTop + 1 && item.x + item.width > second - 1 && item.str.trim().length >= 3);
  if (crosses) return undefined;
  const chars = (list: LayoutItem[]) => list.reduce((sum, item) => sum + item.str.trim().length, 0);
  // The wider column is the one with the experience in it.
  return chars(rest) >= chars(side) ? { main: rest, side } : { main: side, side: rest };
}

function headingKey(line: Line, bodySize: number): SectionKey | undefined {
  const text = line.text.replace(/^::\s*/, '').replace(/:$/, '').trim();
  if (!text || text.length > 40 || BULLET.test(line.text)) return undefined;
  // Capitals mark a heading outright. A Title Case line has to be set apart by size or space above it.
  const setApart = text === text.toUpperCase() || line.size >= bodySize + 0.5 || line.gap > line.size * 1.6;
  if (!setApart) return undefined;
  const lower = text.toLowerCase();
  return HEADINGS.find(([pattern]) => pattern.test(lower))?.[1];
}

function splitSections(lines: Line[]): { head: Line[]; sections: Map<SectionKey, Line[]> } {
  const sizes = lines.map((line) => line.size).sort((a, b) => a - b);
  const bodySize = sizes.length ? sizes[Math.floor(sizes.length / 2)] : 0;
  const sections = new Map<SectionKey, Line[]>();
  const head: Line[] = [];
  let current: Line[] | undefined;
  for (const line of lines) {
    const key = headingKey(line, bodySize);
    if (key) {
      current = sections.get(key) ?? [];
      sections.set(key, current);
      continue;
    }
    (current ?? head).push(line);
  }
  return { head, sections };
}

/** Joins wrapped lines into items: a new item starts when the vertical gap is bigger than line spacing. */
function toItems(lines: Line[], opts: { splitOn?: RegExp } = {}): string[] {
  const out: string[] = [];
  for (const line of lines) {
    const text = line.text.replace(BULLET, '').trim();
    if (!text) continue;
    const wraps = out.length > 0 && line.gap > 0 && line.gap <= line.size * 1.45 && !BULLET.test(line.text);
    if (wraps) out[out.length - 1] = `${out[out.length - 1]} ${text}`;
    else out.push(text);
  }
  return opts.splitOn ? out.flatMap((item) => item.split(opts.splitOn!)).map(clean).filter(Boolean) : out;
}

const unique = (list: string[]) => [...new Set(list.map(clean).filter(Boolean))];

const cap = (value: string) => value.charAt(0).toUpperCase() + value.slice(1);

/** One date range plus whatever else shares its line, split on | and the middle dot. */
interface Meta {
  period: string;
  parts: string[];
}

function readMeta(line: Line): Meta | undefined {
  if (BULLET.test(line.text) || line.text.length > 120) return undefined;
  const match = line.text.match(PERIOD_ANY);
  if (!match || match.index === undefined) return undefined;
  const rest = `${line.text.slice(0, match.index)}|${line.text.slice(match.index + match[0].length)}`;
  const parts = rest.split(/\s*[|·•]\s*/).map(clean).filter(Boolean);
  // A sentence that merely mentions two years is not a date line.
  if (parts.length > 3 || parts.join(' ').length > 80) return undefined;
  const end = /^(present|current|now|today|ongoing)$/i.test(match[2]) ? 'Present' : cap(clean(match[2]));
  return { period: `${cap(clean(match[1]))} – ${end}`, parts: parts.map(titleCase) };
}

function splitRoleAndOrganisation(heading: string): { role: string; organisation: string } {
  const parts = heading.split(/\s+[—–|]\s+|\s+-\s+|\s+@\s+|,\s+at\s+/i).map(clean);
  if (parts.length < 2) return { role: titleCase(heading), organisation: '' };
  const [left, right] = [parts[0], parts.slice(1).join(' — ')];
  // "Freelance — Instructional Design" puts the arrangement first; the role is what follows.
  if (/^(freelance|self[- ]employed|independent|consultant|contractor)$/i.test(left)) return { role: titleCase(right), organisation: titleCase(left) };
  return { role: titleCase(left), organisation: titleCase(right) };
}

function parseExperience(lines: Line[], makeId: (kind: string, index: number) => string): Experience[] {
  if (!lines.length) return [];
  const metaAt: { index: number; meta: Meta }[] = [];
  lines.forEach((line, index) => {
    const meta = readMeta(line);
    if (meta) metaAt.push({ index, meta });
  });
  // Title lines sit directly above their date line, usually in a larger size, and may wrap onto two lines.
  const isTitleish = (line: Line | undefined, size: number) => !!line && !BULLET.test(line.text) && !readMeta(line) && line.size >= size + 0.8;
  const starts = metaAt.map(({ index: p }, n) => {
    const floor = n > 0 ? metaAt[n - 1].index + 1 : 0;
    let start = p;
    while (start - 1 >= floor && isTitleish(lines[start - 1], lines[p].size) && lines[start].gap <= lines[start].size * 1.6) start -= 1;
    // Same-size titles: accept one short line directly above that is not a sentence or a bullet's tail.
    const above = lines[p - 1];
    if (start === p && p - 1 >= floor && above && !BULLET.test(above.text) && !readMeta(above) && above.text.length <= 90 && !/[.;,]$/.test(above.text) && above.gap <= above.size * 2.2 && lines[p].gap <= lines[p].size * 1.7) start = p - 1;
    return start;
  });
  const entries: Experience[] = [];
  metaAt.forEach(({ index: p, meta }, n) => {
    const end = n + 1 < metaAt.length ? starts[n + 1] : lines.length;
    const heading = clean(lines.slice(starts[n], p).map((line) => line.text).join(' '));
    let { role, organisation } = heading ? splitRoleAndOrganisation(heading) : { role: '', organisation: '' };
    const extra = [...meta.parts];
    if (!role && extra.length) role = extra.shift()!;
    let location = '';
    if (!organisation && extra.length > 1) organisation = extra.shift()!;
    if (extra.length) {
      const place = extra.find((part) => PLACE.test(part)) ?? extra[extra.length - 1];
      if (!organisation && !PLACE.test(place)) organisation = place;
      else location = place;
    }
    const bullets: string[] = [];
    for (const line of lines.slice(p + 1, end)) {
      if (BULLET.test(line.text)) bullets.push(line.text.replace(BULLET, '').trim());
      else if (bullets.length && line.gap <= line.size * 1.7) bullets[bullets.length - 1] = `${bullets[bullets.length - 1]} ${line.text}`;
      else bullets.push(line.text);
    }
    if (role || organisation) entries.push({ id: makeId('exp', entries.length), role, organisation, period: meta.period, location, bullets: bullets.map(clean).filter(Boolean) });
  });
  return entries;
}

function parseEducation(lines: Line[], makeId: (kind: string, index: number) => string): Education[] {
  const entries: Education[] = [];
  let current: { period: string; rest: string[] } | undefined;
  const flush = () => {
    if (!current) return;
    let degree = '';
    let institution = '';
    for (const text of current.rest) {
      const both = text.split(/\s+[—–|]\s+/).map(clean);
      if (both.length === 2 && DEGREE.test(both[0]) !== DEGREE.test(both[1])) {
        degree ||= DEGREE.test(both[0]) ? both[0] : both[1];
        institution ||= DEGREE.test(both[0]) ? both[1] : both[0];
      } else if (DEGREE.test(text)) degree ||= text;
      else institution ||= text.replace(/\s+[—–]\s+/g, ', ');
    }
    if (degree || institution) entries.push({ id: makeId('edu', entries.length), degree, institution, period: current.period });
    current = undefined;
  };
  for (const line of lines) {
    const meta = readMeta(line);
    if (meta) {
      // A degree printed above its date line belongs to the same entry.
      if (current && !current.period) {
        current.period = meta.period;
        current.rest.push(...meta.parts);
      } else {
        flush();
        current = { period: meta.period, rest: [...meta.parts] };
      }
    } else if (/^\d{4}$/.test(line.text)) {
      flush();
      current = { period: line.text, rest: [] };
    } else if (current) current.rest.push(line.text);
    else current = { period: '', rest: [line.text] };
  }
  flush();
  return entries;
}

function parseLanguages(items: string[]): { name: string; level: string }[] {
  return items
    .map((item) => {
      const [name, ...rest] = item.split(/\s+[—–-]\s+|:\s*|\s*\(/);
      return { name: clean(name), level: clean(rest.join(' ').replace(/\)$/, '')) };
    })
    .filter((entry) => entry.name);
}

function parseContact(texts: string[]): Pick<Profile, 'email' | 'phone' | 'location' | 'linkedin' | 'portfolio'> {
  const result = { email: '', phone: '', location: '', linkedin: '', portfolio: '' };
  for (const raw of texts) {
    const colon = raw.indexOf(':');
    const label = colon > 0 && colon < 28 && !/^https?:/i.test(raw) ? raw.slice(0, colon).trim().toLowerCase() : '';
    const value = clean(label ? raw.slice(colon + 1) : raw);
    if (!value || REDACTED.test(value)) continue;
    const email = value.match(EMAIL)?.[0];
    const link = value.match(URLISH)?.[0];
    if (email) result.email ||= email;
    else if (/linkedin\.com/i.test(value) || label === 'linkedin') result.linkedin ||= link ?? value;
    else if (link && /portfolio|website|site|behance|github|dribbble|resources|blog|work/.test(label || 'site')) result.portfolio ||= link;
    else if (!label && PHONE.test(value) && !/[a-z]{3,}/i.test(value)) result.phone ||= value.match(PHONE)![0].trim();
    else if (!label && !link) result.location ||= value;
  }
  return result;
}

const empty = (): ImportedCv => ({
  profile: { name: '', headline: '', email: '', phone: '', location: '', linkedin: '', portfolio: '', summary: '', skills: [], tools: [], languages: [], experiences: [], education: [], certifications: [] },
  interests: [],
  warnings: []
});

/** Parses page layouts already read from a PDF. Pure and deterministic, so it is easy to test. */
export function importCvFromLayout(pages: PdfPageLayout[], makeId: (kind: string, index: number) => string = (kind, index) => `${kind}-${index + 1}`): ImportedCv {
  const out = empty();
  const mainLines: Line[] = [];
  const sideLines: Line[] = [];
  let twoColumn = false;
  for (const page of pages) {
    const columns = splitColumns(page);
    if (columns) twoColumn = true;
    mainLines.push(...toLines(columns ? columns.main : page.items));
    if (columns) sideLines.push(...toLines(columns.side));
  }
  if (!mainLines.length) {
    out.warnings.push('No selectable text was found in this PDF, so nothing could be read. A scanned CV has to be exported as a text PDF first.');
    return out;
  }

  const main = splitSections(mainLines);
  const side = splitSections(sideLines);
  const section = (key: SectionKey) => [...(main.sections.get(key) ?? []), ...(side.sections.get(key) ?? [])];

  // Name and headline are the first two lines above the first heading, unless a line is really contact details.
  const isContactLine = (text: string) => EMAIL.test(text) || PHONE.test(text) || /linkedin\.com|https?:\/\//i.test(text) || /\s\|\s/.test(text);
  const [first, second] = main.head;
  const rawName = first && !isContactLine(first.text) ? first.text : '';
  if (/redacted/i.test(rawName)) out.warnings.push('The name in this CV is redacted; your profile name is kept.');
  else out.profile.name = titleCase(rawName);
  const headline = rawName && second && !isContactLine(second.text) ? second.text : '';
  out.profile.headline = titleCase(headline);

  out.profile.summary = toItems(main.sections.get('profile') ?? []).join(' ');
  out.profile.experiences = parseExperience(main.sections.get('experience') ?? [], makeId);
  out.profile.education = parseEducation(section('education'), makeId);

  const fromMain = (key: SectionKey) => (main.sections.get(key) ?? []).length > 0;
  // One-column CVs often run "Tools: Figma, XD" and "Languages: Italian (Native)" as labelled lines inside Skills.
  const LABELS: [RegExp, 'skills' | 'tools' | 'languages' | 'certifications' | 'interests'][] = [
    [/^(?:core |key |technical )?skills?\s*:\s*/i, 'skills'],
    [/^(?:digital )?tools?(?: and technologies)?\s*:\s*|^software\s*:\s*/i, 'tools'],
    [/^languages?\s*:\s*/i, 'languages'],
    [/^certifications?\s*:\s*/i, 'certifications'],
    [/^(?:areas of )?interests?\s*:\s*/i, 'interests']
  ];
  const routed = { skills: [] as string[], tools: [] as string[], languages: [] as string[], certifications: [] as string[], interests: [] as string[] };
  const push = (key: keyof typeof routed, text: string, commas: boolean) => routed[key].push(...text.split(commas ? /\s*[;|,]\s*/ : /\s*[;|]\s*/));
  for (const key of ['skills', 'tools', 'languages', 'certifications', 'interests'] as const) {
    for (const item of toItems(section(key))) {
      const label = LABELS.find(([pattern]) => pattern.test(item));
      if (label) push(label[1], item.replace(label[0], ''), true);
      else push(key, item, key === 'languages' || fromMain(key));
    }
  }
  out.profile.skills = unique(routed.skills).slice(0, 40);
  out.profile.tools = unique(routed.tools).slice(0, 40);
  out.profile.certifications = unique(routed.certifications);
  out.interests = unique(routed.interests);
  out.profile.languages = parseLanguages(unique(routed.languages));

  const header = main.head.slice(rawName ? (headline ? 2 : 1) : 0).map((line) => line.text);
  const contactTexts = [...toItems(section('contact')), ...toItems(section('online')), ...header].flatMap((text) => (/^[^:]{0,28}:\s/.test(text) ? [text] : text.split(/\s+[|·•]\s+/)));
  Object.assign(out.profile, parseContact(contactTexts));

  if (!out.profile.experiences.length) out.warnings.push('No work experience could be read. Check that the CV has a plain "Experience" heading with a date line under each role.');
  if (!twoColumn && !out.profile.skills.length) out.warnings.push('No skills section was found. Parsers look for a plain "Skills" heading.');
  return out;
}

/** Reads a PDF's bytes. In the browser pdf.js loads itself; tests pass the Node build in. */
export async function importCvFromPdf(data: ArrayBuffer | Uint8Array, pdfjs?: Parameters<typeof readPdfLayout>[1]): Promise<ImportedCv> {
  return importCvFromLayout(await readPdfLayout(data, pdfjs));
}

/**
 * Applies an import to an existing profile. Imported values replace the old ones only when the
 * PDF actually contained something, so a redacted or partial CV never blanks out your details.
 * Targeting settings (target titles, exclusions, timezone, remote only) are never touched.
 */
export function mergeImportedIntoProfile(base: Profile, imported: ImportedCv, now = new Date().toISOString()): Profile {
  const p = imported.profile;
  return {
    ...base,
    name: p.name || base.name,
    headline: p.headline || base.headline,
    email: p.email || base.email,
    phone: p.phone || base.phone,
    location: p.location || base.location,
    linkedin: p.linkedin || base.linkedin,
    portfolio: p.portfolio || base.portfolio,
    summary: p.summary || base.summary,
    skills: p.skills.length ? p.skills : base.skills,
    tools: p.tools.length ? p.tools : base.tools,
    languages: p.languages.length ? p.languages : base.languages,
    experiences: p.experiences.length ? p.experiences : base.experiences,
    education: p.education.length ? p.education : base.education,
    certifications: p.certifications.length ? p.certifications : base.certifications,
    updatedAt: now
  };
}

export type SuggestedCategory = 'lxd' | 'instructional-design' | 'teacher';

/**
 * Which of the owner's CV types a PDF looks like: the file name first, then the first phrase of
 * its headline ("Instructional Design · Learning Experience Design" is an Instructional Design CV).
 * Returns nothing when neither says, so the owner's choice is never second-guessed.
 */
export function suggestCategory(imported: Pick<ImportedCv, 'profile'>, fileName = ''): SuggestedCategory | undefined {
  const pick = (text: string): SuggestedCategory | undefined => {
    const t = text.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').toLowerCase();
    if (/instructional|curriculum|learning content/.test(t)) return 'instructional-design';
    if (/teacher|tutor|trainer|professor|language teach/.test(t)) return 'teacher';
    if (/learning experience|\blxd\b|learning architect/.test(t)) return 'lxd';
    return undefined;
  };
  return pick(fileName.replace(/\.[a-z0-9]+$/i, '')) ?? pick(imported.profile.headline.split(/[·|•]/)[0] ?? '');
}
