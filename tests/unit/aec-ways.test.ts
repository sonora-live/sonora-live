// The echo canceller (src/media/aec-core.ts) when the way of the echo changes: another speaker, the volume, headphones
// plugged in or pulled out; while someone plays here or not.

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { echoOf, clicks, held, keeps, nothing, piece, play, power, rnd, SR, sum, together } from './support/sounds.ts';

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

  // (the browser tells of the other output at once, or a moment later)
  it.each([0, 0.8])(
    'headphones pulled out: told of it after %f s, it takes the echo out as at the start of the lesson',
    (after) => {
      const far = piece(20);
      const echo = echoOf(far, 50, 0.3).map((v, i) => (i < 12 * SR ? 0 : v));
      const { removed } = together(far, nothing(far), echo, 0.0003, { told: 12 + after });
      expect(removed(14 + after, 16 + after)).toBeGreaterThan(5);
      expect(removed(16 + after, 19)).toBeGreaterThan(8);
    },
  );

  it('another output while both play the same: the student’s piano goes on as it is', () => {
    // (all was learned again at once, and the student with it: up to 17 dB of their piano were gone, until they stopped)
    for (const [who, volume] of [
      [7919, 0.1],
      [5, 0.4],
    ]) {
      play(who);
      const far = piece(30);
      const near = piece(30, { late: 0.02, from: 8, gain: 0.15 });
      const { out, removedMeanwhile } = together(far, near, echoOf(far, 60, volume), 0.0003, { told: 14 });
      expect.soft(keeps(out, near, 8.5, 29.5), `performance ${who}`).toBeGreaterThan(-2);
      expect.soft(removedMeanwhile(14, 29.5), `performance ${who}`).toBeGreaterThan(7);
    }
  });

  it.each([5, 15])(
    'the microphone was off for %i s (its mute key) while the teacher played: then the echo is out at once, under the student’s piano',
    (off) => {
      // (it learned meanwhile that there is no echo, and went by that for as long as the student played)
      const to = 12 + off;
      const far = piece(to + 14);
      const near = piece(to + 14, { up: 5, late: 0.4, from: to, gain: 0.15 });
      const { out, removedMeanwhile } = together(far, near, echoOf(far, 60, 0.3), 0.0003, { off: [12, to] });
      expect(removedMeanwhile(to + 0.5, to + 5)).toBeGreaterThan(12);
      expect(removedMeanwhile(to + 5, to + 13)).toBeGreaterThan(12);
      expect(keeps(out, near, to + 1, to + 13)).toBeGreaterThan(-1);
      // (nor is anything sent while it is off)
      expect(power(out, 12.1, to - 0.1)).toBeLessThan(1e-12);
    },
  );

  it('the student plays, stops, and pulls the headphones out: the teacher does not hear themselves for long', () => {
    // (they had been playing, so it was not to be learned at once; and then nobody remembered it: 5 to 9 s of echo)
    play(7919);
    // the teacher only listens meanwhile, and goes on 3 s after
    const far = piece(24).map((v, i) => (i < 8 * SR || i > 21 * SR ? v : 0) + 0.0002 * rnd());
    const near = piece(24, { up: 5, late: 0.3, from: 9, to: 14, gain: 0.2 });
    const later = echoOf(far, 50, 0.1).map((v, i) => (i < 18 * SR ? 0 : v));
    expect(together(far, near, later, 0.0003, { told: 18.4 }).removedMeanwhile(22.5, 24)).toBeGreaterThan(8);
    // the teacher plays all along
    play(7919);
    const on = piece(20);
    const student = piece(20, { up: 5, late: 0.3, from: 5, to: 11, gain: 0.2 });
    const echo = echoOf(on, 50, 0.1).map((v, i) => (i < 12 * SR ? 0 : v));
    expect(together(on, student, echo, 0.0003, { told: 12.4 }).removedMeanwhile(14.5, 19)).toBeGreaterThan(8);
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
    const { out, delays, removed } = together(far, near, moved);
    expect(delays.at(-1)).toBeGreaterThan(300);
    expect(keeps(out, near, 9.5, 21.5)).toBeGreaterThan(-1);
    expect(removed(24, 25.5)).toBeGreaterThan(8);
  });

  it('the sound moves while both play the same: the student is left alone until the echo is known again', () => {
    // (its new delay was found, all was learned again at once, and the student with it: 13 dB of their piano were gone)
    play(2758);
    const far = piece(28, { cents: 1 });
    const near = piece(28, { cents: 1, late: 0.3, from: 5, to: 24 });
    const moved = echoOf(far, (t) => (t < 9 ? 50 : 400), 1).map((v, i) => v * (i < 9 * SR ? 0.1 : 0.2));
    const { out, delays } = together(far, near, moved);
    expect(delays.at(-1)).toBeGreaterThan(200);
    expect(keeps(out, near, 10, 23.5)).toBeGreaterThan(-2);
  });

  it('the speakers are muted while the student plays, and heard again later: the student is still told from the echo', () => {
    // (the filter was emptied, and its echo divided by nothing: from then on, the canceller never saw anyone play here)
    play(10);
    const far = piece(36);
    const near = sum(piece(36, { up: 5, late: 0.24, from: 5, to: 19, gain: 0.1 }), piece(36, { late: 0.02, from: 27 }));
    const muted = echoOf(far, 50, 0.2).map((v, i) => (i > 9 * SR && i < 19 * SR ? 0 : v));
    expect(keeps(together(far, near, muted).out, near, 27.5, 35)).toBeGreaterThan(-2);
  });

  it('the phone is laid down elsewhere, and nobody plays: the echo is taken out as well as before', () => {
    // (the room answers otherwise, the speaker is as near as it was: that is more echo than usual, and nobody playing)
    for (const who of [7919, 5, 2_477_053]) {
      play(who);
      const far = piece(21);
      const direct = echoOf(far, 50, 0.3);
      const [here, there] = [echoOf(far, 63, 0.2), echoOf(far, 71, -0.2)];
      const echo = direct.map((v, i) => v + (i < 14 * SR ? here[i] : there[i]));
      const { removed } = together(far, nothing(far), echo);
      expect(removed(10, 14), `performance ${who}, before`).toBeGreaterThan(9);
      expect(removed(18, 20), `performance ${who}, soon after`).toBeGreaterThan(9);
    }
  });

  it('the phone is moved a hand’s breadth while the teacher plays: they hear themselves for a moment, not for ten seconds', () => {
    // (the low notes still fitted, and what was left of the others was taken for the student: nothing was learned)
    for (const beat of [0.6, 1.2])
      for (const who of [7919, 1_242_486, 2_477_053]) {
        play(who);
        const far = piece(18, { beat });
        const echo = echoOf(far, (t) => (t < 12.05 ? 50 : 50.4), 0.3);
        const { removed } = together(far, nothing(far), echo);
        expect.soft(removed(15, 18), `beat ${beat}, performance ${who}`).toBeGreaterThan(8);
      }
  });

  it('the metronome on speakers: its clicks are taken out of the microphone', () => {
    // (they are over before their echo is heard, and it learned only while they sounded: nothing, for a minute)
    for (const [bpm, ms] of [
      [60, 60],
      [60, 90],
      [100, 60],
    ]) {
      const far = clicks(42, bpm);
      const { removed } = together(far, nothing(far), echoOf(far, ms, 0.3));
      expect(removed(10, 20), `${bpm} a minute, ${ms} ms`).toBeGreaterThan(5);
      expect(removed(30, 40), `${bpm} a minute, ${ms} ms`).toBeGreaterThan(12);
    }
  });

  it('the volume is turned up: that is no one playing here, the louder echo is taken out within seconds', () => {
    const far = piece(12);
    const louder = echoOf(far, 50, 1).map((v, i) => v * (i < 6 * SR ? 0.07 : 0.4));
    expect(together(far, new Float32Array(far.length), louder).removed(8.5, 11.5)).toBeGreaterThan(8);
  });

  it('the volume is turned up during a drone: the louder echo is taken out before it ends', () => {
    // (nothing new is played that could say so: it stayed as loud for as long as the drone went on)
    const far = sum(held(17, [50], { each: 17 }), held(17, [57], { each: 17 }));
    const louder = echoOf(far, 50, 1).map((v, i) => v * (i < 8 * SR ? 0.07 : 0.28));
    expect(together(far, nothing(far), louder).removedMeanwhile(14, 16.5)).toBeGreaterThan(20);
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

  it('a slow piece, softly back in a room that is not silent: it goes on learning between the notes', () => {
    // (when a note had died away, the noise of the room was taken for someone playing: up to 15 dB less was taken out)
    for (const who of [1, 2]) {
      play(who);
      const far = piece(16, { beat: 1.4 });
      const { removedMeanwhile } = together(far, nothing(far), echoOf(far, 50, 0.05), 0.0006);
      expect(removedMeanwhile(6, 10), `performance ${who}`).toBeGreaterThan(12);
      expect(removedMeanwhile(10, 15.5), `performance ${who}`).toBeGreaterThan(10);
    }
  });
});
