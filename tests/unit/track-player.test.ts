// What plays a backing track is loaded when the first one is there (src/media/stretch.ts): a site that cannot be reached
// just then is no fault of the file.

import { beforeEach, expect, it, vi } from 'vitest';

const net = vi.hoisted(() => ({ away: false, node: {} as object }));
vi.mock('signalsmith-stretch', () => {
  if (net.away) throw new TypeError('Failed to fetch dynamically imported module');
  return { default: async () => net.node };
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

it('a track taken away while it plays fades out; at rest it is gone at once', async () => {
  vi.useFakeTimers();
  net.away = false;
  const done: string[] = [];
  net.node = {
    connect: (to: object) => to,
    disconnect: () => done.push('cut'),
    schedule: async () => {},
    addBuffers: async () => 0,
    dropBuffers: async () => {},
    configure: async () => {},
    latency: async () => 0.1,
    port: { close() {} },
  };
  const gain = { setTargetAtTime: (to: number) => done.push(`to ${to}`) };
  const sound = {
    currentTime: 1,
    getOutputTimestamp: () => ({ contextTime: 1, performanceTime: performance.now() + 1 }),
    decodeAudioData: async () => ({ duration: 9, numberOfChannels: 1, getChannelData: () => new Float32Array(9) }),
    createGain: () => ({ gain, connect() {}, disconnect() {} }),
  } as unknown as AudioContext;
  const track = () => stretch.StretchPlayer.create(sound, new ArrayBuffer(8), {} as AudioNode);
  (await track()).dispose();
  expect(done.splice(0)).toEqual(['cut']);
  const p = await track();
  p.play(performance.now(), 0, 1, 0, null);
  p.dispose();
  expect(done).toEqual(['to 0']);
  vi.advanceTimersByTime(100);
  expect(done).toEqual(['to 0', 'cut']);
  vi.useRealTimers();
});
