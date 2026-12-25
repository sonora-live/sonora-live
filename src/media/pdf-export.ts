// The annotated score as a PDF to keep: the original pages (a PDF stays vector and searchable; a picture becomes a
// page; a PDF that cannot be written into, pictures of its pages), with everyone's ink laid on top as it was drawn:
// highlighter multiplied under the notes, pen on top.
// pdf-lib is loaded only when someone saves.
// The lesson goes on meanwhile: the metronome and the notes wait for this thread. So what takes long is done in pieces,
// with a pause after each (`inkPicture`).

import { drawStroke, drawText, type Ink, type Stroke, type TextNote } from './ink-core.ts';
import { isPdf, openScore } from './pdf.ts';
import { MAX_PIXELS } from './canvas-size.ts';

/** how many pixels a layer of ink gets per point of the page (sharp when printed) */
const INK_SCALE = 3;
/** this many rows of it are packed at a time (a few thousandths of a second) */
const BAND = 128;
/** the width of an A4 page (points) */
const A4 = 595;

/** The most a picture w × h can be enlarged, up to `want`, and still be a canvas the browser makes. */
const fitting = (w: number, h: number, want: number) => Math.min(want, Math.sqrt(MAX_PIXELS / (w * h)));

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A box from its lower left corner (a file may give any two opposite ones: its size is then negative). */
const upright = (b: Box): Box => ({
  x: Math.min(b.x, b.x + b.width),
  y: Math.min(b.y, b.y + b.height),
  width: Math.abs(b.width),
  height: Math.abs(b.height),
});

/** The part of a page that is shown: its crop box, inside its paper. */
export function shown(cropBox: Box, mediaBox: Box): Box {
  const [crop, media] = [upright(cropBox), upright(mediaBox)];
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
  let doc: Doc;
  if (isPdf(blob.type, name)) {
    doc = await writable(lib, blob).catch(() => pictures(lib, blob, name));
  } else {
    doc = await lib.PDFDocument.create();
    const bmp = await createImageBitmap(blob);
    const s = fitting(bmp.width, bmp.height, 1);
    const [bw, bh] = [Math.round(bmp.width * s), Math.round(bmp.height * s)];
    // (as a JPEG: a photo as a PNG is ten times the size, and packing it stops the page for seconds)
    const canvas = document.createElement('canvas');
    canvas.width = bw;
    canvas.height = bh;
    const g = canvas.getContext('2d')!;
    g.fillStyle = '#fff';
    g.fillRect(0, 0, bw, bh);
    g.drawImage(bmp, 0, 0, bw, bh);
    const img = await doc.embedJpg(await bytesOf(canvas, 'image/jpeg', 0.92));
    // an A4-wide page, as tall as the picture asks
    const h = (A4 * bmp.height) / bmp.width;
    doc.addPage([A4, h]).drawImage(img, { x: 0, y: 0, width: A4, height: h });
    bmp.close();
  }
  const pages = doc.getPages();
  for (let i = 0; i < pages.length; i++) {
    const mine = ink.filter((k) => k.page === i);
    if (!mine.length) continue;
    const page = pages[i];
    const at = onPaper(shown(page.getCropBox(), page.getMediaBox()), page.getRotation().angle);
    const scale = fitting(at.width, at.height, INK_SCALE);
    const pw = Math.round(at.width * scale);
    const ph = Math.round(at.height * scale);
    const markers = mine.filter((k): k is Stroke => k.kind !== 'text' && (k as Stroke).tool === 'marker');
    const pens = mine.filter((k) => k.kind === 'text' || (k as Stroke).tool !== 'marker');
    if (markers.length) {
      // drawn opaque here; the page lays it see-through and multiplied, like the highlighter on screen
      const picture = await inkPicture(doc, pw, ph, (g) => {
        for (const s of markers) drawStroke(g, { ...s, tool: 'pen' }, pw, ph);
      });
      lay(lib, page, picture, at, { Type: 'ExtGState', ca: 0.32, BM: 'Multiply' });
    }
    if (pens.length) {
      const picture = await inkPicture(doc, pw, ph, (g) => {
        for (const k of pens) {
          if (k.kind === 'text') drawText(g, k as TextNote, pw, ph);
          else drawStroke(g, k as Stroke, pw, ph);
        }
      });
      lay(lib, page, picture, at);
    }
  }
  const bytes = await doc.save();
  return new Blob([bytes as BlobPart], { type: 'application/pdf' });
}

type Doc = import('pdf-lib').PDFDocument;
type PDFPage = import('pdf-lib').PDFPage;
type PDFRef = import('pdf-lib').PDFRef;
type Lib = typeof import('pdf-lib');

/** The PDF itself. Not when it is encrypted, as a bought score may be that everyone can open but not change (what is
 * written into it would be in the clear among the rest, and no reader opens that), nor when it is damaged. */
async function writable(lib: Lib, blob: Blob): Promise<Doc> {
  const doc = await lib.PDFDocument.load(await blob.arrayBuffer());
  if (!doc.getPages().length) throw new Error('no pages');
  return doc;
}

