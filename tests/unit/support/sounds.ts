// Sounds for the echo canceller's tests: what is played, what the microphone hears of it, and the canceller at work on
// it. The same performances for the same `play(who)`.

import { readFileSync } from 'node:fs';
import { EchoStage, FRAME } from '../../../src/media/aec-core.ts';

export const SR = 48_000;
export const wasm = new WebAssembly.Module(readFileSync(new URL('../../../src/media/aec.wasm', import.meta.url)));
export const TAIL = Math.round(0.3 * SR);

let seed = 5;
/** Another performance: other tunings, other timing. */
export const play = (who: number) => void (seed = who);
export const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32) * 2 - 1;

/** Notes with sharp onsets (harmonics, decaying), irregular timing. */
export function notes(seconds: number, gain: number, base = 130): Float32Array {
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
export function drums(seconds: number, bpm: number, human: number): Float32Array {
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

/** The metronome, as src/media/clicks.ts makes it at the volume it starts with. */
export function clicks(seconds: number, bpm: number): Float32Array {
  const x = new Float32Array(seconds * SR);
  for (let k = 0, t = 0.2; t < seconds - 0.2; k++, t += 60 / bpm) {
    const [hz, g] = k % 4 ? [1175, 0.8] : [1760, 1];
    const at = Math.round(t * SR);
    for (let i = 0; i < 0.06 * SR; i++) {
      const s = i / SR;
      const w = 2 * Math.PI * hz * s;
      const body = Math.sin(w) * Math.exp(-s / 0.012) + 0.35 * Math.sin(2 * w) * Math.exp(-s / 0.006);
      x[at + i] = 0.27 * g * (body + 0.5 * rnd() * Math.exp(-s / 0.0015)) * Math.min(1, s / 0.001);
    }
  }
  return x;
}

/** What the microphone hears of `x`, `ms` later (or by a way that changes during the lesson). */
export const echoOf = (x: Float32Array, ms: number | ((t: number) => number), gain: number) => {
  const y = new Float32Array(x.length);
  for (let i = 0; i < x.length; i++) {
    const at = i - Math.round(((typeof ms === 'number' ? ms : ms(i / SR)) / 1000) * SR);
    y[i] = (at >= 0 ? gain * x[at] : 0) + (at >= 300 ? 0.3 * gain * x[at - 300] : 0);
  }
  return y;
};
export const sum = (...xs: Float32Array[]) => xs[0].map((_, i) => xs.reduce((a, x) => a + x[i], 0));
export const power = (x: Float32Array, a: number, b: number) => {
  let s = 1e-20;
  for (let i = Math.round(a * SR); i < Math.round(b * SR); i++) s += x[i] * x[i];
  return s;
};
export const db = (r: number) => 10 * Math.log10(r);

const BARS = [
  [48, 52, 55],
  [53, 57, 60],
  [55, 59, 62],
  [48, 55, 64],
];
const TUNE = [72, 76, 79, 76, 77, 81, 77, 72, 74, 79, 83, 79, 76, 72, 67, 72];

/** A piece for two hands, as one person plays it between `from` and `to`: each piano has its own tuning and strings
 * (the stiffer, the sharper their overtones), and each hand its own timing. `up`: in another key; `beat`: seconds a
 * note; `cents`: how far from in tune a key may be. */
export function piece(
  seconds: number,
  { gain = 0.25, late = 0, from = 0, to = seconds, up = 0, beat = 0.6, cents = 5 } = {},
): Float32Array {
  const x = new Float32Array(seconds * SR);
  const tuning = new Map<number, number>();
  const stiff = 0.0005 + 0.0003 * rnd();
  const key = (t: number, note: number, g: number, length: number) => {
    if (t < from || t > to - 0.3) return;
    if (!tuning.has(note)) tuning.set(note, cents * rnd());
    const f = 440 * 2 ** ((note + up - 69 + tuning.get(note)! / 100) / 12);
    const at = Math.round((t + 0.015 * rnd()) * SR);
    for (let h = 1; h <= 5; h++) {
      const phase = Math.PI * rnd();
      const w = (2 * Math.PI * f * h * Math.sqrt(1 + stiff * h * h)) / SR;
      for (let i = 0; i < length * SR && at + i < x.length; i++)
        x[at + i] += (g / h) * Math.sin(w * i + phase) * Math.min(1, i / 60) * Math.exp((-2.5 * i) / SR);
    }
  };
  for (let k = 0, t = 0.2 + late; t < seconds - 0.5; k++, t += beat) {
    if (k % 4 === 0) for (const note of BARS[(k / 4) % 4]) key(t, note, 0.6 * gain, (2.3 * beat) / 0.6);
    key(t, TUNE[k % 16], gain, (0.8 * beat) / 0.6);
  }
  return x;
}

/** Long notes, one after the other (a keyboard that is always in tune): what one person holds, another can join in. */
export function held(
  seconds: number,
  tune: number[],
  { gain = 0.1, late = 0, from = 0, to = seconds, each = 5 } = {},
): Float32Array {
  const x = new Float32Array(seconds * SR);
  tune.forEach((note, k) => {
    const t = 0.2 + late + k * each;
    const phases = [0, 0].map(() => Math.PI * rnd());
    if (t < from || t > to - 0.3) return;
    const at = Math.round(t * SR);
    const length = Math.round(0.95 * each * SR);
    const w = (2 * Math.PI * 440 * 2 ** ((note - 69) / 12)) / SR;
    for (let i = 0; i < length && at + i < x.length; i++)
      for (let h = 0; h < 2; h++)
        x[at + i] +=
          (gain / (h + 1)) * Math.sin(w * (h + 1) * i + phases[h]) * Math.min(1, i / 200, (length - i) / 2000);
  });
  return x;
}

/** `near` played here over the echo of `far`: what is sent, the delays used, and what is left of that echo between two
 * moments (dB, once `near` is silent). `room`: the noise the microphone hears all the time, and its own. `told`: another
 * output is announced then; `off`: the microphone gives nothing between these moments (seconds). */
export function together(
  far: Float32Array,
  near: Float32Array,
  echo: Float32Array,
  room = 0.0003,
  { told = Infinity, off = [0, 0] } = {},
) {
  const s = new EchoStage(wasm, SR, TAIL);
  const noise = near.map(() => room * rnd());
  const out = sum(near, echo, noise);
  out.fill(0, off[0] * SR, off[1] * SR);
  const delays = [s.delayMs];
  for (let at = 0; at + FRAME <= out.length; at += FRAME) {
    if (at >= told * SR && at - FRAME < told * SR) s.again();
    s.process([out.subarray(at, at + FRAME)], far.subarray(at, at + FRAME));
    if (s.delayMs !== delays.at(-1)) delays.push(s.delayMs);
  }
  const removed = (a: number, b: number) => db(power(echo, a, b) / power(out, a, b));
  const wrong = out.map((v, i) => v - near[i] - noise[i]);
  const removedMeanwhile = (a: number, b: number) => db(power(echo, a, b) / power(wrong, a, b));
  return { out, delays, removed, removedMeanwhile };
}

/** what is left of the student's piano at its worst (dB, by half second) */
export const keeps = (out: Float32Array, near: Float32Array, from: number, to: number) => {
  let least = 99;
  for (let t = from; t < to; t += 0.5) least = Math.min(least, db(power(out, t, t + 0.5) / power(near, t, t + 0.5)));
  return least;
};
/** (a quiet room: hiss, at the other end as well) */
export const hiss = (x: Float32Array, gain = 0.0008) => x.map((v) => v + gain * rnd());
export const nothing = (x: Float32Array) => new Float32Array(x.length);
