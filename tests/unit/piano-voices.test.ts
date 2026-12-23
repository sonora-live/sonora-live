// How the built-in instrument's notes end (src/midi/piano.ts): dampers, pedals, and the sounds that are not a piano.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** A pretend audio context: remembers its sources, and what their level was told to do. */
const { ctx, sources } = vi.hoisted(() => {
  interface Source {
    started: number;
    stopped: number | null;
    next?: Node;
  }
  /** where a sound goes on to */
  interface Node {
    gain: Level;
    next?: Node;
  }
  interface Level {
    value: number;
    did: [string, ...number[]][];
  }
  const sources: Source[] = [];
  const param = () => {
    const p = {
      value: 1,
      did: [] as [string, ...number[]][],
      setValueAtTime(v: number, t: number) {
        p.value = v;
        p.did.push(['set', v, t]);
      },
      linearRampToValueAtTime: (v: number, t: number) => void p.did.push(['line', v, t]),
      exponentialRampToValueAtTime() {},
      setTargetAtTime: (v: number, t: number, tau: number) => void p.did.push(['towards', v, t, tau]),
      cancelScheduledValues: (t: number) => void p.did.push(['cancel', t]),
    };
    return p;
  };
  const node = (more = {}) => {
    const n = {
      connect: (to: Node) => ((n as { next?: Node }).next = to),
      disconnect() {},
      gain: param(),
      frequency: param(),
      detune: param(),
      Q: param(),
      ...more,
    };
    return n;
  };
  const ctx = {
    state: 'running',
    currentTime: 0,
    sampleRate: 8000,
    createGain: () => node(),
    createBiquadFilter: () => node({ gain: undefined }),
    createConvolver: () => node(),
    createPeriodicWave: () => ({}),
    createBuffer: (_: number, n: number) => ({ getChannelData: () => new Float32Array(n) }),
    createOscillator: () => {
      const s = node({
        stopped: null,
        setPeriodicWave() {},
        start(t: number) {
          (s as unknown as Source).started = t;
        },
        stop(t: number) {
          (s as unknown as Source).stopped = t;
        },
      });
      sources.push(s as unknown as Source);
      return s;
    },
  };
  return { ctx, sources };
});
vi.mock('../../src/media/engine.ts', () => ({ engine: { ensure: () => ctx, out: {}, ctx } }));
const { Piano } = await import('../../src/midi/piano.ts');

/** The level the dampers and the pedals work on: the last one before all the voices come together. */
function damperOn(p: InstanceType<typeof Piano>, source: (typeof sources)[number]) {
  const { bus } = p as unknown as { bus: unknown };
  let n = source.next!;
  while (n.next !== bus) n = n.next!;
  return n.gain;
}

