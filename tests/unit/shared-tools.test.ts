// The shared tools of a whole lesson, in memory: several people with their own backing track, metronome, score and
// video, talking over links that open, drop and come back. Only the browser's parts (sound, PDF, storage) are played
// by stand-ins.

import { effect } from '@preact/signals';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OnDisk } from './support/on-disk.ts';

const h = vi.hoisted(() => {
  const g = globalThis as Record<string, unknown>;
  const link = () => ({ click() {}, remove() {} });
  g.document ??= {
    title: '',
    hidden: false,
    addEventListener() {},
    documentElement: {},
    createElement: link,
    body: { appendChild() {} },
  };
  return {
    ctxState: 'running',
    voices: [] as { log: { kind: string; at: number }[]; waiting: number }[],
    toasts: [] as { title: string; body?: string; action?: { label: string; run(): void } }[],
    /** files this browser cannot open */
    unreadable: new Set<string>(),
    /** the site cannot be reached: what plays a track, loaded the first time one is there, does not come */
    offline: false,
    /** what went to the library of this device (tracks, scores), to be opened again */
    kept: [] as string[],
    /** how long a file's sound is, by its name (seconds) */
    lengths: new Map<string, number>(),
    /** how soon the track can be heard here, ms (headphones without a wire: later) */
    soon: 150,
    /** how long a file takes to open, ms */
    opening: 0,
    /** the annotated score can be saved */
    saves: false,
  };
});

vi.mock('../../src/media/engine.ts', () => {
  const ctx = {
    get state() {
      return h.ctxState;
    },
    get currentTime() {
      return performance.now() / 1000;
    },
    getOutputTimestamp: () => ({ contextTime: performance.now() / 1000, performanceTime: performance.now() }),
  };
  return { engine: { ensure: () => ctx, ctx, trackBus: {}, outputLatencyMs: 20, cleanMs: 28 } };
});
vi.mock('../../src/media/clicks.ts', () => ({
  ClickVoice: class {
    log: { kind: string; at: number }[] = [];
    waiting = 0;
    constructor() {
      h.voices.push(this);
    }
    play(kind: string, t: number) {
      this.log.push({ kind, at: t * 1000 });
      this.waiting++;
    }
    cancel() {
      this.waiting = 0;
      this.log = this.log.filter((c) => c.at <= performance.now());
    }
    setVolume() {}
    dispose() {}
  },
}));
class NotLoaded extends Error {}
vi.mock('../../src/media/stretch.ts', () => ({
  NotLoaded,
  StretchPlayer: class P {
    seg: { at: number; input: number; rate: number; semis: number } | null = null;
    duration = 240;
    static async create(_ctx: unknown, data: ArrayBuffer) {
      if (h.opening) await new Promise((r) => setTimeout(r, h.opening));
      if (h.offline) throw new NotLoaded();
      if (h.unreadable.has(new TextDecoder().decode(data).split('|')[0])) throw new Error('cannot decode');
      return new P();
    }
    earliest() {
      return performance.now() + h.soon;
    }
    toPerf(t: number) {
      return t;
    }
    get playing() {
      return !!this.seg;
    }
    get current() {
      return this.seg;
    }
    positionAt(perf: number) {
      const s = this.seg;
      if (!s) return null;
      return perf < s.at ? s.input : s.input + ((perf - s.at) / 1000) * s.rate;
    }
    play(at: number, input: number, rate: number, semis = 0) {
      this.seg = { at, input, rate, semis };
    }
    stop() {
      this.seg = null;
    }
    setVolume() {}
    dispose() {
      this.seg = null;
    }
  },
}));
vi.mock('../../src/media/track-length.ts', () => ({
  MAX_TRACK_MINUTES: 15,
  lengthOf: async (b: Blob) => h.lengths.get((await b.slice(0, 100).text()).split('|')[0]) ?? null,
}));
vi.mock('../../src/media/library.ts', async (original) => ({
  ...(await original<typeof import('../../src/media/library.ts')>()),
  keep: async (_: string, name: string) => void h.kept.push(name),
}));
vi.mock('../../src/media/pdf.ts', () => ({
  isPdf: () => true,
  isImage: () => false,
  openScore: async (b: Blob) => {
    if (h.unreadable.has((await b.text()).split('|')[0])) throw new Error('cannot read');
    return { pages: 10, close() {}, aspect: () => 1.4 };
  },
}));
vi.mock('../../src/media/pdf-export.ts', () => ({
  annotatedName: (n: string) => n,
  exportAnnotated: async () => {
    if (h.saves) return new Blob(['%PDF']);
    throw new Error('no memory for the page');
  },
}));

const { BackingTrack } = await import('../../src/app/backing.ts');
const { Score } = await import('../../src/app/score.ts');
const { SharedVideo } = await import('../../src/app/youtube.ts');
const { Metronome } = await import('../../src/app/metronome.ts');
const { settings } = await import('../../src/app/settings.ts');
type YtPlayer = import('../../src/app/youtube.ts').YtPlayer;
const { timelinePos } = await import('../../src/media/backing-core.ts');
const { toasts } = await import('../../src/app/notify.ts');
toasts.subscribe((l) => void (h.toasts = l));
type FileMeta = import('../../src/app/shared-file.ts').FileMeta;
type FileHost = import('../../src/app/shared-file.ts').FileHost;

type Role = 'player' | 'observer';
type Msg = Record<string, unknown>;

interface Person {
  id: string;
  role: Role;
  /** a phone used as this person's camera */
  of?: string;
  backing: InstanceType<typeof BackingTrack>;
  score: InstanceType<typeof Score>;
  video: InstanceType<typeof SharedVideo>;
  metronome: InstanceType<typeof Metronome>;
  chat: string[];
}

class Lesson {
  people = new Map<string, Person>();
  /** pairs whose connection is being repaired */
  down = new Set<string>();
  /** what was said meanwhile: a reliable channel keeps it, and delivers it once the way works again */
  private kept: { pair: string; arrive: () => void }[] = [];
  /** the host holds the controls */
  host: string | null = null;
  /** ms, one way */
  way = 10;
  /** how long a file takes */
  fileMs = 200;
  /** files that arrived whole, "from>to kind" */
  files: string[] = [];
  /** files that were started and stopped */
  stopped: string[] = [];
  /** files given to a connection that is being repaired (it carries them once it works again) */
  waiting: string[] = [];
  /** people whose page is of an older version: it cannot ask for a file, and does not say whether it has it */
  old = new Set<string>();
  /** the largest message sent */
  largest = 0;

  private pair = (a: string, b: string) => [a, b].sort().join('|');
  private open = (a: string, b: string) => !this.down.has(this.pair(a, b)) && this.people.has(a) && this.people.has(b);
  private others = (id: string) => [...this.people.values()].filter((p) => p.id !== id);

  /** Someone comes in (again, with the same id: they reloaded the page). */
  join(id: string, role: Role = 'player', of?: string): Person {
    if (this.people.has(id)) this.leave(id);
    const chat: string[] = [];
    const host: Omit<FileHost, 'sendFile'> = {
      selfId: () => id,
      observer: () => role === 'observer',
      note: (text) => void chat.push(text),
      mayControl: (who) => !this.host || who === this.host || !this.people.has(this.host),
      peers: () =>
        this.others(id).map((p) => ({
          id: p.id,
          link: this.open(id, p.id) ? 'connected' : 'reconnecting',
          info: { id: p.id, name: p.id, role: p.role, of: p.of },
          stats: this.open(id, p.id) ? { rtt: this.way * 2, bufferMs: 40 } : null,
          remote: { sendMs: 20, asks: !this.old.has(p.id) || undefined },
        })) as never,
      send: (msg, to) => {
        const text = JSON.stringify(this.old.has(id) ? { ...msg, has: undefined } : msg);
        this.largest = Math.max(this.largest, text.length);
        for (const p of this.others(id)) {
          if (to && p.id !== to) continue;
          const arrive = () => this.later(id, p, () => this.deliver(id, p, JSON.parse(text)));
          if (this.open(id, p.id)) arrive();
          else this.kept.push({ pair: this.pair(id, p.id), arrive });
        }
      },
      askFile: (to, what, file) => {
        const p = this.people.get(to);
        if (!p || !this.open(id, to) || this.old.has(id)) return false;
        this.later(id, p, () => this.deliver(id, p, { t: 'need', what, id: file }));
        return true;
      },
    };
    const sendFile = (kind: 'backing' | 'score') => (meta: FileMeta, blob: Blob, to?: string) => {
      const p = this.people.get(to!);
      if (!p || !this.open(id, p.id)) {
        if (p) this.waiting.push(`${id}>${p.id} ${kind}`);
        return () => {};
      }
      let on = true;
      const end = (whole: boolean) => {
        if (!on) return;
        on = false;
        clearTimeout(t);
        this.running.delete(stop);
        if (this.people.get(p.id) !== p) return;
        this[whole ? 'files' : 'stopped'].push(`${id}>${p.id} ${kind}`);
        p[kind].received(id, meta, whole ? blob : null);
      };
      const stop = () => end(false);
      const t = setTimeout(() => end(true), this.fileMs);
      this.running.set(stop, this.pair(id, p.id));
      this.later(id, p, () => on && p[kind].receiving(id, meta));
      return stop;
    };
    const backing = new BackingTrack({ ...host, sendFile: sendFile('backing') }, () => me.metronome);
    const me: Person = {
      id,
      role,
      of,
      chat,
      backing,
      score: new Score({ ...host, sendFile: sendFile('score') }),
      video: new SharedVideo(host),
      metronome: new Metronome(host, backing),
    };
    this.people.set(id, me);
    for (const p of this.others(id)) this.connected(id, p.id);
    return me;
  }

  private running = new Map<() => void, string>();

  private later(from: string, p: Person, f: () => void): void {
    setTimeout(() => this.people.get(p.id) === p && this.open(from, p.id) && f(), this.way);
  }

  private deliver(from: string, p: Person, m: Msg): void {
    const t = String(m.t);
    if (t === 'need') (m.what === 'track' ? p.backing : p.score).onNeed(from, String(m.id));
    else if (t.startsWith('bt')) p.backing.onControl(from, m);
    else if (t.startsWith('mt')) p.metronome.onControl(from, m);
    else if (t.startsWith('sc')) p.score.onControl(from, m);
    else p.video.onControl(from, m);
  }

  private connected(a: string, b: string): void {
    for (const [x, y] of [
      [a, b],
      [b, a],
    ])
      for (const k of ['backing', 'score', 'video', 'metronome'] as const) this.people.get(x)![k].onConnected(y);
    for (const [x, y] of [
      [a, b],
      [b, a],
    ])
      for (const k of ['backing', 'score'] as const)
        this.later(y, this.people.get(x)!, () => this.people.get(x)![k].introduced(y));
  }

  /** The connection between two people breaks: what was being sent between them is lost. */
  drop(a: string, b: string): void {
    this.down.add(this.pair(a, b));
    for (const [stop, pair] of [...this.running]) if (pair === this.pair(a, b)) stop();
  }

  repair(a: string, b: string): void {
    const pair = this.pair(a, b);
    this.down.delete(pair);
    const late = this.kept.filter((k) => k.pair === pair);
    this.kept = this.kept.filter((k) => k.pair !== pair);
    for (const k of late) k.arrive();
    this.connected(a, b);
  }

  /** Everyone says again what they have (every few seconds in the app). */
  async sayAgain(times = 1): Promise<void> {
    for (let i = 0; i < times; i++) {
      for (const p of this.people.values())
        for (const k of ['backing', 'score', 'video', 'metronome'] as const) p[k].tell();
      await wait(6000);
    }
  }

  leave(id: string): void {
    const gone = this.people.get(id)!;
    for (const [stop, pair] of [...this.running]) if (pair.split('|').includes(id)) stop();
    this.people.delete(id);
    for (const k of ['backing', 'score', 'video', 'metronome'] as const) gone[k].clear();
    for (const p of this.people.values()) {
      p.backing.peerGone(id);
      p.score.peerGone(id);
    }
  }

  end(): void {
    for (const id of [...this.people.keys()]) this.leave(id);
  }
}

const track = (name = 'song') => new File([`${name}|${'x'.repeat(500)}`], `${name}.mp3`, { type: 'audio/mpeg' });
const pdf = (name = 'etude') => new File([`${name}|${'x'.repeat(500)}`], `${name}.pdf`, { type: 'application/pdf' });
const stroke = (id: string, by: string, page = 0, pts = [0.1, 0.1, 0.2, 0.2]) =>
  ({ id, by, page, tool: 'pen', color: '#111111', width: 0.003, pts }) as const;
