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

/** Download a locally stored upload without decoding, resizing, or rebuilding its contents. */
export function downloadDataUrl(filename: string, dataUrl: string): void {
  // FileReader stores uploads as base64 data URLs. Turning that base64 into a
  // Blob preserves every byte while using the browser's normal download path.
  // This is more reliable than asking the browser to download a data: URL.
  const match = dataUrl.match(/^data:([^;,]+)(;base64)?,(.*)$/);
  if (match) {
    const [, mimeType, encoding, payload] = match;
    const bytes = encoding
      ? Uint8Array.from(atob(payload), (character) => character.charCodeAt(0))
      : new TextEncoder().encode(decodeURIComponent(payload));
    const url = URL.createObjectURL(new Blob([bytes], { type: mimeType }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
    return;
  }
  const anchor = document.createElement('a');
  anchor.href = dataUrl;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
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

// Print stylesheet for CVs / cover letters / interview scripts. Sizes are tuned for a single A4 page;
// the iframe auto-fit in printHtml() shrinks further only when content would overflow.
const PRINT_CSS = `
  @page { size: A4; margin: 11mm 12mm; }
  * { box-sizing: border-box; print-color-adjust: exact; -webkit-print-color-adjust: exact; }
  body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif; color: #14110f; background: #ffffff; margin: 0; }
  h1,h2,h3,p { margin: 0; }
  p { margin: 0 0 6pt; }
  ul { padding-left: 12pt; margin: 0 0 8pt; }
  li { margin-bottom: 2pt; line-height: 1.18; }

  .doc { max-width: 170mm; margin: 0 auto; font-size: 9.2pt; line-height: 1.28; }
  .letter p { margin-bottom: 9pt; }
  .letter .signoff { margin-top: 14pt; }

  .cv-page { font-size: 8.6pt; line-height: 1.24; }
  .cv-header { display: flex; justify-content: space-between; gap: 16pt; align-items: flex-end; border-bottom: 2.2pt solid #14110f; padding-bottom: 6pt; margin-bottom: 7pt; }
  .cv-header h1 { font-size: 17pt; letter-spacing: .04em; text-transform: uppercase; font-weight: 800; line-height: 1.08; }
  .cv-headline { font-size: 6.6pt; letter-spacing: .09em; text-transform: uppercase; color: #837a6d; margin-top: 2pt; }
  .cv-contact { max-width: 150pt; text-align: right; font-size: 6.9pt; color: #4a443d; line-height: 1.35; }
  .cv-rule { height: 2pt; background: #e4572e; border: 0; margin: 0 0 10pt; }
  .cv-columns { display: grid; grid-template-columns: minmax(0,1fr) 128pt; gap: 16pt; }
  .cv-main h2, .cv-side h2 { font-size: 7.4pt; letter-spacing: .14em; text-transform: uppercase; color: #3c6e57; border: 0; border-bottom: .6pt solid #d9d2c5; padding: 0 0 3pt; margin: 9pt 0 4pt; }
  .cv-role { margin-top: 6pt; break-inside: avoid; }
  .cv-role strong { font-size: 8.6pt; text-transform: uppercase; letter-spacing: .03em; }
  .cv-period { color: #837a6d; font-size: 7pt; }
  .cv-role ul { margin-top: 2pt; }
  .cv-role li { margin-bottom: 1.5pt; }
  .cv-side { border-left: .6pt solid #d9d2c5; padding-left: 10pt; }
  .cv-side ul { list-style: none; padding: 0; margin: 0 0 6pt; }
  .cv-side li { margin-bottom: 2pt; }
  .cv-side h2:first-child, .cv-main h2:first-child { margin-top: 0; }
`;

function buildPrintDocument(title: string, bodyHtml: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><title>${title.replace(/</g, '&lt;')}</title>
<style>${PRINT_CSS}</style></head>
<body><div class="doc">${bodyHtml}</div><script>
  (function () {
    var doc = document.querySelector('.doc');
    var pageHeight = 1123; // A4 at 96 dpi ≈ 1122.5 px
    var content = doc.scrollHeight;
    if (content > pageHeight) {
      // zoom actually compresses layout (transform only scales paint), so pagination stays correct.
      doc.style.zoom = String(Math.max(0.55, pageHeight / content));
    }
  })();
</script></body></html>`;
}

/** Opens a hidden print iframe — no popup blockers, vector-quality output via the browser's own print pipeline. */
export function printHtml(title: string, bodyHtml: string): void {
  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;opacity:0;';
  document.body.appendChild(iframe);
  const doc = iframe.contentDocument;
  if (!doc) { iframe.remove(); return; }
  // Chrome uses the top document's title for the "Save as PDF" filename, not the iframe's.
  const previousTitle = document.title;
  document.title = title;
  doc.open();
  doc.write(buildPrintDocument(title, bodyHtml));
  doc.close();
  let triggered = false;
  const trigger = () => {
    if (triggered) return;
    triggered = true;
    try {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
    } finally {
      window.setTimeout(() => {
        document.title = previousTitle;
        iframe.remove();
      }, 60000);
    }
  };
  iframe.onload = trigger;
  // doc.write + close() fires load synchronously in most browsers; fall back to a timeout.
  window.setTimeout(trigger, 350);
}

/**
 * "Save as PDF" opens the browser print dialog on a correctly paginated A4 document
 * (vector text, one page). The user picks "Save as PDF" — output is full-resolution vector type, not a raster image.
 */
export async function savePdf(title: string, bodyHtml: string, filename?: string): Promise<void> {
  printHtml(filename ? filename.replace(/\.pdf$/i, '') : title, bodyHtml);
}

/**
 * Extract text content from HTML and render as a true text-based PDF.
 * Parses HTML to extract text, headings, and list items.
 */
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

export function downloadBlob(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
