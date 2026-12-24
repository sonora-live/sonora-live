// The metronome, without the browser: which clicks fall in a window of time, and how they sound. The shared
// timeline is the backing track's (src/media/backing-core.ts), counted in beats instead of seconds: `pos` is the
// beat at `anchor`, `rate` is beats per second. So the metronome is in time with whoever started it, exactly as the
// track is, and the others hear it later, in time with that person.

import { localTarget, type Timeline } from './backing-core.ts';

/** slowest and fastest tempo offered (beats per minute) */
export const MIN_BPM = 20;
export const MAX_BPM = 300;

/** Years of clicking: a beat beyond this is not one (and past what a number counts exactly, a loop over the beats would
 * never move on). */
export const MAX_BEAT = 1e9;

export interface MetronomeSetup {
  bpm: number;
  /** beats in a bar (1: no bar, every beat the same) */
  beats: number;
  /** clicks per beat: 1 (quarter notes), 2 (eighths), 3 (triplets), 4 (sixteenths) */
  sub: 1 | 2 | 3 | 4;
  /** the first beat of the bar sounds different */
  accent: boolean;
}

export type ClickKind = 'bar' | 'beat' | 'sub';

export interface Click {
  /** when it is heard here (the clock of `now`, ms) */
  at: number;
  kind: ClickKind;
  /** which beat of the bar (0-based) */
  beat: number;
  /** which click since beat 0 (counted in subdivisions): the same click keeps its number when the timeline moves */
  index: number;
}

export const clampBpm = (bpm: number): number =>
  Math.max(MIN_BPM, Math.min(MAX_BPM, Math.round(Number.isFinite(bpm) ? bpm : 100)));

/** The timeline of a metronome counted in beats. */
export function beatTimeline(playing: boolean, beat: number, anchor: number, bpm: number): Timeline {
  return { playing, pos: beat, anchor, rate: clampBpm(bpm) / 60, loop: null, duration: 0 };
}

/**
 * The clicks heard here between `from` and `to` (ms, this side's clock), `delayMs` behind the timeline. Clicks are
 * on every subdivision of the timeline's beats from beat 0; a timeline that starts later (a lead-in) has none
 * before its start.
 */
export function clicksBetween(tl: Timeline, setup: MetronomeSetup, from: number, to: number, delayMs: number): Click[] {
  if (!tl.playing || to <= from || !(Math.abs(tl.pos) < MAX_BEAT)) return [];
  const sub = setup.sub;
  const step = 1 / sub;
  const msPerBeat = 1000 / tl.rate;
  // the timeline's beat heard at `from`: before its start, nothing sounds until the start
  const start = localTarget(tl, from, delayMs);
  let t0 = from;
  let b0 = start.pos;
  if (start.wait > 0) {
    t0 = from + start.wait;
    b0 = tl.pos;
  }
  // the first subdivision at or after b0 (with a little tolerance so one exactly on time is kept)
  let k = Math.ceil(b0 / step - 1e-6) || 0;
  const out: Click[] = [];
  for (;;) {
    const b = k * step;
    const at = t0 + (b - b0) * msPerBeat;
    if (at >= to) break;
    if (at >= from) {
      const whole = Math.abs(b - Math.round(b)) < 1e-6;
      const beatIndex = Math.floor(b + 1e-6);
      const inBar = setup.beats > 0 ? ((beatIndex % setup.beats) + setup.beats) % setup.beats : 0;
      const kind: ClickKind = !whole ? 'sub' : inBar === 0 && setup.accent && setup.beats > 1 ? 'bar' : 'beat';
      out.push({ at, kind, beat: inBar, index: k });
    }
    k++;
    if (out.length > 512) break;
  }
  return out;
}

/** the slowest beat, as a hand taps it */
const MAX_TAP_MS = (60_000 / MIN_BPM) * 1.1;
/** a gap this long may as well be a pause */
const PAUSE_MS = 2000;

/** Tap tempo: the tempo from the last taps (ms), or null with too few ones. A pause starts over; a gap that may be one
 * is a (slow) beat when another as long goes with it. */
export function tapTempo(taps: number[]): number | null {
  const recent = taps.slice(-6);
  let sum = 0;
  let n = 0;
  for (let i = recent.length - 1; i > 0; i--) {
    const gap = recent[i] - recent[i - 1];
    if (gap >= MAX_TAP_MS) break;
    const mean = n ? sum / n : gap;
    if (Math.max(gap, mean) >= PAUSE_MS && (gap > 1.5 * mean || mean > 1.5 * gap)) break;
    sum += gap;
    n++;
  }
  if (!n || (n === 1 && sum >= PAUSE_MS)) return null;
  return clampBpm((60_000 * n) / sum);
}

/** a report this close to where this side already is: in time (ms) */
export const FOLLOW_MS = 8;
