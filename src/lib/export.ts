export function downloadText(filename: string, content: string, type = 'text/plain'): void {
  const blob = new Blob([content], { type: `${type};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

export function downloadJson(filename: string, data: unknown): void {
  downloadText(filename, JSON.stringify(data, null, 2), 'application/json');
}

export async function copyText(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const area = document.createElement('textarea');
  area.value = text;
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.appendChild(area);
  area.select();
  document.execCommand('copy');
  area.remove();
}

const PRINT_CSS = `
  @page { margin: 12mm; }
  body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif; color: #1b1714; font-size: 12.5px; line-height: 1.6; max-width: 760px; margin: 0 auto; }
  h1 { font-family: Georgia, 'Times New Roman', serif; font-size: 30px; font-weight: 400; margin: 0 0 4px; }
  .meta { font-size: 10px; letter-spacing: .08em; text-transform: uppercase; color: #6f675b; margin-bottom: 22px; }
  h2 { font-size: 10px; letter-spacing: .14em; text-transform: uppercase; border-bottom: 1px solid #d9d2c5; padding-bottom: 4px; margin: 22px 0 8px; }
  p { margin: 0 0 8px; }
  ul { padding-left: 16px; margin: 0 0 8px; }
  li { margin-bottom: 4px; }
  .letter p { margin-bottom: 12px; }
  .cv-page { font-size: 10.5px; line-height: 1.38; }
  .cv-header { display: flex; justify-content: space-between; gap: 24px; border-bottom: 2px solid #1b1714; padding-bottom: 10px; margin-bottom: 14px; }
  .cv-header h1 { font-size: 25px; letter-spacing: .05em; text-transform: uppercase; margin: 0 0 2px; }
  .cv-headline { font-size: 9px; letter-spacing: .08em; text-transform: uppercase; color: #6f675b; }
  .cv-contact { max-width: 220px; text-align: right; font-size: 9px; color: #6f675b; }
  .cv-columns { display: grid; grid-template-columns: minmax(0, 1fr) 180px; gap: 24px; }
  .cv-page h2 { font-size: 9px; letter-spacing: .14em; border: 0; padding: 0; margin: 14px 0 6px; }
  .cv-page p { margin: 0 0 7px; }
  .cv-page ul { margin: 3px 0 8px; padding-left: 14px; }
  .cv-page li { margin-bottom: 3px; }
  .cv-role { margin-top: 10px; }
  .cv-role strong { font-size: 10.5px; text-transform: uppercase; }
  .cv-period { color: #6f675b; font-size: 9px; }
  .cv-side { border-left: 1px solid #d9d2c5; padding-left: 14px; }
  .cv-side ul { list-style: none; padding: 0; margin: 0 0 8px; }
  .cv-side li { margin-bottom: 4px; }
  @media print { body { max-width: none; } .cv-columns { grid-template-columns: minmax(0, 1fr) 180px; } }
`;

export function printHtml(title: string, bodyHtml: string): void {
  const win = window.open('', '_blank', 'width=820,height=1000');
  if (!win) return;
  win.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${title}</title>
  <style>${PRINT_CSS}</style></head><body>${bodyHtml}</body></html>`);
  win.document.close();
  win.focus();
  setTimeout(() => win.print(), 250);
}

function safeFilename(name: string): string {
  return name.replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim();
}

/**
 * Extract text content from HTML and render as a true text-based PDF.
 * Parses HTML to extract text, headings, and list items.
 */
export async function savePdf(title: string, bodyHtml: string, filename?: string): Promise<void> {
  const { jsPDF } = await import('jspdf');
  const pdf = new jsPDF({ unit: 'pt', format: 'a4', orientation: 'portrait' });
  const margin = 34; // ≈ 12mm in points
  const pageWidth = pdf.internal.pageSize.getWidth() - margin * 2;
  
  const holder = document.createElement('div');
  holder.style.cssText = [
    'position:fixed',
    'left:-10000px',
    'top:0',
    'width:794px',
    'background:#ffffff',
    'padding:0',
    'margin:0',
    'z-index:-1',
    "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif",
    'color:#1b1714',
    'font-size:12.5px',
    'line-height:1.6'
  ].join(';');
  holder.innerHTML = `<style>${PRINT_CSS}</style><div style="padding:12mm 0">${bodyHtml}</div>`;
  document.body.appendChild(holder);

  try {
    let y = margin;
    const lineHeight = 14;
    const marginTop = margin;
    const pageHeight = pdf.internal.pageSize.getHeight();
    
    function addText(text: string, fontSize: number = 11, isBold: boolean = false): void {
      pdf.setFontSize(fontSize);
      pdf.setFont('helvetica', isBold ? 'bold' : 'normal');
      const lines = pdf.splitTextToSize(text, pageWidth);
      for (const line of lines) {
        if (y + lineHeight > pageHeight - margin) {
          pdf.addPage();
          y = margin;
        }
        pdf.text(line, margin, y);
        y += lineHeight;
      }
    }
    
    function processElement(el: Element): void {
      const tagName = el.tagName.toLowerCase();
      const text = el.textContent?.trim() ?? '';
      
      if (tagName === 'h1') {
        addText(text, 22, true);
        y += 8;
      } else if (tagName === 'h2') {
        addText(text.toUpperCase(), 9, true);
        y += 4;
      } else if (tagName === 'strong') {
        addText(text, 10, true);
      } else if (tagName === 'p') {
        addText(text, 10);
        y += 4;
      } else if (tagName === 'li') {
        addText('• ' + text, 10);
        y += 2;
      } else if (tagName === 'ul') {
        Array.from(el.children).forEach(child => processElement(child as Element));
        y += 2;
      } else if (el.children.length > 0) {
        Array.from(el.children).forEach(child => processElement(child as Element));
      } else if (text) {
        addText(text, 10);
      }
    }
    
    Array.from(holder.children[0].children).forEach(child => {
      processElement(child as Element);
    });
    
    pdf.save(safeFilename(filename ?? `${title}.pdf`));
  } finally {
    holder.remove();
  }
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function paragraphsToHtml(value: string): string {
  return value
    .split(/\n{2,}/)
    .map((paragraph) => `<p>${escapeHtml(paragraph).replace(/\n/g, '<br>')}</p>`)
    .join('');
}
