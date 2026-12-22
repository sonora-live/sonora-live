// One canceller per source of echo (src/media/aec-core.ts): what a phone needs of it besides cancelling. The same
// cost for every block (a late block is a hole in the sound), nothing at all while the source is silent, no click
// when it starts, and sources that reach the microphone by different ways cancelled each by its own.

import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { EchoStage, FRAME } from '../../src/media/aec-core.ts';

// minutes of sound go through the canceller: seconds of work, more on a busy machine
vi.setConfig({ testTimeout: 30_000 });

const SR = 48_000;
const wasm = new WebAssembly.Module(readFileSync(new URL('../../src/media/aec.wasm', import.meta.url)));
const TAIL = Math.round(0.3 * SR);

let seed = 5;
const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32) * 2 - 1;

/** Notes with sharp onsets (harmonics, decaying), irregular timing. */
function notes(seconds: number, gain: number, base = 130): Float32Array {
  const x = new Float32Array(seconds * SR);
  for (let t = 0.1; t < seconds - 0.5; t += 0.18 + Math.abs(rnd()) * 0.3) {
    const f = base * 2 ** (Math.floor(Math.abs(rnd()) * 30) / 12);
    const at = Math.round(t * SR);
    for (let i = 0; i < 0.8 * SR && at + i < x.length; i++)
      for (let h = 1; h <= 5; h++)
        x[at + i] += ((gain / h) * Math.sin((2 * Math.PI * f * h * i) / SR) * Math.exp((-4 * i) / SR)) / 2;
  }
  return x;
}

/** A drum kit in time: a kick, a hat, a snare, a hat. `human`: how unevenly it is played (0: a machine). */
function drums(seconds: number, bpm: number, human: number): Float32Array {
  const x = new Float32Array(seconds * SR).map((_, i) => 0.01 * Math.sin((2 * Math.PI * 110 * i) / SR));
  for (let k = 0, t = 0.2; t < seconds - 0.3; k++, t += 30 / bpm) {
    const at = Math.round((t + human * 0.01 * rnd()) * SR);
    const v = 1 + human * rnd();
    for (let i = 0; i < 0.15 * SR && at + i < x.length; i++) {
      const noise = rnd();
      if (k % 2) x[at + i] += v * 0.12 * noise * Math.exp(-i / 900);
      else if (k % 4)
        x[at + i] +=
          v * 0.35 * (noise * Math.exp(-i / 2500) + 0.5 * Math.sin((2 * Math.PI * 190 * i) / SR) * Math.exp(-i / 2000));
      else {
        const hz = 50 + 80 * Math.exp(-i / 900);
        x[at + i] +=
          v * 0.5 * (Math.sin((2 * Math.PI * hz * i) / SR) * Math.exp(-i / 3500) + noise * 0.2 * Math.exp(-i / 200));
      }
    }
  }
  return x;
}

/** What the microphone hears of `x`, `ms` later (or by a way that changes during the lesson). */
const echoOf = (x: Float32Array, ms: number | ((t: number) => number), gain: number) => {
  const y = new Float32Array(x.length);
  for (let i = 0; i < x.length; i++) {
    const at = i - Math.round(((typeof ms === 'number' ? ms : ms(i / SR)) / 1000) * SR);
    y[i] = (at >= 0 ? gain * x[at] : 0) + (at >= 300 ? 0.3 * gain * x[at - 300] : 0);
  }
  return y;
};
const sum = (...xs: Float32Array[]) => xs[0].map((_, i) => xs.reduce((a, x) => a + x[i], 0));
const power = (x: Float32Array, a: number, b: number) => {
  let s = 1e-20;
  for (let i = Math.round(a * SR); i < Math.round(b * SR); i++) s += x[i] * x[i];
  return s;
};
const db = (r: number) => 10 * Math.log10(r);

/** The microphone through one stage after the other, each with its reference. */
function run(mic: Float32Array, ...refs: Float32Array[]) {
  const stages = refs.map(() => new EchoStage(wasm, SR, TAIL));
  const out = Float32Array.from(mic);
  for (let at = 0; at + FRAME <= mic.length; at += FRAME)
    stages.forEach((s, k) => s.process([out.subarray(at, at + FRAME)], refs[k].subarray(at, at + FRAME)));
  return { out, stages };
}