describe('how notes end', () => {
  beforeEach(() => {
    sources.length = 0;
    ctx.currentTime = 0;
  });

  it('organ, strings and electric piano stop when the key is let go, up to the last key', () => {
    for (const sound of ['organ', 'strings', 'epiano'] as const)
      for (const note of [60, 89, 90, 108]) {
        const p = new Piano();
        p.setSound('teacher', sound);
        sources.length = 0;
        p.midi([0x90, note, 100], 'teacher');
        p.midi([0x80, note, 0], 'teacher');
        expect(sources[0].stopped, `${sound} ${note}`).not.toBeNull();
      }
  });

  it('and under the pedal, when it is lifted', () => {
    const p = new Piano();
    p.setSound('teacher', 'organ');
    p.midi([0xb0, 64, 127], 'teacher');
    p.midi([0x90, 96, 100], 'teacher');
    p.midi([0x80, 96, 0], 'teacher');
    expect(sources[0].stopped).toBeNull();
    p.midi([0xb0, 64, 0], 'teacher');
    expect(sources[0].stopped).not.toBeNull();
  });

  it('the grand’s top octave and a half rings on, as on a real one', () => {
    const p = new Piano();
    // (no samples here: its simpler tone, with the same dampers)
    for (const [note, damped] of [
      [89, true],
      [90, false],
    ] as const) {
      sources.length = 0;
      p.midi([0x90, note, 100], 'teacher');
      const end = sources[0].stopped;
      p.midi([0x80, note, 0], 'teacher');
      expect(sources[0].stopped !== end, `${note}`).toBe(damped);
    }
  });

  it('a pedal that keeps sending while it is down does not hold an electric piano’s note at its level', () => {
    const p = new Piano();
    p.setSound('teacher', 'epiano');
    p.midi([0xb0, 64, 90], 'teacher');
    p.midi([0x90, 60, 100], 'teacher');
    p.midi([0x80, 60, 0], 'teacher');
    const level = damperOn(p, sources[0]);
    const falling = level.did.length;
    for (const v of [100, 110, 120, 127]) p.midi([0xb0, 64, v], 'teacher');
    expect(level.did.length).toBe(falling);
    // (it is the level the pedal works on: lifted, it is told so)
    p.midi([0xb0, 64, 0], 'teacher');
    expect(level.did.length).toBeGreaterThan(falling);
  });

  it('a bass note held by the middle pedal rings on when it is struck again, until that pedal is lifted', () => {
    const p = new Piano();
    p.setSound('teacher', 'strings');
    const strike = (note: number) => {
      const from = sources.length;
      p.midi([0x90, note, 100], 'teacher');
      return sources.slice(from);
    };
    const letGo = (note: number) => p.midi([0x80, note, 0], 'teacher');
    strike(36);
    p.midi([0xb0, 66, 127], 'teacher');
    letGo(36);
    const again = strike(36);
    letGo(36);
    expect(again.map((s) => s.stopped)).toEqual(again.map(() => null));
    // what was not down when the pedal was pressed is damped as ever
    const melody = strike(72);
    letGo(72);
    for (const s of melody) expect(s.stopped).not.toBeNull();
    p.midi([0xb0, 66, 0], 'teacher');
    for (const s of again) expect(s.stopped).not.toBeNull();
    // and with the pedal up, nothing of it is left
    const later = strike(36);
    letGo(36);
    for (const s of later) expect(s.stopped).not.toBeNull();
  });

  it('a string struck again under the middle pedal and half the right one: what it was sounding ends as fast as ever', () => {
    const p = new Piano();
    p.setSound('teacher', 'epiano');
    p.midi([0xb0, 64, 40], 'teacher');
    p.midi([0x90, 36, 100], 'teacher');
    p.midi([0xb0, 66, 127], 'teacher');
    p.midi([0x80, 36, 0], 'teacher');
    const level = damperOn(p, sources[0]);
    const held = level.did.length;
    p.midi([0x90, 36, 100], 'teacher');
    const ends = level.did.length;
    expect(ends).toBeGreaterThan(held);
    p.midi([0xb0, 66, 0], 'teacher');
    p.midi([0x80, 36, 0], 'teacher');
    expect(level.did.length).toBe(ends);
  });

  it('"all notes off" lets the keys go; what the pedal holds rings on, and the pedal is still down', () => {
    const p = new Piano();
    p.setSound('teacher', 'strings');
    p.midi([0xb0, 64, 127], 'teacher');
    p.midi([0x90, 60, 100], 'teacher');
    p.midi([0x80, 60, 0], 'teacher');
    p.midi([0x90, 64, 100], 'teacher');
    p.midi([0xb0, 123, 0], 'teacher');
    const [first, second] = [sources[0], sources.at(-1)!];
    expect([first.stopped, second.stopped]).toEqual([null, null]);
    p.midi([0xb0, 64, 0], 'teacher');
    expect(first.stopped).not.toBeNull();
    expect(second.stopped).not.toBeNull();
  });

  it('"all sound off" silences what the pedal holds too', () => {
    const p = new Piano();
    p.setSound('teacher', 'strings');
    p.midi([0xb0, 64, 127], 'teacher');
    p.midi([0x90, 60, 100], 'teacher');
    p.midi([0x80, 60, 0], 'teacher');
    p.midi([0xb0, 120, 0], 'teacher');
    expect(sources[0].stopped).not.toBeNull();
  });

  it('far more notes than there are voices, all at once: the oldest give way', () => {
    const p = new Piano();
    p.midi([0xb0, 64, 127], 'teacher');
    for (let i = 0; i < 200; i++) p.midi([0x90, 21 + ((i * 7) % 88), 100], 'teacher');
    // (its simpler tone here: a source ends by itself after some seconds, one that gives way at once)
    expect(sources.filter((s) => s.stopped! > 0.05).length).toBeLessThanOrEqual(96);
    expect(sources.at(-1)!.stopped).toBeGreaterThan(0.05);
  });
});

describe('while the sound stands still (the phone rings, or nobody has tapped the page yet)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    sources.length = 0;
    ctx.currentTime = 12;
    ctx.state = 'interrupted';
  });
  afterEach(() => {
    ctx.state = 'running';
    vi.useRealTimers();
  });
  /** what is heard, all at once, when it goes on */
  const waiting = () => sources.filter((s) => s.stopped === null || s.stopped > s.started);

  it('what the teacher plays meanwhile is not heard all at once afterwards', () => {
    const p = new Piano();
    for (let i = 0; i < 60; i++) {
      p.midi([0x90, 48 + (i % 24), 80], 'teacher');
      vi.advanceTimersByTime(200);
      p.midi([0x80, 48 + (i % 24), 0], 'teacher');
    }
    expect(waiting()).toHaveLength(0);
    ctx.state = 'running';
    p.midi([0x90, 60, 80], 'teacher');
    expect(waiting()).toHaveLength(1);
  });

  it('of what is played here, the last chord: the first key pressed is what starts the sound', () => {
    const p = new Piano();
    for (const chord of [
      [48, 52, 55],
      [53, 57, 60],
      [55, 59, 62],
    ]) {
      for (const n of chord) p.midi([0x90, n, 80], 'local');
      vi.advanceTimersByTime(600);
    }
    expect(waiting()).toHaveLength(3);
  });
});

describe('the samples on mobile data', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('are not loaded on entering, but once someone plays, also on the keys of their screen', () => {
    vi.stubGlobal('navigator', { userAgent: 'Android', connection: { type: 'cellular', effectiveType: '4g' } });
    const asked: string[] = [];
    vi.stubGlobal('fetch', (url: string) => {
      asked.push(url);
      return new Promise(() => {});
    });
    const p = new Piano();
    p.preload();
    expect(asked).toEqual([]);
    p.setSound('Ben', 'organ');
    p.midi([0x90, 60, 80], 'Ben');
    expect(asked).toEqual([]);
    p.setSound('Ben', 'grand');
    p.midi([0x90, 60, 80], 'Ben');
    expect(asked).toHaveLength(1);
  });
});
