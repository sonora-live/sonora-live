// Recording a lesson: whatever goes wrong, what was recorded belongs to the person and must survive. The browser's
// parts (its storage, its locks, the encoder, the audio graph) are played by small stand-ins; a second tab is a
// second copy of the app's modules in the same browser.

import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { signal } from '@preact/signals';
import { chrome } from './support/mp4.ts';

const h = await vi.hoisted(async () => {
  const { fakeIndexedDb } = await import('./fake-idb.ts');
  const g = globalThis as Record<string, any>;
  const h = {
    /** files given to the browser */
    saved: [] as { name: string; blob: Blob }[],
    toasts: [] as { title: string; body?: string }[],
    recorders: [] as any[],
    /** the disk is full (a function: looked at when something is written) */
    get full(): boolean {
      const { full } = this.db;
      return typeof full === 'function' ? full() : full;
    },
    set full(full: boolean | (() => boolean)) {
      this.db.full = full;
    },
    /** the encoder cannot start; never says that it stopped */
    noEncoder: false,
    mute: false,
    /** AAC was tried, and works (tests/unit/aac.test.ts) */
    aac: false,
    /** OPFS is refused (a private window) */
    noOpfs: false,
    left: 1e12,
    /** how often the browser was asked to keep the storage (Firefox asks the person each time) */
    persistAsked: 0,
    disk: null as any,
    db: fakeIndexedDb(),
    locks: null as any,
    onclick: null as null | (() => void),
    /** what the recorded picture shows */
    pictures: (() => []) as () => { label: string; main?: boolean }[],
  };

  let link: Blob | null = null;
  const element = () => ({
    style: {},
    setAttribute() {},
    appendChild() {},
    remove() {},
    download: '',
    click() {
      h.saved.push({ name: this.download, blob: link! });
      h.onclick?.();
    },
    play: async () => {},
  });
  g.document = {
    createElement: element,
    body: element(),
    title: '',
    hidden: false,
    addEventListener() {},
    documentElement: {},
  };
  URL.createObjectURL = (b) => ((link = b as Blob), 'blob:x');
  URL.revokeObjectURL = () => {};

  g.MediaStream = class {
    constructor(public tracks: { kind: string }[] = []) {}
    getAudioTracks = () => this.tracks.filter((x) => x.kind === 'audio');
    getVideoTracks = () => this.tracks.filter((x) => x.kind === 'video');
  };

  /** An encoder: a piece every second, a last one when it stops. */
  g.MediaRecorder = class {
    static isTypeSupported = () => true;
    state = 'inactive';
    ondataavailable!: (e: { data: Blob }) => void;
    onstop: (() => void) | null = null;
    n = 0;
    timer: any;
    constructor(
      public stream: any,
      public o: any,
    ) {
      if (h.noEncoder) throw new Error('NotSupportedError');
      h.recorders.push(this);
    }
    start(ms: number) {
      this.state = 'recording';
      this.timer = setInterval(() => this.piece(), ms);
    }
    piece() {
      this.ondataavailable({ data: new Blob([this.n++ ? `${this.n} ` : 'ftyp soun A_OPUS 1 ']) });
    }
    stop() {
      if (this.state === 'inactive') return;
      this.state = 'inactive';
      clearInterval(this.timer);
      if (h.mute) return;
      setTimeout(() => {
        this.ondataavailable({ data: new Blob(['end']) });
        this.onstop?.();
      }, 1);
    }
  };

  // the private file system
  g.FileSystemFileHandle = class {
    kind = 'file';
    blob = new Blob([]);
    getFile = async () => this.blob;
    async createWritable() {
      let data: Blob | string = '';
      return {
        write: async (x: Blob | string) => {
          if (h.full) throw new DOMException('no room', 'QuotaExceededError');
          data = x;
        },
        close: async () => void (this.blob = new Blob([data])),
      };
    }
  };
  class Dir {
    kind = 'directory';
    m = new Map<string, any>();
    get(n: string, make: boolean | undefined, f: () => any) {
      if (!this.m.has(n)) {
        if (!make) throw new DOMException('not there', 'NotFoundError');
        this.m.set(n, f());
      }
      return this.m.get(n);
    }
    getDirectoryHandle = async (n: string, o: any = {}) => this.get(n, o.create, () => new Dir());
    getFileHandle = async (n: string, o: any = {}) => this.get(n, o.create, () => new g.FileSystemFileHandle());
    async removeEntry(n: string) {
      if (!this.m.delete(n)) throw new DOMException('not there', 'NotFoundError');
    }
    async *[Symbol.asyncIterator]() {
      yield* [...this.m];
    }
  }
  h.disk = new Dir();

  // the locks of all the tabs
  h.locks = {
    held: [] as { name: string; free: () => void }[],
    waiting: [] as { name: string; go: () => void }[],
    request(name: string, f: () => unknown) {
      return new Promise<void>((resolve) => {
        const go = () => {
          let free!: () => void;
          const gone = new Promise<void>((r) => (free = r));
          const lock = { name, free };
          this.held.push(lock);
          void Promise.race([f(), gone]).then(() => {
            this.held = this.held.filter((x: unknown) => x !== lock);
            resolve();
            const next = this.waiting.findIndex((x: { name: string }) => x.name === name);
            if (next >= 0) this.waiting.splice(next, 1)[0].go();
          });
        };
        if (this.held.some((x: { name: string }) => x.name === name)) this.waiting.push({ name, go });
        else go();
      });
    },
    query: async () => ({ held: h.locks.held, pending: h.locks.waiting }),
  };
  Object.defineProperty(g, 'navigator', {
    configurable: true,
    value: {
      language: 'en',
      languages: ['en'],
      userAgent: 'test',
      locks: h.locks,
      storage: {
        getDirectory: async () => {
          if (h.noOpfs) throw new Error('SecurityError');
          return h.disk;
        },
        estimate: async () => ({ quota: h.left, usage: 0 }),
        persist: async () => (h.persistAsked++, true),
      },
    },
  });
  return h;
});
vi.mock('../../src/media/compositor.ts', () => ({
  Compositor: class {
    stream = new (globalThis as any).MediaStream([{ kind: 'video' }]);
    constructor(_w: number, _h: number, _fps: number, sources: () => { label: string; main?: boolean }[]) {
      h.pictures = sources;
    }
    start() {}
    stop() {}
  },
}));
vi.mock('../../src/media/aac.ts', async (real) => ({ ...(await real<object>()), recordsAac: async () => h.aac }));
vi.mock('../../src/app/notify.ts', () => ({ toast: (x: (typeof h.toasts)[0]) => void h.toasts.push(x) }));

type Recorder = import('../../src/app/recorder.ts').Recorder;

