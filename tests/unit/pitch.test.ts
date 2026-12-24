import { describe, expect, it } from 'vitest';
import { detectPitch, nearestNote, SaidNote, samplesAt, Steady } from '../../src/media/pitch.ts';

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

  it.each([44_100, 48_000, 88_200, 96_000])('a bass through an interface at %i Hz: from its low E up', (at) => {
    for (const hz of [41.2, 43.65, 46.25, 55, 440, 1760]) {
      const p = detectPitch(tone(hz, samplesAt(at), [1, 0.6, 0.4, 0.25], at), at, 40, 2100);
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
