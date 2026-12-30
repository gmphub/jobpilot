import { jsPDF } from 'jspdf';
import { latoText, registerLato } from './lato';
import type { Profile } from '../types';

export interface CvPdfOptions {
  /** Bullet override per experience id; when set, replaces the master bullets (used for tailored CVs). */
  bulletsByExperience?: Map<string, string[]>;
  /** Summary override for tailored output. */
  summaryOverride?: string;
  /** Output filename, e.g. "Gian_Mario_Pintus_LXD_EN.pdf" */
  filename: string;
  /** Skills / tools override, normally ordered so the ones a posting names come first. */
  skillsOverride?: string[];
  toolsOverride?: string[];
  /**
   * 'ats' (default): one column, 10.5 pt text, plain standard headings, linear reading order. Applicant
   * tracking systems parse this reliably. 'designed': the two-column layout for human readers.
   */
  layout?: 'ats' | 'designed';
  /**
   * Deterministic PDF metadata. When set, /CreationDate is fixed (and /ModDate follows it) so the
   * same CV inputs produce the same bytes, let the owner approve a SHA-256, and let the runner
   * reject any regenerated file that differs.
   */
  createdAt?: string;
  /** Deterministic trailer /ID (32 hex chars) paired with createdAt for reproducible bytes. */
  fileId?: string;
}

function applyDeterministicMetadata(doc: jsPDF, options: CvPdfOptions): void {
  if (options.createdAt) {
    const date = new Date(options.createdAt);
    if (Number.isFinite(date.getTime())) doc.setCreationDate(date);
  }
  if (options.fileId && /^[0-9a-f]{32}$/i.test(options.fileId)) doc.setFileId(options.fileId.toLowerCase());
}

const PAGE_W = 595.28; // A4 width, pt
const PAGE_H = 841.89; // A4 height, pt
const MARGIN_X = 36;
const MARGIN_TOP = 30;
const MARGIN_BOTTOM = 26;
const GUTTER = 16;

const INK = '#1b1714';
const MUTED = '#6f675b';
const FAINT = '#c8c1b4';
const ACCENT = '#b4470f'; // deep terracotta — reads well in grayscale too

/**
 * Renders the CV directly with jsPDF. Everything is drawn at absolute
 * coordinates with baselines advanced by real font metrics, so nothing
 * overlaps; the whole layout is re-drawn at progressively smaller scales
 * until it fits one A4 page (or we reach the densest step).
 */