/** A piece of the audio graph: what goes into it. */
class Node {
  ins = new Set<Node>();
  outs = new Set<Node>();
  constructor(public of?: unknown) {}
  connect(x: Node) {
    x.ins.add(this);
    this.outs.add(x);
  }
  disconnect(x?: Node) {
    if (x && !this.outs.has(x)) throw new Error('not connected');
    for (const o of x ? [x] : [...this.outs]) {
      o.ins.delete(this);
      this.outs.delete(o);
    }
  }
}
/** something sound passes through */
class Through extends Node {
  delayTime = { value: 0 };
  channelCount = 2;
  channelCountMode = 'max';
}
class Destination extends Node {
  stream: unknown;
  constructor() {
    super();
    this.stream = Object.assign(new MediaStream([{ kind: 'audio' }] as never), { from: this });
  }
}
/** what is heard there */
const into = (d: Node): unknown[] =>
  [...d.ins].flatMap((n) => (n instanceof Through ? into(n) : [n.of])).filter((x) => x !== 'silence');
/** … and how much later than it reaches this page (ms), and whether as one channel */
const late = (d: Node, ms = 0): Record<string, number> =>
  Object.assign(
    {},
    ...[...d.ins].map((n) =>
      n instanceof Through ? late(n, ms + Math.round(n.delayTime.value * 1000)) : { [String(n.of)]: ms },
    ),
  );
const inTheMiddle = (d: Node): unknown[] =>
  [...d.ins].flatMap((n) =>
    !(n instanceof Through) ? [] : n.channelCount === 1 && n.channelCountMode === 'explicit' ? into(n) : inTheMiddle(n),
  );
const hears = (recorder: { stream: { from: Destination } }) => into(recorder.stream.from);

const audio = (name: string) => ({ kind: 'audio', readyState: 'live', name });
const settle = async () => {
  for (let i = 0; i < 25; i++) await new Promise((r) => setImmediate(r));
};
/** time goes by (in the encoder's seconds) */
const wait = async (ms: number) => {
  for (let t = 0; t < ms; t += 500) {
    await vi.advanceTimersByTimeAsync(Math.min(500, ms - t));
    await settle();
  }
};

const stop = async (rec: Recorder) => {
  const stopped = rec.stop();
  await wait(500);
  await stopped;
};

/** A tab with the app in a lesson. */
async function tab(voices = false) {
  vi.resetModules();
  const { Recorder } = await import('../../src/app/recorder.ts');
  const { settings } = await import('../../src/app/settings.ts');
  settings.value = { ...settings.value, record: { quality: '720p', voices } };
  const mic = signal<unknown>(audio('mic'));
  const screen = signal<unknown>(null);
  /** one's own screen or second camera */
  const mine = signal<unknown>(null);
  const peers = signal<unknown[]>([]);
  const sent: unknown[] = [];
  const chat: string[] = [];
  const mix: Destination[] = [];
  const oneSided = signal(false);
  const pianos = signal(new Map<string, { output(): Node }>());
  /** the others' notes sound on the instrument here */
  const onInstrument = signal(false);
  const track = new Node('track');
  const delays = { in: 0, out: 0 };
  /** how long the sound stood still so far (ms) */
  const stood = { ms: 0 };
  const ctx = {
    get currentTime() {
      return (performance.now() - stood.ms) / 1000;
    },
    createMediaStreamDestination: () => (mix.push(new Destination()), mix.at(-1)),
    createMediaStreamSource: (s: { tracks: { name: string }[] }) => new Node(s.tracks[0].name),
    createDelay: () => new Through(),
    createGain: () => new Through(),
    createConstantSource: () => Object.assign(new Node('silence'), { offset: { value: 1 }, start() {}, stop() {} }),
  };
  const rec: Recorder = new Recorder({
    selfId: () => 'me',
    selfName: () => 'Clara',
    peers: () => peers.value,
    camera: () => null,
    extra: () => mine.value,
    mic: () => mic.value,
    screenSound: () => screen.value,
    context: () => ctx,
    localSources: () => [track],
    oneSided: () => oneSided.value,
    tape: () => ({
      pianos,
      get onInstrument() {
        return onInstrument.value;
      },
      close: () => (pianos.value = new Map()),
    }),
    delays: () => delays,
    send: (m: unknown) => sent.push(m),
    note: (x: string) => chat.push(x),
    allowed: () => true,
  } as never);
  return { rec, mic, screen, mine, peers, sent, chat, mix, oneSided, pianos, onInstrument, delays, stood };
}
const person = (id: string, name: string) => ({
  id,
  link: 'connected',
  info: { id, name, role: 'player' },
  audio: new MediaStream([audio(name)] as never),
  screenAudio: null,
  remote: {},
});
/** the tab is gone, without a word */
const crash = () => {
  vi.clearAllTimers();
  for (const l of h.locks.held.splice(0)) l.free();
  h.locks.waiting.length = 0;
};
const folders = (): Map<string, any> => h.disk.m.get('recordings')?.m ?? new Map();
const pieces = (n: number, end = true) =>
  ['ftyp soun A_OPUS 1', ...Array.from({ length: n - 1 }, (_, i) => String(i + 2)), ...(end ? ['end'] : [])].join(' ');
const text = (i: number) => h.saved[i].blob.text();

beforeEach(() => {
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance', 'Date'],
    now: new Date(2026, 10, 13, 18, 5),
  });
  Object.assign(h, {
    full: false,
    noEncoder: false,
    mute: false,
    aac: false,
    noOpfs: false,
    left: 1e12,
    onclick: null,
    persistAsked: 0,
  });
  h.saved.length = h.toasts.length = h.recorders.length = 0;
});
afterEach(() => {
  crash();
  h.disk.m.clear();
  for (const m of h.db.stores.values()) m.clear();
  vi.useRealTimers();
});

