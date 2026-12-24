// The microphone's level as it is shown (src/media/meter.ts): looked at ten times a second, and still nothing missed.

import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const RATE = 48_000;
/** the sound at a moment (ms on the page's clock), left and right */
let sound: (t: number) => [number, number] = () => [0, 0];
/** how often the page took a look */
let looks = 0;

const node = <T extends object>(more = {} as T) => ({ connect: (x: unknown) => x, disconnect() {}, ...more });
vi.stubGlobal('document', { hidden: false });
vi.stubGlobal('MediaStream', class {});
vi.stubGlobal('window', {
  AudioContext: class {
    state = 'running';
    sampleRate = RATE;
    addEventListener() {}
    createMediaStreamSource = () => node();
    createGain = () => node();
    createChannelSplitter = () => node({ connect: (ear: { side: number }, side: number) => (ear.side = side) });
    createAnalyser = () =>
      node({
        side: 0,
        fftSize: 0,
        getFloatTimeDomainData(to: Float32Array) {
          if (!this.side) looks++;
          const now = performance.now();
          for (let i = 0; i < to.length; i++) to[i] = sound(now - ((to.length - i) * 1000) / RATE)[this.side as 0 | 1];
        },
      });
  },
});
const { Meter } = await import('../../src/media/meter.ts');

const tone = (t: number, loud: number) => loud * Math.sin(2 * Math.PI * 0.44 * t);
let m: InstanceType<typeof Meter>;
beforeEach(() => {
  vi.useFakeTimers();
  sound = () => [0, 0];
  m = new Meter();
  m.attach({ label: 'mic' } as MediaStreamTrack);
});
afterEach(() => {
  m.detach();
  vi.useRealTimers();
});

it('a chord too loud for the microphone is seen, however short, and wherever it falls', async () => {
  for (const at of [1010, 3050, 5099, 7100]) {
    await vi.advanceTimersByTimeAsync(at - 10 - performance.now());
    expect(m.clipping.value).toBe(false);
    sound = (t) => (t >= at && t < at + 12 ? [tone(t, 1), tone(t, 1)] : [0, 0]);
    await vi.advanceTimersByTimeAsync(250);
    expect(m.clipping.value).toBe(true);
  }
});

it('the bars rise at once and fall softly; in silence nothing on the screen moves', async () => {
  let moved = 0;
  const stop = m.level.subscribe(() => moved++);
  await vi.advanceTimersByTimeAsync(5000);
  expect(moved).toBe(1);
  sound = (t) => [tone(t, 0.3), tone(t, 0.3)];
  await vi.advanceTimersByTimeAsync(200);
  // (−13.5 dB, of 60)
  expect(m.level.value).toBeCloseTo(0.8, 1);
  sound = () => [0, 0];
  await vi.advanceTimersByTimeAsync(100);
  expect(m.level.value).toBeGreaterThan(0.2);
  await vi.advanceTimersByTimeAsync(1000);
  expect(m.level.value).toBe(0);
  looks = 0;
  await vi.advanceTimersByTimeAsync(1000);
  expect(looks).toBeLessThanOrEqual(10);
  stop();
});

it('a voice in one input and a guitar in the other are not taken for the two sides of one sound', async () => {
  // (the guitar never rests; the voice does, for a twentieth of a second between two words)
  sound = (t) => [t % 800 < 750 ? tone(t, 0.2) : 0, 0];
  await vi.advanceTimersByTimeAsync(5000);
  expect(m.oneSided.value).toBe(true);
  sound = (t) => [t % 800 < 750 ? tone(t, 0.2) : 0, tone(t, 0.2)];
  await vi.advanceTimersByTimeAsync(20_000);
  expect(m.oneSided.value).toBe(true);
  // one sound, on both sides
  sound = (t) => [tone(t, 0.2), tone(t, 0.15)];
  await vi.advanceTimersByTimeAsync(12_000);
  expect(m.oneSided.value).toBe(false);
});