const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);
/** The lid of their laptop is closed, and their clock stands still: what plays there goes on, once opened, from where it
 * was. */
const asleep = (p: Person, tool: 'backing' | 'video') => {
  const shared = p[tool].shared as { value: { anchor: number } };
  const [was, since] = [shared.value, performance.now()];
  return () => (shared.value = { ...was, anchor: was.anchor + performance.now() - since });
};
const metronome = (patch: object) => {
  settings.value = { ...settings.value, metronome: { ...settings.value.metronome, ...patch } };
};

let w: Lesson;
beforeEach(() => {
  vi.useFakeTimers();
  h.ctxState = 'running';
  h.voices.length = 0;
  toasts.value = [];
  h.unreadable.clear();
  h.offline = false;
  h.kept.length = 0;
  h.lengths.clear();
  h.soon = 150;
  h.opening = 0;
  h.saves = false;
  settings.value = { ...settings.value, nudge: {} };
  metronome({ countIn: false, bpm: 100, beats: 4, sub: 1, accent: true });
  w = new Lesson();
});
afterEach(() => {
  w.end();
  vi.useRealTimers();
});

describe('the track and the score reach everyone', () => {
  const has = (p: Person) => [p.backing.track.value?.name ?? null, p.score.file.value?.name ?? null];
  const both = ['song.mp3', 'etude.pdf'];
  const share = async (p: Person) => {
    void p.backing.load(track());
    p.score.load(pdf());
    await wait(400);
  };

  it('to those here, once', async () => {
    const t = w.join('teacher');
    const s = w.join('student');
    const p = w.join('parent', 'observer');
    await share(t);
    expect(has(s)).toEqual(both);
    expect(has(p)).toEqual(both);
    await wait(30_000);
    expect(w.files.sort()).toEqual(
      ['teacher>parent backing', 'teacher>parent score', 'teacher>student backing', 'teacher>student score'].sort(),
    );
    expect(s.chat.filter((x) => /shared a/.test(x))).toHaveLength(2);
  });

  it('to a student who joins or reloads after', async () => {
    const t = w.join('teacher');
    await share(t);
    let s = w.join('student');
    await wait(1000);
    expect(has(s)).toEqual(both);
    s = w.join('student');
    await wait(1000);
    expect(has(s)).toEqual(both);
  });

  it('to a student who joins after the files were exported again on the teacher’s disk, or the stick was pulled out', async () => {
    const t = w.join('teacher');
    const files = [track(), pdf()].map((f) => new OnDisk([f], f.name, { type: f.type }));
    void t.backing.load(files[0]);
    t.score.load(files[1]);
    await wait(400);
    for (const f of files) f.gone = true;
    const s = w.join('student');
    await wait(1000);
    expect(has(s)).toEqual(both);
    expect([s.backing.duration.value, s.score.doc.value?.pages]).toEqual([240, 10]);
    // and it can still be saved with what was written on it, also after it was closed and had back
    s.score.add(stroke('k', 'student'));
    await wait(50);
    t.score.close();
    await wait(1000);
    h.toasts.at(-1)!.action!.run();
    await wait(1000);
    expect(t.score.doc.value).not.toBeNull();
    expect(await t.score.file.value!.blob.text()).toMatch(/^etude/);
  });

  it('from a slow stick: that something is coming is seen at once', async () => {
    const t = w.join('teacher');
    const s = w.join('student');
    const files = [track(), pdf()].map((f) => new OnDisk([f], f.name, { type: f.type }));
    for (const f of files) f.slow = 16_000;
    void t.backing.load(files[0]);
    t.score.load(files[1]);
    await wait(100);
    expect(has(t)).toEqual(both);
    expect([s.backing.incoming.value?.name, s.score.incoming.value?.name]).toEqual(both);
  });

  it('to a student whose page is a day old and cannot ask, from one of those who have them', async () => {
    const t = w.join('teacher');
    w.join('parent', 'observer');
    await share(t);
    w.files.length = 0;
    w.old.add('student');
    const s = w.join('student');
    await wait(5000);
    expect(has(s)).toEqual(both);
    expect(w.files.sort()).toEqual(['parent>student backing', 'parent>student score']);
    // opened while they are out of reach for a moment: it waits in the connection
    w.drop('teacher', 'student');
    void t.backing.load(track('other'));
    t.score.load(pdf('sonata'));
    await wait(400);
    expect(w.waiting.sort()).toEqual(['teacher>student backing', 'teacher>student score']);
  });

  it('back to the teacher who opened them and reloaded, from the student', async () => {
    const s = w.join('student');
    await share(w.join('teacher'));
    s.score.add(stroke('k', 'student'));
    const t = w.join('teacher');
    await wait(1000);
    expect(has(t)).toEqual(both);
    expect(t.score.ink.value.map((k) => k.id)).toEqual(['k']);
  });

  it('to a newcomer once the one who opened them left, whoever else is there', async () => {
    for (const ids of ['abcd', 'dcba', 'bdac', 'cadb']) {
      const [owner, x, y, late] = ids;
      const l = (w = new Lesson());
      const o = l.join(owner);
      l.join(x);
      l.join(y);
      await share(o);
      l.leave(owner);
      l.files.length = 0;
      const n = l.join(late);
      await wait(1000);
      expect(has(n), ids).toEqual(both);
      expect(l.files, ids).toHaveLength(2);
      l.end();
    }
  });

  it('from an observer too, when only they have them', async () => {
    const o = w.join('parent', 'observer');
    await share(w.join('teacher'));
    expect(has(o)).toEqual(both);
    w.leave('teacher');
    expect(has(w.join('teacher'))).toEqual([null, null]);
    await wait(1000);
    expect(has(w.people.get('teacher')!)).toEqual(both);
  });

  it('nothing is sent again when a connection comes back', async () => {
    const t = w.join('teacher');
    const s = w.join('student');
    await share(t);
    expect(w.files).toHaveLength(2);
    for (let i = 0; i < 3; i++) {
      w.drop('teacher', 'student');
      await wait(3000);
      w.repair('teacher', 'student');
      await wait(5000);
    }
    expect(w.files).toHaveLength(2);
    expect(has(s)).toEqual(both);
  });

  it('a file cut off halfway is asked for again', async () => {
    const t = w.join('teacher');
    const s = w.join('student');
    w.fileMs = 5000;
    void t.backing.load(track());
    await wait(2000);
    expect(s.backing.incoming.value?.name).toBe('song.mp3');
    w.drop('teacher', 'student');
    expect(s.backing.incoming.value).toBeNull();
    await wait(2000);
    w.repair('teacher', 'student');
    await wait(10_000);
    expect(s.backing.track.value?.name).toBe('song.mp3');
  });

  it('from someone else when the one sending it leaves halfway', async () => {
    const t = w.join('teacher');
    const s1 = w.join('ana');
    void t.backing.load(track());
    await wait(500);
    w.fileMs = 5000;
    const s2 = w.join('ben');
    await wait(1000);
    expect(s2.backing.incoming.value).not.toBeNull();
    w.leave(s2.backing.incoming.value!.from);
    await wait(12_000);
    expect(s2.backing.track.value?.name).toBe('song.mp3');
    void s1;
  });

  it('a track replaced or removed is no longer sent', async () => {
    const t = w.join('teacher');
    const s = w.join('student');
    w.fileMs = 5000;
    void t.backing.load(track('first'));
    await wait(1000);
    void t.backing.load(track('second'));
    await wait(100);
    expect(w.stopped).toEqual(['teacher>student backing']);
    await wait(6000);
    expect(s.backing.track.value?.name).toBe('second.mp3');
    expect(w.files).toEqual(['teacher>student backing']);
    void t.backing.load(track('third'));
    await wait(1000);
    t.backing.remove();
    await wait(6000);
    expect(w.files).toHaveLength(1);
    expect(s.backing.track.value).toBeNull();
    expect(s.backing.shared.value.id).toBeNull();
  });

  it('not to a phone used as a camera', async () => {
    const t = w.join('teacher');
    w.join('phone', 'player', 'teacher');
    await share(t);
    expect(w.files).toEqual([]);
    // and nobody is asked to be in time with it
    expect(t.backing.shared.value.ref).toBe('teacher');
  });

  it('is in time with whoever presses Play; the student a teacher chose stays chosen, for each Play of the teacher', async () => {
    const [t, s] = [w.join('teacher'), w.join('student')];
    await share(t);
    for (const [tool, start, stop] of [
      ['backing', 'play', 'pause'],
      ['metronome', 'start', 'stop'],
    ] as const) {
      const press = async (p: Person, what: string) => {
        (p[tool] as unknown as Record<string, () => void>)[what]();
        await wait(500);
        return s[tool].shared.value.ref;
      };
      expect(await press(t, start)).toBe('teacher');
      t[tool].setReference('student');
      await wait(500);
      expect(s[tool].shared.value.ref).toBe('student');
      await press(t, stop);
      expect(await press(t, start)).toBe('student');
      await press(t, stop);
      // the student starts it: about to play
      expect(await press(s, start)).toBe('student');
      await press(s, stop);
      // chosen before it runs, too
      t[tool].setReference('teacher');
      expect(await press(t, start)).toBe('teacher');
      await press(t, stop);
      t[tool].setReference('student');
      expect(await press(t, start)).toBe('student');
      await press(t, stop);
    }
    w.leave('student');
    await wait(60_000);
    t.backing.play();
    expect(t.backing.shared.value.ref).toBe('teacher');
  });

  it('a removal missed during a dropout is learnt after it', async () => {
    const t = w.join('teacher');
    const s = w.join('student');
    await share(t);
    w.drop('teacher', 'student');
    t.backing.remove();
    t.score.close();
    await wait(100);
    expect(has(s)).toEqual(both);
    w.repair('teacher', 'student');
    await wait(100);
    expect(has(s)).toEqual([null, null]);
    expect(has(t)).toEqual([null, null]);
  });

  it('a track the teacher’s own browser cannot play is taken back', async () => {
    const t = w.join('teacher');
    const s = w.join('student');
    h.unreadable.add('song');
    void t.backing.load(track());
    await wait(1000);
    expect(h.toasts.map((x) => x.title)).toContain('This browser cannot play song.mp3');
    expect(t.backing.shared.value.id).toBeNull();
    expect(s.backing.shared.value.id).toBeNull();
    expect(w.files).toEqual([]);
    // (nor offered again next time, nor announced as if it played)
    expect(h.kept).toEqual([]);
    expect(h.toasts.map((x) => x.title).join()).not.toContain('Backing track from');
    h.unreadable.clear();
    void t.backing.load(track());
    await wait(3000);
    expect(h.kept).toEqual(['song.mp3', 'song.mp3']);
    expect(h.toasts.map((x) => x.title).join()).toContain('Backing track from');
  });

  it.each(['teacher', 'student'])(
    'the network is away for a moment as the first track opens at the %s: it opens once it is back, and nobody calls the file broken',
    async (who) => {
      const [t, s] = [w.join('teacher'), w.join('student')];
      const [here, there] = who === 'teacher' ? [t, s] : [s, t];
      h.offline = who === 'teacher';
      void t.backing.load(track());
      await wait(100);
      h.offline = who === 'student';
      await wait(1000);
      const titles = () => h.toasts.map((x) => x.title);
      expect([here.backing.duration.value, there.backing.duration.value]).toEqual([0, 240]);
      // (and what the others are told of it: waiting, not a file that does not open)
      expect([here.backing.unloaded.value, here.backing.unopened.value]).toEqual([here.backing.track.value!.id, null]);
      expect([there.backing.unloaded.value, there.backing.unopened.value]).toEqual([null, null]);
      // (tried again meanwhile, and said once)
      await wait(20_000);
      expect(titles().filter((x) => x === 'song.mp3 cannot be opened yet')).toHaveLength(1);
      h.offline = false;
      await wait(30_000);
      expect([here.backing.duration.value, there.backing.duration.value]).toEqual([240, 240]);
      expect(here.backing.unloaded.value).toBeNull();
      expect(titles().join()).not.toContain('cannot play');
    },
  );

  it('a track that does not open here ends here too; a metronome started after it is in time with whoever started it', async () => {
    const [t, s] = [w.join('teacher'), w.join('student')];
    void t.backing.load(track());
    // (it opened at the teacher's, who has another browser)
    await wait(100);
    h.unreadable.add('song');
    await wait(1000);
    expect([t.backing.duration.value, s.backing.failed.value?.message]).toEqual([240, 'cannot decode']);
    t.backing.play();
    await w.sayAgain(45);
    expect([t, s].map((p) => p.backing.shared.value.playing)).toEqual([false, false]);
    s.metronome.start();
    await wait(1000);
    expect([s.metronome.ref.value, s.metronome.delay.value]).toEqual(['student', 0]);
  });

  it('a track too long for this device’s memory is not opened, and says why', async () => {
    const t = w.join('teacher');
    h.lengths.set('song', 16 * 60);
    void t.backing.load(track());
    await wait(1000);
    expect(t.backing.shared.value.id).toBeNull();
    expect(h.toasts.map((x) => x.title)).toEqual(['This track is too long']);
    h.lengths.set('song', 14 * 60);
    void t.backing.load(track());
    await wait(1000);
    expect(t.backing.duration.value).toBeGreaterThan(0);
  });
});