describe('a recording', () => {
  it('for as long as it lasts, nothing is made anew each second (a stream stays with its microphone in Chrome)', async () => {
    const { rec, mic, peers } = await tab();
    peers.value = [person('leo', 'Leo')];
    await rec.start();
    await wait(3000);
    let streams = 0;
    vi.stubGlobal(
      'MediaStream',
      class extends MediaStream {
        constructor(of: never) {
          super(of);
          streams++;
        }
      },
    );
    onTestFinished(() => void vi.unstubAllGlobals());
    // (new statistics of everyone's connection)
    for (let i = 0; i < 10; i++, await wait(1000)) peers.value = [...peers.value];
    expect(streams).toBe(0);
    // (another microphone is one)
    mic.value = audio('another') as never;
    await wait(3000);
    expect(streams).toBe(1);
  });

  it('is saved when it stops, told to everyone, and kept as a spare copy', async () => {
    const { rec, sent, chat } = await tab();
    expect(await rec.start()).toBe(true);
    await wait(5000);
    expect(rec.elapsed.value).toBeGreaterThanOrEqual(4500);
    const stopped = rec.stop();
    // the others know at once, not once the files are written
    expect(sent.at(-1)).toEqual({ t: 'rec', on: false });
    expect(rec.state.value).toBe('saving');
    await wait(500);
    await stopped;
    expect(rec.state.value).toBe('idle');
    expect(h.saved.map((x) => x.name)).toEqual(['Lesson 2026-11-13 18.05.mp4']);
    expect(await text(0)).toBe(pieces(5));
    expect(chat).toEqual([
      'You started recording. Everyone is told.',
      'You stopped recording: Lesson 2026-11-13 18.05.mp4 is saved on this device.',
    ]);
    expect(rec.kept.value).toHaveLength(1);
    expect(rec.kept.value[0].saved).toBe(true);
    expect(rec.kept.value[0].head.durationMs).toBe(5000);
    // and again, from Settings
    await rec.save(rec.kept.value[0]);
    expect(await text(1)).toBe(pieces(5));
  });

  it('says whose picture is whose: a second camera is no screen', async () => {
    const { rec, peers, mine } = await tab();
    await rec.start();
    const extra = new MediaStream([{ kind: 'video' }] as never);
    const labels = (extra: string | null, more: object) => {
      peers.value = [{ ...person('ana', 'Ana'), ...more, remote: { extra } }];
      return h.pictures().map((x) => x.label);
    };
    expect(labels('camera', { extra })).toEqual(['Ana · second camera', 'Ana', 'Clara']);
    expect(labels('screen', { extra })).toEqual(["Ana's screen", 'Ana', 'Clara']);
    expect(labels(null, {})).toEqual(['Ana', 'Clara']);
    // (her picture pauses, on a line with room for the sound only: her initials, not the last one that came)
    const video = new MediaStream([{ kind: 'video' }] as never);
    const filmed = (theirsPaused: boolean) => {
      labels(null, { video, stats: { theirsPaused } });
      return !!(h.pictures()[0] as { el?: unknown }).el;
    };
    expect([filmed(false), filmed(true)]).toEqual([true, false]);
    // one's own by name too: the film is for both
    for (const [kind, label] of [
      ['screen', "Clara's screen"],
      ['camera', 'Clara · second camera'],
    ]) {
      mine.value = { track: { kind: 'video' }, kind };
      expect(labels(null, {})).toEqual(['Ana', label, 'Clara']);
    }
    mine.value = null;
    // (large is the first of those: the open score, as on the screen)
    rec.extraPicture = () => ({ width: 700, height: 1000 }) as HTMLCanvasElement;
    for (const kind of ['camera', 'screen']) {
      labels(kind, { extra });
      expect(h.pictures().find((x) => x.main)?.label).toBe('');
    }
    const stopped = rec.stop();
    await wait(500);
    await stopped;
  });

  it('of someone who left the lesson is saved without a word in the chat', async () => {
    const { rec, chat } = await tab();
    await rec.start();
    await wait(3000);
    const ended = rec.end();
    chat.length = 0;
    await wait(500);
    await ended;
    expect(h.saved).toHaveLength(1);
    expect(chat).toEqual([]);
    expect(h.toasts.map((x) => x.title)).toEqual(['Your recording is saved on this device']);
  });

  it('stopped, and the lesson left while it is being saved: the next lesson’s chat says nothing of it', async () => {
    const { rec, chat } = await tab();
    await rec.start();
    await wait(3000);
    void rec.stop();
    const ended = rec.end();
    chat.length = 0;
    await wait(500);
    await ended;
    expect(h.saved).toHaveLength(1);
    expect(chat).toEqual([]);
  });

  it('given up while it starts leaves nothing behind', async () => {
    const { rec, chat, sent } = await tab();
    const started = rec.start();
    const ended = rec.end();
    await settle();
    await wait(2000);
    expect(await started).toBe(false);
    await ended;
    expect(rec.state.value).toBe('idle');
    expect(h.recorders.every((r) => r.state === 'inactive')).toBe(true);
    expect([...folders().keys()]).toEqual([]);
    expect([chat, sent, h.saved]).toEqual([[], [], []]);
    // and the next one starts
    const again = rec.start();
    await settle();
    expect(await again).toBe(true);
  });

  it('that cannot start leaves nothing to recover', async () => {
    const { rec } = await tab();
    h.noEncoder = true;
    expect(await rec.start()).toBe(false);
    expect(rec.error.value).toBe('The recording could not start.');
    expect([...folders().keys()]).toEqual([]);
    await rec.refresh();
    expect(rec.kept.value).toEqual([]);
    h.noEncoder = false;
    expect(await rec.start()).toBe(true);
  });

  it('has the sound of a screen shared while alone', async () => {
    const { rec, screen, mix } = await tab();
    await rec.start();
    expect(into(mix[0])).toEqual(['mic', 'track']);
    screen.value = audio('screen');
    expect(into(mix[0])).toEqual(['mic', 'track', 'screen']);
  });
});

/** The spare copy of a lesson of last week. */
async function anOldOne(rec: Recorder): Promise<string> {
  await rec.start();
  await wait(3000);
  void rec.stop();
  await wait(500);
  await rec.refresh();
  vi.setSystemTime(Date.now() + 7 * 86400_000);
  h.toasts.length = 0;
  return rec.kept.value[0].id;
}

