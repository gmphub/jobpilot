import type { jsPDF } from 'jspdf';
import { unzlibSync } from 'fflate';
import regular from './fonts/latoRegular';
import bold from './fonts/latoBold';

// The same original TTF bytes are available in offline tabs and in the two
// workers. No document text, identifiers or font requests leave the device.
const faces = [
  { data: regular, style: 'normal', weight: '400', file: 'Lato-Regular.ttf' },
  { data: bold, style: 'bold', weight: '700', file: 'Lato-Bold.ttf' }
] as const;

const decoded = new Map<string, Uint8Array>();
function bytes(face: typeof faces[number]) {
  const prior = decoded.get(face.style);
  if (prior) return prior;
  const font = unzlibSync(Uint8Array.from(atob(face.data), c => c.charCodeAt(0)));
  decoded.set(face.style, font);
  return font;
}

const files = new Map<string, string>();
export function registerLato(doc: jsPDF) {
  for (const face of faces) {
    let binary = files.get(face.style);
    if (!binary) {
      const data = bytes(face);
      binary = '';
      for (let i=0; i<data.length; i+=8192) binary += String.fromCharCode(...data.subarray(i,i+8192));
      files.set(face.style, binary);
    }
    doc.addFileToVFS(face.file, binary);
    doc.addFont(face.file, 'Lato', face.style);
  }
  doc.setFont('Lato', 'normal');
}

/** Preserve accents and typographic punctuation, including in selectable PDF text. */
export function latoText(text: string): string {
  return text.normalize('NFC').replace(/\r\n?/g, '\n').replace(/\t/g, '    ')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u200B\uFEFF]/g, '');
}

let loaded: Promise<void> | undefined;
export async function ensureLato(): Promise<void> {
  if (typeof FontFace === 'undefined' || typeof document === 'undefined' || !document.fonts) return;
  loaded ??= Promise.all(faces.map(async face => {
    const font = new FontFace('Lato', new Uint8Array(bytes(face)), { weight: face.weight });
    document.fonts.add(await font.load());
  })).then(() => {}).catch(() => {
    loaded = undefined;
    console.warn('Lato preview unavailable. PDF exports still embed the local typeface.');
  });
  return loaded;
}