describe('who may change what everyone shares', () => {
  it('while the host holds the controls, someone who joins still gets what a student had set', async () => {
    const t = w.join('teacher');
    const s = w.join('student');
    t.score.load(pdf());
    await wait(400);
    s.score.setPage(5);
    s.metronome.start();
    t.score.add(stroke('k', 'teacher', 5));
    await wait(100);
    w.host = 'teacher';
    const again = w.join('student');
    await wait(400);
    expect(again.score.shared.value.page).toBe(5);
    expect(again.score.ink.value).toHaveLength(1);
    expect(again.metronome.shared.value.running).toBe(true);
  });

  it('the host who reloads while holding the controls gets the lesson back, and can go on', async () => {
    const t = w.join('teacher');
    const s = w.join('student');
    t.score.load(pdf());
    await wait(400);
    for (const p of [1, 2, 3]) t.score.setPage(p);
    await wait(50);
    w.host = 'teacher';
    const back = w.join('teacher');
    await wait(400);
    expect(back.score.shared.value.page).toBe(3);
    back.score.setPage(4);
    await wait(50);
    expect(s.score.shared.value.page).toBe(4);
  });

  it('nobody is told that somebody else shared the score which they opened themselves, before a reload', async () => {
    const t = w.join('teacher');
    const s = w.join('student');
    t.score.load(pdf('sonata'));
    await wait(400);
    expect(s.chat).toEqual(['teacher shared a score: sonata.pdf']);
    const back = w.join('teacher');
    await wait(400);
    expect(back.score.file.value?.name).toBe('sonata.pdf');
    expect(back.chat).toEqual([]);
    // (nor is it the one who had it to give, for whoever comes later)
    w.leave('teacher');
    const parent = w.join('parent');
    await wait(400);
    expect(parent.score.file.value?.name).toBe('sonata.pdf');
    expect(parent.chat).toEqual([]);
  });

  it('a student’s change made as the host takes the controls does not leave two versions of the lesson', async () => {
    const t = w.join('teacher');
    const s = w.join('student');
    t.metronome.setBpm(90);
    await wait(50);
    s.metronome.setBpm(120);
    w.host = 'teacher';
    await wait(100);
    expect(t.metronome.shared.value.bpm).toBe(90);
    expect(s.metronome.shared.value.bpm).toBe(90);
    s.metronome.setBpm(140);
    await wait(100);
    expect(t.metronome.shared.value.bpm).toBe(90);
  });

  it('when only observers stayed, the teacher who comes back is followed again', async () => {
    const o = w.join('parent', 'observer');
    const t = w.join('teacher');
    t.metronome.setBpm(90);
    t.metronome.setBpm(80);
    t.score.load(pdf());
    await wait(400);
    for (const p of [1, 2, 3]) t.score.setPage(p);
    await wait(50);
    const back = w.join('teacher');
    await wait(400);
    expect(back.score.shared.value.page).toBe(3);
    back.metronome.start();
    back.score.load(pdf('next'));
    await wait(400);
    expect(o.metronome.shared.value.running).toBe(true);
    expect(o.score.file.value?.name).toBe('next.pdf');
  });

  it('an observer changes nothing', async () => {
    const t = w.join('teacher');
    const o = w.join('parent', 'observer');
    await wait(50);
    o.metronome.setBpm(200);
    expect(o.metronome.shared.value.ver).toBe(0);
    t.metronome.onControl('parent', { t: 'mt', running: true, bpm: 200, ver: 9, by: 'parent' });
    expect(t.metronome.shared.value.running).toBe(false);
  });

  it('two changes at the same moment end the same for everyone', async () => {
    const t = w.join('teacher');
    const s = w.join('student');
    t.metronome.setBpm(90);
    s.metronome.setBpm(120);
    void t.backing.load(track('hers'));
    void s.backing.load(track('his'));
    await wait(1000);
    expect(t.metronome.shared.value.bpm).toBe(s.metronome.shared.value.bpm);
    expect(t.backing.track.value?.name).toBe(s.backing.track.value?.name);
    expect(t.backing.track.value).not.toBeNull();
  });
});

