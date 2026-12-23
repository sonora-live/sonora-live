// The blurred background (src/media/blur.ts): when it gives up because the device is too slow, and when it must not.
// The segmentation, the canvas and the frame timer are stand-ins; the clock is the test's.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let tick = (): void => {};
vi.mock('../../src/media/ticker.ts', () => ({
  canvasTrack: () => ({ track: { stop() {} }, frame: () => {} }),
  workerTicker: (_: number, fn: () => void) => ((tick = fn), () => {}),
}));

let now = 0;
/** how long the page is held by one mask, ms */
let maskMs = 0;
const page = Object.assign(new EventTarget(), { hidden: false, createElement: () => element() });
/** what this browser's canvas can be drawn with */
let draws = ['2d', 'webgl'];
const anything = new Proxy({}, { get: () => () => {}, set: () => true });
const element = () => ({
  width: 0,
  height: 0,
  getContext: (kind: string) => (draws.includes(kind) ? anything : null),
  play: async () => {},
  readyState: 4,
  videoWidth: 640,
  videoHeight: 360,
});

/** how often the segmentation was started */
let started = 0;
class Segmentation {
  private done: (r: unknown) => void = () => {};
  setOptions() {}
  onResults(f: (r: unknown) => void) {
    this.done = f;
  }
  async initialize() {
    started++;
  }
  async close() {}
  async send() {
    now += maskMs;
    this.done({ segmentationMask: { width: 256, height: 144 } });
  }
}

beforeEach(() => {
  now = 1000;
  maskMs = 10;
  page.hidden = false;
  draws = ['2d', 'webgl'];
  started = 0;
  vi.stubGlobal('window', { SelfieSegmentation: Segmentation });
  vi.stubGlobal('document', page);
  vi.stubGlobal('MediaStream', class {});
  vi.spyOn(performance, 'now').mockImplementation(() => now);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** the camera, blurred for ten seconds; how often it gave up since */
async function blurred() {
  const { Blurred } = await import('../../src/media/blur.ts');
  const camera = { getSettings: () => ({ width: 640, height: 360, frameRate: 30 }) };
  const b = await Blurred.create(camera as unknown as MediaStreamTrack);
  const seen = { gaveUp: 0 };
  b.onTooSlow = () => seen.gaveUp++;
  await frames(300);
  expect(seen.gaveUp).toBe(0);
  return seen;
}

async function frames(n: number): Promise<void> {
  for (let i = 0; i < n; i++) {
    now += 33;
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

describe('the lesson comes first', () => {
  it('a mask that holds the page for three seconds: given up', async () => {
    const seen = await blurred();
    maskMs = 3000;
    await frames(10);
    expect(seen.gaveUp).toBeGreaterThan(0);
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

it('without graphics acceleration it is not even tried (it would stop the whole page with an alert)', async () => {
  draws = ['2d'];
  await expect(blurred()).rejects.toThrow('no WebGL');
  expect(started).toBe(0);
});
