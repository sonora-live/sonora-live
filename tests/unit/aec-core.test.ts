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

const echoOf = (x: Float32Array, ms: number, gain: number) => {
  const d = Math.round((ms / 1000) * SR);
  const y = new Float32Array(x.length);
  for (let i = d + 300; i < x.length; i++) y[i] = gain * x[i - d] + 0.3 * gain * x[i - d - 300];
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