describe('in time', () => {
  const trackAt = (p: Person) => timelinePos({ ...p.backing.shared.value, loop: null, duration: 0 }, performance.now());
  const videoAt = (p: Person) => timelinePos({ ...p.video.shared.value, loop: null, duration: 0 }, performance.now());

  it('a student who joins five minutes into a video is where everyone is', async () => {
    const t = w.join('teacher');
    t.video.open('dQw4w9WgXcQ');
    t.video.play();
    await wait(300_000);
    const s = w.join('student');
    await wait(50);
    expect(Math.abs(videoAt(t) - videoAt(s))).toBeLessThan(0.05);
  });

  // (the reports about the change that lost, kept by the connection, were taken for reports about the one that won: the
  // track jumped, played for five seconds elsewhere, and jumped back)
  it('“Ready? Go!”: two press Play, then Pause, a moment apart, and it is as both meant', async () => {
    const l = new Lesson();
    const [ana, ben] = [l.join('ana'), l.join('ben')];
    void ana.backing.load(track());
    ana.video.open('https://youtu.be/dQw4w9WgXcQ');
    await wait(1000);
    const tools = [
      [(p: Person) => p.backing.toggle(), (p: Person) => p.backing.shared.peek().playing],
      [(p: Person) => p.video.toggle(), (p: Person) => p.video.shared.peek().playing],
      [(p: Person) => p.metronome.toggle(), (p: Person) => p.metronome.shared.peek().running],
    ] as const;
    for (const [press, runs] of tools)
      for (const apart of [0, 5, 100, 400])
        for (const on of [true, false]) {
          press(ana);
          await wait(apart);
          press(ben);
          await wait(1500);
          expect([runs(ana), runs(ben)], `${apart} ms apart`).toEqual([on, on]);
        }
    // who has heard it start, and wants it to stop, stops it
    ana.backing.toggle();
    await wait(1200);
    ben.backing.toggle();
    await wait(200);
    expect(ana.backing.shared.peek().playing).toBe(false);
    // and one's own second press counts at once
    await wait(1000);
    ana.backing.toggle();
    ana.backing.toggle();
    await wait(200);
    expect(ben.backing.shared.peek().playing).toBe(false);
  });

  it('… and so with a metronome that nobody has touched yet', async () => {
    for (const apart of [0, 50, 300]) {
      const l = new Lesson();
      const [ana, ben] = [l.join('ana'), l.join('ben')];
      ana.metronome.toggle();
      await wait(apart);
      ben.metronome.toggle();
      await wait(1000);
      const run = [ana, ben].map((p) => p.metronome.shared.peek().running);
      expect(run, `${apart} ms apart`).toEqual([true, true]);
    }
  });

  it('“From the top!”: one goes back to the start, the other presses Play at once, and it plays', async () => {
    const l = new Lesson();
    const [ana, ben] = [l.join('ana'), l.join('ben')];
    void ana.backing.load(track());
    await wait(1000);
    for (const after of [100, 300]) {
      ana.backing.play();
      await wait(5000);
      ana.backing.stop();
      await wait(after);
      ben.backing.toggle();
      await wait(1000);
      expect([ana, ben].map((p) => p.backing.shared.peek().playing)).toEqual([true, true]);
      expect(trackAt(ben)).toBeLessThan(1.2);
    }
  });

  it('both turn the page at its last bar: one page, not two', async () => {
    const l = new Lesson();
    const [ana, ben] = [l.join('ana'), l.join('ben')];
    ana.score.load(pdf());
    await wait(1000);
    const pages = () => [ana.score.shared.peek().page, ben.score.shared.peek().page];
    ana.score.turn(1);
    await wait(100);
    ben.score.turn(1);
    await wait(1000);
    expect(pages()).toEqual([1, 1]);
    // two in a row by one person are two; and back again, at once, is back again
    ben.score.turn(1);
    ben.score.turn(1);
    await wait(100);
    expect(pages()).toEqual([3, 3]);
    ana.score.turn(-1);
    await wait(100);
    expect(pages()).toEqual([2, 2]);
    // a repeat, two pages back: he presses twice as she presses once
    ana.score.setPage(3);
    await wait(1000);
    ana.score.turn(-1);
    await wait(100);
    ben.score.turn(-1);
    ben.score.turn(-1);
    await wait(100);
    expect(pages()).toEqual([1, 1]);
  });

  it('a repeat two pages back: both turn twice, the one a little after the other', async () => {
    for (const between of [150, 300])
      for (const later of [50, 100, 200, 400, 500]) {
        const l = new Lesson();
        const [ana, ben] = [l.join('ana'), l.join('ben')];
        ana.score.load(pdf());
        await wait(1000);
        ana.score.setPage(3);
        await wait(1000);
        const presses: [number, Person][] = [
          [0, ana],
          [between, ana],
          [later, ben],
          [later + between, ben],
        ];
        for (const [at, who] of presses) setTimeout(() => who.score.turn(-1), at);
        await wait(2000);
        const pages = [ana, ben].map((p) => p.score.shared.peek().page);
        expect(pages, `${between} ms between the two, ${later} ms later`).toEqual([1, 1]);
      }
  });

  it('“Wait, not yet!”: both press Pause during the count-in, and nothing plays', async () => {
    metronome({ countIn: true, bpm: 60, beats: 4 });
    for (const loop of [null, { a: 5, b: 30 }])
      for (const apart of [0, 60, 400]) {
        const l = new Lesson();
        const [ana, ben] = [l.join('ana'), l.join('ben')];
        void ana.backing.load(track());
        await wait(1000);
        if (loop) ana.backing.setLoop(loop);
        ana.backing.seek(loop?.a ?? 0);
        await wait(1000);
        ana.backing.toggle();
        await wait(1500);
        ana.backing.toggle();
        await wait(apart);
        ben.backing.toggle();
        await wait(1500);
        const plays = [ana, ben].map((p) => p.backing.shared.peek().playing);
        expect(plays, `${apart} ms apart, loop: ${!!loop}`).toEqual([false, false]);
      }
  });

  it('two move the track while cut off from each other: afterwards it stays where the one change put it', async () => {
    const [ana, ben] = [w.join('ana'), w.join('ben')];
    await ana.backing.load(track());
    await wait(1000);
    ana.backing.play();
    await wait(20_000);
    w.drop('ana', 'ben');
    await wait(300);
    ana.backing.seek(150);
    ben.backing.seek(60);
    await wait(5000);
    w.repair('ana', 'ben');
    await wait(500);
    for (let i = 0; i < 20; i++, await wait(500))
      for (const p of [ana, ben]) expect(trackAt(p), `${p.id}, ${i / 2} s after`).toBeLessThan(90);
  });

  for (const who of ['teacher', 'student'])
    it(`the ${who}’s laptop is closed during the track, and opened after its end: it does not play on alone`, async () => {
      const both = [w.join('teacher'), w.join('student')];
      await both[0].backing.load(track());
      await wait(1000);
      both[0].backing.play();
      await wait(60_000);
      const wake = asleep(w.people.get(who)!, 'backing');
      await wait(200_000);
      expect(both.map((p) => p.backing.sounding.value)).toEqual([false, false]);
      wake();
      await wait(1000);
      expect(w.people.get(who)!.backing.sounding.value).toBe(true);
      await w.sayAgain(2);
      expect(both.map((p) => p.backing.sounding.value)).toEqual([false, false]);
      // and Play starts it again, for both
      both[1].backing.play();
      await wait(3000);
      for (const p of both) expect(trackAt(p)).toBeLessThan(4);
      expect(both.map((p) => p.backing.sounding.value)).toEqual([true, true]);
    });

  it('a track that ends a few seconds later here than there is heard to its end', async () => {
    const both = [w.join('teacher'), w.join('student')];
    await both[0].backing.load(track());
    await wait(1000);
    both[0].backing.play();
    await wait(236_000);
    const wake = asleep(both[1], 'backing');
    await wait(5000);
    wake();
    await wait(500);
    both[0].backing.tell();
    await wait(1000);
    expect(both.map((p) => p.backing.sounding.value)).toEqual([false, true]);
    await wait(4000);
    expect(both.map((p) => p.backing.sounding.value)).toEqual([false, false]);
  });

  it('a video follows the one who pressed Play as their clocks drift', async () => {
    const t = w.join('teacher');
    const s = w.join('student');
    t.video.open('dQw4w9WgXcQ');
    t.video.play();
    await wait(1000);
    const { ver } = t.video.shared.value;
    s.video.onControl('teacher', { t: 'yt-at', id: 'dQw4w9WgXcQ', ver: ver - 1, pos: 100 });
    s.video.onControl('someone', { t: 'yt-at', id: 'dQw4w9WgXcQ', ver, pos: 100 });
    expect(videoAt(s)).toBeLessThan(5);
    s.video.onControl('teacher', { t: 'yt-at', id: 'dQw4w9WgXcQ', ver, pos: 100 });
    expect(videoAt(s)).toBeCloseTo(100.01, 1);
  });

  it('and so does the track', async () => {
    const t = w.join('teacher');
    const s = w.join('student');
    void t.backing.load(track());
    await wait(500);
    t.backing.play();
    await wait(3000);
    const at = (p: Person) => {
      const { pos, anchor, rate } = p.backing.shared.value;
      return pos * 1000 + (performance.now() - anchor) * rate;
    };
    expect(Math.abs(at(s) - at(t))).toBeLessThan(5);
    const shared = s.backing.shared as { value: typeof s.backing.shared.value };
    shared.value = { ...shared.value, anchor: shared.value.anchor + 80 };
    expect(Math.round(at(t) - at(s))).toBe(80);
    await wait(20_000);
    expect(Math.abs(at(s) - at(t))).toBeLessThan(10);
  });

  it('the eighths and the accent chosen by one while the metronome runs are heard by both', async () => {
    const t = w.join('teacher');
    const s = w.join('student');
    t.metronome.start();
    await wait(1000);
    s.metronome.setSub(2);
    s.metronome.setAccent(false);
    await wait(100);
    for (const p of [t, s]) expect(p.metronome.shared.value).toMatchObject({ running: true, sub: 2, accent: false });
    const from = performance.now() + 100;
    await wait(5000);
    for (const v of h.voices.filter((x) => x.log.length)) {
      const kinds = v.log.filter((c) => c.at > from).map((c) => c.kind);
      expect(kinds.length).toBeGreaterThan(14);
      expect(new Set(kinds)).toEqual(new Set(['beat', 'sub']));
    }
  });

  it('two who choose a key at the same moment, or cut off from each other, hear the one on the screen', async () => {
    type Player = { files: { doc: { peek(): { current: { semis: number } | null } | null } } };
    const heard = (p: Person) => (p.backing as unknown as Player).files.doc.peek()?.current?.semis;
    for (const cut of [false, true]) {
      const [teacher, student] = [w.join(`ana${cut}`), w.join(`ben${cut}`)];
      await teacher.backing.load(track());
      await wait(1000);
      student.backing.play();
      await wait(5000);
      if (cut) w.drop(teacher.id, student.id);
      teacher.backing.setSemitones(1);
      student.backing.setSemitones(-2);
      await wait(2000);
      if (cut) w.repair(teacher.id, student.id);
      await wait(20_000);
      const { semis } = teacher.backing.shared.peek();
      expect(student.backing.shared.peek().semis).toBe(semis);
      expect([heard(teacher), heard(student)]).toEqual([semis, semis]);
      w.end();
      w = new Lesson();
    }
  });

  it('whoever comes in the middle of a fast piece hears no click of its count-in', async () => {
    metronome({ countIn: true, bpm: 200, beats: 4 });
    h.soon = 400;
    const ana = w.join('ana');
    await ana.backing.load(track());
    await wait(1000);
    ana.backing.play();
    await wait(30_000);
    expect(h.voices.flatMap((v) => v.log).length).toBeGreaterThan(0);
    const before = h.voices.length;
    w.join('ben');
    await wait(5000);
    expect(h.voices.slice(before).flatMap((v) => v.log)).toEqual([]);
  });

  it('after a slow count-in the track starts at the same moment on both sides', async () => {
    metronome({ countIn: true, bpm: 40, beats: 4 });
    const t = w.join('teacher');
    const s = w.join('student');
    void t.backing.load(track());
    await wait(500);
    t.backing.play();
    await wait(50);
    expect(Math.abs(t.backing.shared.value.anchor - s.backing.shared.value.anchor)).toBeLessThan(2);
  });

  it('Play pressed while the track is still being opened does not start it in the middle, without its count-in', async () => {
    metronome({ countIn: true, bpm: 60, beats: 4 });
    h.opening = 3000;
    const t = w.join('teacher');
    void t.backing.load(track());
    await wait(500);
    t.backing.play();
    expect(t.backing.shared.value.playing).toBe(false);
    await wait(3000);
    t.backing.play();
    expect(t.backing.shared.value).toMatchObject({ playing: true, pos: 0 });
    await wait(1000);
    expect(h.voices.flatMap((v) => v.log).length).toBeGreaterThan(0);
  });

  it('the first notes are heard on headphones that play late, too', async () => {
    const t = w.join('teacher');
    t.backing.load(track());
    await wait(1000);
    h.soon = 450;
    t.backing.play();
    expect(t.backing.shared.value.anchor - performance.now()).toBeGreaterThan(450);
    await wait(2000);
    t.backing.seek(30);
    expect(t.backing.shared.value.anchor - performance.now()).toBeGreaterThan(450);
  });

  it('the count-in is in the tempo and the beats of the metronome everyone sees, whoever set them', async () => {
    metronome({ countIn: true, bpm: 100, beats: 4 });
    const t = w.join('teacher');
    const s = w.join('student');
    t.metronome.setBpm(72);
    t.metronome.setBeats(3);
    // (each page has its own settings; here they are one: as the student's were)
    metronome({ countIn: true, bpm: 100, beats: 4 });
    void s.backing.load(track());
    await wait(500);
    s.backing.play();
    expect(s.backing.shared.value.countIn).toEqual({ bpm: 72, beats: 3 });
  });

  /** The clicks that `p` hears, of the metronome and of the count-in: when, from the moment their track starts. */
  const clicksOf = (p: Person, from: number, to: number) => {
    const { doc } = (p.backing as unknown as { files: { doc: { peek(): { current: { at: number } } } } }).files;
    const start = doc.peek().current.at;
    const own = [p.metronome, p.backing].flatMap((x) => Object.values(x as object));
    return h.voices
      .filter((v) => own.includes(v))
      .flatMap((v) => v.log.map(({ kind, at }) => ({ kind, at: Math.round(at - start) + 0 })))
      .filter((c) => c.at > from && c.at < to)
      .sort((a, b) => a.at - b.at);
  };

  // (each side heard the two apart by the way between them, once somebody else had started the metronome)
  it('with the metronome running already, its next bar is the count-in: one row of clicks, and the track starts on a “one”, for everybody’s ears', async () => {
    for (const starts of ['teacher', 'student'])
      for (const plays of ['teacher', 'student'])
        for (const apart of [0, 130, 700, 1500]) {
          metronome({ countIn: true, bpm: 100, beats: 4 });
          const l = new Lesson();
          const both = [l.join('teacher'), l.join('student')];
          void both[0].backing.load(track());
          await wait(1000);
          l.people.get(starts)!.metronome.start();
          await wait(3000 + apart);
          l.people.get(plays)!.backing.play();
          await wait(7000);
          for (const p of both) {
            const what = `${starts}’s metronome, ${plays} presses Play ${apart} ms later, ${p.id} listens`;
            const heard = clicksOf(p, -2450, 2450);
            expect(
              heard.map((c) => c.at),
              what,
            ).toEqual([-2400, -1800, -1200, -600, 0, 600, 1200, 1800, 2400]);
            expect(
              heard.filter((c) => c.kind === 'bar').map((c) => c.at),
              what,
            ).toEqual([-2400, 0, 2400]);
          }
          for (const p of both) l.leave(p.id);
        }
  });

  /** How far `p` hears the metronome's clicks of the last two seconds from the beats of the track, which began on one of
   * them (ms, the farthest). */
  const besideTheTrack = (p: Person, beat = 600) => {
    const { doc } = (p.backing as unknown as { files: { doc: { peek(): { positionAt(t: number): number } } } }).files;
    const own = Object.values(p.metronome);
    const late = h.voices
      .filter((v) => own.includes(v))
      .flatMap((v) => v.log.filter((c) => c.at > performance.now() - 2000 && c.at <= performance.now()))
      .map((c) => {
        const at = doc.peek().positionAt(c.at) * 1000;
        return Math.round(at - Math.round(at / beat) * beat) + 0;
      });
    expect(late.length).toBeGreaterThan(2);
    return late.reduce((a, b) => (Math.abs(b) > Math.abs(a) ? b : a));
  };

  // (the metronome had its own answer to “in time with whom”, and kept it)
  it('another one is chosen under “In time with”, of the track or of the metronome: both go with them, for everybody’s ears', async () => {
    for (const starts of ['teacher', 'student'])
      for (const tool of ['backing', 'metronome'] as const)
        for (const by of ['teacher', 'student']) {
          metronome({ countIn: true, bpm: 100, beats: 4 });
          const l = new Lesson();
          const both = [l.join('teacher'), l.join('student')];
          void both[0].backing.load(track());
          await wait(1000);
          l.people.get(starts)!.metronome.start();
          await wait(3000);
          both[0].backing.play();
          await wait(9000);
          const ears = () => both.map((p) => besideTheTrack(p));
          expect(ears()).toEqual([0, 0]);
          for (const who of ['student', 'teacher', 'student']) {
            l.people.get(by)![tool].setReference(who);
            await wait(6000);
            const what = `${starts}’s metronome; ${by} chooses the ${who} under the ${tool}`;
            for (const ms of ears()) expect(Math.abs(ms), what).toBeLessThan(3);
            expect(
              both.flatMap((p) => [p.backing.lead.peek()?.ref, p.metronome.ref.peek()]),
              what,
            ).toEqual([who, who, who, who]);
          }
          for (const p of both) l.leave(p.id);
        }
  });

  it('“Ready? Go!”: both press Play at once, with the metronome of one of them running, or just stopped by the other', async () => {
    for (const starts of ['teacher', 'student'])
      for (const apart of [0, 5, 20, 60]) {
        metronome({ countIn: true, bpm: 100, beats: 4 });
        const l = new Lesson();
        l.way = 25;
        const both = [l.join('teacher'), l.join('student')];
        void both[0].backing.load(track());
        await wait(1000);
        l.people.get(starts)!.metronome.start();
        await wait(3000);
        both[0].backing.toggle();
        await wait(apart);
        both[1].backing.toggle();
        await wait(9000);
        for (const p of both)
          expect(Math.abs(besideTheTrack(p)), `${starts}’s metronome, ${apart} ms apart`).toBeLessThan(3);
        // Play by one, and the metronome stopped by the other in the same moment: both are as meant
        for (const [one, other] of [both, [...both].reverse()]) {
          one.backing.pause();
          one.metronome.start();
          await wait(3000);
          one.backing.play();
          await wait(apart);
          other.metronome.stop();
          await wait(9000);
          for (const p of both)
            expect([p.backing.shared.peek().playing, p.metronome.shared.peek().running]).toEqual([true, false]);
        }
        for (const p of both) l.leave(p.id);
      }
  });

  it('the metronome is stopped, or started, during the count-in: that goes on, in one row', async () => {
    for (const running of [true, false]) {
      metronome({ countIn: true, bpm: 60, beats: 4 });
      const l = new Lesson();
      const [t, s] = [l.join('teacher'), l.join('student')];
      void t.backing.load(track());
      await wait(1000);
      if (running) t.metronome.start();
      await wait(4600);
      s.backing.play();
      await wait(1300);
      t.metronome.toggle();
      await wait(9000);
      for (const p of [t, s])
        expect(
          clicksOf(p, -4050, -50).map((c) => c.at),
          `${p.id}, the metronome ${running ? 'stopped' : 'started'}`,
        ).toEqual([-4000, -3000, -2000, -1000]);
      for (const p of [t, s]) l.leave(p.id);
    }
  });

  it('their connection gets better, or worse, during the count-in: still one row of clicks', async () => {
    for (const change of [-45, 45]) {
      metronome({ countIn: true, bpm: 100, beats: 4 });
      const l = new Lesson();
      l.way = 60;
      const [teacher, student] = [l.join('teacher'), l.join('student')];
      void teacher.backing.load(track());
      await wait(1000);
      teacher.metronome.start();
      await wait(3000);
      const from = performance.now();
      teacher.backing.play();
      await wait(1000);
      // (what the student hears of the teacher takes that much less, or more)
      l.way += change;
      await wait(7000);
      const own = [student.metronome, student.backing].flatMap((x) => Object.values(x as object));
      const heard = h.voices
        .filter((v) => own.includes(v))
        .flatMap((v) => v.log.map((c) => c.at))
        .filter((at) => at > from && at < from + 7000)
        .sort((a, b) => a - b);
      const gaps = heard.slice(1).map((at, i) => Math.round(at - heard[i]));
      for (const g of gaps) expect(Math.abs(g - 600), `${change} ms: ${gaps.join(' ')}`).toBeLessThanOrEqual(60);
      for (const p of [teacher, student]) l.leave(p.id);
    }
  });

  it('Pause during the count-in stops its clicks', async () => {
    metronome({ countIn: true, bpm: 60, beats: 4 });
    const t = w.join('teacher');
    const s = w.join('student');
    void t.backing.load(track());
    await wait(500);
    t.backing.play();
    await wait(300);
    const clicking = h.voices.filter((v) => v.log.length);
    expect(clicking).toHaveLength(2);
    expect(clicking.every((v) => v.waiting > 0)).toBe(true);
    s.backing.pause();
    await wait(50);
    expect(clicking.map((v) => v.waiting)).toEqual([0, 0]);
  });

  it('and the metronome that ran before it goes on, without a gap', async () => {
    metronome({ countIn: true, bpm: 100, beats: 4 });
    const t = w.join('teacher');
    void t.backing.load(track());
    await wait(500);
    t.metronome.start();
    await wait(3000);
    const from = performance.now();
    t.backing.play();
    await wait(1500);
    t.backing.pause();
    await wait(4000);
    const row = h.voices.flatMap((v) => v.log.map((c) => c.at)).filter((at) => at > from && at < performance.now());
    row.sort((a, b) => a - b);
    const gaps = row.slice(1).map((at, i) => Math.round(at - row[i]));
    expect(gaps.length).toBeGreaterThan(6);
    expect(new Set(gaps)).toEqual(new Set([600]));
  });

  it('a slower speed chosen during the count-in keeps the count-in', async () => {
    metronome({ countIn: true, bpm: 60, beats: 4 });
    const t = w.join('teacher');
    void t.backing.load(track());
    await wait(500);
    t.backing.play();
    const { anchor } = t.backing.shared.value;
    await wait(300);
    t.backing.setRate(0.8);
    expect(t.backing.shared.value.anchor).toBe(anchor);
    expect(h.voices[0].waiting).toBeGreaterThan(0);
  });

  it('a short dropout does not make the clicks jump', async () => {
    const t = w.join('teacher');
    const s = w.join('student');
    t.metronome.start();
    await wait(1000);
    const before = s.metronome.delay.value;
    expect(before).toBeGreaterThan(50);
    w.drop('teacher', 'student');
    await wait(3000);
    expect(s.metronome.delay.value).toBe(before);
    w.repair('teacher', 'student');
    await wait(1000);
    expect(s.metronome.delay.value).toBe(before);
    w.leave('teacher');
    await wait(100);
    expect(s.metronome.delay.value).toBe(0);
  });

  it('one press on "later here" is heard', async () => {
    const t = w.join('teacher');
    const s = w.join('student');
    t.metronome.start();
    await wait(1000);
    const before = s.metronome.delay.value;
    settings.value = { ...settings.value, nudge: { teacher: 10 } };
    await wait(100);
    expect(s.metronome.delay.value).toBe(before + 10);
  });

  it('with the noise of the teacher’s room taken out of their sound: that takes a moment, and the clicks wait for it', async () => {
    const t = w.join('teacher');
    const hears = async () => {
      const s = w.join('student');
      await wait(1000);
      return s.metronome.delay.value;
    };
    t.metronome.start();
    const before = await hears();
    settings.value = { ...settings.value, cleanNoise: ['teacher'] };
    expect(await hears()).toBe(before + 28);
    settings.value = { ...settings.value, cleanNoise: [] };
  });

  it('while the browser holds the sound back, clicks do not pile up for later', async () => {
    h.ctxState = 'suspended';
    const t = w.join('teacher');
    t.metronome.setBpm(300);
    t.metronome.start();
    await wait(2500);
    expect(h.voices.flatMap((v) => v.log)).toEqual([]);
    // the lights go on
    expect(t.metronome.lit.value).not.toBeNull();
    h.ctxState = 'running';
    await wait(1000);
    expect(h.voices[0].log.length).toBeGreaterThan(3);
    expect(Math.min(...h.voices[0].log.map((c) => c.at))).toBeGreaterThan(2400);
  });

  it('a nonsense beat from someone does not freeze the page', async () => {
    const t = w.join('teacher');
    w.join('student');
    await wait(50);
    t.metronome.onControl('student', {
      t: 'mt',
      running: true,
      beat: 1e300,
      bpm: 100,
      beats: 4,
      ver: 3,
      by: 'student',
    });
    await wait(1000);
    expect(t.metronome.shared.value.beat).toBe(0);
    const lit = t.metronome.lit.value!;
    t.metronome.onControl('student', { t: 'mt-at', ver: 3, beat: 1e300 });
    await wait(3000);
    // (it goes on, and not only for what was scheduled already)
    expect(t.metronome.lit.value!.at).toBeGreaterThan(lit.at + 2000);
  });
});

