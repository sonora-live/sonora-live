// The echo canceller (src/media/aec-core.ts) while teacher and student play the same: what the filter hears of the
// student is what it was given of the teacher, and it must not take the one for the other.

import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  db,
  echoOf,
  held,
  hiss,
  keeps,
  nothing,
  piece,
  play,
  power,
  rnd,
  SR,
  sum,
  together,
} from './support/sounds.ts';

vi.setConfig({ testTimeout: 120_000 });

describe('the student plays what the teacher plays, or while they do', () => {
  // the same performances whatever ran before
  beforeEach(() => play(7919));

  // (it took up to 10 dB of it away: the filter had learned to make the student's notes out of the teacher's. And later,
  // after two seconds or ten, as soon as something in the student's playing looked like the way having changed)
  for (const [who, gain] of [
    [7919, 0.25],
    [2_477_053, 0.25],
    [1_242_486, 0.1],
    [3_711_620, 0.1],
  ])
    it(`teacher and student play the same notes at the same time: the student keeps their piano (${who}, ${gain})`, () => {
      play(who);
      // (the teacher has played it once alone: what the echo is like is known by then)
      const far = piece(25);
      const near = piece(25, { late: 0.02, from: 10, to: 22, gain });
      const { out, removed } = together(far, near, echoOf(far, 50, 0.1));
      for (let t = 10.5; t < 21.5; t += 0.5)
        expect(db(power(out, t, t + 0.5) / power(near, t, t + 0.5)), `at ${t} s`).toBeGreaterThan(-2);
      // and it has forgotten nothing of the echo meanwhile
      expect(removed(22.5, 24.5)).toBeGreaterThan(8);
    });

  // (a phone: its speaker is as near to its microphone as the piano is. Up to 25 dB were lost, for more than half of the
  // time: what is no louder than the echo can be was taken for echo)
  for (const [who, volume] of [
    [7919, 0.1],
    [7919, 0.3],
    [2_477_053, 0.3],
    [1_242_486, 0.3],
    [7919, 0.45],
  ])
    it(`the speaker is as loud as the student, who plays along: they keep their piano (${who}, ${volume})`, () => {
      play(who);
      const far = piece(25);
      const near = piece(25, { late: 0.02, from: 10, to: 22, gain: 0.15 });
      const { out, removed } = together(far, near, echoOf(far, 50, volume));
      expect(keeps(out, near, 10.5, 21.5)).toBeGreaterThan(-3);
      expect(removed(22.5, 24.5)).toBeGreaterThan(8);
    });

  it('they play along with a loud phone, rest, and play along again: they keep their piano the second time too', () => {
    // (each time counted on from the one before: from the second on it was over at once, as if nobody played)
    for (const who of [2_477_053, 7_415_321]) {
      play(who);
      const far = piece(27);
      const [first, second] = [
        { from: 9, to: 14 },
        { from: 18, to: 26 },
      ].map((when) => piece(27, { late: 0.02, gain: 0.12, ...when }));
      const near = sum(first, second);
      const { out } = together(far, near, echoOf(far, 50, 0.45));
      expect.soft(keeps(out, near, 9.5, 13.5), `performance ${who}`).toBeGreaterThan(-3);
      expect.soft(keeps(out, near, 18.5, 25.5), `performance ${who}, again`).toBeGreaterThan(-3);
    }
  });

  it('a slow piece in unison, both pianos in tune: the student keeps their piano, the echo is not made louder', () => {
    // (a chord held for two seconds was taken for eight proofs that the volume had changed)
    for (const who of [9, 15]) {
      play(who);
      const far = piece(38, { beat: 2, cents: 1 });
      const near = piece(38, { beat: 2, cents: 1, late: 0.02, from: 10, to: 29 });
      const { out, removed } = together(far, near, echoOf(far, 50, 0.1));
      expect(keeps(out, near, 10.5, 28)).toBeGreaterThan(-2);
      expect(removed(32, 37)).toBeGreaterThan(3);
    }
  });

  it('the student plays on, the teacher a few notes now and then: they do not hear themselves louder for it', () => {
    // (up to 20 dB louder than with no cancelling at all: the student's playing had been taken for a louder echo)
    for (const who of [4, 12]) {
      play(who);
      const far = hiss(piece(48, { up: 5 }).map((v, i) => (i < 12 * SR || (i / SR - 12) % 7.5 > 5 ? v : 0)));
      const echo = echoOf(far, 50, 0.1);
      const { removedMeanwhile } = together(far, piece(48, { from: 12 }), echo);
      for (let t = 17; t < 45; t += 7.5) expect(removedMeanwhile(t, t + 2.8), `at ${t} s`).toBeGreaterThan(-3);
    }
  });

  it('the teacher shows it, listens for a minute and a half, then both play it: the student keeps their piano', () => {
    // (what an echo can be at most rose without end meanwhile, until the student was taken for one)
    const far = hiss(piece(125).map((v, i) => (i > 12 * SR && i < 102 * SR ? 0 : v)));
    const near = piece(125, { late: 0.02, from: 12, to: 122 });
    expect(keeps(together(far, near, echoOf(far, 50, 0.1)).out, near, 103, 121)).toBeGreaterThan(-2);
  });

  it('headphones nobody told the app about: the student who plays the same keeps their piano', () => {
    // (it went on looking for an echo to learn, and learned the student)
    for (const who of [1000, 1001]) {
      play(who);
      const far = piece(30);
      const near = piece(30, { late: 0.02, from: 12, to: 28 });
      expect(keeps(together(far, near, nothing(far)).out, near, 13, 27), `performance ${who}`).toBeGreaterThan(-2);
    }
  });

  it('a student louder than the echo, in a rhythm of their own: the echo is not looked for in their playing', () => {
    // (always 0.3 s after the teacher: it went there, and took nothing out any more)
    play(31_676); // (three performances in eight fooled it like that; this is one)
    const far = piece(18);
    const near = piece(18, { up: 5, late: 0.3, from: 10 });
    expect(together(far, near, echoOf(far, 50, 0.05)).delays).toEqual([0]);
  });

  it('the microphone hisses: the student who plays the same keeps their piano', () => {
    // (what is left of the echo cannot be told from the hiss: it never knew that it had learned the echo, went on
    // learning, and took up to 28 dB of the student's piano away)
    for (const gain of [0.12, 0.06]) {
      const far = piece(18, { gain, beat: 1 });
      const near = piece(18, { gain, beat: 1, late: 0.02, from: 10 });
      const { out } = together(far, near, echoOf(far, 50, 0.1), 0.0017);
      expect(keeps(out, near, 10.5, 17), `${gain}`).toBeGreaterThan(-2);
    }
  });

  it('bright notes, and none for a while before both play them: the student keeps their piano', () => {
    // (the hiss was all there was in the highest band meanwhile: it was taken for a loud echo there, and then the
    // student as well)
    /** hammers striking, every other note */
    const strikes = (gain: number, late: number, from: number) =>
      new Float32Array(20 * SR).map((_, i) => {
        const t = i / SR - 0.2 - late;
        const silent = t < from || (t > 6 && t < 12) || t % 2 > 0.1;
        return silent ? 0 : gain * rnd() * Math.exp(-120 * (t % 2));
      });
    for (const who of [4, 5]) {
      play(who);
      const far = hiss(sum(piece(20, { beat: 1, gain: 0.12 }), strikes(0.1, 0, 0)), 0.0003);
      const near = sum(piece(20, { beat: 1, gain: 0.12, late: 0.02, from: 12 }), strikes(0.05, 0.02, 12));
      const { out } = together(far, near, echoOf(far, 50, 0.1), 0.001);
      expect(keeps(out, near, 12.5, 19), `performance ${who}`).toBeGreaterThan(-2);
    }
  });

  it('the teacher holds long notes, the student joins in: theirs is heard', () => {
    // (a note in a register the teacher had not played in before: how loud its echo is was learned from the student's)
    for (const who of [2, 3]) {
      play(who);
      const tune = [72, 76, 79, 77];
      const far = held(20, tune);
      const near = held(20, tune, { late: 0.3, from: 10 });
      expect(keeps(together(far, near, echoOf(far, 50, 0.1)).out, near, 11, 19.5), `${who}`).toBeGreaterThan(-3);
    }
  });

  it('a slow unison in tune: an echo that is not to be found in it for a while is not gone', () => {
    // (what the student plays was several times the echo at one note, and the opposite of it at the next)
    play(35_175);
    const far = piece(30, { beat: 1, cents: 1 });
    const near = piece(30, { beat: 1, cents: 1, late: 0.02, from: 8, to: 28 });
    expect(keeps(together(far, near, echoOf(far, 50, 0.12)).out, near, 8.5, 27)).toBeGreaterThan(-2);
  });
});
