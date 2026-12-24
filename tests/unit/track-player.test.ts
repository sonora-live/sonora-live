// What plays a backing track is loaded when the first one is there (src/media/stretch.ts): a site that cannot be reached
// just then is no fault of the file.

import { beforeEach, expect, it, vi } from 'vitest';

const net = vi.hoisted(() => ({ away: false }));
vi.mock('signalsmith-stretch', () => {
  if (net.away) throw new TypeError('Failed to fetch dynamically imported module');
  return { default: async () => ({}) };
});

const context = (decodes: boolean) =>
  ({
    decodeAudioData: async () => {
      if (!decodes) throw new DOMException('Unable to decode audio data', 'EncodingError');
      return { numberOfChannels: 2, duration: 1 };
    },
  }) as unknown as AudioContext;

let stretch: typeof import('../../src/media/stretch.ts');
beforeEach(async () => {
  vi.resetModules();
  stretch = await import('../../src/media/stretch.ts');
  net.away = true;
});
const open = (ctx: AudioContext) =>
  stretch.StretchPlayer.create(ctx, new ArrayBuffer(8), {} as AudioNode).then(
    () => null,
    (e: Error) => e,
  );

it('the player that did not come is told apart from a file that does not play', async () => {
  expect(await open(context(true))).toBeInstanceOf(stretch.NotLoaded);
  // (another try would not help that file)
  expect((await open(context(false)))!.name).toBe('EncodingError');
});
