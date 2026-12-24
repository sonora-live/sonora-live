// One canceller per source of echo (src/media/aec-core.ts): what a phone needs of it besides cancelling. The same
// cost for every block (a late block is a hole in the sound), nothing at all while the source is silent, no click
// when it starts, sources that reach the microphone by different ways cancelled each by its own; and how late the echo
// comes. (While someone plays here: aec-unison.test.ts, aec-ways.test.ts)

import { describe, expect, it, vi } from 'vitest';
import { EchoStage, FRAME } from '../../src/media/aec-core.ts';
import {
  db,
  drums,
  echoOf,
  hiss,
  keeps,
  notes,
  nothing,
  piece,
  power,
  rnd,
  SR,
  sum,
  TAIL,
  wasm,
} from './support/sounds.ts';

// minutes of sound go through the canceller: seconds of work, many more on a busy machine
vi.setConfig({ testTimeout: 120_000 });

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

  it('at a low sample rate, an echo that comes late is found as at any other', () => {
    // (what the filter covers was counted in blocks, three times as long there: more than there is of the filter)
    const at16k = (x: Float32Array) => x.filter((_, i) => i % 3 === 0);
    const played = notes(24, 0.3);
    const mic = at16k(echoOf(played, 330, 0.4)).map((v) => v + 0.0003 * rnd());
    const far = at16k(played);
    const s = new EchoStage(wasm, 16_000, 4800);
    const out = Float32Array.from(mic);
    for (let at = 0; at + FRAME <= mic.length; at += FRAME)
      s.process([out.subarray(at, at + FRAME)], far.subarray(at, at + FRAME));
    expect(s.delayMs).toBeGreaterThan(200);
    // (its last 4 s: `power` counts at 48 kHz)
    expect(db(power(mic, 20 / 3, 8) / power(out, 20 / 3, 8))).toBeGreaterThan(10);
  });
});

describe('a stereo microphone', () => {
  it('with the piano on the second input of an interface: heard, and its echo taken out, as on the first', () => {
    // (the first one was listened to, for who plays and for how late the echo comes)
    const far = piece(26);
    const near = piece(26, { late: 0.02, from: 14, to: 22 });
    const echo = echoOf(far, 420, 0.1);
    const s = new EchoStage(wasm, SR, TAIL, true, 2);
    const [left, right] = [hiss(nothing(far), 0.0001), hiss(sum(near, echo), 0.0003)];
    for (let at = 0; at + FRAME <= far.length; at += FRAME)
      s.process([left.subarray(at, at + FRAME), right.subarray(at, at + FRAME)], far.subarray(at, at + FRAME));
    expect(s.delayMs).toBeGreaterThan(300);
    expect(db(power(echo, 10, 14) / power(right, 10, 14))).toBeGreaterThan(8);
    expect(keeps(right, near, 14.5, 21.5)).toBeGreaterThan(-2);
    expect(db(power(echo, 23, 25.5) / power(right, 23, 25.5))).toBeGreaterThan(6);
  });

  it('when the delay changes, the right channel starts afresh like the left', () => {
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

describe('one sound here, half a second after one of theirs', () => {
  it('one key pressed half a second after the bell of someone who comes in is not its echo', () => {
    // (that one match was counted again each second, from the average: when the teacher began, nothing was taken out)
    const tone = (x: Float32Array, t: number, hz: number, gain: number, fade: number) => {
      const at = Math.round(t * SR);
      for (let i = 0; i < 1.2 * SR; i++)
        x[at + i] += gain * Math.min(1, i / 60) * Math.sin((2 * Math.PI * hz * i) / SR) * Math.exp((-fade * i) / SR);
    };
    const far = notes(10, 0.3).map((v, i) => (i > 5 * SR ? v : 0));
    // (as src/app/notify.ts makes it)
    tone(far, 0.5, 659, 0.12, 6);
    tone(far, 0.63, 988, 0.1, 6);
    for (const after of [0.35, 0.45, 0.55, 0.6]) {
      const mic = echoOf(far, 50, 0.15).map((v) => v + 0.0002 * rnd());
      for (const h of [1, 2, 3]) tone(mic, 0.5 + after, 330 * h, 0.15 / h, 3);
      const s = new EchoStage(wasm, SR, TAIL);
      const delays = [s.delayMs];
      for (let k = 0; k + FRAME <= mic.length; k += FRAME) {
        s.process([mic.subarray(k, k + FRAME)], far.subarray(k, k + FRAME));
        if (s.delayMs !== delays.at(-1)) delays.push(s.delayMs);
      }
      expect.soft(delays, `${after} s after`).toEqual([0]);
    }
  });
});