describe('when something goes wrong', () => {
  it('a full disk ends it, and the file has everything up to that moment', async () => {
    const { rec, sent } = await tab();
    await rec.start();
    await wait(3000);
    h.full = true;
    await wait(2000);
    expect(rec.state.value).toBe('idle');
    expect(sent.at(-1)).toEqual({ t: 'rec', on: false });
    // the piece that did not fit, and the last one, too
    expect(await text(0)).toBe(pieces(4));
    expect(h.toasts[0].title).toBe('Storage ran out: the recording was kept up to that point.');
    // that file may not have fitted either: what was stored is still offered
    h.full = false;
    await rec.refresh();
    expect(rec.kept.value.map((k) => k.saved)).toEqual([false]);
    expect(await rec.start()).toBe(true);
  });

  it('a full disk: the spare copy of an older lesson goes, and it goes on with no piece missing', async () => {
    // (Chrome says that there are 10 GB, whatever there is)
    h.left = 10 * 2 ** 30;
    const { rec } = await tab();
    const spare = await anOldOne(rec);
    await rec.start();
    await wait(65_000);
    h.full = () => folders().has(spare);
    await wait(5000);
    expect(rec.state.value).toBe('recording');
    expect(folders().has(spare)).toBe(false);
    // (it was a small one)
    expect(h.toasts.map((x) => x.title)).toEqual([
      'An older recording was removed to make room for this one',
      'Little space left on this device: the recording may stop early.',
    ]);
    void rec.stop();
    await wait(500);
    expect(await text(1)).toBe(pieces(70));
  });

  it('a disk that is full before it starts: the same; and with nothing to remove, the reason is said', async () => {
    const { rec } = await tab();
    const spare = await anOldOne(rec);
    h.full = () => folders().has(spare);
    expect(await rec.start()).toBe(true);
    void rec.stop();
    await wait(500);
    h.full = true;
    h.toasts.length = 0;
    expect(await rec.start()).toBe(false);
    expect(rec.error.value).toBe('There is no room left on this device. Free some space, then record again.');
    expect(h.toasts).toEqual([]);
  });

  it('a full disk, and the browser clears everything (Chrome): not said to be kept, and the next one works', async () => {
    const { rec, chat } = await tab(true);
    const spare = await anOldOne(rec);
    const files = h.saved.length; // (its picture, and the sound of one)
    await rec.start();
    await wait(3000);
    h.full = () => (h.disk.m.clear(), true);
    await wait(2000);
    expect(rec.state.value).toBe('idle');
    expect(h.saved).toHaveLength(files);
    expect(h.toasts.map((x) => x.title)).toEqual(['This recording is gone: the browser has deleted it']);
    expect(chat.at(-1)).toBe('You started recording. Everyone is told.');
    expect(rec.kept.value).toEqual([]);
    // (there is room again now)
    h.full = false;
    expect(await rec.start()).toBe(true);
    await wait(3000);
    void rec.stop();
    await wait(500);
    expect(await text(files)).toBe(pieces(3));
    expect(folders().has(spare)).toBe(false);
  });

  it('a storage that fails for a moment does not end it, and no piece is missing', async () => {
    const { rec } = await tab();
    await rec.start();
    await wait(3000);
    setTimeout(() => (h.full = true), 900);
    setTimeout(() => (h.full = false), 1300);
    await wait(3000);
    expect(rec.state.value).toBe('recording');
    expect(h.toasts).toEqual([]);
    void rec.stop();
    await wait(500);
    expect(await text(0)).toBe(pieces(6));
  });

  it('a full disk in the browser’s database ends it too', async () => {
    h.noOpfs = true;
    const { rec } = await tab();
    expect(await rec.start()).toBe(true);
    await wait(3000);
    expect(h.db.stores.get('sonora-recordings/parts')!.size).toBe(3);
    h.full = true;
    await wait(2000);
    expect(rec.state.value).toBe('idle');
    expect(await text(0)).toBe(pieces(4));
  });

  it('the browser closes its database in the middle (Safari): it goes on, and no piece is missing', async () => {
    h.noOpfs = true;
    const { rec } = await tab();
    await rec.start();
    await wait(3000);
    h.db.close(false);
    await wait(2000);
    h.db.close(true);
    await wait(2000);
    expect(rec.state.value).toBe('recording');
    expect(h.db.stores.get('sonora-recordings/parts')!.size).toBe(7);
    void rec.stop();
    await wait(500);
    expect(await text(0)).toBe(pieces(7));
  });

  it('where the private file system is refused, it goes to the database, and is found there', async () => {
    h.noOpfs = true;
    const { rec } = await tab();
    await rec.start();
    await wait(4000);
    crash();
    const next = await tab();
    await next.rec.refresh();
    expect(next.rec.kept.value.map((k) => k.saved)).toEqual([false]);
    await next.rec.save(next.rec.kept.value[0]);
    expect(await text(0)).toBe(pieces(4, false) + ' ');
    expect(next.rec.kept.value.map((k) => k.saved)).toEqual([true]);
    await next.rec.remove(next.rec.kept.value[0]);
    expect(h.db.stores.get('sonora-recordings/parts')!.size + h.db.stores.get('sonora-recordings/meta')!.size).toBe(0);
  });

  it('an encoder that stops by itself: what it gave is saved, and the person told', async () => {
    const { rec } = await tab();
    await rec.start();
    await wait(3000);
    h.recorders[0].stop();
    await wait(500);
    expect(rec.state.value).toBe('idle');
    expect(await text(0)).toBe(pieces(3));
    expect(h.toasts.map((x) => x.title)).toEqual(['The recording stopped by itself']);
  });

  it('an encoder that stops before it gave anything: not said to be saved', async () => {
    const { rec } = await tab();
    await rec.start();
    const [r] = h.recorders;
    clearInterval(r.timer);
    r.state = 'inactive';
    r.ondataavailable({ data: new Blob([]) });
    r.onstop();
    await wait(8000);
    expect([rec.state.value, h.saved, rec.kept.value]).toEqual(['idle', [], []]);
    expect(h.toasts.map((x) => x.body)).toEqual(['Nothing was recorded. Start another one, or try another browser.']);
  });

  it('a WebM file (Chrome writes it without its length): players know how long it is, and can go back in it', async () => {
    const { rec } = await tab();
    const { isTypeSupported } = MediaRecorder;
    MediaRecorder.isTypeSupported = (type) => type.includes('webm');
    await rec.start();
    MediaRecorder.isTypeSupported = isTypeSupported;
    const [encoder] = h.recorders;
    const { piece } = encoder;
    // (its head: a segment of unknown size, with a time scale, and no duration)
    const head = [0x1a, 0x45, 0xdf, 0xa3, 0x84, 0x42, 0x82, 0x81, 0x77, 0x18, 0x53, 0x80, 0x67, 0x01];
    const info = [0x15, 0x49, 0xa9, 0x66, 0x87, 0x2a, 0xd7, 0xb1, 0x83, 0x0f, 0x42, 0x40];
    const cluster = [0x1f, 0x43, 0xb6, 0x75, 0x84, 1, 2, 3, 4];
    encoder.piece = () => {
      encoder.piece = piece;
      encoder.n++;
      encoder.ondataavailable({
        data: new Blob([new Uint8Array([...head, ...Array(7).fill(0xff), ...info, ...cluster]), ' A_OPUS ']),
      });
    };
    await wait(5000);
    await stop(rec);
    expect(h.saved[0].name).toMatch(/\.webm$/);
    const file = new Uint8Array(await h.saved[0].blob.arrayBuffer());
    // Duration: 0x4489, its size, a number of milliseconds
    const at = file.findIndex((b, i) => b === 0x44 && file[i + 1] === 0x89);
    expect(at).toBeGreaterThan(0);
    const length = new DataView(file.buffer, at + 3);
    expect((file[at + 2] & 0x7f) === 8 ? length.getFloat64(0) : length.getFloat32(0)).toBe(5000);
  });

  it('an MP4 (written as a live stream): a file that says how long it is, and that one can move in', async () => {
    const { rec } = await tab();
    await rec.start();
    const [encoder] = h.recorders;
    const lesson = chrome(5);
    encoder.piece = () => encoder.ondataavailable({ data: new Blob([lesson.pieces[encoder.n++] as BlobPart]) });
    await wait(6000);
    encoder.stop = () => ((encoder.state = 'inactive'), encoder.onstop());
    await stop(rec);
    expect(h.saved[0].name).toMatch(/\.mp4$/);
    const file = new Uint8Array(await h.saved[0].blob.arrayBuffer());
    const v = new DataView(file.buffer);
    const mvhd = v.getUint32(0) + 16;
    expect(v.getUint32(mvhd + 20)).toBe(1000);
    expect(Math.abs(Number(v.getBigUint64(mvhd + 24)) - 5000)).toBeLessThan(100);
    expect(h.toasts).toEqual([]);
  });

  it('where AAC works, the lesson and each voice are in it: what every player and every sound editor opens', async () => {
    h.aac = true;
    const { rec, peers } = await tab(true);
    peers.value = [person('leo', 'Leo')];
    await rec.start();
    await wait(3000);
    expect(h.recorders.map((r) => r.o.mimeType)).toEqual([
      'video/mp4;codecs=avc1.640028,mp4a.40.2',
      'audio/mp4;codecs=mp4a.40.2',
      'audio/mp4;codecs=mp4a.40.2',
    ]);
    // (Windows' encoder knows these only)
    for (const r of h.recorders) expect([96_000, 128_000, 160_000, 192_000]).toContain(r.o.audioBitsPerSecond);
    await stop(rec);
    expect(h.saved.map((f) => f.name.split('.').pop())).toEqual(['mp4', 'm4a', 'm4a']);
  });

  it('after a call, in Safari: the sound does not run ahead of the picture (18.4 sees to that itself, those before do not)', async () => {
    h.aac = true;
    const nav = navigator as { userAgent: string };
    const { isTypeSupported } = MediaRecorder;
    onTestFinished(() => {
      nav.userAgent = 'test';
      MediaRecorder.isTypeSupported = isTypeSupported;
    });
    /** what is noted of how late the sound is, at the end of a recording in which it stood still for four seconds */
    const noted = async (version: string, webm: boolean) => {
      nav.userAgent = `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/${version} Safari/605.1.15`;
      MediaRecorder.isTypeSupported = (type) => webm || !type.includes('webm');
      const { rec, stood } = await tab();
      await rec.start();
      await wait(8000);
      stood.ms += 4000;
      await wait(8000);
      const [f] = [...folders().values()].slice(-1);
      const { late } = JSON.parse(await f.m.get('meta.json').blob.text()) as { late?: [number, number][] };
      await stop(rec);
      return late?.at(-1)![1];
    };
    expect(await noted('17.6', false)).toBe(4000);
    expect(await noted('18.4', true)).toBeUndefined();
  });

  it('a file that has no sound in it: said at once, not found out at home', async () => {
    const { rec } = await tab();
    await rec.start();
    // (its head names no sound)
    h.recorders[0].n = 1;
    await wait(3000);
    await stop(rec);
    expect(h.saved).toHaveLength(1);
    expect(h.toasts.map((x) => x.title)).toEqual([
      'This recording was saved without its sound. Try again; if it happens again, try another browser.',
    ]);
  });

  it('an encoder that never says it stopped does not hold the file back', async () => {
    const { rec } = await tab();
    await rec.start();
    await wait(3000);
    h.mute = true;
    void rec.stop();
    await wait(6000);
    expect(rec.state.value).toBe('idle');
    expect(await text(0)).toBe(pieces(3, false) + ' ');
  });

  it('a tab that closes in the middle: the next visit offers it back, whole', async () => {
    const { rec } = await tab();
    await rec.start();
    await wait(6000);
    crash();
    const next = await tab();
    await next.rec.refresh();
    const [k] = next.rec.kept.value;
    expect(k.saved).toBe(false);
    expect(k.head.durationMs).toBeGreaterThan(3000);
    await next.rec.save(k);
    expect(await text(0)).toBe(pieces(6, false) + ' ');
    expect(next.rec.kept.value[0].saved).toBe(true);
    expect(next.rec.kept.value[0].head.durationMs).toBeGreaterThanOrEqual(5500);
  });

  it('a tab that closes as it saves: it is offered back too', async () => {
    const { rec } = await tab();
    await rec.start();
    await wait(3000);
    h.onclick = () => {
      throw new Error('the tab closed here');
    };
    void rec.stop();
    await wait(500);
    h.onclick = null;
    crash();
    const next = await tab();
    await next.rec.refresh();
    expect(next.rec.kept.value.map((k) => k.saved)).toEqual([false]);
  });

  it('a description that cannot be read does not lose the recording', async () => {
    const { rec } = await tab(true);
    await rec.start();
    await wait(5000);
    crash();
    for (const d of folders().values()) d.m.get('meta.json').blob = new Blob(['']);
    const next = await tab();
    await next.rec.refresh();
    const [k] = next.rec.kept.value;
    expect(k.files.map((m) => m.kind)).toEqual(['lesson', 'voice']);
    await next.rec.save(k);
    expect(h.saved.map((x) => x.name)).toEqual([
      'Lesson 2026-11-13 18.05.mp4',
      'Lesson 2026-11-13 18.05 - Someone.m4a',
    ]);
    expect(await text(0)).toBe(pieces(5, false) + ' ');
  });

  it('a file that cannot be read back stays, and says so', async () => {
    const { rec } = await tab();
    await rec.start();
    await wait(3000);
    crash();
    const next = await tab();
    await next.rec.refresh();
    const [d] = folders().values();
    const file = d.m.get('000002.part');
    const { getFile } = file;
    file.getFile = async () => {
      throw new Error('NotReadableError');
    };
    await next.rec.save(next.rec.kept.value[0]);
    expect(h.saved).toEqual([]);
    expect(h.toasts.map((x) => x.title)).toEqual(['The recording could not be saved as a file']);
    file.getFile = getFile;
    await next.rec.save(next.rec.kept.value[0]);
    expect(h.saved).toHaveLength(1);
  });
});

