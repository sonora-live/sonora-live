// The samples of the built-in piano (src/midi/piano.ts): how loud a key is, whatever is loaded.

import { expect, it, vi } from 'vitest';

interface Node {
  gain?: { value: number };
  to?: Node;
}
const { ctx, struck } = vi.hoisted(() => {
  const param = () => ({
    value: 1,
    setValueAtTime() {},
    linearRampToValueAtTime() {},
    exponentialRampToValueAtTime() {},
    setTargetAtTime() {},
    cancelScheduledValues() {},
  });
  const node = <T extends object>(more: T): T & Node => {
    const n: T & Node & { connect(x: Node): Node; disconnect(): void } = {
      ...more,
      connect: (x) => (n.to ??= x),
      disconnect() {},
    };
    return n;
  };
  /** the recordings that were started since */
  const struck: Node[] = [];
  const ctx = {
    state: 'running',
    currentTime: 0,
    sampleRate: 8000,
    createGain: () => node({ gain: param() }),
    createBiquadFilter: () => node({ frequency: param(), Q: param() }),
    createConvolver: () => node({}),
    createPeriodicWave: () => ({}),
    createBuffer: (_: number, n: number) => ({ getChannelData: () => new Float32Array(n) }),
    createBufferSource: () => {
      const n = node({ playbackRate: param(), start() {}, stop() {} });
      struck.push(n);
      return n;
    },
    decodeAudioData: async () => ({ sampleRate: 8000, getChannelData: () => new Float32Array(10).fill(1) }),
  };
  return { ctx, struck };
});
vi.mock('../../src/media/engine.ts', () => ({ engine: { ensure: () => ctx, out: {}, ctx } }));
vi.mock('../../src/app/platform.ts', () => ({ isMobile: true, browser: 'chrome', isAppleWebKit: () => false }));

it('on a phone, which loads one recording of each key: the harder it is struck, the louder, and as loud as meant', async () => {
  vi.useFakeTimers();
  const fetched = new Set<string>();
  vi.stubGlobal('fetch', async (url: string) => {
    fetched.add(String(url).replace(/[^/]*$/, ''));
    return { ok: true, arrayBuffer: async () => new ArrayBuffer(8) };
  });
  const { Piano, velocityGain } = await import('../../src/midi/piano.ts');
  const p = new Piano();
  void p.load(true);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(p.ready.value).toBe(true);
  // (all four would fill a phone's memory, and the page would be closed)
  expect([...fetched]).toHaveLength(1);
  for (let vel = 1; vel <= 127; vel++) {
    struck.length = 0;
    p.noteOn(60, vel, 'teacher');
    let level = 0;
    for (const s of struck) {
      let n: Node | undefined = s;
      while (n && !n.gain) n = n.to;
      level += n!.gain!.value;
    }
    expect([vel, struck.length]).toEqual([vel, 1]);
    expect(level / velocityGain(vel)).toBeCloseTo(1, 5);
  }
  vi.useRealTimers();
});
