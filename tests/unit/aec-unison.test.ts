// The echo canceller (src/media/aec-core.ts) while teacher and student play the same: what the filter hears of the
// student is what it was given of the teacher, and it must not take the one for the other.

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db, echoOf, hiss, keeps, nothing, piece, play, power, SR, together } from './support/sounds.ts';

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
});
