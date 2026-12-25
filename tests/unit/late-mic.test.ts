// Firefox on Linux: the microphone is late for good after a moment in which the computer stood still (src/media/late-mic.ts).

import { describe, expect, it } from 'vitest';
import { LateMic } from '../../src/media/late-mic.ts';

/** A lesson of so many seconds. `stood`: how long all has stood still by then (ms); `loses`: what a sound card is slower
 * than the computer, ms a minute. Returns when the microphone was found to be late. */
function lesson(
  seconds: number,
  stood: (s: number) => number,
  { loses = 0, mic = (_: number): object | null => one } = {},
) {
  const late = new LateMic();
  const found: number[] = [];
  let seed = 11;
  for (let s = 0; s < seconds; s++) {
    seed = (seed * 48_271) % 2_147_483_647;
    // (the clock goes on 10 to 20 ms at a time; now and then the page is busy, and it is older)
    const wobble = (seed % 20) + (seed % 13 === 0 ? 300 : 0);
    const page = 5000 + s * 1000;
    if (late.look(mic(s), page - 5000 - stood(s) - (loses * s) / 60 - wobble, page)) found.push(s);
  }
  return found;
}
const one = {};
const other = {};

describe('the microphone in Firefox on Linux', () => {
  it('all stood still for a tenth of a second: it is known within some seconds, once', () => {
    const found = lesson(600, (s) => (s >= 100 ? 120 : 0));
    expect(found).toHaveLength(1);
    expect(found[0]).toBeGreaterThanOrEqual(100);
    expect(found[0]).toBeLessThan(110);
  });

  it('nothing stood still, for two hours: it is left alone, though the sound card is slower than the computer', () => {
    expect(lesson(7200, () => 0, { loses: 6 })).toEqual([]);
  });

  it('it stands still for being opened, or the sound was paused: that is no lateness', () => {
    expect(lesson(120, (s) => (s >= 61 ? 150 : 0), { mic: (s) => (s < 60 ? one : other) })).toEqual([]);
    expect(lesson(120, (s) => (s >= 65 ? 5000 : 0), { mic: (s) => (s < 60 || s > 65 ? one : null) })).toEqual([]);
  });

  it('it stands still again a moment later: that is put right too, a minute after the first time', () => {
    const found = lesson(300, (s) => (s >= 115 ? 240 : s >= 100 ? 120 : 0));
    expect(found).toHaveLength(2);
    expect(found[1] - found[0]).toBeLessThan(65);
  });

  it('a computer that stands still again and again: not more than one gap a minute because of it', () => {
    const found = lesson(600, (s) => 100 * Math.floor(s / 10));
    expect(found.length).toBeGreaterThan(5);
    expect(found.length).toBeLessThanOrEqual(10);
  });
});
