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

describe('the teacher sets the metronome while the student, who hears it a tenth of a second later, plays to it', () => {
  const teacher = {
    id: 'teacher',
    link: 'connected',
    info: { id: 'teacher', name: 'Clara', role: 'player', since: 0 },
    stats: { rtt: 40, bufferMs: 40 },
    remote: { sendMs: 20 },
  };
  const student = { ...alone, selfId: () => 'student', peers: () => [teacher] as never };
  const setup = { beats: 4, sub: 1, accent: true, bpm: 120 };
  let ver = 0;
  let beat = 0;
  let at = 0;
  /** what they press, 20 ms ago */
  const presses = (more: Partial<typeof setup>) => {
    const now = performance.now() - 20;
    beat += at ? ((now - at) / 60_000) * setup.bpm : 0;
    at = now;
    Object.assign(setup, more);
    m.onControl('teacher', {
      ...{ t: 'mt', by: 'teacher', run: 1, ver: ++ver, ref: 'teacher', running: true, lead: 0, beat },
      ...setup,
    });
  };

  /** the beats of the bar whose light goes on, one after the other */
  const lights = () => {
    const beats: { beat: number; at: number }[] = [];
    m.lit.subscribe((x) => x && beats.push(x));
    return beats;
  };

  it.each([
    ['a new tempo', 1, 1],
    ['a new tempo, in sixteenths', 4, 1],
    ['a new tempo, tapped', 1, 5],
    ['the accent', 1, 0],
  ])('%s: not one beat is missing, nor its light', async (_, sub, tempos) => {
    ver = beat = at = 0;
    h.latency = 20;
    m = new Metronome(student);
    const lit = lights();
    presses({ sub, bpm: 120, accent: true });
    for (let i = 0; i < 40; i++) {
      await wait(2000 + ((i * 137) % 619));
      if (!tempos) presses({ accent: !setup.accent });
      for (let k = 0; k < tempos; k++) {
        if (k) await wait(200);
        presses({ bpm: setup.bpm === 120 ? 121 : 120 });
      }
    }
    await wait(2000);
    expect(m.delay.peek()).toBe(100);
    for (const [row, step] of [
      [heard(), 500 / sub],
      [lit.map((x) => x.at), 500],
    ] as const) {
      expect(row.length).toBeGreaterThan(150);
      for (let i = 1; i < row.length; i++) expect(Math.abs((row[i] - row[i - 1]) / step - 1)).toBeLessThan(0.02);
    }
  });

  it.each([
    [160, 80, 120],
    [300, 80, 120],
    [300, 60, 100],
    [300, 132, 144],
  ])(
    'on headphones that play %i ms late, from %i to %i and back: one click for each beat',
    async (latency, one, two) => {
      ver = beat = at = 0;
      h.latency = latency;
      m = new Metronome(student);
      const lit = lights();
      presses({ sub: 1, bpm: one, accent: true });
      for (let i = 0; i < 60; i++) {
        await wait(3000 + ((i * 137) % 1019));
        presses({ bpm: setup.bpm === one ? two : one });
      }
      await wait(3000);
      expect(lit.length).toBeGreaterThan(200);
      lit.forEach((x, i) => expect(x.beat).toBe((lit[0].beat + i) % 4));
      expect(heard().filter((t) => t <= performance.now())).toHaveLength(lit.length);
    },
  );
});

it('a slow phone opens a large score, and its page stands still for a third of a second: no click is missing', async () => {
  h.latency = 20;
  m.start();
  const page = m as unknown as { tick(): void };
  const { tick } = page;
  for (let i = 0; i < 20; i++) {
    await wait(470);
    page.tick = () => {};
    await wait(330);
    page.tick = tick;
  }
  const t = heard();
  expect(t.length).toBeGreaterThan(24);
  for (let k = 1; k < t.length; k++) expect(Math.abs(t[k] - t[k - 1] - 60_000 / 97)).toBeLessThan(1);
});

describe('in time with the teacher, whose reports come over an ordinary Wi-Fi', () => {
  const teacher = {
    id: 'teacher',
    link: 'connected',
    info: { id: 'teacher', name: 'Clara', role: 'player', since: 0 },
    stats: { rtt: 40, bufferMs: 40 },
    remote: { sendMs: 20 },
  };
  const student = { ...alone, selfId: () => 'student', peers: () => [teacher] as never };
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

  /** Ten minutes at `bpm`, by the teacher's clock, which is faster than this one (1: the same). */
  const lesson = async (bpm: number, sub: 1 | 2 | 4, faster: number) => {
    h.latency = 20;
    m = new Metronome(student);
    const say = (t: string, more: object) => m.onControl('teacher', { t, ver: 1, by: 'teacher', run: 1, ...more });
    say('mt', { running: true, beat: 0, lead: 0, bpm, beats: 4, sub, accent: true, ref: 'teacher' });
    const start = performance.now() - 20;
    let left = start;
    for (let i = 0; i < 300; i++) {
      // every 2 s, on its way for 20 ms, and up to 25 ms more
      left += 2000 + 25 * rnd();
      await wait(left + 20 + 25 * rnd() ** 2 - performance.now());
      say('mt-at', { beat: ((left - start) * faster * bpm) / 60_000 });
    }
    const beat = 60_000 / bpm / sub;
    const t = heard();
    return t.slice(1).map((x, i) => x - t[i] - beat);
  };

  it('the clicks stay even', async () => {
    const off = await lesson(120, 1, 1);
    expect(off.filter((x) => Math.abs(x) > 2).length).toBeLessThan(5);
  });

  it('they go on soon after the teacher’s laptop has slept', async () => {
    h.latency = 20;
    m = new Metronome(student);
    const say = (t: string, more: object) => m.onControl('teacher', { t, ver: 1, by: 'teacher', run: 1, ...more });
    say('mt', { running: true, beat: 0, lead: 0, bpm: 120, beats: 4, sub: 1, accent: true, ref: 'teacher' });
    const reports = async (from: number) => {
      for (let i = 1; i <= 10; i++) {
        await wait(2000);
        say('mt-at', { beat: from + i * 4 });
      }
    };
    await reports(0);
    // (their clock stood still meanwhile: they are 80 beats behind)
    await wait(40_000);
    h.clicks.length = 0;
    await reports(40);
    expect(heard().length).toBeGreaterThan(30);
  });

  it('and when their beat has to be followed again and again, none is left out, and none comes twice', async () => {
    // (one that had been a moment too far ahead to be given, and then was a moment too early)
    for (const [bpm, sub] of [
      [120, 1],
      [100, 4],
    ] as const) {
      h.clicks.length = 0;
      const off = await lesson(bpm, sub, 1.006);
      const half = 30_000 / bpm / sub;
      expect(Math.max(...off)).toBeLessThan(half);
      expect(Math.min(...off)).toBeGreaterThan(-half);
      m.clear();
    }
  });
});