function renderCv(profile: Profile, options: CvPdfOptions, k: number): { doc: jsPDF; bottom: number } {
  const p = profile;
  const summary = options.summaryOverride ?? p.summary;
  const doc = new jsPDF({ unit: 'pt', format: 'a4', orientation: 'portrait', compress: true, putOnlyUsedFonts: true });
  registerLato(doc);
  applyDeterministicMetadata(doc, options);
  doc.setProperties({ title: options.filename.replace(/\.pdf$/i, ''), author: p.name });

  const s = (v: number) => v * k;
  const BODY = 8.4, SMALL = 7.4, ROLE = 9.2, NAME = 17.5, HEAD = 7.3;
  const lineBody = 10.8, lineSmall = 9.4;

  const colW = (PAGE_W - MARGIN_X * 2 - GUTTER) * 0.63;
  const sideW = (PAGE_W - MARGIN_X * 2 - GUTTER) - colW;
  const mainX = MARGIN_X;
  const sideX = MARGIN_X + colW + GUTTER;

  const text = (value: string, x: number, baseline: number, size: number, style: 'normal' | 'bold' = 'normal', color = INK, maxW?: number, lineH = lineBody * (size / BODY)) => {
    doc.setFont('Lato', style);
    doc.setFontSize(size);
    doc.setTextColor(color);
    const lines = maxW !== undefined ? doc.splitTextToSize(latoText(value), maxW) as string[] : [latoText(value)];
    let yy = baseline;
    for (const ln of lines) {
      doc.text(ln, x, yy);
      yy += lineH;
    }
    return yy;
  };

  const hr = (x: number, width: number, yy: number, color = FAINT, weight = 0.7) => {
    doc.setDrawColor(color);
    doc.setLineWidth(weight);
    doc.line(x, yy, x + width, yy);
  };

  const section = (title: string, x: number, y: number, width: number) => {
    doc.setFont('Lato', 'bold');
    doc.setFontSize(s(HEAD));
    doc.setTextColor(ACCENT);
    doc.text(title.toUpperCase(), x, y, { charSpace: s(1.15) });
    hr(x, width, y + s(3), FAINT, s(0.7));
    return y + s(11.5);
  };

  // ---------- header ----------
  let y = MARGIN_TOP + s(NAME);
  doc.setFont('Lato', 'bold');
  doc.setFontSize(s(NAME));
  doc.setTextColor(INK);
  doc.text(latoText(p.name.toUpperCase()), mainX, y, { charSpace: s(0.7) });
  y += s(10.5);
  doc.setFont('Lato', 'bold');
  doc.setFontSize(s(HEAD + 0.4));
  doc.setTextColor(MUTED);
  doc.text(latoText(p.headline.toUpperCase()), mainX, y, { charSpace: s(1.0) });
  const contact = [p.location, p.email, p.phone].filter((v) => v && v.trim()).join('   ·   ');
  y += s(10);
  text(contact, mainX, y, s(SMALL), 'normal', MUTED);
  const linkLine = [p.linkedin, ...(p.portfolio ? p.portfolio.split('·').map((t) => t.trim()) : [])].filter(Boolean).join('   ·   ');
  if (linkLine) {
    y += s(9.4);
    text(linkLine, mainX, y, s(SMALL), 'normal', MUTED);
  }
  y += s(6);
  hr(mainX, PAGE_W - MARGIN_X * 2, y, INK, s(1.3));
  y += s(12.5);
  const contentTop = y;

  // ---------- main column ----------
  let mainY = section('Professional profile', mainX, contentTop, colW);
  mainY = text(summary, mainX, mainY, s(BODY), 'normal', INK, colW, s(lineBody)) + s(7);

  mainY = section('Experience', mainX, mainY, colW);
  for (const exp of p.experiences) {
    const bullets = options.bulletsByExperience?.get(exp.id) ?? exp.bullets;
    mainY = text(exp.role.toUpperCase(), mainX, mainY, s(ROLE), 'bold', INK, colW, s(9.6));
    mainY = text(`${exp.period}${exp.location ? `  ·  ${exp.location}` : ''}  ·  ${exp.organisation}`, mainX, mainY + s(1.5), s(SMALL), 'normal', MUTED, colW, s(lineSmall));
    mainY += s(2.5);
    doc.setFont('Lato', 'normal');
    doc.setFontSize(s(BODY));
    doc.setTextColor(INK);
    for (const bullet of bullets) {
      const lines = doc.splitTextToSize(latoText(`– ${bullet}`), colW - s(7)) as string[];
      for (const ln of lines) {
        doc.text(ln, mainX + s(7), mainY);
        mainY += s(lineBody);
      }
    }
    mainY += s(6.5);
  }

  mainY = section('Education', mainX, mainY, colW);
  for (const edu of p.education) {
    mainY = text(edu.degree, mainX, mainY, s(BODY), 'bold', INK, colW, s(9.2));
    mainY = text(`${edu.institution}  ·  ${edu.period}`, mainX, mainY + s(0.5), s(SMALL), 'normal', MUTED, colW, s(lineSmall));
    mainY += s(4.5);
  }
  if (p.certifications.length) {
    mainY += s(2);
    mainY = section('Certifications', mainX, mainY, colW);
    for (const cert of p.certifications) {
      mainY = text(`-  ${cert}`, mainX, mainY, s(BODY), 'normal', INK, colW, s(lineBody)) + s(1.5);
    }
  }

  // ---------- sidebar ----------
  let sy = section('Online', sideX, contentTop, sideW);
  const onlines = [p.linkedin, ...(p.portfolio ? p.portfolio.split('·').map((t) => t.trim()) : [])].filter(Boolean);
  for (const item of onlines) {
    sy = text(item, sideX, sy, s(SMALL), 'normal', INK, sideW, s(lineSmall)) + s(1);
  }
  sy += s(4);

  sy = section('Skills', sideX, sy, sideW);
  for (const skill of p.skills) {
    sy = text(`– ${skill}`, sideX, sy, s(SMALL), 'normal', INK, sideW, s(lineSmall));
  }
  sy += s(4);

  sy = section('Tools', sideX, sy, sideW);
  for (const tool of p.tools) {
    sy = text(`– ${tool}`, sideX, sy, s(SMALL), 'normal', INK, sideW, s(lineSmall));
  }
  sy += s(4);

  sy = section('Languages', sideX, sy, sideW);
  for (const l of p.languages) {
    sy = text(`– ${l.name} — ${l.level}`, sideX, sy, s(SMALL), 'normal', INK, sideW, s(lineSmall));
  }

  // vertical divider (decorative)
  const dividerBottom = Math.max(mainY, sy) - s(4);
  doc.setDrawColor(FAINT);
  doc.setLineWidth(s(0.6));
  doc.line(sideX - GUTTER / 2, contentTop - s(4), sideX - GUTTER / 2, dividerBottom);

  return { doc, bottom: Math.max(mainY, sy) };
}

/**
 * ATS-safe layout. Everything is drawn top to bottom in reading order, in a single column, in plain
 * Lato at body size 10.5 pt, with ordinary headings (no letter-spacing, no sidebar, no icons,
 * no tables, no text boxes). Parsers that read by position or by content stream get the same order.
 */
