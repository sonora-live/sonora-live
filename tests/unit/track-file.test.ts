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
/** 20 MB of MP3 that come at 1 MB a second, as they are read */
class Slow extends File {
  static come = 0;
  static bytes = (() => {
    const frame = new Uint8Array(Math.floor((144 * 256_000) / 44_100));
    frame.set([0xff, 0xfb, 0xd0]);
    const all = new Uint8Array(20 * MB);
    for (let i = 0; i + frame.length <= all.length; i += frame.length) all.set(frame, i);
    return all;
  })();
  constructor(
    private from = 0,
    private to = Slow.bytes.length,
  ) {
    super([Slow.bytes.subarray(from, to)], 'song.mp3', { type: 'audio/mpeg' });
  }
  slice(a = 0, b = this.size): Blob {
    return new Slow(this.from + a, Math.min(this.to, this.from + b));
  }
  async arrayBuffer(): Promise<ArrayBuffer> {
    while (Slow.come < this.to) {
      await new Promise((r) => setTimeout(r, 1000));
      Slow.come += MB;
    }
    return super.arrayBuffer();
  }
}

it('a track that comes slowly, from a network drive: “Opening…” soon, rather than nothing for twenty seconds', async () => {
  const ana = await alone();
  ana.do((s) => void s.backing.load(new Slow()));
  await pass(2500);
  expect(ana.session.backing.track.peek()?.name).toBe('song.mp3');
  await pass(40_000);
  expect(ana.toasts.join()).not.toContain('song.mp3');
});