describe('a page that went before anything was recorded', () => {
  it('leaves nothing to offer: its first piece is there, and empty', async () => {
    const { rec } = await tab();
    await rec.start();
    // (the encoder of a busy phone takes seconds for its first piece; the page is gone while that is being written)
    for (const r of h.recorders) clearInterval(r.timer);
    await [...folders().values()][0].getFileHandle('000001.part', { create: true });
    for (const l of h.locks.held.splice(0)) l.free();
    const next = await tab();
    await next.rec.refresh();
    expect(next.rec.kept.value).toEqual([]);
    // and is cleared away later (it might be a recording that is just starting, in a browser without locks)
    expect(folders().size).toBe(1);
    await wait(61_000);
    await next.rec.refresh();
    expect(folders().size).toBe(0);
  });

  it('a piece half-written when it went is no second of the recording', async () => {
    const { rec } = await tab();
    await rec.start();
    await wait(3000);
    for (const r of h.recorders) clearInterval(r.timer);
    await [...folders().values()][0].getFileHandle('000004.part', { create: true });
    for (const l of h.locks.held.splice(0)) l.free();
    const next = await tab();
    await next.rec.refresh();
    const [kept] = next.rec.kept.value;
    await next.rec.save(kept);
    expect(next.rec.kept.value[0].head.durationMs).toBeLessThan(3500);
  });

  it('“Save it” pressed twice gives one file', async () => {
    const { rec } = await tab();
    await rec.start();
    await wait(6000);
    crash();
    const next = await tab();
    await next.rec.refresh();
    const [kept] = next.rec.kept.value;
    // (an hour takes a moment to put together)
    const first = next.rec.save(kept);
    expect(next.rec.resaving.value.has(kept.id)).toBe(true);
    await Promise.all([first, next.rec.save(kept)]);
    expect(h.saved).toHaveLength(1);
    // and once more, whenever it is asked for again
    await next.rec.save(next.rec.kept.value[0]);
    expect(h.saved).toHaveLength(2);
  });
});

