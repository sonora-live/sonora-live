// The blurred background (src/media/blur.ts): when it gives up because the device is too slow, and when it must not.
// The segmentation, the canvas and the frame timer are stand-ins; the clock is the test's.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let tick = (): void => {};
vi.mock('../../src/media/ticker.ts', () => ({
  canvasTrack: () => ({ track: { stop() {} }, frame: () => {} }),
  workerTicker: (_: number, fn: () => void) => ((tick = fn), () => {}),
}));

let now = 0;
/** how long the page is held by one mask, ms; by the first one of a segmenter, longer by this */
let maskMs = 0;
let firstMs = 0;
/** the masks are made beside the page, which is not held by them */
let beside = false;
let waits: { at: number; go: () => void }[] = [];
const page = Object.assign(new EventTarget(), {
  hidden: false,
  createElement: () => (made.push(element()), made.at(-1)),
  querySelectorAll: () => [],
});
/** the videos and canvases outside the page */
const made: ReturnType<typeof element>[] = [];
/** what this browser's canvas can be drawn with */
let draws = ['2d', 'webgl'];
const anything = new Proxy({}, { get: () => () => {}, set: () => true });
const element = () => ({
  paused: false,
  srcObject: undefined as unknown,
  width: 0,
  height: 0,
  getContext: (kind: string) => (draws.includes(kind) ? anything : null),
  async play() {
    this.paused = false;
  },
  readyState: 4,
  videoWidth: 640,
  videoHeight: 360,
});

/** masks with somebody in them */
let masks = 0;
/** how often the segmentation was started */
let started = 0;
/** every mask fails */
let failing = false;
/** the graphics are taken away again with the first mask of each */
let taken = false;
/** the canvases of the segmenters started: their graphics can go (from then on, as the real one: empty masks) */
class Canvas {
  static all: Canvas[] = [];
  lost = false;
  constructor() {
    Canvas.all.push(this);
  }
  getContext = () => ({ isContextLost: () => this.lost });
}
class Segmentation {
  private done: (r: unknown) => void = () => {};
  private h: { m?: Canvas } = {};
  private first = true;
  setOptions() {}
  onResults(f: (r: unknown) => void) {
    this.done = f;
  }
  async initialize() {
    started++;
    this.h.m = new Canvas();
  }
  async close() {}
  async send() {
    if (failing) throw new Error('no mask');
    const takes = maskMs + (this.first ? firstMs : 0);
    this.first = false;
    if (beside) await new Promise<void>((go) => waits.push({ at: now + takes, go }));
    else now += takes;
    if (taken) this.h.m!.lost = true;
    if (!this.h.m!.lost) masks++;
    this.done({ segmentationMask: { width: 256, height: 144 } });
  }
}

