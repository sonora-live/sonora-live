import { describe, expect, it } from 'vitest';
import { detectPitch, HIGHEST, Hush, LOWEST, nearestNote, SaidNote, samplesAt, Steady } from '../../src/media/pitch.ts';

const rate = 48000;
/** A tone with harmonics (like an instrument), `n` samples. */
function tone(hz: number, n = 2048, harmonics = [1, 0.6, 0.4, 0.25], at = rate): Float32Array {
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let v = 0;
    harmonics.forEach((g, k) => (v += g * Math.sin((2 * Math.PI * hz * (k + 1) * i) / at)));
    out[i] = v * 0.3;
  }
  return out;
}

describe('pitch detection', () => {
  for (const hz of [82.41, 110, 196, 261.63, 440, 880, 1318.5]) {
    it(`finds ${hz} Hz within a cent, harmonics and all`, () => {
      const n = hz < 100 ? 4096 : 2048;
      const p = detectPitch(tone(hz, n), rate)!;
      expect(p).not.toBeNull();
      expect(Math.abs(1200 * Math.log2(p.hz / hz))).toBeLessThan(1);
      expect(p.clarity).toBeGreaterThan(0.85);
    });
  }

  const off = (hz: number, is: number) => 1200 * Math.log2(hz / is);
  let seed = 1;
  const hiss = (loud: number) => (((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1) * loud;

  it('low strings that die away in the noise of a room are not shown sharp', () => {
    for (const hz of [30.87, 41.2, 55, 73.42, 82.41, 98, 110]) {
      const read = Array.from({ length: 12 }, () => {
        // (a string's low note is soft in a small microphone, its harmonics are not)
        const x = tone(hz, 4096, [0.5, 1, 0.7, 0.5, 0.4, 0.3, 0.2]).map((v) => v * 0.05 + hiss(0.0035));
        return off(detectPitch(x, rate, LOWEST, HIGHEST)!.hz, hz);
      });
      expect(Math.max(...read.map(Math.abs)), `${hz} Hz: ${read.map(Math.round)}`).toBeLessThan(9);
      expect(Math.abs(read.reduce((a, b) => a + b) / read.length), `${hz} Hz, on average`).toBeLessThan(3);
    }
  });

  it('a piccolo, the top of a violin and of a piano: not an octave too low', () => {
    for (const hz of [2349.3, 2637, 3136, 3729.3, 4186])
      for (const sound of [[1], [1, 0.4, 0.2]])
        for (const at of [44_100, 48_000, 96_000]) {
          const p = detectPitch(tone(hz, samplesAt(at), sound, at), at, LOWEST, HIGHEST);
          expect(p, `${hz} Hz at ${at}`).not.toBeNull();
          expect(Math.abs(off(p!.hz, hz)), `${hz} Hz at ${at}`).toBeLessThan(4);
        }
  });

  it('a guitar far from a quiet microphone is heard; the hum of another one is no note', () => {
    const note = tone(196, 4096).map((v) => v * 0.005 + hiss(0.0003));
    const silence = tone(196, 4096).map(() => hiss(0.0003));
    const hum = (loud: number) => tone(50, 4096, [1, 0.5, 0.8]).map((v) => v * loud + hiss(0.0003));
    const quiet = new Hush();
    for (let i = 0; i < 10; i++) expect(detectPitch(silence, rate, LOWEST, HIGHEST, quiet.hear(silence))).toBeNull();
    expect(Math.abs(off(detectPitch(note, rate, LOWEST, HIGHEST, quiet.hear(note))!.hz, 196))).toBeLessThan(5);
    // (a note held for ten seconds stays)
    for (let i = 0; i < 120; i++) quiet.hear(note);
    expect(detectPitch(note, rate, LOWEST, HIGHEST, quiet.hear(note))).not.toBeNull();
    const humming = new Hush();
    for (let i = 0; i < 100; i++) {
      const x = hum(0.003 + 0.002 * (i % 2));
      // (the first moments of a microphone: nothing yet, then a part of what is listened to)
      if (i < 2) x.fill(0, 0, i ? 3500 : 4096);
      expect(detectPitch(x, rate, LOWEST, HIGHEST, humming.hear(x)), `after ${i}`).toBeNull();
    }
  });

  it.each([44_100, 48_000, 88_200, 96_000])('a bass of five strings through an interface at %i Hz', (at) => {
    for (const hz of [30.87, 32.7, 36.71, 41.2, 43.65, 46.25, 55, 440, 1760]) {
      const p = detectPitch(tone(hz, samplesAt(at), [1, 0.6, 0.4, 0.25], at), at, LOWEST, HIGHEST);
      expect(p, `${hz} Hz`).not.toBeNull();
      expect(Math.abs(1200 * Math.log2(p!.hz / hz)), `${hz} Hz`).toBeLessThan(3);
    }
  });

  it('does not jump an octave down on a strong second harmonic', () => {
    const p = detectPitch(tone(220, 2048, [0.5, 1, 0.3]), rate)!;
    expect(Math.abs(p.hz - 220)).toBeLessThan(1);
  });

  it('says nothing about silence or noise', () => {
    expect(detectPitch(new Float32Array(2048), rate)).toBeNull();
    let s = 1;
    const noise = Float32Array.from({ length: 2048 }, () => ((s = (s * 16807) % 2147483647) / 2147483647 - 0.5) * 0.5);
    expect(detectPitch(noise, rate)).toBeNull();
  });
});

describe('nearest note', () => {
  it('names the note and the cents', () => {
    expect(nearestNote(440)).toEqual({ midi: 69, cents: 0 });
    expect(nearestNote(445)).toEqual({ midi: 69, cents: 19.6 });
    expect(nearestNote(261.63).midi).toBe(60);
    expect(nearestNote(442, 442)).toEqual({ midi: 69, cents: 0 });
  });
});

describe('the tuner’s needle', () => {
  const a = { hz: 440, clarity: 0.95 };

  it('shows a note at once, and is not moved by one wrong reading', () => {
    const s = new Steady();
    expect(s.hear(a, 0)).toBe(440);
    s.hear({ ...a, hz: 441 }, 80);
    expect(s.hear({ ...a, hz: 220 }, 160)).toBe(440);
    expect(s.hear({ ...a, hz: 442 }, 240)).toBe(441);
  });

  it('keeps the note through a short gap, and lets it go after a longer one, on a fast screen or a slow one', () => {
    const s = new Steady();
    s.hear(a, 0);
    expect(s.hear(null, 300)).toBe(440);
    expect(s.hear({ hz: 100, clarity: 0.3 }, 340)).toBe(440);
    expect(s.hear(null, 400)).toBeNull();
    // the next note is not mixed with the one before
    expect(s.hear({ ...a, hz: 220 }, 480)).toBe(220);
  });
});

describe('the tuner for whoever does not see it', () => {
  /** what is said while these are shown, one every 80 ms: [ms, Hz (null: nothing)] */
  const said = (...played: [number, number | null][]) => {
    const s = new SaidNote();
    const out: string[] = [];
    let now = 0;
    for (const [ms, hz] of played)
      for (const end = now + ms; now < end; now += 80) {
        const r = s.hear(hz === null ? null : nearestNote(hz), now);
        if (r) out.push(`${r.midi} ${Math.round(r.cents)}`);
      }
    return out;
  };

  it('a string that is tuned: where it is, not at every move of the needle, and when it is right', () => {
    expect(said([4000, 445])).toEqual(['69 20']);
    expect(said([4000, 445], [3000, 443], [3000, 440])).toEqual(['69 20', '69 12', '69 0']);
    // (a hand that shakes)
    expect(
      said([1000, 445], ...Array.from({ length: 40 }, (_, i): [number, number] => [160, 445 + (i % 2) * 0.5])),
    ).toEqual(['69 20']);
  });

  it('a note passed over is not said; the same one played again is', () => {
    expect(said([300, 440], [300, 494], [300, 523])).toEqual([]);
    expect(said([1000, 440], [2000, null], [1000, 440])).toEqual(['69 0', '69 0']);
  });
});