/** Its pages as they are shown here, each a picture on a page of the same shape. */
async function pictures(lib: Lib, blob: Blob, name: string): Promise<Doc> {
  const doc = await lib.PDFDocument.create();
  const score = await openScore(blob, name);
  try {
    const canvas = document.createElement('canvas');
    for (let i = 0; i < score.pages; i++) {
      await score.measure(i);
      const aspect = score.aspect(i);
      // A4, upright or on its side
      const w = aspect < 1 ? A4 / aspect : A4;
      const h = w * aspect;
      await score.render(i, canvas, w, fitting(w, h, INK_SCALE));
      const img = await doc.embedJpg(await bytesOf(canvas, 'image/jpeg', 0.92));
      doc.addPage([w, h]).drawImage(img, { x: 0, y: 0, width: w, height: h });
    }
    return doc;
  } finally {
    score.close();
  }
}

/**
 * What is drawn, as a picture in the PDF: its colours, and beside them how much each point covers, both packed. (pdf-lib
 * takes a PNG, unpacks and packs it again, a page in one go: everything here stood still for half a second a page.)
 */
async function inkPicture(
  doc: Doc,
  w: number,
  h: number,
  draw: (g: CanvasRenderingContext2D) => void,
): Promise<PDFRef> {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  // (kept where it can be read a band at a time, not on the graphics card)
  const g = c.getContext('2d', { willReadFrequently: true })!;
  draw(g);
  const [colors, cover] = [packer(doc), packer(doc)];
  for (let y = 0; y < h; y += BAND) {
    const rows = Math.min(BAND, h - y);
    const px = g.getImageData(0, y, w, rows).data;
    const rgb = new Uint8Array(w * rows * 3);
    const a = new Uint8Array(w * rows);
    for (let i = 0, from = 0, to = 0; i < a.length; i++, from += 4) {
      rgb[to++] = px[from];
      rgb[to++] = px[from + 1];
      rgb[to++] = px[from + 2];
      a[i] = px[from + 3];
    }
    await Promise.all([colors.add(rgb), cover.add(a)]);
    await pause();
  }
  // (given back at once: a phone has little room for canvases)
  c.width = c.height = 0;
  const picture = { Type: 'XObject', Subtype: 'Image', Width: w, Height: h, BitsPerComponent: 8 };
  const mask = await cover.done({ ...picture, ColorSpace: 'DeviceGray' });
  return colors.done({ ...picture, ColorSpace: 'DeviceRGB', SMask: mask });
}

/** Lays a picture of the document on a page. (The page's own drawImage() takes only what pdf-lib has packed itself.) */
function lay(
  lib: Lib,
  page: PDFPage,
  picture: PDFRef,
  at: ReturnType<typeof onPaper>,
  state?: Record<string, string | number>,
) {
  const { degrees, ...box } = at;
  const none = lib.degrees(0);
  page.pushOperators(
    ...lib.drawImage(page.node.newXObject('Ink', picture), {
      ...box,
      rotate: lib.degrees(degrees),
      xSkew: none,
      ySkew: none,
      graphicsState: state && page.node.newExtGState('Ink', page.doc.context.obj(state)),
    }),
  );
}

/** Packs what comes in pieces, into one stream of the document. */
function packer(doc: Doc) {
  type Dict = Parameters<Doc['context']['stream']>[1];
  if (typeof CompressionStream === 'undefined') {
    // (Safari before 16.4, Firefox before 113: in one go, by pdf-lib)
    const parts: Uint8Array<ArrayBuffer>[] = [];
    return {
      add: async (part: Uint8Array<ArrayBuffer>) => void parts.push(part),
      done: async (dict: Dict) => {
        const all = new Uint8Array(await new Blob(parts).arrayBuffer());
        return doc.context.register(doc.context.flateStream(all, dict));
      },
    };
  }
  const zip = new CompressionStream('deflate');
  const to = zip.writable.getWriter();
  const packed = new Response(zip.readable).arrayBuffer();
  return {
    add: (part: Uint8Array<ArrayBuffer>) => to.write(part),
    done: async (dict: Dict) => {
      await to.close();
      return doc.context.register(doc.context.stream(new Uint8Array(await packed), { ...dict, Filter: 'FlateDecode' }));
    },
  };
}

/** Whatever waits for this thread gets its turn. (Not a timer: those come once a second while the page is hidden.) */
const pause = () =>
  new Promise<void>((go) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      go();
    };
    port2.postMessage(0);
  });

async function bytesOf(c: HTMLCanvasElement, type: string, quality?: number): Promise<ArrayBuffer> {
  const blob = await new Promise<Blob>((r, j) => c.toBlob((b) => (b ? r(b) : j(new Error('no image'))), type, quality));
  return blob.arrayBuffer();
}

/** "Sonata.pdf" → "Sonata (annotated).pdf" (the word given translated), also when it is written on again next week */
export function annotatedName(name: string, word = 'annotated'): string {
  const base = name.replace(/\.[a-z0-9]+$/i, '');
  const added = ` (${word})`;
  return `${base.endsWith(added) ? base : base + added}.pdf`;
}
