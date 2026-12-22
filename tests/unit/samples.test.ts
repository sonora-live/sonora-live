// Loading the grand piano's samples (src/midi/samples.ts): a network that comes and goes, browsers without Opus.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SampleLoader, SAMPLES } from '../../src/midi/samples.ts';

const buffer = { sampleRate: 48000, getChannelData: () => new Float32Array(10) } as unknown as AudioBuffer;
const MF = SAMPLES.mf.length;

/** A site that answers as `answer` says (by default, with every file). */
function site(answer: (url: string) => number | 'down' = () => 200) {
  const asked: string[] = [];
  vi.stubGlobal('fetch', async (url: string) => {
    asked.push(url);
    const status = answer(url);
    if (status === 'down') throw new TypeError('Failed to fetch');
    return { ok: status === 200, status, arrayBuffer: async () => new TextEncoder().encode(url).buffer };
  });
  return asked;
}

describe('the piano’s samples', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('come one at a time, and the piano is ready when the main layer is in', async () => {
    const asked = site();
    const l = new SampleLoader(async () => buffer, 'x/');
    let all = false;
    void l.load(['mf', 'pp'], 'ogg', true).then(() => (all = true));
    expect(l.state.value).toEqual({ at: 'loading', loaded: 0, total: MF + SAMPLES.pp.length, ready: false });
    await vi.advanceTimersByTimeAsync(30 * (MF - 1) + 1);
    expect(l.state.value).toMatchObject({ at: 'loading', loaded: MF, ready: true });
    expect(all).toBe(false);
    await vi.advanceTimersByTimeAsync(30 * SAMPLES.pp.length);
    expect(l.state.value).toMatchObject({ at: 'done', loaded: MF + SAMPLES.pp.length, ready: true });
    expect(all).toBe(true);
    expect(asked.length).toBe(MF + SAMPLES.pp.length);
  });

  it('a few seconds without a network lose none of them, and do not change their format', async () => {
    const from = Date.now();
    const asked = site(() => (Date.now() - from > 500 && Date.now() - from < 3500 ? 'down' : 200));
    const l = new SampleLoader(async () => buffer, 'x/');
    void l.load(['mf'], 'ogg', true);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(l.state.value).toEqual({ at: 'done', loaded: MF, total: MF, ready: true });
    expect(asked.every((u) => u.includes('.ogg'))).toBe(true);
    // tried less and less often meanwhile, not in a rush
    expect(asked.length).toBeLessThan(MF + 5);
  });

  it('without a network: says so, tries now and then, and goes on when it is back', async () => {
    let up = false;
    const asked = site(() => (up ? 200 : 'down'));
    const l = new SampleLoader(async () => buffer, 'x/');
    void l.load(['mf'], 'ogg', true);
    await vi.advanceTimersByTimeAsync(5000);
    expect(l.state.value).toMatchObject({ at: 'stuck', loaded: 0, ready: false });
    await vi.advanceTimersByTimeAsync(300_000);
    const tries = asked.length;
    // playing meanwhile does not hurry it: each key asks for the piano again
    for (let i = 0; i < 50; i++) void l.load(['mf'], 'ogg', true);
    expect(asked.length).toBe(tries);
    expect(tries).toBeLessThan(20);
    up = true;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(l.state.value).toMatchObject({ at: 'done', loaded: MF, ready: true });
  });

  it('a file missing on the site is not counted, and holds up nothing', async () => {
    site((u) => (u.includes('mf-c3') ? 404 : 200));
    const l = new SampleLoader(async () => buffer, 'x/');
    void l.load(['mf'], 'ogg', true);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(l.state.value).toEqual({ at: 'done', loaded: MF - 1, total: MF - 1, ready: true });
  });

  it('a browser that cannot decode Opus gets AAC from the first sample on', async () => {
    const asked = site();
    const l = new SampleLoader(async (data) => {
      if (new TextDecoder().decode(data).includes('.ogg')) throw new Error('cannot decode');
      return buffer;
    }, 'x/');
    void l.load(['mf'], 'ogg', true);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(l.state.value).toMatchObject({ at: 'done', loaded: MF });
    expect(asked.filter((u) => u.includes('.ogg')).length).toBe(1);
  });

  it('a key played meanwhile gets its own sample next', async () => {
    const asked = site();
    const l = new SampleLoader(async () => buffer, 'x/');
    void l.load(['mf', 'ff'], 'ogg', true);
    await vi.advanceTimersByTimeAsync(1);
    l.want('ff', 60);
    await vi.advanceTimersByTimeAsync(31);
    expect(asked[1]).toContain('/ff-c3.ogg');
    await vi.advanceTimersByTimeAsync(20_000);
    expect(l.state.value).toMatchObject({ at: 'done', loaded: MF + SAMPLES.ff.length });
  });
});
