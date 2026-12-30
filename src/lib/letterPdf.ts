import { jsPDF } from 'jspdf';
import type { Job, Profile } from '../types';
import { latoText, registerLato } from './lato';

/** Export the current editor contents as selectable text, including unsaved edits. */
export function buildLetterPdf(
  letter: string,
  job: Pick<Job, 'title' | 'company'>,
  profile: Pick<Profile, 'name' | 'location' | 'email' | 'phone' | 'linkedin'>,
  date = new Date()
): jsPDF {
  const doc = new jsPDF({ unit: 'pt', format: 'a4', compress: true, putOnlyUsedFonts: true });
  registerLato(doc);
  doc.setProperties({ title: `Cover letter — ${job.company}`, author: profile.name });

  const margin = 52;
  const width = doc.internal.pageSize.getWidth() - 2 * margin;
  const bottom = doc.internal.pageSize.getHeight() - margin;
  let y = margin;
  const body = '#1b1714';
  const secondary = '#514b45';

  function write(lines: string[], size: number, gap: number, bold = false, color = body) {
    const advance = size * 1.4;
    doc.setFont('Lato', bold ? 'bold' : 'normal').setFontSize(size).setTextColor(color);
    // Keep short blocks (especially the signature) together across a page break.
    if (y + Math.min(lines.length, 4) * advance > bottom) {
      doc.addPage();
      y = margin;
    }
    for (const line of lines) {
      if (y + advance > bottom) {
        doc.addPage();
        y = margin;
      }
      doc.text(line, margin, y + size);
      y += advance;
    }
    y += gap;
  }

  function header(text: string, size: number, gap: number, bold = false, color = body) {
    if (!text.trim()) return;
    doc.setFont('Lato', bold ? 'bold' : 'normal').setFontSize(size);
    write(doc.splitTextToSize(latoText(text), width), size, gap, bold, color);
  }

  header(profile.name, 18, 3, true);
  header([profile.location, profile.email, profile.phone, profile.linkedin].filter(Boolean).join(' · '), 10, 18, false, secondary);
  header(date.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }), 10, 14, false, secondary);
  header(job.title, 12, 0, true);
  header(job.company, 11, 16);

  // Respect manual line breaks, including address lines and the sign-off. Fit
  // typical letters on A4, then paginate long edits instead of clipping the text.
  const paragraphs = letter.trim().replace(/\r\n?/g, '\n').split(/\n(?:[ \t]*\n)+/)
    .map(paragraph => paragraph.split('\n').map(line => latoText(line)));
  for (const size of [11.5, 11, 10.5, 10]) {
    doc.setFont('Lato', 'normal').setFontSize(size);
    const blocks = paragraphs.map(lines => lines.flatMap(line => doc.splitTextToSize(line, width) as string[]));
    const height = blocks.reduce((sum, lines) => sum + lines.length * size * 1.4 + size, 0) - size;
    if (y + height > bottom && size > 10) continue;
    for (const lines of blocks) write(lines, size, size);
    break;
  }
  return doc;
}