describe('a second tab', () => {
  it('does not take a recording being made for an interrupted one', async () => {
    const a = await tab(true);
    const b = await tab();
    await a.rec.start();
    await wait(3000);
    await b.rec.refresh();
    expect(b.rec.kept.value).toEqual([]);
    // nor does this one, when it looks
    await a.rec.refresh();
    expect(a.rec.kept.value).toEqual([]);
    void a.rec.stop();
    await wait(500);
    // saved: seen there too, as such
    expect(b.rec.kept.value.map((k) => k.saved)).toEqual([true]);
  });

  it('offers it once that tab is gone', async () => {
    const a = await tab();
    const b = await tab();
    await a.rec.start();
    await wait(3000);
    await b.rec.refresh();
    for (const r of h.recorders) clearInterval(r.timer);
    for (const l of h.locks.held.splice(0)) l.free();
    await settle();
    expect(b.rec.kept.value.map((k) => k.saved)).toEqual([false]);
  });

  it('leaves a recording that is just starting alone', async () => {
    const a = await tab();
    const b = await tab();
    const started = a.rec.start();
    await b.rec.refresh();
    await started;
    await b.rec.refresh();
    await wait(3000);
    void a.rec.stop();
    await wait(500);
    expect(await text(0)).toBe(pieces(3));
  });
});

describe('a browser without locks', () => {
  beforeEach(() => void ((navigator as { locks?: unknown }).locks = undefined));
  afterEach(() => void ((navigator as { locks?: unknown }).locks = h.locks));

  it('leaves alone what may be starting in another tab, and clears it away later', async () => {
    const a = await tab();
    const b = await tab();
    await a.rec.start();
    expect(folders().size).toBe(1);
    await b.rec.refresh();
    expect(folders().size).toBe(1);
    crash();
    vi.setSystemTime(Date.now() + 120_000);
    await (await tab()).rec.refresh();
    expect(folders().size).toBe(0);
  });

  it('does not offer this tab’s own recording as interrupted', async () => {
    const { rec } = await tab();
    await rec.start();
    await wait(3000);
    await rec.refresh();
    expect(rec.kept.value).toEqual([]);
  });
});

describe('each person’s own sound', () => {
  const own = (name: string) => h.saved.find((x) => x.name.includes(` - ${name}`));

  it('is one file from their first note to the end, through mutes and dropouts, in time with the video', async () => {
    const { rec, mic, peers } = await tab(true);
    peers.value = [person('leo', 'Leo')];
    await rec.start();
    await wait(3000);
    expect(h.recorders).toHaveLength(3);
    const [, clara, leo] = h.recorders;
    expect([hears(clara), hears(leo)]).toEqual([['mic'], ['Leo']]);
    mic.value = null;
    peers.value = [{ ...person('leo', 'Leo'), audio: null }];
    expect([hears(clara), hears(leo)]).toEqual([[], []]);
    await wait(3000);
    mic.value = audio('mic 2');
    peers.value = [person('leo', 'Leo')];
    expect([hears(clara), hears(leo)]).toEqual([['mic 2'], ['Leo']]);
    await wait(3000);
    expect(h.recorders).toHaveLength(3);
    void rec.stop();
    await wait(500);
    expect(await own('Clara')!.blob.text()).toBe(pieces(9));
    expect(await own('Leo')!.blob.text()).toBe(pieces(9));
    expect(rec.kept.value[0].files.map((m) => m.durationMs)).toEqual([9000, 9000, 9000]);
  });

  it.each(['with an error', 'without a word'])('that ends early, %s: whose file is not whole is said', async (how) => {
    const { rec, peers } = await tab(true);
    peers.value = [person('leo', 'Leo')];
    await rec.start();
    await wait(3000);
    if (how === 'with an error') h.recorders[2].onerror({ error: new Error('EncodingError') });
    else h.recorders[2].stop();
    await wait(3000);
    void rec.stop();
    await wait(500);
    expect(await text(0)).toBe(pieces(6));
    expect(await own('Leo')!.blob.text()).toBe(pieces(3));
    expect(h.toasts.map((x) => x.title)).toEqual(['Not all of Leo is in their own file']);
  });

  it('says where it starts when they came later', async () => {
    const { rec, peers } = await tab(true);
    await rec.start();
    await wait(90_000);
    peers.value = [person('leo', 'Leo')];
    await wait(5000);
    void rec.stop();
    await wait(500);
    expect(h.saved.map((x) => x.name)).toEqual([
      'Lesson 2026-11-13 18.05.mp4',
      'Lesson 2026-11-13 18.05 - Clara.webm',
      'Lesson 2026-11-13 18.05 - Leo (from 1m30.00s).webm',
    ]);
    expect(rec.kept.value[0].files[2]).toMatchObject({ offsetMs: 90_000, durationMs: 5000 });
  });

  it('is in the mix as well', async () => {
    const { rec, peers, mix } = await tab(true);
    peers.value = [person('leo', 'Leo')];
    await rec.start();
    expect(into(mix[0])).toEqual(['mic', 'Leo', 'track']);
  });
});

describe('the browser’s own questions', () => {
  it('a recording with everyone’s voice asks once whether its storage may be kept, not at every second', async () => {
    const { rec, peers } = await tab(true);
    peers.value = [person('leo', 'Leo')];
    await rec.start();
    await wait(5000);
    expect(h.recorders).toHaveLength(3);
    expect(h.persistAsked).toBe(1);
  });
});

