// The annotated score as a PDF to keep: the original pages (a PDF stays vector and searchable; a picture becomes a
// page), with everyone's ink laid on top as it was drawn: highlighter multiplied under the notes, pen on top.
// pdf-lib is loaded only when someone saves.

import { drawStroke, drawText, type Ink, type Stroke, type TextNote } from './ink-core.ts';
import { isPdf } from './pdf.ts';
import { MAX_PIXELS } from './canvas-size.ts';

/** how many pixels a layer of ink gets per point of the page (sharp when printed) */
const INK_SCALE = 3;

/** The most a picture w × h can be enlarged, up to `want`, and still be a canvas the browser makes. */
const fitting = (w: number, h: number, want: number) => Math.min(want, Math.sqrt(MAX_PIXELS / (w * h)));

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The part of a page that is shown: its crop box, inside its paper. */
export function shown(crop: Box, media: Box): Box {
  const x = Math.max(crop.x, media.x);
  const y = Math.max(crop.y, media.y);
  const width = Math.min(crop.x + crop.width, media.x + media.width) - x;
  const height = Math.min(crop.y + crop.height, media.y + media.height) - y;
  return width > 0 && height > 0 ? { x, y, width, height } : media;
}

/**
 * Where a picture of a page as it is seen goes on that page. A page may be shown turned (a scan made sideways, turned
 * upright afterwards) and cropped, while what is drawn on it is placed on the paper as it was: the picture's lower
 * left corner, its size, and how far it is turned around that corner (degrees, counterclockwise).
 */
export function onPaper(box: Box, turned: number): Box & { degrees: number } {
  const degrees = (((Math.round(turned / 90) % 4) + 4) % 4) * 90;
  const { x, y, width: w, height: h } = box;
  if (degrees === 90) return { x: x + w, y, width: h, height: w, degrees };
  if (degrees === 180) return { x: x + w, y: y + h, width: w, height: h, degrees };
  if (degrees === 270) return { x, y: y + h, width: h, height: w, degrees };
  return { x, y, width: w, height: h, degrees };
}

export async function exportAnnotated(blob: Blob, name: string, ink: Ink[]): Promise<Blob> {
  const lib = await import('pdf-lib');
  let doc: import('pdf-lib').PDFDocument;
  if (isPdf(blob.type, name)) {
    doc = await lib.PDFDocument.load(await blob.arrayBuffer(), { ignoreEncryption: true });
  } else {
    doc = await lib.PDFDocument.create();
    const bmp = await createImageBitmap(blob);
    const s = fitting(bmp.width, bmp.height, 1);
    const [bw, bh] = [Math.round(bmp.width * s), Math.round(bmp.height * s)];
    const png = await toPng(bw, bh, (g) => g.drawImage(bmp, 0, 0, bw, bh));
    const img = await doc.embedPng(png);
    // an A4-wide page (595 pt), as tall as the picture asks
    const w = 595;
    const h = (w * bmp.height) / bmp.width;
    doc.addPage([w, h]).drawImage(img, { x: 0, y: 0, width: w, height: h });
    bmp.close();
  }
  const pages = doc.getPages();
  for (let i = 0; i < pages.length; i++) {
    const mine = ink.filter((k) => k.page === i);
    if (!mine.length) continue;
    const page = pages[i];
    const { degrees, ...at } = onPaper(shown(page.getCropBox(), page.getMediaBox()), page.getRotation().angle);
    const place = { ...at, rotate: lib.degrees(degrees) };
    const scale = fitting(at.width, at.height, INK_SCALE);
    const pw = Math.round(at.width * scale);
    const ph = Math.round(at.height * scale);
    const markers = mine.filter((k): k is Stroke => k.kind !== 'text' && (k as Stroke).tool === 'marker');
    const pens = mine.filter((k) => k.kind === 'text' || (k as Stroke).tool !== 'marker');
    if (markers.length) {
      // drawn opaque here; the page lays it see-through and multiplied, like the highlighter on screen
      const png = await toPng(pw, ph, (g) => {
        for (const s of markers) drawStroke(g, { ...s, tool: 'pen' }, pw, ph);
      });
      page.drawImage(await doc.embedPng(png), {
        ...place,
        opacity: 0.32,
        blendMode: lib.BlendMode.Multiply,
      });
    }
    if (pens.length) {
      const png = await toPng(pw, ph, (g) => {
        for (const k of pens) {
          if (k.kind === 'text') drawText(g, k as TextNote, pw, ph);
          else drawStroke(g, k as Stroke, pw, ph);
        }
      });
      page.drawImage(await doc.embedPng(png), place);
    }
  }
  const bytes = await doc.save();
  return new Blob([bytes as BlobPart], { type: 'application/pdf' });
}

async function toPng(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void): Promise<ArrayBuffer> {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d')!);
  const blob = await new Promise<Blob>((r, j) => c.toBlob((b) => (b ? r(b) : j(new Error('no image'))), 'image/png'));
  return blob.arrayBuffer();
}

/** "Sonata.pdf" → "Sonata (annotated).pdf" (the word given translated) */
export function annotatedName(name: string, word = 'annotated'): string {
  const base = name.replace(/\.[a-z0-9]+$/i, '');
  return `${base} (${word}).pdf`;
}
