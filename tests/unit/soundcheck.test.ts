import { afterEach, describe, expect, it, vi } from 'vitest';
import { findSweep, heard, makeSweep } from '../../src/media/soundcheck-core.ts';
import { find, NoSound, runSoundCheck } from '../../src/media/soundcheck.ts';
import { piece, play, power } from './support/sounds.ts';

const rate = 48000;
let seed = 3;
const noise = (a: number) => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 2 * a;

/** A recording: `before` s of room noise, the sweep `delay` s after its start, at `gain`, with a reflection. */
function room(delay: number, gain: number, noiseLevel = 0.002, seconds = 1.5): { rec: Float32Array; start: number } {
  const sweep = makeSweep(rate);
  const start = Math.floor(0.2 * rate);
  const rec = new Float32Array(Math.floor(seconds * rate));
  for (let i = 0; i < rec.length; i++) rec[i] = noise(noiseLevel);
  const d = start + Math.floor(delay * rate);
  for (let i = 0; i < sweep.length; i++) {
    if (d + i < rec.length) rec[d + i] += sweep[i] * gain;
    const r = d + Math.floor(0.011 * rate) + i;
    if (r < rec.length) rec[r] += sweep[i] * gain * 0.4;
  }
  return { rec, start };
}

describe('sound check', () => {
  it('finds the sweep from speakers and its delay, to the sample', () => {
    const { rec, start } = room(0.0634, 0.2);
    const f = findSweep(makeSweep(rate), rec, start, rate);
    expect(heard(f)).toBe(true);
    expect(Math.abs(f.lag - 0.0634)).toBeLessThan(1.5 / rate);
  });

  it('measures a long Bluetooth delay too', () => {
    const { rec, start } = room(0.231, 0.05);
    const f = findSweep(makeSweep(rate), rec, start, rate);
    expect(heard(f)).toBe(true);
    expect(Math.abs(f.lag - 0.231)).toBeLessThan(1.5 / rate);
  });

  it('hears nothing with headphones: noise alone, or a faint leak below the noise', () => {
    const quiet = room(0.05, 0, 0.01);
    expect(heard(findSweep(makeSweep(rate), quiet.rec, quiet.start, rate))).toBe(false);
    const leak = room(0.05, 0.0005, 0.02);
    expect(heard(findSweep(makeSweep(rate), leak.rec, leak.start, rate))).toBe(false);
  });

  it('still finds it under music-like noise', () => {
    const { rec, start } = room(0.08, 0.05, 0.03);
    const f = findSweep(makeSweep(rate), rec, start, rate);
    expect(heard(f)).toBe(true);
    expect(Math.abs(f.lag - 0.08)).toBeLessThan(2 / rate);
  });
});

describe('what the sound check concludes', () => {
  /** the two sweeps as played, and what a microphone made of them */
  const played = new Float32Array(1.6 * rate);
  for (const at of [0.25, 0.9]) played.set(makeSweep(rate), at * rate);
  const hears = (gain: number, noiseLevel = 0.002) =>
    played.map((_, i) => (played[i - 2400] ?? 0) * gain + noise(noiseLevel));
  const check = (recorded: Float32Array, cancelled = false) => find([played], [recorded], rate, cancelled);

  it('speakers when they are heard, headphones when they are not', () => {
    expect(check(hears(0.2))).toMatchObject({ heard: true, unsure: false, roundTripMs: 50 });
    expect(check(hears(0))).toMatchObject({ heard: false, unsure: false });
  });

  it('never headphones because the browser took the speakers’ sound out of the microphone', () => {
    expect(check(hears(0), true)).toMatchObject({ heard: false, unsure: true });
    // (heard all the same: speakers, for sure)
    expect(check(hears(0.2), true)).toMatchObject({ heard: true, unsure: false });
  });

  it('never headphones because the microphone gives nothing at all (a mute key)', () => {
    expect(check(hears(0, 0))).toMatchObject({ heard: false, unsure: true });
  });

  it('never headphones because someone plays a chord over one of the two sweeps, or a slow speaker is late', () => {
    const chord = (i: number) => {
      const s = i / rate - 0.85;
      if (s < 0) return 0;
      return [262, 330, 392, 523].reduce((x, f) => x + 0.2 * Math.sin(2 * Math.PI * f * s), 0) * Math.exp(-2 * s);
    };
    expect(check(hears(0.05).map((v, i) => v + chord(i)))).toMatchObject({ heard: false, unsure: true });
    // (the second one, 420 ms later, is cut off by the end of this recording)
    const late = played.map((_, i) => (played[i - 0.42 * rate] ?? 0) * 0.2 + noise(0.002));
    expect(check(late.subarray(0, 1.5 * rate))).toMatchObject({ heard: false, unsure: true });
  });

  it('never headphones because somebody plays on through both sweeps', () => {
    play(3);
    const piano = piece(6, { beat: 0.4 }).subarray(2 * rate);
    const loud = Math.sqrt(power(piano, 0, 1.6) / (1.6 * rate));
    expect(check(hears(0.03).map((v, i) => v + (piano[i] * 0.14) / loud))).toMatchObject({
      heard: false,
      unsure: true,
    });
    // (a quiet room says it: headphones, with somebody who breathes and a fan)
    expect(check(hears(0, 0.008))).toMatchObject({ heard: false, unsure: false });
  });

  it('nothing when the sweeps were not played (the sound was interrupted)', () => {
    expect(() => find([], [], rate, false)).toThrow(NoSound);
  });
});

describe('a sound check that cannot be made', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('gives up when the sound does not start (a phone in a call), and closes the microphone', async () => {
    vi.useFakeTimers();
    const track = { readyState: 'live', stop: () => (track.readyState = 'ended'), getSettings: () => ({}) };
    const stream = { getTracks: () => [track], getAudioTracks: () => [track] };
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: async () => stream } });
    const ctx = { state: 'suspended', resume: () => new Promise(() => {}) } as unknown as AudioContext;
    let why: unknown;
    void runSoundCheck(ctx, {} as AudioNode).catch((e: unknown) => (why = e));
    await vi.advanceTimersByTimeAsync(5000);
    expect(why).toBeInstanceOf(NoSound);
    expect(track.readyState).toBe('ended');
  });
});
