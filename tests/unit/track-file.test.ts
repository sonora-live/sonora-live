// The file of a backing track, from wherever it lies: on a stick that was pulled out, or kept online only.
import { afterEach, expect, it, vi } from 'vitest';
import { App } from './support/app.ts';
import { audioGlobals, FakeContext } from './support/audio.ts';
import { pass } from './support/pages.ts';

vi.mock('../../src/media/stretch.ts', () => ({
  NotLoaded: class NotLoaded extends Error {},
  StretchPlayer: class {
    duration = 240;
    playing = false;
    static create = async () => new this();
    earliest = () => performance.now() + 100;
    toPerf = (at: number) => at;
    positionAt = () => null;
    play() {}
    stop() {}
    setVolume() {}
    dispose() {}
  },
}));

afterEach(() => App.over());

async function alone() {
  const app = new App();
  audioGlobals();
  // (nothing is told of a file's first bytes either)
  vi.stubGlobal(
    'Audio',
    class {
      set src(_: string) {}
      removeAttribute() {}
      load() {}
    },
  );
  return app.enter('Ana', '', { calibration: { 'Speakers|Laptop': 0 } }, { AudioContext: FakeContext });
}

/** there by its name only: online only without internet, on a stick that was pulled out, changed since */
class Gone extends File {
  arrayBuffer(): Promise<ArrayBuffer> {
    return Promise.reject(new DOMException('could not be read', 'NotReadableError'));
  }
  slice(): Blob {
    return new Gone([], this.name);
  }
}

it('a track whose file cannot be read: it is said, and the one that was there stays', async () => {
  const ana = await alone();
  ana.do((s) => void s.backing.load(new File([new Uint8Array(3000)], 'waltz.wav', { type: 'audio/wav' })));
  await pass(5000);
  const { id } = ana.session.backing.shared.peek();
  expect(id).toBeTruthy();
  ana.do((s) => void s.backing.load(new Gone([new Uint8Array(3000)], 'song.mp3', { type: 'audio/mpeg' })));
  await pass(3000);
  expect(ana.toasts.join()).toContain('song.mp3 cannot be read');
  expect(ana.session.backing.shared.peek().id).toBe(id);
});

const MB = 1 << 20;
/** 20 MB of MP3: eleven minutes at 256 kbit/s, an hour and a half at 32 */
const mp3 = (kbit: 256 | 32) => {
  const frame = new Uint8Array(Math.floor((144_000 * kbit) / 44_100));
  frame.set([0xff, 0xfb, kbit === 256 ? 0xd0 : 0x10]);
  const all = new Uint8Array(20 * MB);
  for (let i = 0; i + frame.length <= all.length; i += frame.length) all.set(frame, i);
  return all;
};
/** It comes at 1 MB a second, as it is read. */
class Slow extends File {
  constructor(
    private all: Uint8Array<ArrayBuffer>,
    private come = { bytes: 0 },
    private from = 0,
    private to = all.length,
  ) {
    super([all.subarray(from, to)], 'song.mp3', { type: 'audio/mpeg' });
  }
  slice(a = 0, b = this.size): Blob {
    return new Slow(this.all, this.come, this.from + a, Math.min(this.to, this.from + b));
  }
  async arrayBuffer(): Promise<ArrayBuffer> {
    while (this.come.bytes < this.to) {
      await new Promise((r) => setTimeout(r, 1000));
      this.come.bytes += MB;
    }
    return super.arrayBuffer();
  }
}

it('a track that comes slowly, from a network drive: “Opening…” soon, rather than nothing for twenty seconds', async () => {
  const ana = await alone();
  ana.do((s) => void s.backing.load(new Slow(mp3(256))));
  await pass(2500);
  expect(ana.session.backing.track.peek()?.name).toBe('song.mp3');
  await pass(40_000);
  expect(ana.toasts.join()).not.toContain('song.mp3');
});

it('two chosen one after the other, the first from a slow stick: the second stays', async () => {
  const ana = await alone();
  const load = (f: File) => ana.do((s) => void s.backing.load(f));
  load(new Slow(mp3(256)));
  // (of the second its length is known at once: an MP3 of a second)
  load(new File([mp3(256).slice(0, 32_000)], 'waltz.mp3', { type: 'audio/mpeg' }));
  await pass(500);
  expect(ana.session.backing.track.peek()?.name).toBe('waltz.mp3');
  await pass(40_000);
  expect(ana.session.backing.track.peek()?.name).toBe('waltz.mp3');
});

it('an hour of music on a slow stick, chosen by mistake: refused once that is known, and the track that was there is back', async () => {
  const ana = await alone();
  const load = (f: File) => ana.do((s) => void s.backing.load(f));
  load(new File([new Uint8Array(3000)], 'waltz.wav', { type: 'audio/wav' }));
  await pass(5000);
  ana.do((s) => s.backing.seek(42));
  const { id } = ana.session.backing.shared.peek();
  load(new Slow(mp3(32)));
  await pass(60_000);
  expect(ana.toasts.join()).toContain('too long');
  expect(ana.session.backing.shared.peek()).toMatchObject({ id, pos: 42, playing: false });
  expect(ana.session.backing.track.peek()?.name).toBe('waltz.wav');
});

it('the same, chosen twice because nothing seems to happen: the track that was there is back; without one, there is none', async () => {
  const ana = await alone();
  const { backing } = ana.session;
  const load = (f: File) => ana.do((s) => void s.backing.load(f));
  const twice = async () => {
    load(new Slow(mp3(32)));
    await pass(6000);
    load(new Slow(mp3(32)));
    await pass(90_000);
  };
  await twice();
  expect(backing.shared.peek().id).toBeNull();
  load(new File([new Uint8Array(3000)], 'waltz.wav', { type: 'audio/wav' }));
  await pass(5000);
  ana.do((s) => s.backing.seek(42));
  const { id } = backing.shared.peek();
  await twice();
  expect(backing.shared.peek()).toMatchObject({ id, pos: 42, playing: false });
  expect(backing.track.peek()?.name).toBe('waltz.wav');
});
