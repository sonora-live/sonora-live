// The pages of a score: opened quickly, the right one shown, and saved with the ink where it was drawn.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PDFDocument, PDFName, degrees } from 'pdf-lib';
import { onPaper, shown } from '../../src/media/pdf-export.ts';
import { pdfDoc, type PdfPages } from '../../src/media/pdf.ts';
import { pixelRatio } from '../../src/media/canvas-size.ts';
import { lazy } from '../../src/media/lazy.ts';

describe('a page saved with its ink', () => {
  // each corner of the page as seen, and where pdf.js shows it: the ink's picture must be laid with the same corners
  it('has it where it was drawn, on pages that are turned, cropped, or both', async () => {
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const src = await PDFDocument.create();
    const crops: (null | [number, number, number, number])[] = [null, [50, 100, 400, 600], [-20, 30, 900, 500]];
    for (const crop of crops)
      for (const r of [0, 90, 180, 270]) {
        const p = src.addPage([595, 842]);
        p.setRotation(degrees(r));
        if (crop) p.setCropBox(...crop);
      }
    // (a box is any two opposite corners)
    const corners = [
      [0, 842, 595, 0],
      [595, 842, 0, 0],
    ];
    for (const c of corners) src.addPage([595, 842]).node.set(PDFName.of('MediaBox'), src.context.obj(c));
    const bytes = await src.save();
    const ours = await PDFDocument.load(bytes);
    const seen = await pdfjs.getDocument({ data: new Uint8Array(bytes), verbosity: 0 }).promise;
    for (let i = 0; i < src.getPageCount(); i++) {
      const page = ours.getPage(i);
      const view = (await seen.getPage(i + 1)).getViewport({ scale: 1 });
      const at = onPaper(shown(page.getCropBox(), page.getMediaBox()), page.getRotation().angle);
      expect([at.width, at.height], `page ${i + 1}`).toEqual([view.width, view.height]);
      // a point of the picture (from its lower left corner), turned with it, on the paper
      const a = (at.degrees * Math.PI) / 180;
      const paper = (x: number, y: number) => [
        at.x + x * Math.cos(a) - y * Math.sin(a),
        at.y + x * Math.sin(a) + y * Math.cos(a),
      ];
      for (const [x, y] of [
        [0, 0],
        [view.width, 0],
        [0, view.height],
        [123, 45],
      ]) {
        const [px, py] = paper(x, y);
        const [vx, vy] = view.convertToViewportPoint(px, py);
        expect(vx, `page ${i + 1}`).toBeCloseTo(x, 3);
        // (the screen counts down from the top)
        expect(view.height - vy, `page ${i + 1}`).toBeCloseTo(y, 3);
      }
    }
  });
});

