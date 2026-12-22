// One canceller per source of echo (src/media/aec-core.ts): what a phone needs of it besides cancelling. The same
// cost for every block (a late block is a hole in the sound), nothing at all while the source is silent, no click
// when it starts, and sources that reach the microphone by different ways cancelled each by its own.

import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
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

describe('someone plays here while the others play', () => {
  // the same performances whatever ran before
  beforeEach(() => {
    seed = 7919;
  });

  const BARS = [
    [48, 52, 55],
    [53, 57, 60],
    [55, 59, 62],
    [48, 55, 64],
  ];
  const TUNE = [72, 76, 79, 76, 77, 81, 77, 72, 74, 79, 83, 79, 76, 72, 67, 72];

  /** A piece for two hands, as one person plays it between `from` and `to`: each piano has its own tuning and strings
   * (the stiffer, the sharper their overtones), and each hand its own timing. `up`: in another key. */
  function piece(seconds: number, { gain = 0.25, late = 0, from = 0, to = seconds, up = 0 } = {}): Float32Array {
    const x = new Float32Array(seconds * SR);
    const tuning = new Map<number, number>();
    const stiff = 0.0005 + 0.0003 * rnd();
    const key = (t: number, note: number, g: number, length: number) => {
      if (t < from || t > to - 0.3) return;
      if (!tuning.has(note)) tuning.set(note, 5 * rnd());
      const f = 440 * 2 ** ((note + up - 69 + tuning.get(note)! / 100) / 12);
      const at = Math.round((t + 0.015 * rnd()) * SR);
      for (let h = 1; h <= 5; h++) {
        const phase = Math.PI * rnd();
        const w = (2 * Math.PI * f * h * Math.sqrt(1 + stiff * h * h)) / SR;
        for (let i = 0; i < length * SR && at + i < x.length; i++)
          x[at + i] += (g / h) * Math.sin(w * i + phase) * Math.min(1, i / 60) * Math.exp((-2.5 * i) / SR);
      }
    };
    for (let k = 0, t = 0.2 + late; t < seconds - 0.5; k++, t += 0.6) {
      if (k % 4 === 0) for (const note of BARS[(k / 4) % 4]) key(t, note, 0.6 * gain, 2.3);
      key(t, TUNE[k % 16], gain, 0.8);
    }
    return x;
  }

  /** `near` played here over the echo of `far`: what is sent, the delays used, and what is left of that echo between two
   * moments (dB, once `near` is silent). */
  function together(far: Float32Array, near: Float32Array, echo: Float32Array) {
    const s = new EchoStage(wasm, SR, TAIL);
    const out = sum(near, echo).map((v) => v + 0.0003 * rnd());
    const delays = [s.delayMs];
    for (let at = 0; at + FRAME <= out.length; at += FRAME) {
      s.process([out.subarray(at, at + FRAME)], far.subarray(at, at + FRAME));
      if (s.delayMs !== delays.at(-1)) delays.push(s.delayMs);
    }
    const removed = (a: number, b: number) => db(power(echo, a, b) / power(out, a, b));
    const wrong = out.map((v, i) => v - near[i]);
    const removedMeanwhile = (a: number, b: number) => db(power(echo, a, b) / power(wrong, a, b));
    return { out, delays, removed, removedMeanwhile };
  }

  // (it took up to 10 dB of it away: the filter had learned to make the student's notes out of the teacher's. And later,
  // after two seconds or ten, as soon as something in the student's playing looked like the way having changed)
  for (const [who, gain] of [
    [7919, 0.25],
    [2_477_053, 0.25],
    [1_242_486, 0.1],
    [3_711_620, 0.1],
  ])
    it(`teacher and student play the same notes at the same time: the student keeps their piano (${who}, ${gain})`, () => {
      seed = who;
      // (the teacher has played it once alone: what the echo is like is known by then)
      const far = piece(25);
      const near = piece(25, { late: 0.02, from: 10, to: 22, gain });
      const { out, removed } = together(far, near, echoOf(far, 50, 0.1));
      for (let t = 10.5; t < 21.5; t += 0.5)
        expect(db(power(out, t, t + 0.5) / power(near, t, t + 0.5)), `at ${t} s`).toBeGreaterThan(-2);
      // and it has forgotten nothing of the echo meanwhile
      expect(removed(22.5, 24.5)).toBeGreaterThan(8);
    });

  it('a student louder than the echo, in a rhythm of their own: the echo is not looked for in their playing', () => {
    // (always 0.3 s after the teacher: it went there, and took nothing out any more)
    seed = 31_676; // (three performances in eight fooled it like that; this is one)
    const far = piece(18);
    const near = piece(18, { up: 5, late: 0.3, from: 10 });
    expect(together(far, near, echoOf(far, 50, 0.05)).delays).toEqual([0]);
  });

  it('the sound moves to another speaker while both play: its echo is found, however long they go on', () => {
    const far = piece(26);
    const near = piece(26, { up: 5, late: 0.4, from: 5, to: 22 });
    const moved = echoOf(far, (t) => (t < 9 ? 50 : 400), 1).map((v, i) => v * (i < 9 * SR ? 0.1 : 0.4));
    const { delays, removed } = together(far, near, moved);
    expect(delays.at(-1)).toBeGreaterThan(300);
    expect(removed(23, 25.5)).toBeGreaterThan(8);
  });

  it('the volume is turned up: that is no one playing here, the louder echo is taken out within seconds', () => {
    const far = piece(12);
    const louder = echoOf(far, 50, 1).map((v, i) => v * (i < 6 * SR ? 0.07 : 0.4));
    expect(together(far, new Float32Array(far.length), louder).removed(8.5, 11.5)).toBeGreaterThan(8);
  });

  it('the volume is turned up while the student goes on: the louder echo is taken out all the same', () => {
    for (const k of [0, 1, 2]) {
      seed = 7919 + k * 1_234_567;
      const far = piece(24);
      const near = piece(24, { up: 5, late: 0.4, from: 8 });
      const louder = echoOf(far, 50, 1).map((v, i) => v * (i < 12 * SR ? 0.05 : 0.17));
      const { delays, removedMeanwhile } = together(far, near, louder);
      expect(delays).toEqual([0]);
      expect(removedMeanwhile(18, 23.5), `performance ${k}`).toBeGreaterThan(7);
    }
  });

  it('a stereo microphone: when the delay changes, the right channel starts afresh like the left', () => {
    // (it went on with what it had learned for the other delay, which added echo instead of taking it out)
    const far = notes(12, 0.3);
    const mic = echoOf(far, (t) => (t < 6 ? 260 : 160), 0.4).map((v) => v + 0.0003 * rnd());
    const s = new EchoStage(wasm, SR, TAIL, true, 2);
    const [left, right] = [Float32Array.from(mic), Float32Array.from(mic)];
    const delays: number[] = [];
    for (let at = 0; at + FRAME <= mic.length; at += FRAME) {
      s.process([left.subarray(at, at + FRAME), right.subarray(at, at + FRAME)], far.subarray(at, at + FRAME));
      if (s.delayMs !== (delays.at(-1) ?? 0)) delays.push(s.delayMs);
    }
    expect(delays.length).toBeGreaterThan(0);
    // both hear the same here: the same is sent
    expect(
      Math.max(
        ...[1, 3, 5, 7, 9, 11].map((t) =>
          power(
            sum(
              left,
              right.map((v) => -v),
            ),
            t,
            t + 1,
          ),
        ),
      ),
    ).toBeLessThan(1e-6);
  });
});
