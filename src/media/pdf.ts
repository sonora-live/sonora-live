// A score's pages: a PDF (drawn by pdf.js, loaded the first time one is opened: it is large) or a picture (a
// photo of a page, a scan). Each page is drawn at the size it is shown, sharp on high-density screens.

import { isAppleWebKit } from '../app/platform.ts';
import { pixelRatio } from './canvas-size.ts';
import { lazy } from './lazy.ts';

export interface ScoreDoc {
  pages: number;
  /** a page's height over its width (until it is measured, the first page's: nearly always the same) */
  aspect(page: number): number;
  /** measure a page: aspect() is exact afterwards */
  measure(page: number): Promise<void>;
  /** draw page `page` (0-based) `width` CSS pixels wide into `canvas` (false: something else was drawn there since, or
   * all was let go of, and it is to be asked for again), with `ratio` pixels for each (unless it is given: as sharp as the screen) */
  render(page: number, canvas: HTMLCanvasElement, width: number, ratio?: number): Promise<boolean>;
  /** let go of what is kept to draw a page again sooner: it is not shown for now, or the graphics were reset (a decoded
   * scan lives on the graphics card, and is white from then on) */
  letGo(): void;
  close(): void;
}

// (the "legacy" build: the other one needs a browser of this very year, and an iPad that stays on the iOS it came with
// opened no PDF at all)
const loadPdfJs = lazy(async () => {
  await import('./pdf-older.ts');
  const [lib, parts] = await Promise.all([import('pdfjs-dist/legacy/build/pdf.mjs'), import('./pdf-parts.ts')]);
  return { lib, ...parts };
});

export const isPdf = (mime: string, name: string) => mime === 'application/pdf' || /\.pdf$/i.test(name);
export const isImage = (mime: string, name: string) =>
  /^image\/(png|jpeg|webp|gif|avif)$/.test(mime) || /\.(png|jpe?g|webp|gif|avif)$/i.test(name);

export async function openScore(blob: Blob, name: string): Promise<ScoreDoc> {
  if (isPdf(blob.type, name)) return pdfDoc(() => openPdf(blob));
  return openImage(blob);
}

/** pdf.js draws a page in steps of 15 ms, each at a frame of the screen. In the background there are none: the page the
 * student turned to while the teacher looked at another tab was not drawn, and was missing from the recording. There the
 * next step comes as soon as whatever else waits is done. (pdf.js has no setting for it: it asks `window` for the frame,
 * within this call.) `over`: the page is drawn, or given up half way for the next one, and pdf.js takes the frame back.
 * Whatever still waited would keep the page and its picture. */
function drawnInBackgroundToo(goOn: () => void, over: AbortSignal): void {
  const { requestAnimationFrame } = window;
  window.requestAnimationFrame = (step) => {
    let done = false;
    const once = () => {
      if (done) return;
      done = true;
      document.removeEventListener('visibilitychange', once);
      step(performance.now());
    };
    if (document.hidden) {
      // (not a timer: those come once a second there)
      const { port1, port2 } = new MessageChannel();
      port1.onmessage = () => {
        port1.close();
        once();
      };
      port2.postMessage(0);
      return 0;
    }
    document.addEventListener('visibilitychange', once, { signal: over });
    return requestAnimationFrame.call(window, once);
  };
  try {
    goOn();
  } finally {
    window.requestAnimationFrame = requestAnimationFrame;
  }
}