beforeEach(() => {
  now = 1000;
  maskMs = 10;
  firstMs = 0;
  beside = false;
  waits = [];
  taken = false;
  page.hidden = false;
  draws = ['2d', 'webgl'];
  started = 0;
  failing = false;
  masks = 0;
  Canvas.all = [];
  vi.resetModules();
  vi.stubGlobal('HTMLCanvasElement', Canvas);
  vi.stubGlobal('window', { SelfieSegmentation: Segmentation });
  vi.stubGlobal('document', page);
  vi.stubGlobal('MediaStream', class {});
  vi.spyOn(performance, 'now').mockImplementation(() => now);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** the camera, blurred from now on; how often it gave up */
async function begun() {
  const { Blurred } = await import('../../src/media/blur.ts');
  const camera = { getSettings: () => ({ width: 640, height: 360, frameRate: 30 }) };
  const b = await Blurred.create(camera as unknown as MediaStreamTrack);
  const seen = { gaveUp: 0, stop: () => b.stop() };
  b.onTooSlow = () => seen.gaveUp++;
  return seen;
}

/** the same, after ten seconds that went well */
async function blurred() {
  const seen = await begun();
  await frames(300);
  expect(seen.gaveUp).toBe(0);
  return seen;
}

async function frames(n: number): Promise<void> {
  for (let i = 0; i < n; i++) {
    now += 33;
    for (const w of waits) if (w.at <= now) w.go();
    waits = waits.filter((w) => w.at > now);
    tick();
    await Promise.resolve();
    await Promise.resolve();
  }
}

const look = (hidden: boolean) => {
  page.hidden = hidden;
  page.dispatchEvent(new Event('visibilitychange'));
};

describe('the background stays blurred', () => {
  it('when the laptop was closed for a minute', async () => {
    const seen = await blurred();
    now += 60_000;
    await frames(300);
    expect(seen.gaveUp).toBe(0);
  });

  it('when a phone looked at another app for some seconds, whichever comes first afterwards', async () => {
    for (const first of ['the page is told', 'a frame']) {
      const seen = await blurred();
      look(true);
      await frames(30);
      now += 5000;
      if (first === 'a frame') {
        page.hidden = false;
        await frames(1);
      }
      look(false);
      await frames(300);
      expect(seen.gaveUp, first).toBe(0);
    }
  });
});

describe('a camera started again and again, all day', () => {
  it('two segmenters do, for as many starts (the library keeps each for as long as the page is open)', async () => {
    let last = await blurred();
    for (let i = 0; i < 50; i++) {
      // (the new one is there before the old one stops)
      const next = await blurred();
      last.stop();
      last = next;
    }
    expect(started).toBe(2);
    // blur turned off, and on again
    last.stop();
    last.stop();
    await blurred();
    await blurred();
    expect(started).toBe(2);
  });

  it('whose graphics are gone for a while (the laptop slept): the person is seen again by itself, and it is not used again', async () => {
    const seen = await blurred();
    Canvas.all[0].lost = true;
    draws = ['2d'];
    await frames(60);
    masks = 0;
    await frames(300);
    expect([masks, started]).toEqual([0, 1]);
    draws = ['2d', 'webgl'];
    await frames(300);
    expect(masks).toBeGreaterThan(20);
    seen.stop();
    // gone while no camera was on
    Canvas.all[1].lost = true;
    masks = 0;
    await blurred();
    expect(masks).toBeGreaterThan(20);
    expect([started, seen.gaveUp]).toEqual([3, 0]);
  });

  it('whose graphics a phone takes away for as long as one looks at another app: not one after another', async () => {
    const seen = await blurred();
    look(true);
    Canvas.all[0].lost = true;
    taken = true;
    await frames(3000);
    expect(started).toBe(1);
    // back, and they are gone again at once, for whatever reason
    look(false);
    await frames(3000);
    expect(started).toBe(2);
    // the app looked at again, and all is well
    taken = false;
    look(true);
    look(false);
    masks = 0;
    await frames(300);
    expect(masks).toBeGreaterThan(20);
    expect([started, seen.gaveUp]).toEqual([3, 0]);
  });

  it('that work for a moment and are gone again: one a minute at most', async () => {
    const seen = await blurred();
    for (let i = 0; i < 180; i++) {
      Canvas.all.at(-1)!.lost = true;
      await frames(30);
    }
    expect(started).toBeLessThanOrEqual(5);
    expect(seen.gaveUp).toBe(0);
  });

  it('on a computer slow to start, whose graphics are gone once: it is given the time it had at the beginning', async () => {
    firstMs = 2500;
    const seen = await blurred();
    Canvas.all[0].lost = true;
    await frames(600);
    expect([started, seen.gaveUp]).toEqual([2, 0]);
  });

  it('whose masks all fail: another one, once; it does not start for ever', async () => {
    const seen = await blurred();
    failing = true;
    await frames(60);
    expect(started).toBe(2);
    await frames(60);
    expect(seen.gaveUp).toBeGreaterThan(0);
    expect(started).toBe(2);
    seen.stop();
    // (nor are they used again)
    failing = false;
    await blurred();
    expect(started).toBe(3);
  });
});

describe('the lesson comes first', () => {
  it('a mask that holds the page for three seconds: given up', async () => {
    const seen = await blurred();
    maskMs = 3000;
    await frames(10);
    expect(seen.gaveUp).toBeGreaterThan(0);
  });

  it('masks that take a third of a second each: given up, though no frame is late', async () => {
    for (beside of [false, true]) {
      const seen = await blurred();
      maskMs = 300;
      await frames(300);
      expect(seen.gaveUp, beside ? 'beside the page' : 'holding it').toBeGreaterThan(0);
      seen.stop();
      maskMs = 10;
    }
  });

  it.each([
    [3000, 'may take its time', false],
    [6000, 'says it all with six seconds', true],
  ])('the first mask, of %i ms, %s', async (ms, _, givenUp) => {
    beside = true;
    firstMs = ms;
    const seen = await begun();
    await frames(300);
    expect(seen.gaveUp > 0).toBe(givenUp);
  });

  it('masks that hold it for twelve seconds, again and again: given up at the second', async () => {
    const seen = await blurred();
    now += 12_000;
    await frames(30);
    now += 12_000;
    await frames(1);
    expect(seen.gaveUp).toBeGreaterThan(0);
  });

  it('three short stalls in ten seconds: given up', async () => {
    const seen = await blurred();
    for (let i = 0; i < 3; i++) {
      now += 500;
      await frames(30);
    }
    expect(seen.gaveUp).toBeGreaterThan(0);
  });
});

it('after a call, which pauses every video of the page: the others see the person move again, and no camera that was ended', async () => {
  const { wakePictures } = await import('../../src/media/pictures.ts');
  made.length = 0;
  const ended = await begun();
  const before = made.filter((v) => v.srcObject);
  ended.stop();
  await begun();
  const camera = made.filter((v) => v.srcObject);
  expect(camera).toHaveLength(1);
  for (const v of made) v.paused = true;
  wakePictures();
  expect(camera[0].paused).toBe(false);
  expect(before[0].paused).toBe(true);
});

it('without graphics acceleration it is not even tried (it would stop the whole page with an alert)', async () => {
  draws = ['2d'];
  await expect(blurred()).rejects.toThrow('no WebGL');
  expect(started).toBe(0);
});