describe('the page on the screen', () => {
  /** a PDF whose drawing ends when we say */
  function book(shapes: [number, number][]) {
    const asked: number[] = [];
    const draws: { page: number; end: () => void; cancelled: boolean }[] = [];
    /** the worker is at a page: it answers nothing until it is through */
    const worker: { at: Promise<void> | null } = { at: null };
    /** the pages whose pictures are in memory */
    const held = new Set<number>();
    const pages = new Map<number, Awaited<ReturnType<PdfPages['getPage']>>>();
    const pdf: PdfPages = {
      numPages: shapes.length,
      getPage: async (n) => {
        asked.push(n);
        const [w, h] = shapes[n - 1];
        const page = pages.get(n) ?? {
          getViewport: ({ scale }) => ({ width: w * scale, height: h * scale }),
          cleanup: () => held.delete(n),
          render: () => {
            held.add(n);
            let end!: () => void;
            const d = { page: n, end: () => end(), cancelled: false };
            const through = new Promise<void>((r) => (end = r));
            worker.at = through;
            let stop!: (e: Error) => void;
            const promise = new Promise<void>((r, no) => (void through.then(r), (stop = no)));
            draws.push(d);
            return { promise, cancel: () => ((d.cancelled = true), stop(new Error('cancelled'))) };
          },
        };
        pages.set(n, page);
        return page;
      },
      getPageMode: async () => worker.at,
    };
    return { pdf, asked, draws, held };
  }
  const canvas = () => {
    const drawn: string[] = [];
    const c = {
      width: 0,
      height: 0,
      drawn,
      getContext: () => ({ drawImage: (from: { width: number; height: number }) => drawn.push(`${from.width}`) }),
    };
    return c as unknown as HTMLCanvasElement & { drawn: string[] };
  };
  const later = () => new Promise((r) => setTimeout(r));

  beforeEach(() => {
    vi.stubGlobal('document', { createElement: canvas });
    vi.stubGlobal('devicePixelRatio', 1);
  });
  afterEach(() => void vi.unstubAllGlobals());

  it('a book opens after its first page is read, however many it has', async () => {
    const { pdf, asked } = book([[100, 140], ...Array.from({ length: 400 }, () => [140, 100] as [number, number])]);
    const doc = await pdfDoc(async () => ({ pages: pdf, lacks: () => undefined, close: () => {} }));
    expect(asked).toEqual([1]);
    expect(doc.pages).toBe(401);
    // as the first one, until it is known
    expect(doc.aspect(3)).toBeCloseTo(1.4);
    await doc.measure(3);
    expect(doc.aspect(3)).toBeCloseTo(100 / 140);
  });

  it('a scanned book leafed through does not fill the memory: only this page and the one before are kept', async () => {
    const { pdf, draws, held } = book(Array.from({ length: 30 }, () => [100, 140] as [number, number]));
    const doc = await pdfDoc(async () => ({ pages: pdf, lacks: () => undefined, close: () => {} }));
    const c = canvas();
    const show = async (page: number) => {
      const shown = doc.render(page, c, 300);
      await later();
      draws.at(-1)!.end();
      expect(await shown).toBe(true);
    };
    for (let i = 0; i < 30; i++) await show(i);
    expect([...held]).toEqual([29, 30]);
    // turned back; and larger
    await show(28);
    await show(28);
    expect([...held].sort()).toEqual([29, 30]);
  });

  it('turned twice quickly: a slow page does not come back over the one that is shown', async () => {
    const { pdf, draws } = book([
      [100, 140],
      [100, 140],
    ]);
    const doc = await pdfDoc(async () => ({ pages: pdf, lacks: () => undefined, close: () => {} }));
    const c = canvas();
    const slow = doc.render(0, c, 300);
    await later();
    const next = doc.render(1, c, 200);
    await later();
    draws[0].end();
    await later();
    expect(draws.map((d) => [d.page, d.cancelled])).toEqual([
      [1, true],
      [2, false],
    ]);
    draws[1].end();
    expect(await next).toBe(true);
    expect(await slow).toBe(false);
    expect(c.drawn).toEqual(['200']);
    expect(c.width).toBe(200);
  });

  it('a large scan leafed through quickly: of the pages passed on the way none is unpacked, and the one wanted comes next', async () => {
    const { pdf, draws, held } = book(Array.from({ length: 30 }, () => [100, 140] as [number, number]));
    const doc = await pdfDoc(async () => ({ pages: pdf, lacks: () => undefined, close: () => {} }));
    const c = canvas();
    // twelve presses while the first page is still in the worker, which does not hear that it is not wanted any more
    const shown: Promise<boolean>[] = [];
    for (let i = 0; i < 12; i++) {
      shown.push(doc.render(i, c, 300));
      await later();
    }
    expect(draws.map((d) => d.page)).toEqual([1]);
    draws[0].end();
    await later();
    expect(draws.map((d) => d.page)).toEqual([1, 12]);
    draws[1].end();
    expect(await Promise.all(shown)).toEqual([...Array(11).fill(false), true]);
    expect([...held]).toEqual([1, 12]);
  });

  it('the file is opened anew while a page is in the worker: nobody waits for that one any more', async () => {
    const { pdf, draws } = book([
      [100, 140],
      [100, 140],
    ]);
    const doc = await pdfDoc(async () => ({ pages: pdf, lacks: () => undefined, close: () => {} }));
    const c = canvas();
    const [one, two] = [doc.render(0, c, 300), later().then(() => doc.render(1, c, 300))];
    await later();
    await later();
    doc.letGo();
    expect(await Promise.all([one, two])).toEqual([false, false]);
    const again = doc.render(1, c, 300);
    await later();
    expect(draws.map((d) => d.page)).toEqual([1, 2]);
    draws[1].end();
    expect(await again).toBe(true);
  });

  it('drawn without what it needed (the internet was away) is not shown white: it fails, and is read anew next time', async () => {
    const { pdf, draws } = book([[100, 140]]);
    const told: string[] = [];
    let away = true;
    const doc = await pdfDoc(async () => {
      told.push('open');
      const without = away ? 'jbig2.wasm' : undefined;
      return { pages: pdf, lacks: () => without, close: () => void told.push('close') };
    });
    const c = canvas();
    const first = doc.render(0, c, 300);
    await later();
    draws[0].end();
    await expect(first).rejects.toThrow('jbig2.wasm');
    expect([c.drawn, told]).toEqual([[], ['open', 'close']]);
    away = false;
    const again = doc.render(0, c, 300);
    await later();
    draws[1].end();
    expect(await again).toBe(true);
    expect([c.drawn, told]).toEqual([['300'], ['open', 'close', 'open']]);
    doc.close();
    await later();
    expect(told.at(-1)).toBe('close');
  });

  it('after the graphics were reset it is drawn from the file again (a scan kept on the graphics card is white by then)', async () => {
    const { pdf, draws } = book([[100, 140]]);
    const told: string[] = [];
    const doc = await pdfDoc(async () => {
      told.push('open');
      return { pages: pdf, lacks: () => undefined, close: () => void told.push('close') };
    });
    const times = (what: string) => told.filter((x) => x === what).length;
    const c = canvas();
    const show = async () => {
      const shown = doc.render(0, c, 300);
      await later();
      draws.at(-1)!.end();
      return shown;
    };
    await show();
    await show();
    expect(told).toEqual(['open']);
    doc.letGo();
    doc.letGo();
    expect(await show()).toBe(true);
    expect(times('open'), 'opened again').toBe(2);
    // while it is being drawn: nothing is wrong with the page, and it is asked for again
    const cut = doc.render(0, c, 300);
    await later();
    doc.letGo();
    draws.at(-1)!.end();
    expect(await cut).toBe(false);
    expect(await show()).toBe(true);
    doc.close();
    await later();
    expect([times('open'), times('close')]).toEqual([3, 3]);
  });

  it('is as sharp as the screen, until that is more than a browser draws', () => {
    expect(pixelRatio(800, 1100, 2, 16e6)).toBe(2);
    expect(pixelRatio(800, 1100, 4, 16e6)).toBe(3);
    const r = pixelRatio(3200, 4500, 3, 16e6);
    expect(3200 * r * 4500 * r).toBeLessThanOrEqual(16e6 + 1);
  });
});

describe('something loaded when it is first needed', () => {
  it('is loaded once; a failure is not kept', async () => {
    let n = 0;
    let away = true;
    const load = lazy(async () => {
      n++;
      if (away) throw new Error('offline');
      return 'lib';
    });
    await expect(load()).rejects.toThrow('offline');
    away = false;
    expect(await Promise.all([load(), load()])).toEqual(['lib', 'lib']);
    expect(await load()).toBe('lib');
    expect(n).toBe(2);
  });
});
