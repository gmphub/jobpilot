import { jsPDF } from 'jspdf';
import type { Profile } from '../types';

export interface CvPdfOptions {
  /** Bullet override per experience id; when set, replaces the master bullets (used for tailored CVs). */
  bulletsByExperience?: Map<string, string[]>;
  /** Summary override for tailored output. */
  summaryOverride?: string;
  /** Output filename, e.g. "Gian_Mario_Pintus_LXD_EN.pdf" */
  filename: string;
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

/** Strip characters outside WinAnsi so core Helvetica never renders garbage. */
function pdfSafe(s: string): string {
  return s.normalize('NFKD').replace(/[^\x20-\x7E\xA0-\xFFÀ-ÿ]/g, (ch) => {
    const map: Record<string, string> = { '–': '-', '—': '-', '‘': "'", '’': "'", '“': '"', '”': '"', '…': '...', '•': '-' };
    return map[ch] ?? '';
  });
}

/**
 * Renders the CV directly with jsPDF. Everything is drawn at absolute
 * coordinates with baselines advanced by real font metrics, so nothing
 * overlaps; the whole layout is re-drawn at progressively smaller scales
 * until it fits one A4 page (or we reach the densest step).
 */
function renderCv(profile: Profile, options: CvPdfOptions, k: number): { doc: jsPDF; bottom: number } {
  const p = profile;
  const summary = options.summaryOverride ?? p.summary;
  const doc = new jsPDF({ unit: 'pt', format: 'a4', orientation: 'portrait', compress: true });
  doc.setProperties({ title: options.filename.replace(/\.pdf$/i, ''), author: p.name });

  const s = (v: number) => v * k;
  const BODY = 8.4, SMALL = 7.4, ROLE = 9.2, NAME = 17.5, HEAD = 7.3;
  const lineBody = 10.8, lineSmall = 9.4;

  const colW = (PAGE_W - MARGIN_X * 2 - GUTTER) * 0.63;
  const sideW = (PAGE_W - MARGIN_X * 2 - GUTTER) - colW;
  const mainX = MARGIN_X;
  const sideX = MARGIN_X + colW + GUTTER;

  const text = (value: string, x: number, baseline: number, size: number, style: 'normal' | 'bold' = 'normal', color = INK, maxW?: number, lineH = lineBody * (size / BODY)) => {
    doc.setFont('helvetica', style);
    doc.setFontSize(size);
    doc.setTextColor(color);
    const lines = maxW !== undefined ? doc.splitTextToSize(pdfSafe(value), maxW) as string[] : [pdfSafe(value)];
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
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(s(HEAD));
    doc.setTextColor(ACCENT);
    doc.text(title.toUpperCase(), x, y, { charSpace: s(1.15) });
    hr(x, width, y + s(3), FAINT, s(0.7));
    return y + s(11.5);
  };

  // ---------- header ----------
  let y = MARGIN_TOP + s(NAME);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(s(NAME));
  doc.setTextColor(INK);
  doc.text(pdfSafe(p.name.toUpperCase()), mainX, y, { charSpace: s(0.7) });
  y += s(10.5);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(s(HEAD + 0.4));
  doc.setTextColor(MUTED);
  doc.text(pdfSafe(p.headline.toUpperCase()), mainX, y, { charSpace: s(1.0) });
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
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(s(BODY));
    doc.setTextColor(INK);
    for (const bullet of bullets) {
      const lines = doc.splitTextToSize(pdfSafe(`– ${bullet}`), colW - s(7)) as string[];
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

export function buildCvPdf(profile: Profile, options: CvPdfOptions): jsPDF {
  const steps = [1, 0.94, 0.88, 0.82, 0.76, 0.7];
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
