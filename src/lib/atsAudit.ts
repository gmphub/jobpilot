/// <reference types="vite/client" />
import { COMPETENCY_TAXONOMY } from './constants';
import { normalize } from './text';

/**
 * What an applicant tracking system can actually read from a CV PDF.
 *
 * Most ATS parsers extract text by position, not by how a human reads the page. A sidebar, a table
 * or tiny letter-spaced headings turn into interleaved or broken text, and a CV that "looks great"
 * is silently ranked on garbage. This module inspects the real file, so it also covers PDFs that
 * were uploaded rather than generated here.
 */

export interface LayoutItem {
  str: string;
  x: number;
  y: number;
  size: number;
  width: number;
}
export interface PdfPageLayout {
  width: number;
  height: number;
  items: LayoutItem[];
}

export type AuditStatus = 'pass' | 'warn' | 'fail';
export interface AuditCheck {
  key: 'text-layer' | 'columns' | 'font-size' | 'headings' | 'letter-spacing' | 'contact' | 'length';
  label: string;
  status: AuditStatus;
  detail: string;
}
export interface KeywordCoverage {
  matched: string[];
  missing: string[];
  ratio: number;
}
export interface AtsAudit {
  score: number;
  verdict: 'ready' | 'review' | 'risky';
  checks: AuditCheck[];
  coverage: KeywordCoverage | null;
  textLength: number;
}

const HEADING = /^(summary|profile|professional (?:summary|profile)|experience|work experience|professional experience|employment(?: history)?|education|skills|certifications?|languages?)$/i;
const EMAIL = /[^\s@]+@[^\s@]+\.[^\s@]+/;
const PHONE = /(?:\+|00)?\d[\d\s().-]{7,}\d/;

function bands(items: LayoutItem[]): LayoutItem[][] {
  const sorted = [...items].filter((item) => item.str.trim()).sort((a, b) => b.y - a.y || a.x - b.x);
  const out: LayoutItem[][] = [];
  for (const item of sorted) {
    const last = out[out.length - 1];
    if (last && Math.abs(last[0].y - item.y) <= 2.5) last.push(item);
    else out.push([item]);
  }
  return out;
}

export function analyzeLayout(pages: PdfPageLayout[]): { checks: AuditCheck[]; text: string } {
  const checks: AuditCheck[] = [];
  const all = pages.flatMap((page) => page.items).filter((item) => item.str.trim());
  const text = pages.map((page) => bands(page.items).map((band) => band.sort((a, b) => a.x - b.x).map((item) => item.str).join(' ')).join('\n')).join('\n');
  const chars = all.reduce((sum, item) => sum + item.str.trim().length, 0);

  checks.push(
    chars >= 300
      ? { key: 'text-layer', label: 'Selectable text', status: 'pass', detail: 'The PDF has a real text layer.' }
      : { key: 'text-layer', label: 'Selectable text', status: 'fail', detail: 'Almost no selectable text was found. A scanned or image-based CV is invisible to an ATS. Export a text PDF instead.' }
  );

  // Columns: a large cluster of text that STARTS in the middle band of the page, vertically overlapping the main
  // column. (Baselines of two columns rarely line up, so this compares positions, not rows.) Flush-right dates start
  // further right and are excluded.
  let worstShare = 0;
  let columnsFound = false;
  for (const page of pages) {
    const long = page.items.filter((item) => item.str.trim().length >= 8);
    const left = long.filter((item) => item.x < page.width * 0.3);
    const right = long.filter((item) => item.x >= page.width * 0.5 && item.x <= page.width * 0.72);
    if (right.length < 8 || left.length < 8) continue;
    const share = right.length / (left.length + right.length);
    const top = (items: LayoutItem[]) => Math.max(...items.map((item) => item.y));
    const bottom = (items: LayoutItem[]) => Math.min(...items.map((item) => item.y));
    const overlap = Math.min(top(left), top(right)) - Math.max(bottom(left), bottom(right));
    if (share >= 0.2 && overlap >= 0.5 * (top(right) - bottom(right))) {
      columnsFound = true;
      worstShare = Math.max(worstShare, share);
    }
  }
  checks.push(
    columnsFound
      ? { key: 'columns', label: 'Single column', status: 'fail', detail: `About ${Math.round(worstShare * 100)}% of the text sits in a second column or sidebar. Position-based parsers interleave the columns, so your skills and experience get mixed into each other. Use one column.` }
      : { key: 'columns', label: 'Single column', status: 'pass', detail: 'Text flows in a single column, top to bottom.' }
  );

  // Body size: character-weighted median.
  const weighted = all.flatMap((item) => Array(Math.min(item.str.trim().length, 200)).fill(item.size) as number[]).sort((a, b) => a - b);
  const median = weighted.length ? weighted[Math.floor(weighted.length / 2)] : 0;
  checks.push(
    median >= 9.5
      ? { key: 'font-size', label: 'Readable text size', status: 'pass', detail: `Body text is about ${median.toFixed(1)} pt.` }
      : median >= 8
        ? { key: 'font-size', label: 'Readable text size', status: 'warn', detail: `Body text is about ${median.toFixed(1)} pt. Aim for 10 pt or more; small text is also hard for people to read.` }
        : { key: 'font-size', label: 'Readable text size', status: 'fail', detail: `Body text is only about ${median.toFixed(1)} pt, which parsers and recruiters both struggle with. Let the CV run to a second page instead of shrinking it.` }
  );

  const spaced = all.filter((item) => /^(?:\S ){4,}\S$/.test(item.str.trim()));
  checks.push(
    spaced.length
      ? { key: 'letter-spacing', label: 'Plain headings', status: 'warn', detail: `Letter-spaced text such as "${spaced[0].str.trim()}" can be read as separate letters, so the section is not recognised. Use normal spacing.` }
      : { key: 'letter-spacing', label: 'Plain headings', status: 'pass', detail: 'Headings are plain text.' }
  );

  const found = new Set<string>();
  for (const band of pages.flatMap((page) => bands(page.items))) {
    const line = band.map((item) => item.str).join(' ').replace(/\s+/g, ' ').trim();
    if (HEADING.test(line)) found.add(line.toLowerCase().replace(/^(professional|work) /, '').replace(/ history$/, '').replace(/certifications?/, 'certifications'));
  }
  const need: [string, RegExp][] = [['experience', /experience|employment/], ['education', /education/], ['skills', /skills/]];
  const missing = need.filter(([, pattern]) => ![...found].some((name) => pattern.test(name))).map(([name]) => name);
  checks.push(
    missing.length
      ? { key: 'headings', label: 'Standard sections', status: 'warn', detail: `No plain "${missing.join('", "')}" heading was found. Parsers look for these exact words; creative titles lose the section.` }
      : { key: 'headings', label: 'Standard sections', status: 'pass', detail: 'Experience, Education and Skills are labelled with standard headings.' }
  );

  const head = pages[0] ? bands(pages[0].items).slice(0, 8).map((band) => band.map((item) => item.str).join(' ')).join(' ') : '';
  const hasEmail = EMAIL.test(head) || EMAIL.test(text);
  const hasPhone = PHONE.test(head);
  checks.push(
    hasEmail && hasPhone
      ? { key: 'contact', label: 'Contact details', status: 'pass', detail: 'Email and phone are in the header, as plain text.' }
      : { key: 'contact', label: 'Contact details', status: hasEmail ? 'warn' : 'fail', detail: hasEmail ? 'No phone number found near the top.' : 'No email address was found as text. Put contact details in the page body, not in an image or header graphic.' }
  );

  checks.push(
    pages.length <= 2
      ? { key: 'length', label: 'Length', status: 'pass', detail: `${pages.length} page${pages.length === 1 ? '' : 's'}.` }
      : { key: 'length', label: 'Length', status: 'warn', detail: `${pages.length} pages. Two is the usual ceiling.` }
  );
  return { checks, text };
}

