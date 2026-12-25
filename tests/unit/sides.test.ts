// One microphone in an interface with two inputs is heard in both ears, a true stereo sound in stereo (src/media/sides.ts).

import { describe, expect, it } from 'vitest';
import { Sides } from '../../src/media/sides.ts';

/** loudness in dBFS, as energy; never quite the same twice */
let seed = 1;
const db = (x: number) => 10 ** ((x + 1.5 * (((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1)) / 10);

/** `ms` of a sound on both sides (dBFS), sixty times a second */
function hears(s: Sides, from: number, ms: number, left: (t: number) => number, right: (t: number) => number) {
  for (let t = 0; t < ms; t += 16.7) s.hear(db(left(t)), db(right(t)), from + t);
  return s.one;
}
/** speech, or playing: 0.3 s of sound, 0.2 s without */
const speaks = (loud: number, quiet: number) => (t: number) => (t % 500 < 300 ? loud : quiet);

describe('a sound on one side only', () => {
  it.each([-95, -75, -60])('one microphone in input 1, the other input at %i dB', (noise) => {
    const s = new Sides();
    hears(
      s,
      0,
      500,
      () => -70,
      () => noise,
    );
    expect(hears(s, 500, 4000, speaks(-30, -70), () => noise)).toBe(true);
    // softer, for the rest of the lesson
    expect(hears(s, 4500, 60_000, speaks(-42, -70), () => noise)).toBe(true);
  });

  it('it is in input 2', () => {
    const s = new Sides();
    hears(
      s,
      0,
      500,
      () => -90,
      () => -70,
    );
    expect(hears(s, 500, 4000, () => -90, speaks(-25, -70))).toBe(true);
  });

  it('a voice in input 1 and a guitar in input 2: once somebody speaks', () => {
    const s = new Sides();
    hears(
      s,
      0,
      500,
      () => -75,
      () => -80,
    );
    hears(s, 500, 8000, speaks(-25, -75), () => -22);
    expect(hears(s, 8500, 4000, speaks(-28, -75), () => -80)).toBe(true);
    // and for the next song too
    expect(hears(s, 12_500, 60_000, speaks(-25, -75), () => -22)).toBe(true);
  });

  it('a singer whose microphone hears the guitar too: in the middle for every song after the second talk', () => {
    const s = new Sides();
    const talks = (from: number) => hears(s, from, 5000, speaks(-26, -75), speaks(-66, -80));
    // (the guitar is 9 dB softer in the microphone than in its own input: on both sides, for the whole song)
    const song = (from: number) =>
      hears(
        s,
        from,
        60_000,
        () => -31,
        () => -22,
      );
    hears(
      s,
      0,
      500,
      () => -75,
      () => -80,
    );
    expect(talks(500)).toBe(true);
    song(5500);
    expect(talks(65_500)).toBe(true);
    expect(song(70_500)).toBe(true);
    expect(talks(130_500)).toBe(true);
    expect(song(135_500)).toBe(true);
  });

  it('nobody speaks or plays: nothing is known', () => {
    const s = new Sides();
    expect(
      hears(
        s,
        0,
        20_000,
        () => -62,
        () => -90,
      ),
    ).toBe(false);
    for (let t = 0; t < 5000; t += 16.7) s.hear(0, 0, 20_000 + t);
    expect(s.one).toBe(false);
  });
});

describe('a stereo sound stays one', () => {
  it('a digital piano: low notes more on the left, high ones more on the right', () => {
    const s = new Sides();
    hears(
      s,
      0,
      500,
      () => -90,
      () => -90,
    );
    expect(
      hears(
        s,
        500,
        30_000,
        (t) => (t % 4000 < 2000 ? -20 : -31),
        (t) => (t % 4000 < 2000 ? -31 : -20),
      ),
    ).toBe(false);
  });

  it('single notes at the ends of the keyboard, each on one side alone, among others that are on both', () => {
    const s = new Sides();
    const quiet = () => -90;
    hears(s, 0, 500, quiet, quiet);
    // (six seconds of them in all)
    for (let at = 500; at < 20_500; at += 1000) {
      hears(s, at, 300, () => -22, quiet);
      expect(
        hears(
          s,
          at + 300,
          700,
          () => -22,
          () => -25,
        ),
        `${at / 1000} s`,
      ).toBe(false);
    }
  });

  it('an organ played for minutes without a breath stays in stereo', () => {
    const s = new Sides();
    hears(
      s,
      0,
      500,
      () => -80,
      () => -80,
    );
    // (held chords: their pipes beat against each other, on one side more than on the other)
    const beats = (depth: number) => (t: number) => -26 + depth * Math.sin(t / 700);
    for (let at = 500; at < 300_000; at += 5000)
      expect(hears(s, at, 5000, beats(0.3), beats(4)), `${at / 1000} s`).toBe(false);
  });

  it('a cable that was loose is pushed in: in stereo again', () => {
    const s = new Sides();
    hears(
      s,
      0,
      500,
      () => -90,
      () => -90,
    );
    expect(
      hears(
        s,
        500,
        5000,
        () => -22,
        () => -90,
      ),
    ).toBe(true);
    expect(
      hears(
        s,
        5500,
        12_000,
        () => -22,
        () => -24,
      ),
    ).toBe(false);
  });
});
