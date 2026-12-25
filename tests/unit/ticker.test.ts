// Pictures drawn here as a video (src/media/ticker.ts).

import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

/** What the canvas is asked for when a video is made of it. */
async function asked(userAgent: string): Promise<unknown[]> {
  vi.stubGlobal('navigator', { userAgent });
  const { canvasTrack } = await import('../../src/media/ticker.ts');
  const captureStream = vi.fn(() => ({ getVideoTracks: () => [{}] }));
  canvasTrack({ captureStream } as unknown as HTMLCanvasElement);
  return captureStream.mock.calls[0];
}

it('a recording made in Firefox has all of its pictures: it is not told how many a second, or it leaves out a third', async () => {
  expect(await asked('Mozilla/5.0 (X11; Linux x86_64; rv:146.0) Gecko/20100101 Firefox/146.0')).toEqual([]);
});

it('in Chrome each picture is handed over when it is drawn, in a tab in the background as well', async () => {
  expect(await asked('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/143.0.0.0 Safari/537.36')).toEqual([0]);
});
