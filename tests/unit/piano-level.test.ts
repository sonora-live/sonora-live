// How loud the built-in instrument's notes are (src/midi/piano.ts, synth.ts), on a pretend audio context that keeps to
// the specification: AudioParam.value is what the last block had, whatever was scheduled since; before the first block,
// its default.

import { beforeEach, describe, expect, it, vi } from 'vitest';

const audio = vi.hoisted(() => {
  type Event = { what: 'set' | 'line' | 'towards'; v: number; t: number; tau: number };
  const time = { now: 0 };
  class Param {
    /** what the last block had */
    value: number;
    /** still to come */
    private events: Event[] = [];
    /** what it is falling (or rising) towards */
    private towards: Event | null = null;
    constructor(value: number) {
      this.value = value;
    }
    private add(what: Event['what'], v: number, t: number, tau = 1) {
      const after = this.events.findIndex((e) => e.t > t);
      this.events.splice(after < 0 ? this.events.length : after, 0, { what, v, t, tau });
    }
    setValueAtTime(v: number, t: number) {
      this.add('set', v, t);
    }
    linearRampToValueAtTime(v: number, t: number) {
      this.add('line', v, t);
    }
    exponentialRampToValueAtTime(v: number, t: number) {
      this.add('line', v, t);
    }
    setTargetAtTime(v: number, t: number, tau: number) {
      this.add('towards', v, t, tau);
    }
    cancelScheduledValues(t: number) {
      this.events = this.events.filter((e) => e.t < t);
    }
    /** a block, from `t` to `end` */
    render(t: number, end: number) {
      for (;;) {
        const next = this.events[0];
        const till = Math.max(t, Math.min(end, next?.t ?? end));
        if (next?.what === 'line') this.value += next.t > t ? ((next.v - this.value) * (till - t)) / (next.t - t) : 0;
        else if (this.towards)
          this.value = this.towards.v + (this.value - this.towards.v) * Math.exp((t - till) / this.towards.tau);
        if (!next || next.t > end) return;
        this.events.shift();
        this.towards = next.what === 'towards' ? next : null;
        if (next.what !== 'towards') this.value = next.v;
        t = till;
      }
    }
  }
  const params: Param[] = [];
  const param = (value: number) => {
    const p = new Param(value);
    params.push(p);
    return p;
  };
  interface Node {
    gain?: Param;
    to?: Node;
  }
  const node = <T extends object>(more: T): T & Node => {
    const n: T & Node & { connect(x: Node): Node; disconnect(): void } = {
      ...more,
      // (the first way it goes; the second one is to the room's echo)
      connect: (x) => {
        n.to ??= x;
        return x;
      },
      disconnect() {},
    };
    return n;
  };
  const notes: Node[] = [];
  /** when each source ends */
  const stops = new Map<Node, number>();
  const ctx = {
    state: 'running',
    sampleRate: 8000,
    get currentTime() {
      return time.now;
    },
    createGain: () => node({ gain: param(1) }),
    createBiquadFilter: () => node({ frequency: param(350), Q: param(1) }),
    createConvolver: () => node({}),
    createPeriodicWave: () => ({}),
    createBuffer: (_: number, n: number) => ({ getChannelData: () => new Float32Array(n) }),
    createOscillator: () => {
      const stop = (at: number) => void stops.set(o, at);
      const o = node({ frequency: param(440), detune: param(0), setPeriodicWave() {}, start() {}, stop });
      notes.push(o);
      stops.set(o, Infinity);
      return o;
    },
  };
  /** the audio thread makes sound for so many seconds: how loud the first note was at its loudest, and is */
  const run = (seconds: number) => {
    let most = 0;
    let level = 0;
    for (const end = time.now + seconds; time.now < end; ) {
      const from = time.now;
      time.now += 128 / 48_000;
      for (const p of params) p.render(from, time.now);
      level = 1;
      for (let n = notes[0]?.to; n; n = n.to) level *= n.gain?.value ?? 1;
      most = Math.max(most, level);
    }
    return { most, level };
  };
  const reset = () => {
    params.length = notes.length = 0;
    stops.clear();
    time.now = 0;
    ctx.state = 'running';
  };
  return { ctx, run, reset, ends: () => [...stops.values()] };
});
vi.mock('../../src/media/engine.ts', () => ({ engine: { ensure: () => audio.ctx, out: {}, ctx: audio.ctx } }));
const { Piano } = await import('../../src/midi/piano.ts');

