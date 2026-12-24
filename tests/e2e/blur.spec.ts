// The blurred background as it is sent, in browsers whose canvas has filters and in those whose has none (Safari). The
// segmentation is a stand-in that sees nobody: the whole picture is background. (The real one: lesson.spec.ts, and the
// last one here.)

import { expect, test } from '@playwright/test';
import { closeAll, media } from './media.ts';
import { enter, Q } from './people.ts';

test.afterEach(closeAll);

for (const filters of [true, false])
  test(`the room cannot be recognised behind one, in a browser ${filters ? 'with' : 'without'} canvas filters`, async ({
    browser,
  }) => {
    const ctx = await browser.newContext({ permissions: media() });
    await ctx.addInitScript((filters) => {
      if (!filters) delete (CanvasRenderingContext2D.prototype as { filter?: string }).filter;
      localStorage.setItem('sonora.settings.v1', JSON.stringify({ name: 'Clara', blur: true }));
      const nobody = document.createElement('canvas');
      nobody.width = 256;
      nobody.height = 144;
      nobody.getContext('2d');
      type Result = { segmentationMask: HTMLCanvasElement };
      class Segmentation {
        private done: (r: Result) => void = () => {};
        setOptions() {}
        onResults(f: (r: Result) => void) {
          this.done = f;
        }
        async initialize() {}
        async close() {}
        async send() {
          this.done({ segmentationMask: nobody });
        }
      }
      Object.assign(window, { SelfieSegmentation: Segmentation });
    }, filters);
    const p = await ctx.newPage();
    await p.goto(`/${Q}`);
    await enter(p);
    /** a picture's sharpest edge (the largest step of brightness between two points next to each other), and how bright
     * it is on the whole */
    const look = (which: 'video' | 'sentVideo') =>
      p.evaluate(async (which) => {
        type M = Record<string, { value: MediaStreamTrack | null }>;
        const track = (window as unknown as { sonora: { media: M } }).sonora.media[which].value;
        if (!track) return { edge: -1, light: -1 };
        const v = document.createElement('video');
        v.muted = true;
        v.srcObject = new MediaStream([track]);
        await v.play();
        const c = document.createElement('canvas');
        c.width = v.videoWidth;
        c.height = v.videoHeight;
        const g = c.getContext('2d')!;
        g.drawImage(v, 0, 0);
        const { data } = g.getImageData(0, 0, c.width, c.height);
        let edge = 0;
        let light = 0;
        for (let i = 0; i < data.length - 4; i += 4) {
          light += data[i + 1];
          if ((i / 4 + 1) % c.width) edge = Math.max(edge, Math.abs(data[i + 1] - data[i + 5]));
        }
        return { edge, light: light / (data.length / 4) };
      }, which);
    const blur = () =>
      p.evaluate(
        () => (window as unknown as { sonora: { media: { blur: { value: string } } } }).sonora.media.blur.value,
      );
    await expect.poll(blur).toBe('on');
    const [room, sent] = [await look('video'), await look('sentVideo')];
    console.log('in the room', room, 'as sent', sent);
    expect(room.edge).toBeGreaterThan(60);
    expect(sent.edge).toBeLessThan(room.edge / 6);
    // it is the room, not an empty picture (Firefox's fake camera shows one plain colour: no edge is left of it)
    expect(Math.abs(sent.light - room.light)).toBeLessThan(25);
  });

test('the camera turned off and on, and the graphics lost for a moment: the real segmentation is started once, and once again', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ permissions: media() });
  await ctx.addInitScript(() => {
    localStorage.setItem('sonora.settings.v1', JSON.stringify({ name: 'Clara', blur: true }));
    // (each segmentation keeps its graphics; those only asked for to see whether there are any are given back at once)
    const w = window as unknown as { graphics: Set<WebGL2RenderingContext> };
    w.graphics = new Set();
    const { getContext } = HTMLCanvasElement.prototype;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, ...a: [string]) {
      const g = getContext.apply(this, a);
      if (a[0] === 'webgl2' && g) w.graphics.add(g as WebGL2RenderingContext);
      return g;
    } as typeof getContext;
  });
  const p = await ctx.newPage();
  await p.goto(`/${Q}`);
  await enter(p);
  type W = {
    graphics: Set<WebGL2RenderingContext>;
    sonora: { media: { blur: { value: string }; setCamOn(on: boolean): Promise<void> } };
  };
  const blur = () => p.evaluate(() => (window as unknown as W).sonora.media.blur.value);
  const working = () =>
    p.evaluate(() => [...(window as unknown as W).graphics].filter((g) => !g.isContextLost()).length);
  await expect.poll(blur, { timeout: 30_000 }).not.toBe('starting');
  test.skip((await blur()) !== 'on', 'no graphics here, or too slow');
  for (let i = 0; i < 5; i++) {
    for (const on of [false, true]) await p.evaluate((on) => (window as unknown as W).sonora.media.setCamOn(on), on);
    await expect.poll(blur).toBe('on');
  }
  expect(await working()).toBe(1);
  await p.evaluate(() => {
    for (const g of (window as unknown as W).graphics) g.getExtension('WEBGL_lose_context')?.loseContext();
  });
  await expect.poll(working, { timeout: 30_000 }).toBe(1);
  expect(await blur()).toBe('on');
});
