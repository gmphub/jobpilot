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
const MARGIN_X = 34;
const MARGIN_TOP = 30;
const MARGIN_BOTTOM = 26;
const GUTTER = 16;

const INK = '#1b1714';
const MUTED = '#6f675b';
const FAINT = '#b9b1a3';
const ACCENT = '#b4470f'; // deep terracotta — reads well in grayscale too

function wrap(doc: jsPDF, text: string, maxWidth: number): string[] {
  return doc.splitTextToSize(text, maxWidth) as string[];
}

/** Strip characters outside WinAnsi so core Helvetica never renders garbage. */
function pdfSafe(s: string): string {
  return s.normalize('NFKD').replace(/[^\x20-\x7E\xA0-\xFFÀ-ÿ]/g, (ch) => {
    const map: Record<string, string> = { '–': '-', '—': '-', '‘': "'", '’': "'", '“': '"', '”': '"', '…': '...', '•': '-', ' ': ' ' };
    return map[ch] ?? '';
  });
}

export function buildCvPdf(profile: Profile, options: CvPdfOptions): jsPDF {
  const p = profile;
  const summary = options.summaryOverride ?? p.summary;
  const scaleSteps = [1, 0.92, 0.85, 0.78, 0.72, 0.66];
  let lastDoc: jsPDF | undefined;

  for (const scale of scaleSteps) {
    const doc = new jsPDF({ unit: 'pt', format: 'a4', orientation: 'portrait', compress: true });
    lastDoc = doc;
    doc.setProperties({ title: options.filename.replace(/\.pdf$/i, ''), author: p.name });

    const s = (v: number) => v * scale;
    const body = s(7.6);
    const small = s(6.6);
    const roleSize = s(8.6);
    const head = s(6.6);

    const colW = (PAGE_W - MARGIN_X * 2 - GUTTER) * 0.63;
    const sideW = (PAGE_W - MARGIN_X * 2 - GUTTER) - colW;
    const mainX = MARGIN_X;
    const sideX = MARGIN_X + colW + GUTTER;
    let y = MARGIN_TOP;

    const drawText = (value: string, x: number, yy: number, size: number, style: 'normal' | 'bold' = 'normal', color = INK, maxW?: number) => {
      doc.setFont('helvetica', style);
      doc.setFontSize(size);
      doc.setTextColor(color);
      if (maxW !== undefined) {
        const lines = wrap(doc, pdfSafe(value), maxW);
        for (const ln of lines) {
          doc.text(ln, x, yy);
          yy += size * 1.32;
        }
        return yy;
      }
      doc.text(pdfSafe(value), x, yy);
      return yy + size * 1.32;
    };

    const hr = (x: number, width: number, yy: number, color = FAINT, weight = 0.6) => {
      doc.setDrawColor(color);
      doc.setLineWidth(weight);
      doc.line(x, yy, x + width, yy);
    };

    const section = (title: string, x: number, yy: number, width: number) => {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(head);
      doc.setTextColor(ACCENT);
      doc.text(title.toUpperCase(), x, yy, { charSpace: s(1.15) });
      hr(x, width, yy + s(2.2), FAINT, s(0.7));
      return yy + s(4.4);
    };

    // ---------- header ----------
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(s(17));
    doc.setTextColor(INK);
    doc.text(pdfSafe(p.name.toUpperCase()), mainX, y, { charSpace: s(0.9) });
    y += s(6.4);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(small);
    doc.setTextColor(MUTED);
    doc.text(pdfSafe(p.headline.toUpperCase()), mainX, y, { charSpace: s(0.9) });
    y += s(3.2);
    const contact = [p.location, p.email, p.phone].filter(Boolean).join('   ·   ');
    doc.setFontSize(s(6.9));
    doc.text(pdfSafe(contact), mainX, y);
    if (p.linkedin || p.portfolio) {
      const line2 = [p.linkedin, ...(p.portfolio ? p.portfolio.split('·').map((t) => t.trim()) : [])].filter(Boolean).join('   ·   ');
      y += s(7.4);
      doc.text(pdfSafe(line2), mainX, y);
    }
    y += s(6.5);
    hr(mainX, PAGE_W - MARGIN_X * 2, y, INK, s(1.4));
    y += s(8);

    // sidebar starts level with the main column content
    let sy = y;

    const sideSection = (title: string, startY: number): number => {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(head);
      doc.setTextColor(ACCENT);
      doc.text(title.toUpperCase(), sideX, startY, { charSpace: s(1.1) });
      hr(sideX, sideW, startY + s(2), FAINT, s(0.6));
      return startY + s(4.6);
    };

    let mainY = y;

    // main: profile
    mainY = section('Professional profile', mainX, mainY, colW);
    mainY = drawText(summary, mainX, mainY, body, 'normal', INK, colW) + s(5.5);

    // main: experience
    mainY = section('Experience', mainX, mainY, colW);
    for (const exp of p.experiences) {
      const bullets = options.bulletsByExperience?.get(exp.id) ?? exp.bullets;
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(roleSize);
      doc.setTextColor(INK);
      const roleLine = pdfSafe(`${exp.role.toUpperCase()}`);
      doc.text(roleLine, mainX, mainY);
      mainY += s(2.6);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(small);
      doc.setTextColor(MUTED);
      doc.text(pdfSafe(`${exp.period}${exp.location ? `  ·  ${exp.location}` : ''}  ·  ${exp.organisation}`), mainX, mainY);
      mainY += s(4.6);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(body);
      doc.setTextColor(INK);
      for (const bullet of bullets) {
        const lines = wrap(doc, pdfSafe(`– ${bullet}`), colW - s(6));
        for (const ln of lines) {
          if (mainY > PAGE_H - MARGIN_BOTTOM) break;
          doc.text(ln, mainX + s(2), mainY);
          mainY += s(9.4);
        }
      }
      mainY += s(2.6);
    }

    // main: education
    mainY = section('Education', mainX, mainY, colW);
    for (const edu of p.education) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(body);
      doc.text(pdfSafe(`${edu.degree}`), mainX, mainY);
      mainY += s(2.4);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(small);
      doc.setTextColor(MUTED);
      doc.text(pdfSafe(`${edu.institution}  ·  ${edu.period}`), mainX, mainY);
      mainY += s(5.4);
    }
    if (p.certifications.length) {
      mainY += s(1.2);
      mainY = section('Certifications', mainX, mainY, colW);
      for (const cert of p.certifications) {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(body);
        doc.setTextColor(INK);
        doc.text(pdfSafe(`- ${cert}`), mainX, mainY);
        mainY += s(9.4);
      }
    }

    // ---------- sidebar ----------
    sy = sideSection('Online', sy);
    const onlines = [p.linkedin, ...(p.portfolio ? p.portfolio.split('·').map((t) => t.trim()) : [])].filter(Boolean);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(small);
    doc.setTextColor(INK);
    for (const item of onlines) {
      for (const ln of wrap(doc, pdfSafe(item), sideW)) { doc.text(ln, sideX, sy); sy += s(8.2); }
    }
    sy += s(2.4);

    sy = sideSection('Skills', sy);
    for (const skill of p.skills) {
      for (const ln of wrap(doc, pdfSafe(`– ${skill}`), sideW)) { doc.text(ln, sideX, sy); sy += s(8.4); }
    }
    sy += s(2.4);

    sy = sideSection('Tools', sy);
    for (const tool of p.tools) {
      for (const ln of wrap(doc, pdfSafe(`– ${tool}`), sideW)) { doc.text(ln, sideX, sy); sy += s(8.4); }
    }
    sy += s(2.4);

    sy = sideSection('Languages', sy);
    for (const l of p.languages) {
      doc.setFontSize(small);
      doc.text(pdfSafe(`– ${l.name} — ${l.level}`), sideX, sy);
      sy += s(8.2);
    }

    // vertical divider (decorative)
    doc.setDrawColor(FAINT);
    doc.setLineWidth(0.6);
    doc.line(sideX - GUTTER / 2, y - s(4), sideX - GUTTER / 2, Math.max(mainY, sy) + s(2));

    const used = Math.max(mainY, sy);
    if (used <= PAGE_H - MARGIN_BOTTOM) {
      return doc;
    }
  }
  // Even the densest scale overflows: return it rather than clip silently.
  return lastDoc as jsPDF;
}

export function saveCvPdf(profile: Profile, options: CvPdfOptions): void {
  const doc = buildCvPdf(profile, options);
  doc.save(options.filename.endsWith('.pdf') ? options.filename : `${options.filename}.pdf`);
}