describe('the video', () => {
  /** YouTube's player, as far as the page sees it */
  const player = (duration = 60) => {
    const calls: string[] = [];
    const p: YtPlayer & {
      state: number;
      pos: number;
      at: number;
      calls: string[];
      now(): number;
      set(s: number, pos?: number): void;
    } = {
      state: 5,
      pos: 0,
      at: 0,
      calls,
      now: (): number => (p.state === 1 ? Math.min(duration, p.pos + (performance.now() - p.at) / 1000) : p.pos),
      set(state: number, pos = p.now()) {
        p.pos = pos;
        p.at = performance.now();
        p.state = state;
      },
      playVideo: () => void (calls.push('play'), p.set(1)),
      pauseVideo: () => void (calls.push('pause'), p.set(2)),
      seekTo: (s: number) => (calls.push(`seek ${Math.round(s)}`), p.set(p.state === 0 ? 1 : p.state, s)),
      getCurrentTime: (): number => {
        if (p.state === 1 && p.now() >= duration) p.set(0, duration);
        return p.now();
      },
      getDuration: () => duration,
      getPlayerState: (): number => (p.getCurrentTime(), p.state),
      setPlaybackRate() {},
      mute() {},
      unMute() {},
      setVolume() {},
      destroy() {},
    };
    return p;
  };

  it('stops at its end, and one press on Play starts it again', async () => {
    const t = w.join('teacher');
    t.video.open('dQw4w9WgXcQ');
    const p = player();
    t.video.attach(p);
    t.video.play();
    await wait(65_000);
    expect(t.video.shared.value.playing).toBe(false);
    expect(p.state).not.toBe(1);
    expect(p.calls.filter((c) => c === 'play')).toHaveLength(1);
    t.video.play();
    await wait(2000);
    expect(p.state).toBe(1);
    expect(p.now()).toBeCloseTo(1.4, 0);
  });

  for (const who of ['the one who pressed Play', 'someone else'])
    it(`at its end, where YouTube does not play it (${who}): one press on Play starts it again too`, async () => {
      const t = w.join('teacher');
      const s = w.join('student');
      const [blocked, sees] = who === 'someone else' ? [s, t] : [t, s];
      t.video.open('dQw4w9WgXcQ');
      await wait(50);
      const p = player(60);
      sees.video.attach(p);
      blocked.video.failed('owner');
      t.video.play();
      await w.sayAgain(12);
      expect(blocked.video.duration.value).toBe(60);
      expect([t.video.shared.value.playing, s.video.shared.value.playing]).toEqual([false, false]);
      blocked.video.play();
      await wait(3000);
      expect(p.state).toBe(1);
      expect(p.now()).toBeLessThan(4);
    });

  for (const who of ['teacher', 'student'])
    it(`the ${who}’s laptop is closed during the video, and opened after its end: it does not play on alone`, async () => {
      const both = [w.join('teacher'), w.join('student')];
      const players = [player(240), player(240)];
      both[0].video.open('dQw4w9WgXcQ');
      await wait(50);
      both.forEach((p, i) => p.video.attach(players[i]));
      both[0].video.play();
      await wait(60_000);
      const wake = asleep(w.people.get(who)!, 'video');
      await wait(200_000);
      wake();
      await w.sayAgain(2);
      expect(both.map((p) => p.video.shared.value.playing)).toEqual([false, false]);
      expect(players.map((p) => p.state)).not.toContain(1);
    });

  it('a player that is wrong about its length for a moment (during an ad) stops it for nobody else', async () => {
    const both = [w.join('teacher'), w.join('student')];
    const [good, wrong] = [player(240), player(15)];
    both[0].video.open('dQw4w9WgXcQ');
    await wait(50);
    both[0].video.attach(good);
    both[1].video.attach(wrong);
    both[0].video.play();
    await wait(20_000);
    await w.sayAgain(3);
    expect(both[0].video.shared.value.playing).toBe(true);
    expect(good.state).toBe(1);
  });

  it('another video starts from its own beginning, with its own length', async () => {
    const t = w.join('teacher');
    t.video.open('dQw4w9WgXcQ');
    t.video.attach(player(60));
    t.video.play();
    await wait(30_000);
    expect(t.video.position.value).toBeGreaterThan(25);
    t.video.open('aaaaaaaaaaa');
    t.video.attach(null);
    expect([t.video.position.value, t.video.duration.value]).toEqual([0, 0]);
  });

  it('shows where a seek goes at once', async () => {
    const t = w.join('teacher');
    t.video.open('dQw4w9WgXcQ');
    t.video.attach(player(600));
    t.video.play();
    await wait(5000);
    t.video.seek(300);
    expect(t.video.position.value).toBe(300);
  });
});

