// A score's pages: a PDF (drawn by pdf.js, loaded the first time one is opened: it is large) or a picture (a
// photo of a page, a scan). Each page is drawn at the size it is shown, sharp on high-density screens.

import { pixelRatio } from './canvas-size.ts';
import { lazy } from './lazy.ts';

export interface ScoreDoc {
  pages: number;
  /** a page's height over its width (until it is measured, the first page's: nearly always the same) */
  aspect(page: number): number;
  /** measure a page: aspect() is exact afterwards */
  measure(page: number): Promise<void>;
  /** draw page `page` (0-based) `width` CSS pixels wide into `canvas` (false: something else was drawn there since),
   * with `ratio` pixels for each (unless it is given: as sharp as the screen) */
  render(page: number, canvas: HTMLCanvasElement, width: number, ratio?: number): Promise<boolean>;
  close(): void;
}

const loadPdfJs = lazy(async () => {
  const [lib, worker] = await Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')]);
  lib.GlobalWorkerOptions.workerSrc = (worker as { default: string }).default;
  return lib;
});

export const isPdf = (mime: string, name: string) => mime === 'application/pdf' || /\.pdf$/i.test(name);
export const isImage = (mime: string, name: string) =>
  /^image\/(png|jpeg|webp|gif|avif)$/.test(mime) || /\.(png|jpe?g|webp|gif|avif)$/i.test(name);

export async function openScore(blob: Blob, name: string): Promise<ScoreDoc> {
  if (isPdf(blob.type, name)) return openPdf(blob);
  return openImage(blob);
}

async function openPdf(blob: Blob): Promise<ScoreDoc> {
  const lib = await loadPdfJs();
  const loading = lib.getDocument({ data: new Uint8Array(await blob.arrayBuffer()) });
  const doc = await loading.promise;
  return pdfDoc(doc, () => void loading.destroy());
}

/** What each canvas is to show: the latest that was asked. */
const asked = new WeakMap<HTMLCanvasElement, { cancel(): void }>();

/** A page is asked for in this canvas: whatever is still being drawn for it is superseded, however late it is. */
function claim(canvas: HTMLCanvasElement) {
  asked.get(canvas)?.cancel();
  const mine = { cancel: () => {} };
  asked.set(canvas, mine);
  return { mine, current: () => asked.get(canvas) === mine };
}

/** What this needs of pdf.js. */
export interface PdfPages {
  numPages: number;
  getPage(n: number): Promise<{
    getViewport(o: { scale: number }): { width: number; height: number };
    render(o: { canvas: HTMLCanvasElement; viewport: never }): { promise: Promise<unknown>; cancel(): void };
  }>;
}

export async function pdfDoc(doc: PdfPages, close: () => void): Promise<ScoreDoc> {
  const aspects = new Map<number, number>();
  const page = async (i: number) => {
    const p = await doc.getPage(i + 1);
    const v = p.getViewport({ scale: 1 });
    aspects.set(i, v.height / v.width);
    return p;
  };
  // the first page only: measuring all those of a large book before showing one takes seconds
  await page(0);
  const aspect = (i: number) => aspects.get(i) ?? aspects.get(0)!;
  return {
    pages: doc.numPages,
    aspect,
    async measure(i) {
      await page(i);
    },
    async render(i, canvas, width, ratio) {
      const { mine, current } = claim(canvas);
      const p = await page(i);
      if (!current()) return false;
      const { width: w, height: h } = p.getViewport({ scale: 1 });
      const vp = p.getViewport({ scale: (width * (ratio ?? pixelRatio(width, (width * h) / w))) / w });
      // drawn off screen, then swapped in: no blank flash while turning pages
      const off = document.createElement('canvas');
      off.width = Math.round(vp.width);
      off.height = Math.round(vp.height);
      const task = p.render({ canvas: off, viewport: vp as never });
      mine.cancel = () => task.cancel();
      try {
        await task.promise;
      } catch (e) {
        if (!current()) return false;
        throw e;
      }
      if (!current()) return false;
      canvas.width = off.width;
      canvas.height = off.height;
      canvas.getContext('2d')!.drawImage(off, 0, 0);
      return true;
    },
    close,
  };
}

async function openImage(blob: Blob): Promise<ScoreDoc> {
  const bmp = await createImageBitmap(blob);
  return {
    pages: 1,
    aspect: () => bmp.height / bmp.width,
    measure: async () => {},
    async render(_page, canvas, width, ratio) {
      claim(canvas);
      const height = (width * bmp.height) / bmp.width;
      const r = ratio ?? pixelRatio(width, height);
      canvas.width = Math.round(width * r);
      canvas.height = Math.round(height * r);
      const g = canvas.getContext('2d')!;
      g.imageSmoothingQuality = 'high';
      g.drawImage(bmp, 0, 0, canvas.width, canvas.height);
      return true;
    },
    close: () => bmp.close(),
  };
}
