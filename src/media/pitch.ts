// The tuner's pitch detection: YIN (de Cheveigné and Kawahara, 2002), the classic for monophonic instruments and
// voices. It finds the period where the signal best matches itself, with the "cumulative mean normalised
// difference" that keeps it from jumping an octave down, then refines the period between samples.

export interface Pitch {
  /** fundamental frequency (Hz) */
  hz: number;
  /** how clear the pitch is, 0..1 (1: a pure periodic sound) */
  clarity: number;
}

/** a studio interface at 88.2 or 96 kHz: half of its samples say as much of a pitch, for a quarter of the work */
const FINE = 64_000;

/** How many samples to listen to at a time: 85 ms, two periods and a little more of a bass's low E. */
export const samplesAt = (rate: number): number => (rate > FINE ? 8192 : 4096);

/** The pitch of `buf` (one channel at `rate` Hz), between `minHz` and `maxHz`, or null when there is none. */
export function detectPitch(buf: Float32Array, rate: number, minHz = 50, maxHz = 2000, threshold = 0.12): Pitch | null {
  if (rate > FINE) {
    const half = Float32Array.from({ length: buf.length >> 1 }, (_, i) => (buf[2 * i] + buf[2 * i + 1]) / 2);
    return detectPitch(half, rate / 2, minHz, maxHz, threshold);
  }
  const maxLag = Math.min(Math.floor(rate / minHz), Math.floor(buf.length / 2));
  const minLag = Math.max(2, Math.floor(rate / maxHz));
  if (maxLag <= minLag + 2) return null;
  // too quiet: nothing to tune
  let energy = 0;
  for (let i = 0; i < buf.length; i++) energy += buf[i] * buf[i];
  if (Math.sqrt(energy / buf.length) < 0.004) return null;

  const w = buf.length - maxLag;
  const d = new Float32Array(maxLag + 1);
  for (let lag = 1; lag <= maxLag; lag++) {
    let sum = 0;
    for (let i = 0; i < w; i++) {
      const x = buf[i] - buf[i + lag];
      sum += x * x;
    }
    d[lag] = sum;
  }
  // cumulative mean normalised difference
  const cmnd = new Float32Array(maxLag + 1);
  cmnd[0] = 1;
  let running = 0;
  for (let lag = 1; lag <= maxLag; lag++) {
    running += d[lag];
    cmnd[lag] = running > 0 ? (d[lag] * lag) / running : 1;
  }
  // the first dip under the threshold, followed to its bottom
  let lag = -1;
  for (let t = minLag; t <= maxLag; t++) {
    if (cmnd[t] < threshold) {
      while (t + 1 <= maxLag && cmnd[t + 1] < cmnd[t]) t++;
      lag = t;
      break;
    }
  }
  if (lag < 0) return null;
  // parabolic interpolation around the dip
  let period = lag;
  if (lag > 1 && lag < maxLag) {
    const a = cmnd[lag - 1];
    const b = cmnd[lag];
    const c = cmnd[lag + 1];
    const den = a - 2 * b + c;
    if (den !== 0) period = lag + (a - c) / (2 * den);
  }
  return { hz: rate / period, clarity: Math.max(0, Math.min(1, 1 - cmnd[lag])) };
}

/** The nearest note to `hz` for the reference `a4` (MIDI number), and how far off it is (cents, −50..50). */
export function nearestNote(hz: number, a4 = 440): { midi: number; cents: number } {
  const exact = 69 + 12 * Math.log2(hz / a4);
  const midi = Math.round(exact);
  return { midi, cents: Math.round((exact - midi) * 1000) / 10 };
}

export type Reading = ReturnType<typeof nearestNote>;

/** as good as in tune (cents) */
const IN_TUNE = 5;
export const inTune = (r: Reading): boolean => Math.abs(r.cents) <= IN_TUNE;

/** a note is said once it has been held this long (ms), */
const HELD_MS = 500;
/** and again no sooner than this, */
const SAY_EVERY_MS = 2500;
/** when it has moved by so much (cents) */
const MOVED = 4;

/** The tuner for whoever does not see its needle: which readings are worth saying aloud. */
export class SaidNote {
  private midi: number | null = null;
  private since = 0;
  private last: { r: Reading; at: number } | null = null;

  /** What is shown at `now` (ms); the same if it is to be said now, or null. */
  hear(r: Reading | null, now: number): Reading | null {
    if (r?.midi !== this.midi) {
      this.midi = r?.midi ?? null;
      this.since = now;
    }
    if (!r || now - this.since < HELD_MS) return null;
    const was = this.last;
    if (was && now - was.at < SAY_EVERY_MS) return null;
    // (played again after a silence: that is a question again)
    const same = was && was.at > this.since && was.r.midi === r.midi && inTune(was.r) === inTune(r);
    if (same && Math.abs(was.r.cents - r.cents) < MOVED) return null;
    this.last = { r, at: now };
    return r;
  }
}

/** The tuner listens again this often (ms). It listens to 85 ms at a time: more often would hear the same sound again,
 * and each time is millions of multiplications, next to a lesson. */
export const LISTEN_EVERY_MS = 80;
/** a pitch less clear than this is a noise, or a note beginning */
const CLEAR = 0.8;
/** a gap this long clears the note shown; a shorter one keeps it (a new bow, a breath) */
const QUIET_MS = 350;

/** A steady needle from what is heard one moment after another. */
export class Steady {
  private recent: number[] = [];
  private heard = -Infinity;
  private shown: number | null = null;

  /** What was heard at time `now` (ms); returns the pitch to show (Hz), or null for none. */
  hear(p: Pitch | null, now: number): number | null {
    if (p && p.clarity >= CLEAR) {
      this.heard = now;
      this.recent = [...this.recent.slice(-2), p.hz];
      // the middle one: one wrong reading (an octave off, as a note begins) does not move it
      this.shown = [...this.recent].sort((a, b) => a - b)[this.recent.length >> 1];
    } else if (now - this.heard > QUIET_MS) {
      this.recent = [];
      this.shown = null;
    }
    return this.shown;
  }
}