/** A PDF opened by pdf.js, in a worker of its own. */
async function openPdf(blob: Blob): Promise<OpenPdf> {
  const { lib, partsFor, DECODERS } = await loadPdfJs();
  const { Parts, missing } = partsFor();
  const data = new Uint8Array(await blob.arrayBuffer());
  const port = new Worker(new URL('./pdf-worker.ts', import.meta.url), { type: 'module', name: 'pdf' });
  const worker = lib.PDFWorker.create({ port });
  const loading = lib.getDocument({
    data,
    worker,
    BinaryDataFactory: Parts,
    useWorkerFetch: false,
    wasmUrl: DECODERS,
  });
  const close = () =>
    void loading
      .destroy()
      .catch(() => {})
      .then(() => {
        worker.destroy();
        port.terminate();
      });
  // (a worker that could not be loaded says so here only, and pdf.js would wait for it for ever)
  const broken = new Promise<never>((_, reject) => {
    port.onerror = (e) => reject(new Error(`the PDF worker: ${e.message || 'could not be loaded'}`));
  });
  try {
    // (white where a scan should be, without its decoder: pdf.js finds nothing wrong with that, and never asks again)
    const lacks = () => [...missing].find((name) => name.endsWith('.wasm'));
    return { pages: await Promise.race([loading.promise, broken]), lacks, close };
  } catch (e) {
    close();
    throw e;
  }
}

interface Claim {
  cancel(): void;
}
/** What each canvas is to show: the latest that was asked. */
const asked = new WeakMap<HTMLCanvasElement, Claim>();

/** A page is asked for in this canvas: whatever is still being drawn for it is superseded, however late it is. */
function claim(canvas: HTMLCanvasElement) {
  asked.get(canvas)?.cancel();
  const mine: Claim = { cancel: () => {} };
  asked.set(canvas, mine);
  return { mine, current: () => asked.get(canvas) === mine };
}

/** What this needs of pdf.js. */
export interface PdfPages {
  numPages: number;
  getPage(n: number): Promise<{
    getViewport(o: { scale: number }): { width: number; height: number };
    render(o: { canvas: HTMLCanvasElement; viewport: never }): {
      promise: Promise<unknown>;
      cancel(): void;
      /** called before each step, and to call what it is given (a function) */
      onContinue?: unknown;
    };
    /** let go of its pictures and what was read of it, once it is not being drawn */
    cleanup(): unknown;
  }>;
  /** (of no interest: answered by the worker, once it is through with what it is at) */
  getPageMode(): Promise<unknown>;
}
type PdfPage = Awaited<ReturnType<PdfPages['getPage']>>;

/** pdf.js keeps the pictures of every page it has drawn: tens of megabytes for each page of a scan, and a tablet ends
 * the whole lesson when a book has filled its memory. So the last pages only: this one, and the one to turn back to. */
const KEPT_PAGES = 2;

export interface OpenPdf {
  pages: PdfPages;
  /** what it had to go on without (the internet was away): its pages are not to be trusted */
  lacks(): string | undefined;
  close(): void;
}

