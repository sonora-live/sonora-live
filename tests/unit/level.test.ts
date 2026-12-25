// The automatic level for music (src/media/level-core.ts): brings a quiet microphone up, slowly; keeps a crescendo;
// holds in silence; never clips.

import { describe, expect, it } from 'vitest';
import { Leveler, limit } from '../../src/media/level-core.ts';

const SR = 48_000;
const N = 128;

/** Run `seconds` of a sine at `amp` through the leveler; the output's peak over the last half second. */
function run(l: Leveler, seconds: number, amp: (t: number) => number): number {
  let peak = 0;
  const blocks = Math.round((seconds * SR) / N);
  for (let b = 0; b < blocks; b++) {
    const ch = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const t = (b * N + i) / SR;
      ch[i] = amp(t) * Math.sin(2 * Math.PI * 220 * t);
    }
    l.process([ch]);
    if (b >= blocks - (0.5 * SR) / N) for (const v of ch) peak = Math.max(peak, Math.abs(v));
  }
  return peak;
}

describe('automatic level', () => {
  it('brings a quiet microphone up to a good level within seconds', () => {
    const l = new Leveler(SR);
    const out = run(l, 15, () => 0.03); // about −30 dBFS
    expect(out).toBeGreaterThan(0.25);
    expect(out).toBeLessThan(0.35);
  });

  it('keeps a crescendo (the gain moves slowly)', () => {
    const l = new Leveler(SR);
    run(l, 15, () => 0.06);
    const before = l.gain;
    // a crescendo over one second: ×2.5 in amplitude (+8 dB)
    run(l, 1, (t) => 0.06 * (1 + 1.5 * t));
    // the gain hardly moved: the crescendo arrives as played
    expect(l.gain).toBeGreaterThan(before / 1.5);
  });

  it('holds its gain through silence (no pumping up of the room noise)', () => {
    const l = new Leveler(SR);
    run(l, 15, () => 0.06);
    const g = l.gain;
    run(l, 10, () => 0.0005); // −66 dBFS: nothing playing
    expect(l.gain).toBeCloseTo(g, 1);
  });

  it('never clips, even on a sudden forte', () => {
    const l = new Leveler(SR);
    run(l, 15, () => 0.03);
    const out = run(l, 2, () => 0.95);
    expect(out).toBeLessThanOrEqual(1);
    expect(limit(3)).toBeLessThanOrEqual(1);
    expect(limit(0.95)).toBeLessThan(0.95);
    expect(limit(0.5)).toBe(0.5);
  });
});

describe('automatic level: the hard cases', () => {
  // (blocks of the audio thread, and of Chrome's worker)
  it.each([128, 480])('a loud note after soft playing or talking begins without a crackle (%i samples)', (size) => {
    for (let shift = 0; shift < size; shift += size / 8) {
      const l = new Leveler(SR);
      const from = 15 * SR + shift;
      let before = 0;
      let step = 0;
      for (let at = 0; at < from + SR / 5; at += size) {
        const tone = Float32Array.from({ length: size }, (_, i) => {
          const n = at + i;
          const loud = n < from ? 0.05 : 0.05 + 0.65 * Math.min(1, (n - from) / (0.04 * SR));
          return loud * Math.sin((2 * Math.PI * 440 * n) / SR);
        });
        const out = tone.slice();
        l.process([out]);
        // how much of the change from one sample to the next is not the tone's own
        out.forEach((y, i) => {
          if (Math.abs(tone[i]) < 0.01) return;
          const gain = y / tone[i];
          if (before) step = Math.max(step, Math.abs(gain - before) * Math.abs(tone[i]));
          before = gain;
        });
      }
      expect(step).toBeLessThan(0.05);
      expect(l.gain).toBeLessThan(1.4);
    }
  });

  it('a forte right after a pianissimo is caught at once, not distorted', () => {
    const l = new Leveler(SR);
    run(l, 20, () => 0.02); // pp: the gain climbs high
    let over = 0;
    let total = 0;
    const blocks = Math.round((2 * SR) / N);
    for (let b = 0; b < blocks; b++) {
      const ch = new Float32Array(N);
      for (let i = 0; i < N; i++) ch[i] = 0.9 * Math.sin((2 * Math.PI * 220 * (b * N + i)) / SR);
      l.process([ch]);
      for (const v of ch) {
        total++;
        if (Math.abs(v) > 0.89) over++;
      }
    }
    // nothing reaches the limiter (no squared-off waves)
    expect(over / total).toBeLessThan(0.001);
  });

  /** A piano's notes, one every half second, and the gain at each moment; `also`: what the microphone hears besides. */
  function pieceOf(seconds: number, amp: number, also: (t: number) => number = () => 0) {
    const l = new Leveler(SR);
    const gains: number[] = [];
    for (let b = 0; b < (seconds * SR) / N; b++) {
      const ch = Float32Array.from({ length: N }, (_, i) => {
        const t = (b * N + i) / SR;
        const since = t % 0.5;
        return amp * Math.exp(-3 * since) * Math.sin(2 * Math.PI * 262 * since) + also(t);
      });
      l.process([ch]);
      gains.push(l.gain);
    }
    return (t: number) => gains[Math.floor((t * SR) / N)];
  }
  const thump = (at: number, loud: number) => (t: number) =>
    t < at || t > at + 0.1 ? 0 : loud * Math.cos(2 * Math.PI * 90 * (t - at)) * Math.exp(-(t - at) / 0.012);

  it.each([0.3, 0.6, 1])('a knock against the phone (%f): the piano is as loud as before, a moment later', (loud) => {
    // (it was 7 to 19 dB quieter for the others, for up to half a minute)
    const gain = pieceOf(40, 0.07, thump(25, loud));
    const before = gain(24.9);
    expect(before).toBeGreaterThan(3);
    for (let t = 25.5; t < 39.9; t += 0.1) expect(gain(t) / before, `${t} s`).toBeGreaterThan(0.85);
  });

  it('short loud notes, one after the other, are no knocks: the level is theirs', () => {
    // staccato, forte, after a soft passage: turned down at the first, and it stays so
    const short = (t: number) => (t < 20 || t % 0.5 > 0.08 ? 0 : 0.8 * Math.sin(2 * Math.PI * 330 * (t % 0.5)));
    const gain = pieceOf(30, 0.05, short);
    expect(gain(19.9)).toBeGreaterThan(3);
    for (let t = 20.6; t < 29.9; t += 0.1) expect(gain(t), `${t} s`).toBeLessThan(1.2);
  });

  it('room noise in a pause is not brought up', () => {
    const l = new Leveler(SR);
    run(l, 15, () => 0.06);
    const g = l.gain;
    // −45 dBFS of steady noise (above the gate) for 8 s
    let seed = 1;
    const blocks = Math.round((8 * SR) / N);
    for (let b = 0; b < blocks; b++) {
      const ch = new Float32Array(N);
      for (let i = 0; i < N; i++) ch[i] = (((seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32) * 2 - 1) * 0.01;
      l.process([ch]);
    }
    expect(l.gain).toBeLessThanOrEqual(g * 1.01);
  });

  it('holds while the others play (their leftover echo is not brought up)', () => {
    const l = new Leveler(SR, 0);
    l.far = true;
    run(l, 10, () => 0.02);
    expect(l.gain).toBeLessThanOrEqual(1.0001);
  });
});