describe('the video, as YouTube’s player really is: it takes seconds to load', () => {
  /** Measured on the real one: what it has not loaded takes `far` ms, a seek within what it has 300 ms; sent somewhere
   * while it loads, it begins again from nothing. */
  const attach = (v: Person['video'], far: number, lag = 0, tap: 'wanted' | 'done' = 'done') => {
    /** what it said last: it is a page of its own, and hears and answers `lag` ms later */
    let said = { state: -1, pos: 0, since: 0 };
    const say = () => {
      const now = { state, pos, since };
      const heard = () => {
        said = now;
        setTimeout(() => v.stateChanged());
      };
      if (lag) setTimeout(heard, lag);
      else heard();
    };
    const told = (what: () => void) => (lag ? void setTimeout(what, lag) : what());
    let state = -1;
    let pos = 0;
    let since = 0;
    let rate = 1;
    let plays = false;
    let has = [0, 0];
    let timer: ReturnType<typeof setTimeout> | undefined;
    const heard: [number, number][] = [];
    const p = {
      far,
      seeks: 0,
      heard,
      at: () => (state === 1 ? pos + ((performance.now() - since) / 1000) * rate : pos),
      plays: () => state === 1,
      /** somebody taps the video itself */
      tapped() {
        tap = 'done';
        plays = true;
        load();
      },
      /** its connection fails for a moment */
      stall: (ms: number) => load(ms),
    };
    const become = (s: number) => {
      const at = p.at();
      if (state === 1) heard.push([pos, at]);
      pos = at;
      since = performance.now();
      state = s;
      say();
    };
    const load = (ms?: number) => {
      clearTimeout(timer);
      const here = p.at();
      const near = here >= has[0] && here + 0.5 < has[1];
      become(3);
      if (!near) has = [here, here];
      timer = setTimeout(
        () => {
          has = [has[0], Math.max(has[1], here + 30)];
          become(plays ? 1 : 2);
        },
        ms ?? (near ? 300 : p.far),
      );
    };
    v.attach({
      playVideo: () =>
        told(() => {
          // (Safari: only a finger on it starts it. YouTube's player says so)
          if (tap === 'wanted') return v.needsTap();
          plays = true;
          if (state !== 1 && state !== 3) load();
        }),
      pauseVideo: () =>
        told(() => {
          plays = false;
          if (state === 1) become(2);
        }),
      seekTo: (s: number) =>
        told(() => {
          p.seeks++;
          if (state === 1) become(2);
          pos = s;
          if (tap === 'wanted') return say();
          plays ||= state < 0;
          load();
        }),
      getCurrentTime: () => (said.state === 1 ? said.pos + ((performance.now() - said.since) / 1000) * rate : said.pos),
      getDuration: () => 600,
      getVideoLoadedFraction: () => has[1] / 600,
      getPlayerState: () => said.state,
      setPlaybackRate(r: number) {
        pos = p.at();
        since = performance.now();
        rate = r;
        said = { state, pos, since };
      },
      mute() {},
      unMute() {},
      setVolume() {},
      destroy() {},
    });
    return p;
  };
  /** the teacher shares a video; both players are ready, on connections as fast as this (ms to load) */
  const watching = async (teacher: number, student: number) => {
    const t = w.join('teacher');
    const s = w.join('student');
    t.video.open('dQw4w9WgXcQ');
    await wait(100);
    return { t, s, tp: attach(t.video, teacher), sp: attach(s.video, student) };
  };
  type Player = ReturnType<typeof attach>;
  it('a jump while it plays: the player answers a moment later that it is there, and is not sent on once more', async () => {
    const t = w.join('teacher');
    const s = w.join('student');
    t.video.open('dQw4w9WgXcQ');
    await wait(100);
    const [tp, sp] = [attach(t.video, 800, 60), attach(s.video, 1500, 60)];
    t.video.play();
    await wait(30_000);
    // (at any moment of the clock that looks after it)
    for (let i = 0; i < 25; i++) {
      t.video.seek(60 + ((i * 97) % 400));
      await wait(6000);
      expect(t.video.position.value).toBeGreaterThan(60 + ((i * 97) % 400));
      together(s, tp, sp);
      await wait(24_010);
    }
  });
  /** the student’s is where the teacher’s is, as the student hears the teacher */
  const together = (s: Person, tp: Player, sp: Player) => {
    expect([tp.plays(), sp.plays()]).toEqual([true, true]);
    expect(Math.abs(tp.at() - s.video.delay.value / 1000 - sp.at())).toBeLessThan(0.31);
  };

  for (const [name, teacher, student] of [
    ['on fast connections', 500, 700],
    ['the student’s slow', 500, 4000],
    ['the teacher’s slow', 6000, 500],
    ['both slow', 8000, 5000],
  ] as const) {
    it(`it starts, and goes on after a seek: ${name}`, async () => {
      const { t, s, tp, sp } = await watching(teacher, student);
      t.video.play();
      await wait(20_000);
      together(s, tp, sp);
      // whoever pressed Play hears it from its first note, without a gap
      expect([tp.seeks, tp.heard]).toEqual([0, []]);
      const seeks = sp.seeks;
      expect(seeks).toBeLessThan(4);
      // the student does not hear what the teacher has yet to see
      if (student < teacher) expect(sp.heard[0][1]).toBeLessThan(0.3);
      t.video.seek(300);
      await wait(20_000);
      together(s, tp, sp);
      expect(tp.seeks).toBe(1);
      expect(sp.seeks - seeks).toBeLessThan(5);
      expect(tp.heard.at(-1)![1]).toBeLessThan(30);
      s.video.pause();
      await wait(1000);
      expect([tp.plays(), sp.plays()]).toEqual([false, false]);
      s.video.play();
      await wait(10_000);
      expect([tp.plays(), sp.plays()]).toEqual([true, true]);
      expect(Math.abs(sp.at() - t.video.delay.value / 1000 - tp.at())).toBeLessThan(0.31);
    });
  }

  it('the teacher’s stands still for a moment: the student’s waits for it, and is not sent back', async () => {
    const { t, s, tp, sp } = await watching(500, 500);
    t.video.play();
    await wait(10_000);
    const seeks = sp.seeks;
    tp.stall(3000);
    await wait(8000);
    together(s, tp, sp);
    expect(sp.seeks - seeks).toBeLessThan(2);
    expect(tp.seeks).toBe(0);
  });

  it('the teacher’s never loads (YouTube is blocked there): the student’s plays all the same', async () => {
    const { t, sp } = await watching(1e9, 500);
    t.video.play();
    await wait(15_000);
    expect(sp.plays()).toBe(false);
    await wait(15_000);
    expect(sp.plays()).toBe(true);
    const at = sp.at();
    await wait(30_000);
    expect(sp.at() - at).toBeGreaterThan(25);
  });

  /** what this side's player asks of whoever looks at it */
  const asks = (p: Person) => {
    const here = p.video.player.value;
    return here.is === 'ready' && here.tap;
  };
  it('in Safari it starts only from a tap on the video: that is said, the others wait for the teacher’s, and one tap is enough', async () => {
    const t = w.join('teacher');
    const s = w.join('student');
    t.video.open('dQw4w9WgXcQ');
    await wait(100);
    const [tp, sp] = [attach(t.video, 500, 0, 'wanted'), attach(s.video, 500, 0, 'wanted')];
    expect([asks(t), asks(s)]).toEqual([false, false]);
    t.video.play();
    await wait(3000);
    expect([asks(t), asks(s)]).toEqual([true, true]);
    tp.tapped();
    await wait(2000);
    expect([asks(t), tp.plays(), tp.at() < 2]).toEqual([false, true, true]);
    sp.tapped();
    await wait(8000);
    together(s, tp, sp);
    expect(asks(s)).toBe(false);
    // and from then on by itself
    t.video.pause();
    await wait(1000);
    t.video.play();
    await wait(8000);
    together(s, tp, sp);
    expect([asks(t), asks(s)]).toEqual([false, false]);
  });

  it('paused before anybody tapped it: nothing is asked any more', async () => {
    const t = w.join('teacher');
    t.video.open('dQw4w9WgXcQ');
    attach(t.video, 500, 0, 'wanted');
    t.video.play();
    await wait(3000);
    expect(asks(t)).toBe(true);
    t.video.pause();
    await wait(500);
    expect(asks(t)).toBe(false);
  });

  /** the link is shared, and YouTube gives each their player after this long (null: it never does) */
  const sharing = async (teacher: number | null, student: number | null, load = 600) => {
    const t = w.join('teacher');
    const s = w.join('student');
    t.video.open('dQw4w9WgXcQ');
    await wait(50);
    const players: { t?: Player; s?: Player } = {};
    for (const [k, p, ms] of [
      ['t', t, teacher],
      ['s', s, student],
    ] as const) {
      p.video.coming();
      if (ms !== null) setTimeout(() => (players[k] = attach(p.video, load)), ms);
    }
    return { t, s, players };
  };

  for (const [teacher, student] of [
    [1000, 1500],
    [3000, 100],
    [100, 3000],
    [8000, 8000],
  ])
    it(`Play pressed before the players are there (${teacher}, ${student} ms): it is heard from its beginning`, async () => {
      const { t, s, players } = await sharing(teacher, student);
      await wait(50);
      t.video.play();
      await wait(25_000);
      together(s, players.t!, players.s!);
      expect([players.t!.seeks, players.t!.heard]).toEqual([0, []]);
      if (student <= teacher) expect(players.s!.heard[0]?.[0] ?? 0).toBeLessThan(0.3);
      // not a moment earlier than when the teacher's could play it
      expect(players.t!.at()).toBeGreaterThan(25 - teacher / 1000 - 1);
    });

  it('moved before the players are there: it begins there', async () => {
    const { t, s, players } = await sharing(3000, 2000);
    t.video.play();
    await wait(500);
    t.video.seek(120);
    await wait(15_000);
    together(s, players.t!, players.s!);
    expect(players.t!.at()).toBeGreaterThan(120 + 15 - 3 - 1.5);
    expect(players.t!.heard).toEqual([]);
  });

  it('YouTube does not play it for the one who pressed Play (not in their country): the others do not wait', async () => {
    const { t, players } = await sharing(null, 300, 300);
    await wait(500);
    // (the player says that it is ready, and then that it will not play this: measured on the real one)
    attach(t.video, 1e9);
    t.video.failed('owner');
    const s = () => players.s!;
    const soon = async (what: () => void) => {
      what();
      await wait(2500);
      expect(s().plays()).toBe(true);
    };
    await soon(() => t.video.play());
    expect(s().at()).toBeGreaterThan(1);
    await soon(() => t.video.seek(200));
    expect(s().at()).toBeGreaterThan(200.5);
    t.video.pause();
    await wait(500);
    expect(s().plays()).toBe(false);
    await soon(() => t.video.play());
    // the teacher's controls show where the student is
    expect(Math.abs(t.video.position.value - s().at())).toBeLessThan(0.6);
  });

  it('it fails after Play was pressed: the others go on at once, from the beginning', async () => {
    const { t, players } = await sharing(null, 100, 300);
    t.video.play();
    await wait(4000);
    expect(players.s!.plays()).toBe(false);
    t.video.failed('unreachable');
    await wait(1500);
    expect(players.s!.plays()).toBe(true);
    expect(players.s!.at()).toBeLessThan(1.6);
  });

  it('the player of the one who pressed Play comes at last: the others are not stopped for it', async () => {
    const { t, s, players } = await sharing(null, 100);
    t.video.play();
    await wait(60_000);
    expect(players.s!.plays()).toBe(true);
    const seeks = players.s!.seeks;
    const breaks = players.s!.heard.length;
    const tp = attach(t.video, 2000);
    await wait(15_000);
    together(s, tp, players.s!);
    expect(players.s!.seeks - seeks).toBe(0);
    expect(players.s!.heard.length - breaks).toBe(0);
  });

  it('hidden and shown again by the one who pressed Play: the others are not stopped', async () => {
    const { t, s, players } = await sharing(100, 100);
    t.video.play();
    await wait(20_000);
    const breaks = players.s!.heard.length;
    t.video.attach(null);
    await wait(5000);
    t.video.coming();
    await wait(1000);
    const tp = attach(t.video, 2000);
    await wait(15_000);
    together(s, tp, players.s!);
    expect(players.s!.heard.length - breaks).toBe(0);
  });

  it('whoever comes later is brought to where everyone is', async () => {
    const { t, tp } = await watching(500, 500);
    t.video.play();
    await wait(60_000);
    const o = w.join('other');
    await wait(100);
    const op = attach(o.video, 3000);
    await wait(15_000);
    together(o, tp, op);
    expect(tp.seeks).toBe(0);
  });
});

