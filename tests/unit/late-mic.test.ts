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

  it('it stood still while the lesson began, with one look before it (two real ones): known at once, and only once', () => {
    // what the clock of the sound was behind the page's, second by second from when the two were connected
    const real = [
      [17, 93, 76, 80, 84, 78, 87, 88, 75, 80, 85, 91, 78, 87, 92, 78, 82, 86, 92, 76, 80, 85, 77, 81, 86, 96, 81, 89],
      [
        3, 99, 101, 88, 89, 96, 97, 101, 91, 97, 104, 91, 97, 101, 86, 89, 97, 100, 85, 89, 94, 100, 90, 95, 96, 88, 92,
        96,
      ],
    ];
    for (const behind of real) {
      const late = new LateMic();
      late.opened(one, -1000, true);
      const found: number[] = [];
      // (the second after it was opened does not count)
      behind.forEach((ms, s) => late.look(one, s * 1000 - ms, s * 1000) && found.push(s));
      expect(found).toHaveLength(1);
      expect(found[0]).toBeLessThanOrEqual(4);
    }
  });

  it('opened before any sound ran: it is late from the start, and a stop a moment later does not wait for a minute', () => {
    const late = new LateMic();
    late.opened(one, 0, false);
    let mic = one;
    const found: number[] = [];
    for (let s = 0; s < 120; s++)
      if (late.look(mic, s * 1000 - (s >= 12 ? 120 : 0), s * 1000)) {
        found.push(s);
        mic = {};
      }
    expect(found).toHaveLength(2);
    expect(found[0]).toBe(1);
    expect(found[1]).toBeLessThan(20);
  });

  it('nothing stood still, for two hours: it is left alone, though the sound card is slower than the computer', () => {
    expect(lesson(7200, () => 0, { loses: 6 })).toEqual([]);
  });

  it('it stands still for being opened, or the sound was paused: that is no lateness', () => {
    expect(lesson(120, (s) => (s >= 61 ? 150 : 0), { mic: (s) => (s < 60 ? one : other) })).toEqual([]);
    expect(lesson(120, (s) => (s >= 65 ? 5000 : 0), { mic: (s) => (s < 60 || s > 65 ? one : null) })).toEqual([]);
  });

  it('the sound output stands for four seconds with each microphone that is opened: once more, with the output kept awake', () => {
    const late = new LateMic();
    let mic = { from: 0 };
    let stood = 0;
    late.opened(mic, 0, false);
    const found: number[] = [];
    const slept: boolean[] = [];
    for (let s = 0; s < 900; s++) {
      // (what one computer's clock did, second by second. Kept awake it would not; it does all the same: that is all there is)
      stood += [0, 388, 1000, 968, 1003, 492][s - mic.from] ?? 0;
      // and that one stood still by itself as well, much later
      if (s === 600) stood += 150;
      if (!late.look(mic, s * 1000 - stood, s * 1000)) continue;
      found.push(s);
      slept.push(late.sleeps);
      mic = { from: s };
      late.opened(mic, s * 1000 + 100, true);
    }
    expect(slept).toEqual([false, true, true]);
    expect(found[0]).toBeLessThan(3);
    expect(found[1]).toBeLessThan(10);
    expect(found[2]).toBeGreaterThanOrEqual(600);
    expect(found[2]).toBeLessThan(610);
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
