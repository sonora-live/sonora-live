// The noise reduction's audio-thread processor (src/media/denoise.worklet.ts), run here block by block: a stereo sound
// stays one, and a microphone with one channel, which arrives as two that are the same, costs no more than one.

import { beforeAll, expect, it, vi } from 'vitest';
import { ChannelDenoiser } from '../../src/media/denoise-core.ts';

const FRAME = 128;
let Processor: new () => { process(i: Float32Array[][], o: Float32Array[][]): boolean };

beforeAll(async () => {
  const g = globalThis as Record<string, unknown>;
  g.AudioWorkletProcessor = class {
    port = { onmessage: null, postMessage: () => {} };
  };
  g.registerProcessor = (_: string, ctor: typeof Processor) => (Processor = ctor);
  await import('../../src/media/denoise.worklet.ts');
});

const tone = (hz: number, at: number) =>
  Float32Array.from({ length: FRAME }, (_, i) => 0.3 * Math.sin((2 * Math.PI * hz * (at + i)) / 48_000));

/** what comes out of each side in the second after the first, and how often a channel was cleaned */
function run(left: number, right: number) {
  const cleaned = vi.spyOn(ChannelDenoiser.prototype, 'process');
  const p = new Processor();
  const out = [new Float32Array(FRAME), new Float32Array(FRAME)];
  const heard: [number[], number[]] = [[], []];
  const blocks = 700;
  for (let k = 0; k < blocks; k++) {
    p.process([[tone(left, k * FRAME), tone(right, k * FRAME)]], [out]);
    if (k > blocks / 2) for (const side of [0, 1]) heard[side].push(...out[side]);
  }
  const times = cleaned.mock.calls.length / blocks;
  cleaned.mockRestore();
  return { heard, times };
}

it('a microphone with one channel is heard on both sides, for the work of one', () => {
  const { heard, times } = run(440, 440);
  expect(times).toBe(1);
  expect(Math.max(...heard[0])).toBeGreaterThan(0.05);
  expect(heard[1]).toEqual(heard[0]);
});

it('a stereo sound keeps its two sides', () => {
  const { heard, times } = run(440, 660);
  expect(times).toBe(2);
  expect(Math.max(...heard[1])).toBeGreaterThan(0.05);
  const apart = heard[0].reduce((s, v, i) => s + Math.abs(v - heard[1][i]), 0) / heard[0].length;
  expect(apart).toBeGreaterThan(0.05);
});