describe('a phone used as someone’s camera', () => {
  it('gets no file of its own: it has no sound', async () => {
    const { rec, peers } = await tab(true);
    const phone = person('phone', 'Leo');
    Object.assign(phone.info, { of: 'leo' });
    peers.value = [person('leo', 'Leo'), phone];
    await rec.start();
    await wait(3000);
    void rec.stop();
    await wait(500);
    expect(h.saved.map((x) => x.name.replace(/.* - /, ''))).toEqual([h.saved[0].name, 'Clara.webm', 'Leo.webm']);
  });
});

describe('room on the device', () => {
  const recorded = async (rec: Recorder, ms = 2000) => {
    await rec.start();
    await wait(ms);
    void rec.stop();
    await wait(500);
  };

  it('is made by removing spare copies, the oldest first, never an interrupted one; and it is said', async () => {
    const { rec } = await tab();
    await rec.start();
    await wait(2000);
    crash();
    const next = await tab();
    for (let i = 0; i < 3; i++) {
      await wait(3600_000 / 120);
      vi.setSystemTime(Date.now() + 3600_000);
      await recorded(next.rec);
    }
    expect(folders().size).toBe(4);
    const [interrupted, first] = [...folders().keys()];
    vi.setSystemTime(Date.now() + 3600_000);
    h.toasts.length = 0;
    h.left = 1.19e9;
    // (removing one gives enough)
    const { removeEntry } = h.disk.m.get('recordings');
    h.disk.m.get('recordings').removeEntry = async function (n: string) {
      h.left = 2e9;
      this.m.delete(n);
    };
    await next.rec.start();
    await wait(1000);
    h.disk.m.get('recordings').removeEntry = removeEntry;
    expect([...folders().keys()]).toContain(interrupted);
    expect([...folders().keys()]).not.toContain(first);
    expect(folders().size).toBe(4);
    expect(h.toasts.map((x) => x.title)).toEqual(['An older recording was removed to make room for this one']);
  });

  it('that is short is said, once', async () => {
    const { rec } = await tab();
    h.left = 1e8;
    await rec.start();
    await wait(130_000);
    expect(h.toasts.map((x) => x.title)).toEqual(['Little space left on this device: the recording may stop early.']);
    expect(rec.state.value).toBe('recording');
  });

  it('is not made of a recording saved minutes ago', async () => {
    const { rec } = await tab();
    await recorded(rec);
    h.left = 1e8;
    await rec.start();
    await wait(1000);
    expect(folders().size).toBe(2);
  });

  it('is not made of one that is being saved again at this moment', async () => {
    const { rec } = await tab();
    await recorded(rec);
    vi.setSystemTime(Date.now() + 86400_000);
    await rec.refresh();
    const [old] = rec.kept.value;
    // (a long one, read from a slow disk)
    let read = () => {};
    for (const [name, f] of folders().get(old.id).m)
      if (name !== 'meta.json') f.getFile = () => new Promise((go) => (read = () => go(f.blob)));
    void rec.save(old);
    await wait(500);
    h.left = 1e8;
    await rec.start();
    await wait(1000);
    expect([...folders().keys()]).toContain(old.id);
    read();
  });

  it('is not made of yesterday’s interrupted recording, saved a moment ago', async () => {
    const { rec } = await tab();
    await rec.start();
    await wait(3000);
    crash();
    vi.setSystemTime(Date.now() + 86400_000);
    const next = await tab();
    await next.rec.refresh();
    const [saved] = next.rec.kept.value;
    await next.rec.save(saved);
    h.left = 1e8;
    await next.rec.start();
    await wait(1000);
    expect([...folders().keys()]).toContain(saved.id);
  });

  it('an interrupted recording found after the summer holidays, and saved: it stays another two weeks', async () => {
    const { rec } = await tab();
    await rec.start();
    await wait(3000);
    crash();
    vi.setSystemTime(Date.now() + 60 * 86400_000);
    const next = await tab();
    await next.rec.refresh();
    await next.rec.save(next.rec.kept.value[0]);
    expect(h.saved).toHaveLength(1);
    // (the browser may still be copying the file from it)
    expect(next.rec.kept.value.map((k) => k.saved)).toEqual([true]);
    expect(folders().size).toBe(1);
    // saved once more in between: from then on
    vi.setSystemTime(Date.now() + 10 * 86400_000);
    await next.rec.save(next.rec.kept.value[0]);
    vi.setSystemTime(Date.now() + 10 * 86400_000);
    await next.rec.refresh();
    expect(folders().size).toBe(1);
    vi.setSystemTime(Date.now() + 5 * 86400_000);
    await next.rec.refresh();
    expect(folders().size).toBe(0);
  });

  it('no more than a few GB of spare copies are kept: the last ones, and every interrupted one', async () => {
    const { rec } = await tab();
    await rec.start();
    await wait(2000);
    crash();
    const next = await tab();
    for (let i = 0; i < 5; i++) {
      vi.setSystemTime(Date.now() + 3600_000);
      await recorded(next.rec);
    }
    const [interrupted, ...spare] = [...folders().keys()];
    // (an hour each, at 720p)
    for (const id of spare) {
      const f = folders().get(id).m.get('meta.json');
      f.blob = new Blob([JSON.stringify({ ...JSON.parse(await f.blob.text()), bytes: 1.2e9 })]);
    }
    await next.rec.refresh();
    vi.setSystemTime(Date.now() + 3600_000);
    await next.rec.refresh();
    expect([...folders().keys()]).toEqual([interrupted, ...spare.slice(-2)]);
    // (a single one larger than that stays)
    const f = folders().get(spare[4]).m.get('meta.json');
    f.blob = new Blob([JSON.stringify({ ...JSON.parse(await f.blob.text()), bytes: 5e9 })]);
    await next.rec.refresh();
    expect([...folders().keys()]).toEqual([interrupted, spare[4]]);
  });

  it('room made by a copy that was one too many is room: the recording goes on', async () => {
    const { rec } = await tab();
    // (two long lessons, saved a moment ago: neither is given up for a new one)
    for (let i = 0; i < 2; i++) await recorded(rec);
    const [older, newer] = [...folders().keys()];
    await rec.start();
    await wait(3000);
    for (const id of [older, newer]) {
      const f = folders().get(id).m.get('meta.json');
      f.blob = new Blob([JSON.stringify({ ...JSON.parse(await f.blob.text()), bytes: 2e9 })]);
    }
    vi.setSystemTime(Date.now() + 11 * 60_000);
    const f = folders().get(newer).m.get('meta.json');
    f.blob = new Blob([JSON.stringify({ ...JSON.parse(await f.blob.text()), savedAt: Date.now() })]);
    h.full = () => folders().has(older);
    await wait(3000);
    expect(rec.state.value).toBe('recording');
    expect(folders().has(newer)).toBe(true);
    void rec.stop();
    await wait(500);
  });

  it('a copy that was one too many goes, and that is room enough: the other spare copies stay', async () => {
    const { rec } = await tab();
    for (let i = 0; i < 3; i++) await recorded(rec);
    const [oldest, ...others] = [...folders().keys()];
    await rec.start();
    await wait(3000);
    for (const [id, bytes] of [[oldest, 2e9], ...others.map((id) => [id, 1.2e9])] as [string, number][]) {
      const f = folders().get(id).m.get('meta.json');
      f.blob = new Blob([JSON.stringify({ ...JSON.parse(await f.blob.text()), bytes })]);
    }
    vi.setSystemTime(Date.now() + 40 * 60_000);
    h.full = () => folders().has(oldest);
    await wait(3000);
    expect(rec.state.value).toBe('recording');
    expect(others.map((id) => folders().has(id))).toEqual([true, true]);
    void rec.stop();
    await wait(500);
  });

  it('spare copies go after two weeks, interrupted recordings stay', async () => {
    const { rec } = await tab();
    await recorded(rec);
    await rec.start();
    await wait(2000);
    crash();
    vi.setSystemTime(Date.now() + 20 * 86400_000);
    const next = await tab();
    await next.rec.refresh();
    expect(next.rec.kept.value.map((k) => k.saved)).toEqual([false]);
    expect(folders().size).toBe(1);
  });
});