describe('taken away by mistake: a press on Undo brings it back', () => {
  const offers = () => h.toasts.filter((x) => x.action).map((x) => x.title);
  const undo = () => h.toasts.findLast((x) => x.action)!.action!.run();

  it('the track, as it was: its speed, its key, the loop, and where it was; and the others need not be sent it again', async () => {
    const [t, s] = [w.join('teacher'), w.join('student')];
    void t.backing.load(track());
    await wait(1000);
    t.backing.setRate(0.75);
    t.backing.setSemitones(-2);
    t.backing.setLoop({ a: 30, b: 60 });
    t.backing.seek(40);
    t.backing.play();
    await wait(4000);
    const at = t.backing.position.value;
    expect(at).toBeGreaterThan(42);
    t.backing.remove();
    await wait(5000);
    expect(s.backing.track.value).toBeNull();
    expect(offers()).toEqual(['The track was removed']);
    w.files.length = 0;
    undo();
    await wait(1000);
    for (const p of [t, s]) {
      expect(p.backing.track.value?.name).toBe('song.mp3');
      expect(p.backing.shared.value).toMatchObject({ playing: false, rate: 0.75, semis: -2, loop: { a: 30, b: 60 } });
      expect(Math.abs(p.backing.position.value - at)).toBeLessThan(0.3);
    }
    expect([w.files, offers()]).toEqual([[], []]);
    // and it plays on
    t.backing.play();
    await wait(1000);
    expect([t, s].map((p) => p.backing.sounding.value)).toEqual([true, true]);
  });

  it('the track, while the other one has loaded theirs: that one can be had back as well', async () => {
    const [t, s] = [w.join('teacher'), w.join('student')];
    void t.backing.load(track('a'));
    await wait(1000);
    t.backing.remove();
    await wait(1000);
    void s.backing.load(track('b'));
    await wait(1000);
    s.backing.setLoop({ a: 10, b: 20 });
    await wait(1000);
    undo();
    await wait(1000);
    for (const p of [t, s]) expect(p.backing.track.value?.name).toBe('a.mp3');
    expect(offers()).toEqual(['The track was removed']);
    undo();
    await wait(1000);
    for (const p of [t, s]) {
      expect(p.backing.track.value?.name).toBe('b.mp3');
      expect(p.backing.shared.value.loop).toEqual({ a: 10, b: 20 });
    }
  });

  it('a track set up for the lesson, when the wrong file is chosen after it', async () => {
    const [t, s] = [w.join('teacher'), w.join('student')];
    void t.backing.load(track('a'));
    await wait(1000);
    void t.backing.load(track('b'));
    await wait(1000);
    // (nothing to lose: the library has it)
    expect(offers()).toEqual([]);
    t.backing.setRate(0.6);
    void t.backing.load(track('c'));
    await wait(1000);
    expect(s.backing.track.value?.name).toBe('c.mp3');
    undo();
    await wait(1000);
    for (const p of [t, s]) expect([p.backing.track.value?.name, p.backing.shared.value.rate]).toEqual(['b.mp3', 0.6]);
  });

  it('a file that does not play here is taken away again: having it back would only fail once more', async () => {
    const t = w.join('teacher');
    h.unreadable.add('song');
    void t.backing.load(track());
    await wait(1000);
    expect(t.backing.track.value).toBeNull();
    expect(offers()).toEqual([]);
  });

  it('while the host has taken the controls: says so', async () => {
    const [t, s] = [w.join('teacher'), w.join('student')];
    void s.backing.load(track());
    await wait(1000);
    s.backing.remove();
    await wait(100);
    w.host = 'teacher';
    undo();
    await wait(1000);
    expect([t.backing.track.value, s.backing.track.value]).toEqual([null, null]);
    expect(h.toasts.map((x) => x.title)).toContain('The host holds the shared controls');
  });

  it('the video, where it was; the other reads who closed it', async () => {
    const [t, s] = [w.join('teacher'), w.join('student')];
    s.video.open('dQw4w9WgXcQ');
    s.video.seek(90);
    await wait(100);
    t.video.close();
    await wait(100);
    expect(s.video.shared.value.id).toBeNull();
    expect(s.chat).toEqual(['You shared a YouTube video', 'teacher closed the video']);
    undo();
    await wait(100);
    for (const p of [t, s]) expect(p.video.shared.value).toMatchObject({ id: 'dQw4w9WgXcQ', playing: false, pos: 90 });
  });

  it('the video, while the other one has opened theirs: that one can be had back as well', async () => {
    const [t, s] = [w.join('teacher'), w.join('student')];
    t.video.open('dQw4w9WgXcQ');
    await wait(100);
    t.video.close();
    await wait(100);
    s.video.open('aaaaaaaaaaa');
    s.video.seek(50);
    await wait(100);
    undo();
    await wait(100);
    for (const p of [t, s]) expect(p.video.shared.value.id).toBe('dQw4w9WgXcQ');
    undo();
    await wait(100);
    for (const p of [t, s]) expect(p.video.shared.value).toMatchObject({ id: 'aaaaaaaaaaa', pos: 50 });
  });

  it('a score nobody wrote on yet, on its page', async () => {
    const [t, s] = [w.join('teacher'), w.join('student')];
    t.score.load(pdf());
    await wait(500);
    t.score.setPage(7);
    await wait(100);
    t.score.close();
    await wait(100);
    expect(offers()).toEqual(['The score was closed']);
    undo();
    await wait(500);
    for (const p of [t, s]) expect([p.score.file.value?.name, p.score.shared.value.page]).toEqual(['etude.pdf', 7]);
  });

  it('by the other one: whoever may open a score can have it back too, with what was written on it, until it is back', async () => {
    const [t, s] = [w.join('teacher'), w.join('student')];
    const parent = w.join('parent', 'observer');
    t.score.load(pdf());
    await wait(500);
    t.score.setPage(3);
    t.score.add(stroke('k', 'teacher', 3));
    await wait(100);
    s.score.close();
    await wait(100);
    // (the student, the teacher; and a parent who only listens reads it in the chat)
    expect(offers().sort()).toEqual([
      'The score was closed, with what was written on it',
      'student closed the score, with what was written on it',
    ]);
    expect(parent.chat.at(-1)).toBe('student closed the score');
    h.toasts.find((x) => x.title.startsWith('student'))!.action!.run();
    await wait(500);
    for (const p of [t, s, parent]) {
      expect([p.score.file.value?.name, p.score.shared.value.page]).toEqual(['etude.pdf', 3]);
      expect(p.score.ink.value.map((k) => k.id)).toEqual(['k']);
    }
    expect(offers()).toEqual([]);
  });

  it('another score opened over it by the other one: the same', async () => {
    const [t, s] = [w.join('teacher'), w.join('student')];
    t.score.load(pdf());
    await wait(500);
    t.score.add(stroke('k', 'teacher'));
    await wait(100);
    s.score.load(pdf('other'));
    await wait(500);
    h.toasts.find((x) => x.title.startsWith('student'))!.action!.run();
    await wait(500);
    for (const p of [t, s]) {
      expect(p.score.file.value?.name).toBe('etude.pdf');
      expect(p.score.ink.value.map((k) => k.id)).toEqual(['k']);
    }
  });

  it('not once the host has taken the controls, nor in the next lesson', async () => {
    const [t, s] = [w.join('teacher'), w.join('student')];
    void s.backing.load(track());
    await wait(1000);
    s.backing.remove();
    await wait(100);
    const back = h.toasts.at(-1)!.action!;
    w.host = 'teacher';
    back.run();
    await wait(500);
    expect(t.backing.shared.value.id).toBeNull();
    expect(s.backing.track.value).toBeNull();
    w.host = null;
    s.backing.clear();
    back.run();
    await wait(500);
    expect([t, s].map((p) => p.backing.shared.value.id)).toEqual([null, null]);
  });
});