/** Which of the posting's competencies the CV text actually evidences, by the same taxonomy the scorer uses. */
export function keywordCoverage(cvText: string, postingText: string): KeywordCoverage {
  const cv = normalize(cvText);
  const posting = normalize(postingText);
  const wanted = COMPETENCY_TAXONOMY.filter((item) => item.terms.some((term) => posting.includes(normalize(term))));
  const matched = wanted.filter((item) => item.terms.some((term) => cv.includes(normalize(term)))).map((item) => item.label);
  const missing = wanted.filter((item) => !matched.includes(item.label)).map((item) => item.label);
  return { matched, missing, ratio: wanted.length ? matched.length / wanted.length : 1 };
}

export function auditPages(pages: PdfPageLayout[], postingText?: string): AtsAudit {
  const { checks, text } = analyzeLayout(pages);
  const score = Math.max(0, 100 - checks.filter((c) => c.status === 'fail').length * 25 - checks.filter((c) => c.status === 'warn').length * 8);
  const coverage = postingText ? keywordCoverage(text, postingText) : null;
  return { score, verdict: score >= 85 ? 'ready' : score >= 65 ? 'review' : 'risky', checks, coverage, textLength: text.length };
}

interface PdfjsLike {
  getDocument(options: { data: ArrayBuffer | Uint8Array }): { promise: Promise<{ numPages: number; getPage(index: number): Promise<{ getViewport(options: { scale: number }): { width: number; height: number }; getTextContent(): Promise<{ items: unknown[] }> }> }> };
}

/** Browser default loads pdf.js lazily like src/lib/pdf.ts. Tests pass the Node build in. */
async function defaultPdfjs(): Promise<PdfjsLike> {
  const pdfjs = await import('pdfjs-dist');
  const worker = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  return pdfjs as unknown as PdfjsLike;
}

export async function readPdfLayout(data: ArrayBuffer | Uint8Array, pdfjs?: PdfjsLike): Promise<PdfPageLayout[]> {
  const lib = pdfjs ?? (await defaultPdfjs());
  const copy = data instanceof Uint8Array ? new Uint8Array(data) : new Uint8Array(data.slice(0));
  const doc = await lib.getDocument({ data: copy }).promise;
  const pages: PdfPageLayout[] = [];
  for (let index = 1; index <= doc.numPages; index += 1) {
    const page = await doc.getPage(index);
    const viewport = page.getViewport({ scale: 1 });
    const content = await page.getTextContent();
    const items: LayoutItem[] = [];
    for (const raw of content.items as { str?: string; transform?: number[]; width?: number }[]) {
      if (typeof raw.str !== 'string' || !raw.transform) continue;
      const [a, b, , , e, f] = raw.transform;
      items.push({ str: raw.str, x: e, y: f, size: Math.hypot(a, b), width: raw.width ?? 0 });
    }
    pages.push({ width: viewport.width, height: viewport.height, items });
  }
  return pages;
}

export async function auditPdfBytes(data: ArrayBuffer | Uint8Array, postingText?: string, pdfjs?: PdfjsLike): Promise<AtsAudit> {
  return auditPages(await readPdfLayout(data, pdfjs), postingText);
}