describe('who else records', () => {
  const on = (since: number) => ({ t: 'rec', on: true, since });
  const off = { t: 'rec', on: false };

  it('is said once, though their connection is replaced', async () => {
    const { rec, peers, chat } = await tab();
    peers.value = [person('leo', 'Leo')];
    rec.onControl('leo', on(1000));
    rec.peerGone('leo');
    expect(rec.others.value).toEqual([]);
    rec.onControl('leo', on(1000));
    expect(rec.others.value).toHaveLength(1);
    rec.onControl('leo', off);
    rec.onControl('leo', off);
    rec.onControl('leo', on(5000));
    expect(chat).toEqual(['Leo started recording.', 'Leo stopped recording.', 'Leo started recording.']);
  });

  it('is said again in the next lesson’s chat, to someone who left and came back', async () => {
    const { rec, peers, chat } = await tab();
    peers.value = [person('leo', 'Leo')];
    rec.onControl('leo', on(1000));
    void rec.end();
    rec.peerGone('leo');
    rec.onControl('leo', on(1000));
    expect(chat).toEqual(['Leo started recording.', 'Leo started recording.']);
  });

  it('that they stopped while the connection was down is said when it is back', async () => {
    const { rec, peers, chat } = await tab();
    peers.value = [person('leo', 'Leo')];
    rec.onControl('leo', on(1000));
    rec.peerGone('leo');
    // (what his side says on every new connection)
    const leo = await tab();
    leo.rec.onConnected((m) => rec.onControl('leo', m));
    expect(rec.others.value).toEqual([]);
    expect(chat).toEqual(['Leo started recording.', 'Leo stopped recording.']);
  });
});

describe('the sound of a recording', () => {
  it('one’s own playing is in time with the others and the track, with Bluetooth headphones too', async () => {
    const { rec, peers, pianos, mix, delays } = await tab();
    peers.value = [person('b', 'Leo')];
    pianos.value = new Map([
      ['local', { output: () => piano }],
      ['b', { output: () => his }],
    ]);
    const [piano, his] = [new Node('her piano'), new Node('his piano')];
    Object.assign(delays, { in: 20, out: 40 });
    await rec.start();
    // what she plays reaches the page 20 ms later through the microphone, and is played to what she heard 40 ms after
    // it left
    expect(late(mix[0])).toEqual({ silence: 0, mic: 0, 'her piano': 20, Leo: 60, 'his piano': 60, track: 60 });
    // the browser's figure wobbles: nothing jumps
    delays.out = 80;
    await wait(2000);
    delays.out = 40;
    await wait(10_000);
    expect(late(mix[0]).track).toBe(60);
    // Bluetooth headphones: from now on
    delays.out = 230;
    await wait(10_000);
    expect(late(mix[0])).toEqual({ silence: 0, mic: 0, 'her piano': 20, Leo: 250, 'his piano': 250, track: 250 });
    await stop(rec);
  });

  it('his notes sound on the piano here, together with his voice: they are together in it too', async () => {
    const { rec, peers, pianos, onInstrument, mix, delays } = await tab();
    peers.value = [person('b', 'Leo')];
    const his = new Node('his piano');
    pianos.value = new Map([['b', { output: () => his }]]);
    Object.assign(delays, { in: 20, out: 200 });
    onInstrument.value = true;
    await rec.start();
    // (the piano is given them when his voice is heard, 200 ms after that has left this page: src/app/session.ts)
    expect(late(mix[0])).toMatchObject({ Leo: 220, 'his piano': 20 });
    onInstrument.value = false;
    expect(late(mix[0])).toMatchObject({ Leo: 220, 'his piano': 220 });
    await stop(rec);
  });

  it('what someone plays on a digital piano is in it, and in their own file', async () => {
    const { rec, peers, pianos, mix } = await tab(true);
    peers.value = [person('b', 'Leo')];
    await rec.start();
    pianos.value = new Map([['local', { output: () => new Node('her piano') }]]);
    pianos.value = new Map([...pianos.value, ['b', { output: () => new Node('his piano') }]]);
    // (someone who has left)
    pianos.value = new Map([...pianos.value, ['c', { output: () => new Node('another piano') }]]);
    const [all, hers, his] = mix;
    expect(into(all).sort()).toEqual(['Leo', 'her piano', 'his piano', 'mic', 'track']);
    expect(into(hers).sort()).toEqual(['her piano', 'mic']);
    expect(into(his).sort()).toEqual(['Leo', 'his piano']);
    await stop(rec);
    expect(pianos.value.size).toBe(0);
  });

  it('a microphone in one input of two is heard in the middle', async () => {
    const { rec, oneSided, mix } = await tab();
    await rec.start();
    expect(inTheMiddle(mix[0])).toEqual([]);
    oneSided.value = true;
    expect(inTheMiddle(mix[0])).toEqual(['mic']);
    expect(into(mix[0])).toEqual(['track', 'mic']);
    oneSided.value = false;
    expect(inTheMiddle(mix[0])).toEqual([]);
    expect(into(mix[0])).toEqual(['track', 'mic']);
    await stop(rec);
  });
});
