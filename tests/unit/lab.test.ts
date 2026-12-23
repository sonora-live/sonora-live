// Sound lab analysis (src/lab/analyze.ts): echo removed, levels, near end kept while the speakers play.

import { describe, expect, it } from 'vitest';
import { analyzePass, wav, type Segments } from '../../src/lab/analyze.ts';

// what a sound output runs at: a laptop's, an iPad's, an audio interface's
describe.each([48_000, 44_100, 96_000])('sound lab analysis, at %i Hz', (sr) => {
  const sine = (f: number, a: number, s: number, from = 0, to = s) =>
    Float32Array.from({ length: s * sr }, (_, i) =>
      i >= from * sr && i < to * sr ? a * Math.sin((2 * Math.PI * f * i) / sr) : 0,
    );
  const add = (...xs: Float32Array[]) => xs[0].map((_, i) => xs.reduce((s, x) => s + x[i], 0));
  const scale = (x: Float32Array, g: number) => x.map((v) => v * g);

  // 0-2 s quiet, 2-4 s a piano from the speakers, 4-6 s a voice from them (quieter), 6-9 s the near end alone, 9-13 s
  // both; and what one processing makes of the last moments of a part does not count for the next
  const seg: Segments = { noise: [0, 2], echoPiano: [2, 4], echoVoice: [4, 6], near: [6, 9], both: [9, 13] };
  const [piano, voice] = [add(sine(440, 0.2, 13, 2, 4), sine(440, 0.2, 13, 9, 13)), sine(440, 0.05, 13, 4, 6)];
  const near = sine(220, 0.1, 13, 6, 13);
  const raw = analyzePass(add(piano, voice, near), seg, sr);

  it('reports the echo removed and the near end kept: a canceller that only removes echo', () => {
    // 20 dB of the piano's echo removed, 6 dB of the voice's, the near end untouched
    const r = analyzePass(add(scale(piano, 0.1), scale(voice, 0.5), near), seg, sr);
    expect(raw.echoPiano - r.echoPiano).toBeCloseTo(20, 0);
    expect(raw.echoVoice - r.echoVoice).toBeCloseTo(6, 0);
    expect(Math.abs(r.nearKept!)).toBeLessThan(0.5);
  });

  it('sees a canceller that ducks the near end while the others play', () => {
    // the near end pulled down by 10 dB while both play
    const ducked = add(sine(220, 0.1, 13, 6, 9), sine(220, 0.1 / 3.16, 13, 9, 13));
    expect(analyzePass(add(scale(piano, 0.1), ducked), seg, sr).nearKept).toBeLessThan(-8);
  });

  it('measures levels', () => {
    expect(raw.nearPeak).toBeCloseTo(-20, 0);
    expect(raw.noise).toBe(-120);
  });

  it('writes a WAV file that plays at the speed and the pitch it was recorded at', async () => {
    const b = wav([new Float32Array(sr), new Float32Array(sr)], sr);
    expect(b.size).toBe(44 + sr * 2 * 2);
    expect(new DataView(await b.arrayBuffer()).getUint32(24, true)).toBe(sr);
  });
});
