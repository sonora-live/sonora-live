// One microphone in an interface with two inputs: its sound is on the left only (input 1), and on headphones it would be
// in one ear for the whole lesson. The browser says "two channels", and nothing of the empty one. So it is listened
// for: on one side only, the others play it in the middle (`oneSided` in what we tell them, src/net/sdp.ts). The same
// for a voice in input 1 and a guitar in input 2, which are not the two sides of anything.
//
//   both ──(1.5 s of sound, all of it on one side)──► one ──(10 s of sound, all of it on both)──► both
//                                                      └── (found a second time) stays, for this microphone
//
// A true stereo sound (a digital piano, a pair of microphones) is never on one side alone for long; two separate
// sources hardly ever sound together for ten seconds without a gap. (The singer's microphone hears the guitar as well: a
// whole song does. When they speak after it, that was the second time, and the next song stays in the middle.)

/** the other side is this much softer (15 dB, as energy): the ear hears it on one side only */
const APART = 32;
/** quieter than this (−50 dBFS, as energy) says nothing */
const HEARD = 1e-5;
const ONE_MS = 1500;
const BOTH_MS = 10_000;
/** what a side makes by itself (noise, hum) is the least it was, and forgotten slowly; and never louder than this
 * (−55 dBFS): an organ played for minutes without a breath is no noise */
const FORGET = 1.002;
const NOISE = 3e-6;

export class Sides {
  /** the sound is on one side only */
  one = false;
  private noise = [Infinity, Infinity];
  /** what was heard last, and for how long without the contrary (ms of sound) */
  private run = { one: false, ms: 0 };
  private at = 0;
  /** how often it was found to be on one side */
  private times = 0;

  /** A moment of both sides, as energies (mean of the squares), at `now` (ms). */
  hear(left: number, right: number, now: number): boolean {
    // (a busy page looks a few times a second only)
    const passed = Math.min(250, now - this.at);
    this.at = now;
    if (!left && !right) return this.one; // (muted)
    const [l, r] = [left, right].map((e, side) => {
      const floor = (this.noise[side] = Math.min(e, NOISE, Math.max(1e-10, this.noise[side]) * FORGET));
      return e > 2 * floor ? e - floor : 0;
    });
    const loud = Math.max(l, r);
    if (loud < HEARD) return this.one;
    const one = Math.min(l, r) * APART < loud;
    if (one !== this.run.one) this.run = { one, ms: 0 };
    this.run.ms += passed;
    if (one === this.one || this.run.ms < (one ? ONE_MS : BOTH_MS) || this.times > 1) return this.one;
    if (one) this.times++;
    return (this.one = one);
  }
}