/** `grand`: no sample is there, so its stand-in plays */
const sounds = ['grand', 'epiano', 'organ', 'strings'] as const;
type Sound = (typeof sounds)[number];

beforeEach(() => audio.reset());

const played = (sound: Sound, player: string) => {
  const p = new Piano();
  p.context();
  p.setSound(player, sound);
  audio.run(1);
  return p;
};

describe.each(sounds)('%s', (sound) => {
  /** a soft note, held for 60 ms */
  const usual = () => {
    const p = played(sound, 'teacher');
    p.midi([0x90, 72, 40], 'teacher');
    const { most } = audio.run(0.06);
    p.midi([0x80, 72, 0], 'teacher');
    const after = audio.run(1);
    expect(after.level).toBeLessThan(0.1 * most);
    audio.reset();
    return Math.max(most, after.most);
  };

  it('a short soft note that arrives all at once, after a stall, is not a loud one', () => {
    const most = usual();
    const p = played(sound, 'teacher');
    p.midi([0x90, 72, 40], 'teacher');
    p.midi([0x80, 72, 0], 'teacher');
    expect(audio.run(1).most).toBeLessThanOrEqual(1.01 * most);
  });

  if (sound === 'grand' || sound === 'epiano')
    it('a chord left under the pedal fades away, and is over', () => {
      const p = played(sound, 'teacher');
      p.midi([0xb0, 64, 127], 'teacher');
      p.midi([0x90, 60, 90], 'teacher');
      p.midi([0x80, 60, 0], 'teacher');
      const { most } = audio.run(1);
      expect(audio.run(4).level).toBeGreaterThan(0.01 * most);
      expect(audio.run(25).level).toBeLessThan(0.01 * most);
      const ends = audio.ends();
      expect(ends.length).toBeGreaterThan(0);
      for (const at of ends) expect(at).toBeLessThan(75);
    });

  it('nor is the first key of all, let go before the sound has woken up', () => {
    const most = usual();
    const p = played(sound, 'local');
    audio.ctx.state = 'suspended';
    p.midi([0x90, 72, 40], 'local');
    p.midi([0x80, 72, 0], 'local');
    audio.ctx.state = 'running';
    expect(audio.run(1).most).toBeLessThanOrEqual(1.01 * most);
  });

  it('the middle pedal let go over a half pedal: the note fades as it does under the half pedal, and is not cut', () => {
    const left = [false, true].map((middle) => {
      const p = played(sound, 'teacher');
      p.midi([0xb0, 64, 40], 'teacher'); // half down
      p.midi([0x90, 60, 100], 'teacher');
      if (middle) p.midi([0xb0, 66, 127], 'teacher');
      p.midi([0x80, 60, 0], 'teacher');
      if (middle) p.midi([0xb0, 66, 0], 'teacher');
      const { level } = audio.run(0.3);
      audio.reset();
      return level;
    });
    expect(left[0]).toBeGreaterThan(0);
    expect(left[1]).toBeGreaterThan(0.9 * left[0]);
  });

  it('caught again from half pedal, it keeps what it has left, and no more', () => {
    const p = played(sound, 'teacher');
    p.midi([0xb0, 64, 90], 'teacher');
    p.midi([0x90, 60, 100], 'teacher');
    p.midi([0x80, 60, 0], 'teacher');
    const before = audio.run(0.5).level;
    p.midi([0xb0, 64, 40], 'teacher'); // half down: fading
    const left = audio.run(0.5).level;
    expect(left).toBeLessThan(0.6 * before);
    p.midi([0xb0, 64, 100], 'teacher');
    const after = audio.run(0.5);
    expect(after.most).toBeLessThanOrEqual(1.01 * left);
    expect(after.level).toBeGreaterThan(0.6 * left);
  });
});
