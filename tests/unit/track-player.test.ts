// What plays a backing track is loaded when the first one is there (src/media/stretch.ts): a site that cannot be reached
// just then is no fault of the file.

import { beforeEach, expect, it, vi } from 'vitest';

const net = vi.hoisted(() => ({ away: false }));
vi.mock('signalsmith-stretch', () => {
  if (net.away) throw new TypeError('Failed to fetch dynamically imported module');
  return { default: async () => ({}) };
});

let decoded = 0;
const ctx = {
  decodeAudioData: async () => {
    decoded++;
    throw new DOMException('Unable to decode audio data', 'EncodingError');
  },
} as unknown as AudioContext;

let stretch: typeof import('../../src/media/stretch.ts');
beforeEach(async () => {
  vi.resetModules();
  stretch = await import('../../src/media/stretch.ts');
  net.away = true;
});
const open = () =>
  stretch.StretchPlayer.create(ctx, new ArrayBuffer(8), {} as AudioNode).then(
    () => null,
    (e: Error) => e,
  );

it('the player that did not come is told apart from a file that does not play, and no track is decoded for nothing', async () => {
  expect(await open()).toBeInstanceOf(stretch.NotLoaded);
  expect(decoded).toBe(0);
  net.away = false;
  vi.resetModules();
  stretch = await import('../../src/media/stretch.ts');
  expect((await open())!.name).toBe('EncodingError');
});
