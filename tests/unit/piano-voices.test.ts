// How the built-in instrument's notes end (src/midi/piano.ts): dampers, pedals, and the sounds that are not a piano.

import { beforeEach, describe, expect, it, vi } from 'vitest';

/** A pretend audio context: remembers its sources, and what their level was told to do. */
const { ctx, sources } = vi.hoisted(() => {
  interface Source {
    stopped: number | null;
    level: Level | null;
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
      connect: (to: { gain?: Level }) => {
        // a source's level: the gain it goes into
        if ('stopped' in n && to.gain) (n as unknown as Source).level = to.gain;
        return to;
      },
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
        level: null,
        setPeriodicWave() {},
        start() {},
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
    const level = sources[0].level!;
    const falling = level.did.length;
    for (const v of [100, 110, 120, 127]) p.midi([0xb0, 64, v], 'teacher');
    expect(level.did.length).toBe(falling);
  });

  it('caught again from half pedal, it keeps what it has left and goes on falling by itself', () => {
    const p = new Piano();
    p.setSound('teacher', 'epiano');
    p.midi([0xb0, 64, 90], 'teacher');
    p.midi([0x90, 60, 100], 'teacher');
    p.midi([0x80, 60, 0], 'teacher');
    const level = sources[0].level!;
    p.midi([0xb0, 64, 40], 'teacher'); // half down: fading
    expect(level.did.at(-1)![1]).toBe(0);
    level.value = 0.1;
    p.midi([0xb0, 64, 100], 'teacher');
    expect(level.did.at(-2)).toEqual(['set', 0.1, 0]);
    const [what, to, , tau] = level.did.at(-1)!;
    expect(what).toBe('towards');
    expect(to).toBeGreaterThan(0);
    expect(to).toBeLessThanOrEqual(0.1);
    expect(tau).toBeGreaterThan(0.5);
    expect(sources[0].stopped).toBeNull();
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
