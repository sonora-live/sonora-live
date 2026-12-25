// Whether AAC can be relied on: the browser says so, a tone recorded with it proves it (src/media/aac.ts).

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chrome, head, join, piece } from './support/mp4.ts';

const lesson = chrome(1);
const withSound = lesson.bytes;
const withoutSound = join(head([lesson.video], true, 'VideoHandler'), piece(0, [{ t: lesson.video, from: 0, to: 30 }]));

/** what the encoder does, and how loud its file is */
let encoder: { gives?: Uint8Array; fails?: boolean; loud: number };
let tried = 0;

class Recorder {
  static isTypeSupported = (m: string) => /mp4a/.test(m);
  state = 'inactive';
  onstart?: () => void;
  onstop?: () => void;
  onerror?: (e: { error: Error }) => void;
  ondataavailable?: (e: { data: Blob }) => void;
  constructor() {
    tried++;
  }
  start() {
    this.state = 'recording';
    if (encoder.fails) setTimeout(() => this.onerror?.({ error: new Error('EncodingError') }), 5);
    else if (encoder.gives) setTimeout(() => this.onstart?.(), 40);
  }
  stop() {
    this.state = 'inactive';
    if (!encoder.gives) return;
    this.ondataavailable?.({ data: new Blob([encoder.gives as BlobPart]) });
    this.onstop?.();
  }
}

const node = () => ({ gain: { value: 1 }, start() {}, stop() {}, disconnect() {}, connect: <T>(x: T) => x });
const track = { stop() {} };
const context = (sampleRate = 48_000, state = 'running') =>
  ({
    state,
    sampleRate,
    createOscillator: node,
    createGain: node,
    createMediaStreamDestination: () => ({ stream: { getAudioTracks: () => [track] } }),
    decodeAudioData: async () => ({ getChannelData: () => new Float32Array(100).fill(encoder.loud) }),
  }) as unknown as AudioContext;

const CHROME = 'Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36';
const SAFARI = 'Mozilla/5.0 (Macintosh) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.4 Safari/605.1.15';

/** a page just opened */
async function page(userAgent = CHROME) {
  vi.resetModules();
  vi.stubGlobal('navigator', { userAgent, language: 'en', maxTouchPoints: 0 });
  vi.stubGlobal('MediaRecorder', Recorder);
  vi.stubGlobal('MediaStream', class {});
  const canvas = {
    getContext: () => ({ fillRect() {} }),
    captureStream: () => ({ getVideoTracks: () => [track], getTracks: () => [track] }),
  };
  vi.stubGlobal('document', { createElement: () => canvas, documentElement: {}, addEventListener() {} });
  const { recordsAac } = await import('../../src/media/aac.ts');
  const { pickMime } = await import('../../src/app/take.ts');
  return { recordsAac, pickMime };
}
const answer = async (p: Promise<boolean>) => {
  await vi.advanceTimersByTimeAsync(5000);
  return p;
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  encoder = { gives: withSound, loud: 0.5 };
  tried = 0;
});
afterEach(() => {
  expect(vi.getTimerCount()).toBe(0);
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('AAC, which every player opens', () => {
  it('is used when the tone is in the file; tried once in a visit', async () => {
    const { recordsAac, pickMime } = await page();
    const ctx = context();
    expect(await answer(recordsAac(ctx))).toBe(true);
    expect(await answer(recordsAac(ctx))).toBe(true);
    expect(tried).toBe(1);
    vi.stubGlobal('MediaRecorder', { isTypeSupported: () => true });
    expect(pickMime(false, true)).toBe('video/mp4;codecs=avc1.640028,mp4a.40.2');
    expect(pickMime(true, true)).toBe('audio/mp4;codecs=mp4a.40.2');
  });

  it.each([
    ['no sound in the file', () => (encoder.gives = withoutSound)],
    ['silence in the file', () => (encoder.loud = 0)],
    ['an encoder that fails (Windows, at 96 kHz)', () => (encoder.fails = true)],
    ['an encoder that never answers', () => (encoder.gives = undefined)],
  ])('%s: not used, though the browser says it can', async (_, wrong) => {
    wrong();
    const { recordsAac, pickMime } = await page();
    expect(await answer(recordsAac(context()))).toBe(false);
    vi.stubGlobal('MediaRecorder', { isTypeSupported: () => true });
    expect(pickMime(false, false)).toBe('video/mp4;codecs=avc1.640028,opus');
    expect(pickMime(true, false)).toBe('audio/webm;codecs=opus');
  });

  it('a trial while the sound was asleep says nothing: the next one does', async () => {
    encoder.gives = undefined;
    const { recordsAac } = await page();
    expect(await answer(recordsAac(context(48_000, 'suspended')))).toBe(false);
    encoder.gives = withSound;
    expect(await answer(recordsAac(context()))).toBe(true);
  });

  it('in Safari it is what was always recorded: nothing to try', async () => {
    const { recordsAac } = await page(SAFARI);
    expect(await recordsAac(context())).toBe(true);
    expect(tried).toBe(0);
  });
});
