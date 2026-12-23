// The echo canceller (src/media/aec-core.ts) when the way of the echo changes: another speaker, the volume, headphones
// plugged in or pulled out; while someone plays here or not.

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EchoStage, FRAME } from '../../src/media/aec-core.ts';
import { db, echoOf, hiss, nothing, piece, play, power, SR, TAIL, together, wasm } from './support/sounds.ts';

vi.setConfig({ testTimeout: 120_000 });

describe('the echo comes by another way', () => {
  beforeEach(() => play(7919));

  it('headphones, and the hiss of the microphone: no echo is found in it', () => {
    // (one was, 0.4 s late, after half a minute or so; and all began again)
    for (const who of [2, 4]) {
      play(who);
      const far = piece(40);
      expect(together(far, nothing(far), nothing(far)).delays, `performance ${who}`).toEqual([0]);
    }
  });

  it('headphones pulled out: told of it, it takes the echo out as soon as at the start of the lesson', () => {
    const far = piece(20);
    const echo = echoOf(far, 50, 0.3).map((v, i) => (i < 12 * SR ? 0 : v));
    const s = new EchoStage(wasm, SR, TAIL);
    const out = hiss(echo, 0.0003);
    for (let at = 0; at + FRAME <= out.length; at += FRAME) {
      if (at === Math.ceil((12 * SR) / FRAME) * FRAME) s.again();
      s.process([out.subarray(at, at + FRAME)], far.subarray(at, at + FRAME));
    }
    expect(db(power(echo, 14, 16) / power(out, 14, 16))).toBeGreaterThan(5);
    expect(db(power(echo, 16, 19) / power(out, 16, 19))).toBeGreaterThan(8);
  });

  it('the volume was at zero, and is turned up: nobody tells it, and it finds the echo all the same', () => {
    const far = piece(34);
    const echo = echoOf(far, 50, 0.3).map((v, i) => (i < 12 * SR ? 0 : v));
    expect(together(far, nothing(far), echo).removed(26, 33)).toBeGreaterThan(6);
  });

  it('the sound moves to another speaker while both play: its echo is found, however long they go on', () => {
    const far = piece(26);
    const near = piece(26, { up: 5, late: 0.4, from: 5, to: 22 });
    const moved = echoOf(far, (t) => (t < 9 ? 50 : 400), 1).map((v, i) => v * (i < 9 * SR ? 0.1 : 0.4));
    const { delays, removed } = together(far, near, moved);
    expect(delays.at(-1)).toBeGreaterThan(300);
    expect(removed(23, 25.5)).toBeGreaterThan(8);
  });

  it('the volume is turned up: that is no one playing here, the louder echo is taken out within seconds', () => {
    const far = piece(12);
    const louder = echoOf(far, 50, 1).map((v, i) => v * (i < 6 * SR ? 0.07 : 0.4));
    expect(together(far, new Float32Array(far.length), louder).removed(8.5, 11.5)).toBeGreaterThan(8);
  });

  it('the volume is turned up while the student goes on: the louder echo is taken out all the same', () => {
    for (const k of [0, 1, 2]) {
      play(7919 + k * 1_234_567);
      const far = piece(24);
      const near = piece(24, { up: 5, late: 0.4, from: 8 });
      const louder = echoOf(far, 50, 1).map((v, i) => v * (i < 12 * SR ? 0.05 : 0.17));
      const { delays, removedMeanwhile } = together(far, near, louder);
      expect(delays).toEqual([0]);
      expect(removedMeanwhile(18, 23.5), `performance ${k}`).toBeGreaterThan(7);
    }
  });
});