export async function pdfDoc(open: () => Promise<OpenPdf>): Promise<ScoreDoc> {
  // the PDF as it is open now; null: to be opened anew when it is needed next
  let pdf: Promise<OpenPdf> | null = null;
  let closed = false;
  const opened = () => {
    if (pdf) return pdf;
    const p = open();
    pdf = p;
    p.then(
      (o) => closed && o.close(),
      () => pdf === p && (pdf = null),
    );
    return p;
  };
  const aspects = new Map<number, number>();
  /** how often all was let go of: what was being drawn then is not wanted */
  let era = 0;
  /** the pages drawn last, the latest first */
  let recent: PdfPage[] = [];
  const drawn = (p: PdfPage) => {
    recent = [p, ...recent.filter((x) => x !== p)];
    for (const old of recent.splice(KEPT_PAGES)) old.cleanup();
  };
  /**
   * The page being drawn (null: none). One after the other: a large scan is unpacked to its end, a second or more, also
   * when the page was turned in the meantime, and with the next ones begun beside it each page leafed past was paid for,
   * and stood in the memory. This way, once the one is through, only the page wanted by then is begun.
   */
  let drawing: { over: Promise<void>; end(): void } | null = null;
  const begin = () => {
    let settle!: () => void;
    const over = new Promise<void>((r) => (settle = r));
    const d = {
      over,
      end: () => {
        if (drawing === d) drawing = null;
        settle();
      },
    };
    return (drawing = d);
  };
  const page = async (i: number) => {
    const from = await opened();
    const p = await from.pages.getPage(i + 1);
    const v = p.getViewport({ scale: 1 });
    aspects.set(i, v.height / v.width);
    return { p, from };
  };
  const letGo = () => {
    const was = pdf;
    pdf = null;
    era++;
    recent = [];
    drawing?.end();
    void was?.then(
      (o) => o.close(),
      () => {},
    );
  };
  /** Off screen, to be swapped in then: no blank flash while turning pages. */
  const draw = (p: PdfPage, off: HTMLCanvasElement, width: number, ratio: number | undefined, by: Claim) => {
    const { width: w, height: h } = p.getViewport({ scale: 1 });
    const vp = p.getViewport({ scale: (width * (ratio ?? pixelRatio(width, (width * h) / w))) / w });
    drawn(p);
    off.width = Math.round(vp.width);
    off.height = Math.round(vp.height);
    const task = p.render({ canvas: off, viewport: vp as never });
    const over = new AbortController();
    task.onContinue = (goOn: () => void) => drawnInBackgroundToo(goOn, over.signal);
    by.cancel = () => task.cancel();
    return task.promise.finally(() => over.abort());
  };
  const { numPages } = (await opened()).pages;
  // the first page only: measuring all those of a large book before showing one takes seconds
  await page(0).catch(async (e) => {
    (await opened()).close();
    throw e;
  });
  const aspect = (i: number) => aspects.get(i) ?? aspects.get(0)!;
  return {
    pages: numPages,
    aspect,
    async measure(i) {
      await page(i);
    },
    async render(i, canvas, width, ratio) {
      const { mine, current } = claim(canvas);
      const began = era;
      const wanted = () => current() && era === began;
      while (drawing) {
        await drawing.over;
        if (!wanted()) return false;
      }
      const turn = begin();
      let from: OpenPdf | undefined;
      try {
        const got = await page(i).catch((e) => {
          if (wanted()) throw e;
        });
        if (!got || !wanted()) return false;
        from = got.from;
        const off = document.createElement('canvas');
        try {
          await draw(got.p, off, width, ratio, mine);
        } catch (e) {
          if (!wanted()) return false;
          throw e;
        }
        if (!wanted()) return false;
        const lacks = from.lacks();
        if (lacks) {
          if ((await opened()) === from) pdf = null;
          from.close();
          turn.end();
          throw new Error(`drawn without ${lacks}`);
        }
        canvas.width = off.width;
        canvas.height = off.height;
        canvas.getContext('2d')!.drawImage(off, 0, 0);
        return true;
      } finally {
        // (cancelled, it is over here at once, and not in the worker)
        void Promise.resolve(from)
          .then((f) => f?.pages.getPageMode())
          .catch(() => {})
          .then(turn.end);
      }
    },
    letGo,
    close() {
      closed = true;
      letGo();
    },
  };
}

/** A picture file, decoded, the right way up. (Safari before 16.4, which is also the first with an OffscreenCanvas, leaves a
 * photo on its side and cuts a part of it off, unless it goes through an `<img>`.) */
export async function decoded(file: Blob): Promise<ImageBitmap> {
  if (!isAppleWebKit() || 'OffscreenCanvas' in globalThis) return createImageBitmap(file);
  const img = new Image();
  img.src = URL.createObjectURL(file);
  try {
    await img.decode();
    return await createImageBitmap(img);
  } finally {
    URL.revokeObjectURL(img.src);
  }
}

async function openImage(blob: Blob): Promise<ScoreDoc> {
  const bmp = await decoded(blob);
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
      // (a page saved without its paper, see-through: black notes on black in a recording)
      g.fillStyle = '#fff';
      g.fillRect(0, 0, canvas.width, canvas.height);
      g.drawImage(bmp, 0, 0, canvas.width, canvas.height);
      return true;
    },
    letGo: () => {},
    close: () => bmp.close(),
  };
}
