// A score leafed through quickly: each page is given up half way, for the next one (src/media/pdf.ts).

import { afterEach, expect, it, vi } from 'vitest';
import type { pdfDoc as PdfDoc } from '../../src/media/pdf.ts';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

/** pdf.js, as `InternalRenderTask` of 6.4 does it: a step at each frame of the screen; `cancel()` takes the frame back. */
function pretendPdf() {
  const waiting = new Set<unknown>();
  const frames = new Map<number, () => void>();
  let n = 0;
  const win = {
    devicePixelRatio: 2,
    requestAnimationFrame: (f: () => void) => (frames.set(++n, f), n),
    cancelAnimationFrame: (id: number) => frames.delete(id),
  };
  const canvas = () => ({ width: 0, height: 0, getContext: () => ({ drawImage() {} }) });
  vi.stubGlobal('window', win);
  vi.stubGlobal('devicePixelRatio', 2);
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  vi.stubGlobal('document', {
    hidden: false,
    documentElement: {},
    createElement: canvas,
    addEventListener: (type: string, f: unknown, o?: { signal?: AbortSignal }) => {
      if (type !== 'visibilitychange') return;
      waiting.add(f);
      o?.signal?.addEventListener('abort', () => waiting.delete(f));
    },
    removeEventListener: (_: string, f: unknown) => waiting.delete(f),
  });
  const page = {
    getViewport: ({ scale }: { scale: number }) => ({ width: 595 * scale, height: 842 * scale }),
    cleanup() {},
    render() {
      const { promise, resolve, reject } = Promise.withResolvers<void>();
      let frame = 0;
      let steps = 20;
      const task = {
        promise,
        onContinue: null as ((goOn: () => void) => void) | null,
        cancel() {
          win.cancelAnimationFrame(frame);
          reject(new Error('cancelled'));
        },
      };
      const next = () => {
        frame = win.requestAnimationFrame(() => (--steps ? goOn() : resolve()));
      };
      const goOn = () => (task.onContinue ? task.onContinue(next) : next());
      queueMicrotask(goOn);
      return task;
    },
  };
  const opened = {
    pages: { numPages: 100, getPage: async () => page, getPageMode: async () => null },
    lacks: () => undefined,
    close() {},
  };
  const frame = () => {
    const now = [...frames.values()];
    frames.clear();
    for (const f of now) f();
  };
  return {
    waiting,
    frame,
    canvas: canvas() as never,
    open: (async () => opened) as never as Parameters<typeof PdfDoc>[0],
  };
}
const settle = async () => {
  for (let i = 0; i < 30; i++) await Promise.resolve();
};

it('leafed through quickly to the page one is at: nothing is kept of the pages passed', async () => {
  const { waiting, frame, canvas, open } = pretendPdf();
  const { pdfDoc } = await import('../../src/media/pdf.ts');
  const doc = await pdfDoc(open);
  const drawn: Promise<boolean>[] = [];
  for (let i = 0; i < 40; i++) {
    drawn.push(doc.render(i, canvas, 800));
    await settle();
  }
  // (the one stayed at waits for its next step, and for the page to be hidden meanwhile)
  expect(waiting.size).toBe(1);
  for (let i = 0; i < 40; i++) {
    frame();
    await settle();
  }
  expect((await Promise.all(drawn)).filter(Boolean)).toHaveLength(1);
  expect(waiting.size).toBe(0);
  doc.close();
});