describe('the score', () => {
  it('writing on it that is saved nowhere is known, so that leaving asks first', async () => {
    const { t, s } = await opened();
    expect(t.score.unsaved.value).toBe(false);
    s.score.add(stroke('k1', 'student'));
    await wait(100);
    // it is gone with the last person who has it, whoever wrote it
    expect([t.score.unsaved.value, s.score.unsaved.value]).toEqual([true, true]);
    await t.score.save();
    // (it could not be saved: the page has not the memory)
    expect(t.score.unsaved.value).toBe(true);
    h.saves = true;
    await t.score.save();
    expect([t.score.unsaved.value, s.score.unsaved.value]).toEqual([false, true]);
    t.score.add(stroke('k2', 'teacher'));
    expect(t.score.unsaved.value).toBe(true);
  });

  it('that was saved is still saved after the connection was repaired', async () => {
    const { t, s } = await opened();
    t.score.add(stroke('k1', 'teacher'));
    s.score.add(stroke('k2', 'student'));
    await wait(100);
    h.saves = true;
    await t.score.save();
    w.drop('teacher', 'student');
    await wait(2000);
    w.repair('teacher', 'student');
    await wait(1000);
    expect(t.score.ink.value).toHaveLength(2);
    expect(t.score.unsaved.value).toBe(false);
  });

  const opened = async () => {
    const t = w.join('teacher');
    const s = w.join('student');
    t.score.load(pdf());
    await wait(400);
    return { t, s };
  };

  it('a page turned before the score is open here does not send everyone to page one', async () => {
    const t = w.join('teacher');
    t.score.load(pdf());
    await wait(400);
    t.score.setPage(6);
    w.fileMs = 5000;
    const s = w.join('student');
    await wait(100);
    s.score.setPage(s.score.shared.value.page + 1);
    await wait(100);
    expect(t.score.shared.value.page).toBe(6);
  });

  it('ink for the score before does not land on the next one', async () => {
    const { t, s } = await opened();
    s.score.add(stroke('old', 'student'));
    t.score.load(pdf('next'));
    await wait(1000);
    expect(t.score.ink.value).toEqual([]);
    expect(s.score.ink.value).toEqual([]);
  });

  it('ink that arrives before the word about its score is kept for it', async () => {
    const { t } = await opened();
    const { ver } = t.score.shared.value;
    t.score.onControl('student', { t: 'sc-ink', op: 'add', score: 'next', ink: stroke('k', 'student') });
    expect(t.score.ink.value).toEqual([]);
    t.score.onControl('student', { t: 'sc', id: 'next', name: 'next.pdf', page: 0, ver: ver + 1, by: 'student' });
    expect(t.score.ink.value.map((k) => k.id)).toEqual(['k']);
  });

  it('someone who joins a lesson full of ink gets all of it, in messages a browser can send', async () => {
    const { t } = await opened();
    const pts = Array.from({ length: 400 }, (_, i) => (i % 97) / 97);
    for (let i = 0; i < 300; i++) t.score.add(stroke(`k${i}`, 'teacher', i % 10, pts));
    for (let i = 0; i < 3000; i++) t.score.add(stroke(`x${i}`, 'teacher', 0));
    t.score.erase(Array.from({ length: 3000 }, (_, i) => `x${i}`));
    await wait(100);
    w.largest = 0;
    const s = w.join('late');
    await wait(1000);
    expect(s.score.ink.value).toHaveLength(300);
    expect(w.largest).toBeLessThan(100_000);
    // what was erased stays erased there too
    s.score.onControl('teacher', { t: 'sc-ink', op: 'add', ink: stroke('x7', 'teacher') });
    expect(s.score.ink.value).toHaveLength(300);
  });

  it('what someone wrote and erased while a connection was down is on every page, even once they left', async () => {
    const { t, s } = await opened();
    const c = w.join('other');
    s.score.add(stroke('kept', 'student'));
    s.score.add(stroke('erased', 'student'));
    await wait(1000);
    w.drop('teacher', 'student');
    t.score.add(stroke('new', 'teacher'));
    t.score.erase(['erased']);
    await wait(1000);
    w.leave('teacher');
    await w.sayAgain(2);
    const ids = (p: Person) => p.score.ink.value.map((k) => k.id).sort();
    expect(ids(c)).toEqual(['kept', 'new']);
    expect(ids(s)).toEqual(['kept', 'new']);
  });

  it('ink is sent again only when it is missed', async () => {
    const { t, s } = await opened();
    for (let i = 0; i < 20; i++) t.score.add(stroke(`k${i}`, 'teacher'));
    await wait(1000);
    const sent = vi.spyOn(t.score as unknown as { sendInk(): void }, 'sendInk');
    // (what is said while a stroke is on its way does not count as a difference)
    t.score.add(stroke('on its way', 'teacher'));
    await w.sayAgain(5);
    expect(sent).not.toHaveBeenCalled();
    // a difference that asking does not settle is asked about once
    (s.score as unknown as { gone: Set<string> }).gone.add('never known to anyone');
    vi.spyOn(s.score as unknown as { sendInk(): void }, 'sendInk').mockImplementation(() => {});
    await w.sayAgain(10);
    expect(sent).toHaveBeenCalledTimes(1);
  });

  it('a very long stroke being drawn leaves the connection to the sound', async () => {
    const { t } = await opened();
    const s = { ...stroke('long', 'teacher'), pts: [0.5, 0.5] };
    let sent = 0;
    const send = vi.spyOn(JSON, 'stringify');
    for (let i = 0; i < 1500; i++) {
      s.pts.push(Math.random(), Math.random());
      t.score.drawing(s);
      await wait(8);
    }
    for (const r of send.mock.results) if (String(r.value).includes('"live"')) sent += String(r.value).length;
    send.mockRestore();
    // 12 s of scribbling: 200 kbit/s at most to each person
    expect((sent * 8) / 12).toBeLessThan(260_000);
    expect(sent).toBeGreaterThan(0);
    t.score.add(s);
  });

  it('a stroke given up while it was drawn goes from the others’ screens too', async () => {
    const { t, s } = await opened();
    const k = stroke('k', 'teacher');
    t.score.drawing(k);
    await wait(100);
    expect(s.score.live.value).toHaveLength(1);
    t.score.drop(k);
    await wait(100);
    expect(s.score.live.value).toEqual([]);
    expect([...t.score.ink.value, ...s.score.ink.value]).toEqual([]);
    // (a palm on the glass before the pen, at each line written: the ink must not all be sent again each time)
    const sent = [t, s].map((p) => vi.spyOn(p.score as unknown as { sendInk(): void }, 'sendInk'));
    await w.sayAgain(6);
    for (const spy of sent) expect(spy).not.toHaveBeenCalled();
  });

  it('a finished stroke is there once, and the half one of someone who has left goes with them', async () => {
    const { t, s } = await opened();
    t.score.drawing(stroke('k', 'teacher'));
    await wait(100);
    t.score.add(stroke('k', 'teacher'));
    await wait(100);
    expect([s.score.live.value, s.score.ink.value.map((k) => k.id)]).toEqual([[], ['k']]);
    t.score.drawing(stroke('half', 'teacher'));
    await wait(100);
    expect(s.score.live.value).toHaveLength(1);
    w.leave('teacher');
    await wait(100);
    expect(s.score.live.value).toEqual([]);
  });

  it('nothing is written on a score that was just closed', async () => {
    const { t, s } = await opened();
    s.score.close();
    await wait(100);
    t.score.add(stroke('k', 'teacher'));
    expect(t.score.ink.value).toEqual([]);
    expect(t.score.canUndo.value).toBe(false);
  });

  it('closing a score everyone wrote on can be undone, and brings everyone’s ink back', async () => {
    const { t, s } = await opened();
    t.score.setPage(3);
    s.score.add(stroke('k', 'student', 3));
    await wait(50);
    t.score.close();
    await wait(50);
    expect(s.score.ink.value).toEqual([]);
    expect(s.score.file.value).toBeNull();
    const undo = h.toasts.at(-1)!.action!;
    expect(undo.label).toBe('Undo');
    await wait(5000);
    w.files.length = 0;
    undo.run();
    await wait(100);
    for (const p of [t, s]) {
      expect(p.score.file.value?.name).toBe('etude.pdf');
      expect(p.score.shared.value.page).toBe(3);
      expect(p.score.ink.value.map((k) => k.id)).toEqual(['k']);
    }
    // from what each side still had
    expect(w.files).toEqual([]);
  });

  it('taken back a minute later (the offer waited behind an open menu), it comes back to everyone all the same', async () => {
    const { t, s } = await opened();
    s.score.add(stroke('k', 'student'));
    await wait(50);
    t.score.close();
    const undo = h.toasts.at(-1)!.action!;
    await wait(60_000);
    undo.run();
    await wait(1000);
    for (const p of [t, s]) {
      expect(p.score.file.value?.name).toBe('etude.pdf');
      expect(p.score.doc.value).not.toBeNull();
      expect(p.score.ink.value.map((k) => k.id)).toEqual(['k']);
    }
  });

  it.each(['teacher', 'student'])(
    'closed, the next piece opened (by the %s), and only then Undo: what was written comes back',
    async (who) => {
      const { t, s } = await opened();
      t.score.add(stroke('k', 'teacher'));
      t.score.close();
      const undo = h.toasts.at(-1)!.action!;
      await wait(1000);
      (who === 'teacher' ? t : s).score.load(pdf('next'));
      await wait(1000);
      undo.run();
      await wait(1000);
      for (const p of [t, s]) {
        expect(p.score.file.value?.name).toBe('etude.pdf');
        expect(p.score.ink.value.map((k) => k.id)).toEqual(['k']);
      }
    },
  );

  it('Undo while the next one is still on its way here, and written on over there: that can be had back as well', async () => {
    const { t, s } = await opened();
    t.score.add(stroke('k', 'teacher'));
    t.score.close();
    const undo = h.toasts.at(-1)!.action!;
    await wait(500);
    w.fileMs = 20_000;
    s.score.load(pdf('next'));
    await wait(1000);
    s.score.add(stroke('hers', 'student'));
    await wait(1000);
    undo.run();
    await wait(1000);
    const there = (p: Person) => [p.score.file.value?.name, ...p.score.ink.value.map((k) => k.id)];
    for (const p of [t, s]) expect(there(p)).toEqual(['etude.pdf', 'k']);
    w.fileMs = 200;
    h.toasts.at(-1)!.action!.run();
    await wait(100);
    // (asked for once the student's side has said that it has it)
    await w.sayAgain();
    for (const p of [t, s]) expect(there(p)).toEqual(['next.pdf', 'hers']);
  });

  it('Undo of one that never got here, after the student who has it closed another one too: it still comes', async () => {
    const { t, s } = await opened();
    w.fileMs = 20_000;
    s.score.load(pdf('hers'));
    await wait(1000);
    s.score.add(stroke('k', 'student'));
    await wait(1000);
    w.fileMs = 200;
    t.score.load(pdf('other'));
    const undo = h.toasts.at(-1)!.action!;
    await wait(1000);
    expect(s.score.file.value?.name).toBe('other.pdf');
    s.score.close();
    await wait(1000);
    undo.run();
    await wait(100);
    await w.sayAgain();
    await wait(1000);
    for (const p of [t, s]) {
      expect(p.score.file.value?.name).toBe('hers.pdf');
      expect(p.score.doc.value).not.toBeNull();
      expect(p.score.ink.value.map((k) => k.id)).toEqual(['k']);
    }
  });

  it('taken back, it comes to a page of an older version too, which kept nothing and cannot ask', async () => {
    const { t, s } = await opened();
    w.old.add('student');
    t.score.add(stroke('k', 'teacher'));
    t.score.close();
    const undo = h.toasts.at(-1)!.action!;
    await wait(60_000);
    expect(s.score.file.value).toBeNull();
    undo.run();
    await wait(1000);
    expect(s.score.file.value?.name).toBe('etude.pdf');
    expect(s.score.ink.value.map((k) => k.id)).toEqual(['k']);
  });

  it('another one opened by mistake: Undo also after its page was turned, and what was written on it meanwhile can be had back', async () => {
    const { t, s } = await opened();
    t.score.add(stroke('first', 'teacher'));
    t.score.load(pdf('other'));
    const undo = h.toasts.at(-1)!.action!;
    await wait(1000);
    t.score.setPage(2);
    s.score.add(stroke('second', 'student', 2));
    await wait(100);
    undo.run();
    await wait(1000);
    const there = (p: Person) => [p.score.file.value?.name, ...p.score.ink.value.map((k) => k.id)];
    for (const p of [t, s]) expect(there(p)).toEqual(['etude.pdf', 'first']);
    // and back again
    h.toasts.at(-1)!.action!.run();
    await wait(1000);
    for (const p of [t, s]) {
      expect(there(p)).toEqual(['other.pdf', 'second']);
      expect(p.score.shared.value.page).toBe(2);
    }
  });

  it('closed, and the lesson left: what a student wrote is not brought back into the next lesson', async () => {
    const { t, s } = await opened();
    s.score.add(stroke('k', 'student'));
    await wait(50);
    t.score.close();
    const undo = h.toasts.at(-1)!.action!;
    w.leave('teacher');
    // nothing is offered on the goodbye page; and pressed as it goes, it does nothing
    expect(h.toasts.filter((x) => x.action)).toEqual([]);
    undo.run();
    await wait(500);
    expect(t.score.shared.value.id).toBeNull();
    expect(t.score.file.value).toBeNull();
    expect(t.score.ink.value).toEqual([]);
  });

  it('undo goes back step by step, through an erase too', async () => {
    const { t, s } = await opened();
    t.score.add(stroke('k', 'teacher'));
    t.score.erase(['k']);
    t.score.undo();
    expect(t.score.ink.value).toHaveLength(1);
    t.score.undo();
    expect(t.score.ink.value).toHaveLength(0);
    t.score.redo();
    await wait(50);
    expect([t, s].map((p) => p.score.ink.value.length)).toEqual([1, 1]);
    t.score.redo();
    await wait(50);
    expect(t.score.ink.value).toHaveLength(0);
    expect(s.score.ink.value).toHaveLength(0);
  });

  it('both erase the same stroke, and both take it back: it is there once, not twice as dark', async () => {
    const { t, s } = await opened();
    t.score.add(stroke('k', 'teacher'));
    await wait(100);
    for (const p of [t, s]) p.score.erase(['k']);
    await wait(100);
    for (const p of [t, s]) p.score.undo();
    await wait(100);
    const ids = () => [t, s].map((p) => p.score.ink.value.map((k) => k.id));
    expect(ids()[0]).toHaveLength(1);
    expect(ids()[1]).toEqual(ids()[0]);
    // and can be erased, and brought back, as often as one likes
    for (let i = 0; i < 3; i++) {
      s.score.erase(ids()[1]);
      await wait(100);
      expect(ids()).toEqual([[], []]);
      s.score.undo();
      await wait(100);
      expect(ids()[0]).toHaveLength(1);
      expect(ids()[1]).toEqual(ids()[0]);
    }
  });

  it('what the teacher has erased of mine: my Undo takes back the stroke before, and does not bring that one back', async () => {
    const { t, s } = await opened();
    s.score.add(stroke('one', 'student'));
    s.score.add(stroke('two', 'student'));
    await wait(100);
    t.score.erase(['two']);
    await wait(100);
    s.score.undo();
    await wait(100);
    for (const p of [t, s]) expect(p.score.ink.value).toEqual([]);
    expect(s.score.canUndo.value).toBe(false);
    s.score.redo();
    await wait(100);
    for (const p of [t, s]) expect(p.score.ink.value).toHaveLength(1);
    expect(s.score.canRedo.value).toBe(false);
  });

  it('closed, or another one opened, just as the other turns the page: the score that stays has its writing at once', async () => {
    for (const press of [(p: Person) => p.score.close(), (p: Person) => p.score.load(pdf('other'))]) {
      const { t, s } = await opened();
      t.score.add(stroke('k', 'teacher'));
      await wait(1000);
      // (whose word counts: the first one's by name)
      for (const [first, second] of [
        [t, s],
        [s, t],
      ]) {
        const page = first.score.shared.value.page === 1 ? 2 : 1;
        first.score.setPage(page);
        press(second);
        await wait(600);
        if (first.score.file.value?.name !== 'etude.pdf') break;
        for (const p of [t, s]) expect(p.score.ink.value.map((k) => k.id)).toEqual(['k']);
      }
      w.leave('teacher');
      w.leave('student');
      await wait(1000);
    }
  });

  it('a whole page of writing brought back is said at once: the others do not draw the page again for each stroke', async () => {
    const { t, s } = await opened();
    const ids = Array.from({ length: 400 }, (_, i) => `k${i}`);
    for (const id of ids) t.score.add(stroke(id, 'teacher'));
    t.score.erase(ids);
    await wait(50);
    expect(s.score.ink.value).toHaveLength(0);
    let drawn = 0;
    const stop = effect(() => void (s.score.ink.value, drawn++));
    t.score.undo();
    await wait(50);
    stop();
    expect(s.score.ink.value).toHaveLength(400);
    expect(drawn).toBeLessThan(10);
  });

  it('says so when the annotated score cannot be saved', async () => {
    const { t } = await opened();
    await t.score.save();
    expect(h.toasts.at(-1)!.title).toBe('The score could not be saved');
  });

  it('works with a page loaded before this version (no ids on its ink, no word on who has the file)', async () => {
    const { t } = await opened();
    t.score.onControl('student', { t: 'sc-ink', op: 'add', ink: stroke('k', 'student') });
    expect(t.score.ink.value.map((k) => k.id)).toEqual(['k']);
    const { ver } = t.score.shared.value;
    t.score.onControl('student', {
      t: 'sc',
      id: t.score.shared.value.id,
      name: 'etude.pdf',
      page: 2,
      ver: ver + 1,
      by: 'student',
    });
    expect(t.score.shared.value.page).toBe(2);
  });
});