describe('one canceller per source of echo', () => {
  it('two sources by different ways, playing together: each taken out by its own', () => {
    const voice = notes(12, 0.3);
    const track = notes(12, 0.3, 97);
    // their elements and the audio context do not reach the speakers with the same delay
    const mic = sum(echoOf(voice, 60, 0.5), echoOf(track, 25, 0.5));
    const { out } = run(mic, voice, track);
    expect(db(power(mic, 9, 12) / power(out, 9, 12))).toBeGreaterThan(7);
    // one filter for their sum cannot (why there are two)
    const both = run(mic, sum(voice, track));
    expect(db(power(out, 9, 12) / power(both.out, 9, 12))).toBeLessThan(-3);
  });

  it('costs nothing while its source is silent: the microphone passes bit for bit', () => {
    const near = notes(3, 0.3);
    const { out, stages } = run(near, new Float32Array(near.length));
    expect(stages[0].active).toBe(false);
    expect(out).toEqual(near);
  });

  it('starts when the source plays, stops once its last echo has passed, without a click either time', () => {
    // a sustained low note played here all along (a step in it would be heard as a click)
    const near = new Float32Array(6 * SR).map((_, i) => 0.3 * Math.sin((2 * Math.PI * 110 * i) / SR));
    const far = new Float32Array(near.length);
    far.set(notes(2, 0.3), SR);
    const s = new EchoStage(wasm, SR, TAIL);
    const out = Float32Array.from(near);
    const states: boolean[] = [];
    for (let at = 0; at + FRAME <= near.length; at += FRAME) {
      s.process([out.subarray(at, at + FRAME)], far.subarray(at, at + FRAME));
      states.push(s.active);
    }
    const flips = states.flatMap((v, i) => (i && v !== states[i - 1] ? [i] : []));
    expect(flips).toHaveLength(2);
    // it goes on for the filter's length after the source's last sound, then rests
    const last = far.findLastIndex((v) => Math.abs(v) > 1e-3) / FRAME;
    expect(flips[1]).toBeGreaterThan(last + TAIL / FRAME);
    // no sample to sample step larger than the note itself makes
    const step = (x: Float32Array, a: number, b: number) => {
      let m = 0;
      for (let i = a + 1; i < b; i++) m = Math.max(m, Math.abs(x[i] - x[i - 1]));
      return m;
    };
    for (const f of flips)
      expect(step(out, (f - 2) * FRAME, (f + 3) * FRAME)).toBeLessThan(1.6 * step(near, SR, 2 * SR));
  });

  it('works as hard on every block: the search for the delay never holds one up', () => {
    // counted, not timed: how much the search looks at in one block, over ten seconds of playing
    const far = notes(10, 0.3);
    const mic = echoOf(far, 150, 0.5);
    const s = new EchoStage(wasm, SR, TAIL);
    let looks = 0;
    let most = 0;
    const proto = Object.getPrototypeOf(s) as { look(): void };
    const look = proto.look;
    proto.look = function (this: EchoStage) {
      looks++;
      look.call(this);
    };
    try {
      for (let at = 0; at + FRAME <= mic.length; at += FRAME) {
        looks = 0;
        s.process([mic.subarray(at, at + FRAME)], far.subarray(at, at + FRAME));
        most = Math.max(most, looks);
      }
    } finally {
      proto.look = look;
    }
    expect(most).toBe(1);
  });
});

describe('finding how late the echo comes', () => {
  /** the echo of `far` alone, in a quiet room: how much of it is taken out over the last seconds (dB), and the delays
   * the canceller has used */
  function cancel(far: Float32Array, ms: number | ((t: number) => number), last = 5) {
    const mic = echoOf(far, ms, 0.4).map((v) => v + 0.0003 * rnd());
    const s = new EchoStage(wasm, SR, TAIL);
    const out = Float32Array.from(mic);
    const delays = [s.delayMs];
    for (let at = 0; at + FRAME <= mic.length; at += FRAME) {
      s.process([out.subarray(at, at + FRAME)], far.subarray(at, at + FRAME));
      if (s.delayMs !== delays.at(-1)) delays.push(s.delayMs);
    }
    const end = mic.length / SR;
    return { removed: db(power(mic, end - last, end) / power(out, end - last, end)), delays };
  }

  it('a drum beat does not fool it: one beat later sounds the same, and is not the echo', () => {
    // (these beats, at these distances, had it go 300 to 500 ms too far within seconds, and take nothing out after)
    for (const [bpm, ms, human] of [
      [120, 60, 0],
      [120, 100, 0],
      [132, 100, 0.3],
      [110, 60, 0.3],
    ])
      expect(cancel(drums(14, bpm, human), ms).removed, `${bpm} bpm, ${ms} ms`).toBeGreaterThan(12);
  });

  it('drums far from the microphone (a wireless speaker): found all the same', () => {
    expect(cancel(drums(18, 100, 0.3), 300).removed).toBeGreaterThan(12);
  });

  it('a pause between two phrases does not make it lose its place', () => {
    const phrases = notes(26, 0.3).map((v, i) => ((i / SR) % 3 < 2 ? v : 0));
    for (const ms of [150, 330]) expect(cancel(phrases, ms, 8).removed, `${ms} ms`).toBeGreaterThan(10);
  });

  it('when the echo starts coming sooner (another output), it is found again', () => {
    // (what is played would reach the canceller after its echo: nothing can be taken out)
    const { removed, delays } = cancel(drums(30, 90, 0.3), (t) => (t < 10 ? 270 : 170));
    expect(delays.length).toBeGreaterThan(2);
    expect(removed).toBeGreaterThan(12);
  });

  it('while the echo is taken out, nothing is changed: each change would let it be heard for seconds', () => {
    expect(cancel(drums(16, 90, 0.3), 100).delays).toEqual([0]);
    expect(cancel(notes(16, 0.3), 100).delays).toEqual([0]);
  });

  it('at a low sample rate (a Bluetooth headset in a call), the longest delay still has room', () => {
    const s = new EchoStage(wasm, 16_000, 4800);
    const ring = (s as unknown as { ring: Float32Array }).ring;
    // (a delay longer than what is kept would read what has not been played yet, and punch holes in the microphone)
    expect(ring.length).toBeGreaterThan((240 - 8) * FRAME);
  });
});
