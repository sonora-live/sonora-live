// The metronome's clicks as they are heard, on speakers and on headphones that play late (Bluetooth: a sound is heard
// 150 ms or more after it was made). The audio context is a stand-in that notes when each click sounds.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => {
  const g = globalThis as Record<string, unknown>;
  g.document ??= { title: '', hidden: false, addEventListener() {}, documentElement: {} };
  return { latency: 20, clicks: [] as { at: number; cancelled: boolean }[] };
});

vi.mock('../../src/media/engine.ts', () => {
  const now = () => performance.now() / 1000;
  const ctx = {
    state: 'running',
    sampleRate: 48_000,
    get currentTime() {
      return now();
    },
    getOutputTimestamp: () => ({ contextTime: now() - h.latency / 1000, performanceTime: performance.now() }),
    createGain: () => ({ connect() {}, disconnect() {}, gain: { setTargetAtTime() {} } }),
    createBuffer: (_channels: number, n: number) => ({ getChannelData: () => new Float32Array(n) }),
    createBufferSource() {
      const click = { at: 0, cancelled: false };
      const src = {
        onended: null as (() => void) | null,
        connect() {},
        start(t: number) {
          click.at = Math.max(t, now());
          h.clicks.push(click);
          setTimeout(() => src.onended?.(), (click.at - now()) * 1000 + 60);
        },
        // (what was made already is heard)
        stop() {
          if (click.at > now()) click.cancelled = true;
        },
      };
      return src;
    },
  };
  return { engine: { ensure: () => ctx, ctx, trackBus: {}, outputLatencyMs: 20 } };
});

const { Metronome } = await import('../../src/app/metronome.ts');
const { settings } = await import('../../src/app/settings.ts');

const alone = {
  selfId: () => 'me',
  observer: () => false,
  peers: () => [],
  send() {},
  note() {},
  mayControl: () => true,
};
/** when each click is heard (ms, on the page's clock) */
const heard = () =>
  h.clicks
    .filter((c) => !c.cancelled)
    .map((c) => c.at * 1000 + h.latency)
    .sort((a, b) => a - b);
const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);

let m: InstanceType<typeof Metronome>;
beforeEach(() => {
  vi.useFakeTimers();
  // (at 0 nothing has been heard yet, and the context says nothing about when)
  vi.advanceTimersByTime(1000);
  h.clicks.length = 0;
  settings.value = { ...settings.value, metronome: { ...settings.value.metronome, bpm: 97, beats: 4, sub: 1 } };
  m = new Metronome(alone);
});
afterEach(() => {
  m.clear();
  vi.useRealTimers();
});

describe.each([20, 160, 300])('with sound heard %i ms after it is made', (latency) => {
  beforeEach(() => void (h.latency = latency));

  it('the clicks come at the tempo, from the first on, each time it is started', async () => {
    for (let k = 0; k < 2; k++) {
      m.start();
      const { anchor } = m.shared.value;
      await wait(10_000);
      const beat = 60_000 / 97;
      const played = heard().filter((t) => t >= anchor - 1);
      expect(played.length).toBeGreaterThan(14);
      played.forEach((t, i) => expect(Math.abs(t - (anchor + i * beat))).toBeLessThan(1));
      m.stop();
      await wait(1000);
    }
  });

  it('a new tempo gives no beat twice, and leaves none out', async () => {
    m.start();
    await wait(3000);
    for (let i = 0; i < 40; i++) {
      await wait(2000 + ((i * 37) % 619));
      m.setBpm(m.shared.value.bpm === 97 ? 98 : 97);
      await wait(1500);
      const last = heard().slice(-6);
      const gaps = last.slice(1).map((t, k) => t - last[k]);
      expect(Math.min(...gaps)).toBeGreaterThan(550);
      expect(Math.max(...gaps)).toBeLessThan(680);
    }
  });
});
