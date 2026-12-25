// A lesson is recorded while its sound stands still now and then, or goes by a clock of its own: how much later than it
// seems is what one hears in the file?

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { lateAt, nextLook, SoundClock, type Late } from '../../src/media/sound-clock.ts';

/** the sound comes a block at a time: large ones on some phones */
const BLOCK_MS = 43;

/**
 * A recording of so many minutes. `stood`: at which moments of the
 * lesson the sound stood still, and for how long (s). `drift`: how much slower its clock is (parts in a million).
 */
function record(minutes: number, { stood = [] as [number, number][], drift = 0, block = BLOCK_MS } = {}) {
  const clock = new SoundClock();
  /** how much sound there is at a moment (ms) */
  const sound = (now: number) =>
    stood.reduce((ms, [from, long]) => ms - Math.min(Math.max(0, now - from * 1000), long * 1000), now) *
    (1 - drift / 1e6);
  for (let now = 0; now < minutes * 60_000; now += nextLook()) clock.look(Math.floor(sound(now) / block) * block, now);
  clock.end();
  return { clock, sound };
}

/** The most that anything is off in the file (ms), but for what is within so much of a pause (s). */
function worst(late: Late, sound: (now: number) => number, minutes: number, begun = 0, stood: [number, number][] = []) {
  let most = 0;
  const start = sound(begun);
  for (let now = begun; now < minutes * 60_000 - 1500; now += 70) {
    if (stood.some(([from, long]) => now > from * 1000 - 500 && now < (from + long) * 1000 + 500)) continue;
    const at = sound(now) - start;
    most = Math.max(most, Math.abs(at + lateAt(late, at) - (now - begun)));
  }
  return most;
}

// (the same looks every time)
beforeEach(() => {
  let seed = 7;
  const random = () => (seed = (seed * 16_807) % 2_147_483_647) / 2_147_483_647;
  vi.spyOn(Math, 'random').mockImplementation(random);
  return () => void vi.restoreAllMocks();
});

describe('the clock of the sound, against that of the pictures', () => {
  it('goes with it: there is nothing to put right, also when it is a coarse one', () => {
    expect(record(20).clock.since(0)).toEqual([]);
  });

  it('stands still when headphones are pulled out, and again in a call: what follows is in time', () => {
    const stood: [number, number][] = [
      [61.3, 0.45],
      [200, 38],
      [420.7, 0.3],
      // (and once more, just before one presses Stop)
      [596, 0.5],
    ];
    const { clock, sound } = record(10, { stood });
    const late = clock.since(0);
    // (hardly more than a pause each)
    expect(late.length).toBeLessThan(14);
    expect(worst(late, sound, 10, 0, stood)).toBeLessThan(25);
    expect(worst([], sound, 10, 0, stood)).toBeGreaterThan(38_000);
  });

  it('is slower or faster than the computer’s: after two hours the sound is where it was', () => {
    for (const drift of [80, -80]) {
      const { clock, sound } = record(120, { drift });
      const late = clock.since(0);
      expect(worst(late, sound, 120), `${drift}`).toBeLessThan(25);
      expect(worst([], sound, 120)).toBeGreaterThan(500);
      // (a short list: it is stored with the recording every two seconds)
      expect(late.length).toBeLessThan(100);
    }
  });

  it('was still waking up as the recording began: that is no pause in it', () => {
    const { clock } = record(2, { stood: [[0, 0.8]], block: 10 });
    for (const [, by] of clock.since(0)) expect(Math.abs(by)).toBeLessThan(40);
  });

  it('for the file of someone who came later, counts from there', () => {
    const stood: [number, number][] = [
      [60, 0.6],
      [240, 0.5],
    ];
    const { clock, sound } = record(8, { stood });
    const begun = 120_000;
    const late = clock.since(sound(begun));
    expect(late.length).toBeLessThan(5);
    expect(worst(late, sound, 8, begun, stood)).toBeLessThan(25);
  });
});