function renderAtsCv(profile: Profile, options: CvPdfOptions, compact = false): jsPDF {
  const p = profile;
  const doc = new jsPDF({ unit: 'pt', format: 'a4', orientation: 'portrait', compress: true, putOnlyUsedFonts: true });
  registerLato(doc);
  applyDeterministicMetadata(doc, options);
  doc.setProperties({ title: options.filename.replace(/\.pdf$/i, ''), author: p.name, subject: p.headline });
  const X = compact ? 42 : 50;
  const W = PAGE_W - X * 2;
  const TOP = compact ? 44 : 54;
  const BOTTOM = PAGE_H - (compact ? 36 : 54);
  const BODY = 10.5;
  const LEAD = compact ? 13 : 14;
  let y = TOP;

  const ensure = (height: number) => {
    if (y + height > BOTTOM) {
      doc.addPage();
      y = TOP;
    }
  };
  const lines = (value: string, size: number, style: 'normal' | 'bold', indent = 0, color = INK) => {
    doc.setFont('Lato', style);
    doc.setFontSize(size);
    doc.setTextColor(color);
    return doc.splitTextToSize(latoText(value), W - indent) as string[];
  };
  const paragraph = (value: string, size = BODY, style: 'normal' | 'bold' = 'normal', gapAfter = 0, color = INK) => {
    if (!value.trim()) return;
    for (const line of lines(value, size, style, 0, color)) {
      ensure(LEAD);
      doc.text(line, X, y);
      y += size === BODY ? LEAD : size * 1.3;
    }
    y += gapAfter;
  };
  const bullet = (value: string) => {
    const wrapped = lines(value, BODY, 'normal', 14);
    ensure(Math.min(wrapped.length, 3) * LEAD);
    wrapped.forEach((line, index) => {
      ensure(LEAD);
      if (index === 0) doc.text('-', X + 2, y);
      doc.text(line, X + 14, y);
      y += LEAD;
    });
  };
  const heading = (title: string) => {
    ensure(title === 'EXPERIENCE' ? 78 : 60);
    y += compact ? 6 : 8;
    doc.setFont('Lato', 'bold');
    doc.setFontSize(11.5);
    doc.setTextColor(INK);
    doc.text(title, X, y);
    doc.setDrawColor(INK);
    doc.setLineWidth(0.8);
    doc.line(X, y + 4, X + W, y + 4);
    y += compact ? 17 : 19;
  };

  // Header: name, headline, one contact line, one links line.
  paragraph(p.name, 18, 'bold', 0);
  paragraph(p.headline, 11, 'normal', 2, MUTED);
  paragraph([p.location, p.email, p.phone].filter((value) => value && value.trim()).join(' | '), BODY, 'normal', 0);
  const links = [p.linkedin, ...(p.portfolio ? p.portfolio.split('·').map((item) => item.trim()) : [])].filter(Boolean).join(' | ');
  if (links) paragraph(links, BODY, 'normal', 0);

  heading('SUMMARY');
  paragraph(options.summaryOverride ?? p.summary, BODY, 'normal', 2);

  const skills = options.skillsOverride ?? p.skills;
  const tools = options.toolsOverride ?? p.tools;
  heading('SKILLS');
  if (skills.length) paragraph(`Skills: ${skills.join(', ')}`, BODY, 'normal', 3);
  if (tools.length) paragraph(`Tools: ${tools.join(', ')}`, BODY, 'normal', 3);
  if (p.languages.length) paragraph(`Languages: ${p.languages.map((language) => `${language.name} (${language.level})`).join(', ')}`, BODY, 'normal', 2);

  heading('EXPERIENCE');
  for (const exp of p.experiences) {
    ensure(LEAD * 3 + 5);
    paragraph(exp.role, 11, 'bold', 0);
    paragraph([exp.organisation, exp.location, exp.period].filter((value) => value && value.trim()).join(' | '), BODY, 'normal', 2, MUTED);
    for (const text of options.bulletsByExperience?.get(exp.id) ?? exp.bullets) bullet(text);
    y += 6;
  }

  heading('EDUCATION');
  for (const edu of p.education) {
    ensure(LEAD * 2 + 4);
    paragraph(edu.degree, BODY, 'bold', 0);
    paragraph([edu.institution, edu.period].filter((value) => value && value.trim()).join(' | '), BODY, 'normal', 4, MUTED);
  }
  if (p.certifications.length) {
    heading('CERTIFICATIONS');
    for (const certification of p.certifications) bullet(certification);
  }
  return doc;
}

export function buildCvPdf(profile: Profile, options: CvPdfOptions): jsPDF {
  if (options.layout !== 'designed') {
    // When just a few lines spill onto another page, tighten the margins and
    // whitespace first. Keep 10.5 pt text and let longer CVs flow naturally.
    const normal = renderAtsCv(profile, options);
    if (normal.getNumberOfPages() === 1) return normal;
    const compact = renderAtsCv(profile, options, true);
    return compact.getNumberOfPages() < normal.getNumberOfPages() ? compact : normal;
  }
  const steps = [0.94, 0.88, 0.82, 0.76, 0.7];
  let result = renderCv(profile, options, 1);
  for (const k of steps) {
    if (result.bottom <= PAGE_H - MARGIN_BOTTOM) break;
    result = renderCv(profile, options, k);
  }
  return result.doc;
}

export function saveCvPdf(profile: Profile, options: CvPdfOptions): void {
  const doc = buildCvPdf(profile, options);
  doc.save(options.filename.endsWith('.pdf') ? options.filename : `${options.filename}.pdf`);
}
