// The backing track's shared timeline, without the browser: where the track should be at a given moment on each
// side, and how a side that drifted gets back in time. Used by src/app/backing.ts; tested in
// tests/unit/backing.test.ts.
//
// One timeline for everyone: the one heard by the person who plays or sings along (the "reference"). Everyone else
// plays the same timeline later, by how long the reference's sound takes to reach them: so what reaches their ears
// from the reference (voice, instrument) is in time with the track they hear. The reference hears the others late,
// as in any call; the one who plays along is the one who must be in time.

export interface Loop {
  /** start and end, seconds of the track */
  a: number;
  b: number;
}

export interface Timeline {
  playing: boolean;
  /** position (seconds of the track) at `anchor` */
  pos: number;
  /** when (this side's performance.now(), ms) the timeline is at `pos`; may be in the future (a lead-in) */
  anchor: number;
  /** playback speed (1 = as recorded); the pitch is kept */
  rate: number;
  loop: Loop | null;
  /** the track's length, seconds (0: not known yet) */
  duration: number;
}

/** the shortest loop that can be set (seconds) */
export const MIN_LOOP_S = 0.5;
/** further than this from where it should be: jump there; closer: catch up by changing speed slightly */
export const SEEK_ABOVE_S = 0.25;
/** closer than this: in time */
export const IN_TIME_S = 0.012;
/** the largest speed change used to catch up (inaudible with the pitch kept) */
export const MAX_NUDGE = 0.04;

/** A loop that makes sense for a track of `duration` seconds, or null. */
export function cleanLoop(loop: Loop | null | undefined, duration: number): Loop | null {
  if (!loop || !Number.isFinite(loop.a) || !Number.isFinite(loop.b)) return null;
  let a = Math.max(0, Math.min(loop.a, loop.b));
  let b = Math.max(loop.a, loop.b);
  if (duration > 0) {
    a = Math.min(a, duration);
    b = Math.min(b, duration);
  }
  return b - a >= MIN_LOOP_S ? { a, b } : null;
}

/** A position folded into the loop once past its end (positions before the loop's end are left as they are). */
export function wrap(pos: number, loop: Loop | null): number {
  if (!loop || pos < loop.b) return pos;
  const len = loop.b - loop.a;
  return loop.a + ((pos - loop.a) % len);
}

/**
 * Where the track should be on this side at `now` (ms), `delayMs` behind the reference's timeline. `wait`: ms
 * until it starts (a lead-in, or the delay at the start); `ended`: past the end (no loop).
 */
export function localTarget(tl: Timeline, now: number, delayMs: number): { pos: number; wait: number; ended: boolean } {
  if (!tl.playing) return { pos: tl.pos, wait: 0, ended: false };
  const at = now - delayMs;
  if (at < tl.anchor) return { pos: tl.pos, wait: tl.anchor - at, ended: false };
  const pos = wrap(tl.pos + ((at - tl.anchor) / 1000) * tl.rate, tl.loop);
  const ended = !tl.loop && tl.duration > 0 && pos >= tl.duration;
  return { pos: ended ? tl.duration : pos, wait: 0, ended };
}

/** The timeline's own position at `now` (the reference's: no delay). */
export function timelinePos(tl: Timeline, now: number): number {
  return localTarget(tl, now, 0).pos;
}

/** How far `pos` is past `other` (seconds; negative: before it): in a loop, the short way round. */
export function past(pos: number, other: number, loop: Loop | null): number {
  const by = pos - other;
  const len = loop ? loop.b - loop.a : Infinity;
  return by > len / 2 ? by - len : by < -len / 2 ? by + len : by;
}

/** reports that decide together (there is one every 2 s) */
const LAST = 8;
/** so many before this side is said to be too early, and so many in a row when it is by more than FAR_MS */
const SOME = 4;
const FEW = 3;
const FAR_MS = 50;

/**
 * The reports of the one a tool is in time with ("I am here", every 2 s): is the timeline here still right? Two
 * devices' clocks drift apart (tens of ms in an hour), and what was guessed of the network at the start may be off.
 *
 * A report is held up on its way by a few ms or by a hundred, but it never arrives early. So the least late of the last
 * ones is believed: one that shows this side to be late, at once; that it is early, when all of them say so. (With every
 * single one believed, the clicks went back and forth by up to 25 ms on an ordinary Wi-Fi.)
 *
 * On a slow computer the page itself comes late to most of them, by 50 to 200 ms, several in a row. Each says by how much
 * more than usual it was late (`later`), and that much of being early is not believed: the beat jumped to and fro.
 */
export class Reports {
  private about = '';
  private last: { ahead: number; way: number; later: number }[] = [];

  /**
   * A report about the state `about` (which change of it): when it arrived, the timeline here was `ahead` ms past what
   * it says; its way here takes `way` ms, as far as is known, and this one took `later` ms more than they usually do. How
   * much too early the timeline here is (ms; negative: too late), or 0 when that is `within` the wobble.
   */
  take(about: string, ahead: number, way: number, within: number, later = 0): number {
    if (about !== this.about) this.last = [];
    this.about = about;
    this.last.push({ ahead, way, later });
    if (this.last.length > LAST) this.last.shift();
    const wayOf = (r: typeof this.last) => Math.min(...r.map((x) => x.way));
    const early = (r: typeof this.last) => Math.min(...r.map((x) => x.ahead - x.later)) - wayOf(r);
    const few = this.last.slice(-FEW);
    let off = Math.min(...this.last.map((x) => x.ahead)) - wayOf(this.last);
    if (off > 0) off = Math.max(0, early(this.last));
    if (few.length === FEW && early(few) > FAR_MS) {
      off = early(few);
      this.last = few;
    } else if (Math.abs(off) <= within || (off > 0 && this.last.length < SOME)) return 0;
    for (const r of this.last) r.ahead -= off;
    return off;
  }
}

/** The timeline `off` ms later than it was; `pos`: where that is at `now`. */
export function putOff(tl: Timeline, off: number, pos: number, now: number): { pos: number; anchor: number } {
  const anchor = tl.anchor + off;
  // (never into the future: there it would wait for its start)
  return anchor <= now ? { pos: tl.pos, anchor } : { pos, anchor: now };
}

/**
 * How to get a playing track back in time: `ahead` is how far the wanted position is past the played one
 * (seconds; negative when the track is ahead). Jump when far, otherwise a slightly faster or slower speed for a
 * moment (seconds of difference caught up in about two seconds).
 */
export function correction(ahead: number, rate: number): { seek: boolean; rate: number } {
  if (Math.abs(ahead) > SEEK_ABOVE_S) return { seek: true, rate };
  if (Math.abs(ahead) <= IN_TIME_S) return { seek: false, rate };
  const nudge = Math.max(-MAX_NUDGE, Math.min(MAX_NUDGE, ahead / 2));
  return { seek: false, rate: rate * (1 + nudge) };
}

/** Speeds offered (the pitch is kept). */
export const RATES = [0.5, 0.6, 0.7, 0.75, 0.8, 0.85, 0.9, 0.95, 1, 1.05, 1.1, 1.2, 1.25, 1.5];
/** transposition range, semitones */
export const MAX_SEMITONES = 12;

/** The next speed up (+1) or down (−1) from `rate`. */
export function stepRate(rate: number, dir: 1 | -1): number {
  if (dir > 0) return RATES.find((r) => r > rate + 1e-6) ?? RATES[RATES.length - 1];
  return [...RATES].reverse().find((r) => r < rate - 1e-6) ?? RATES[0];
}

/** m:ss, or h:mm:ss */
export function clockOf(s: number): string {
  const v = Math.max(0, Math.floor(Number.isFinite(s) ? s : 0));
  const p = (n: number) => String(n).padStart(2, '0');
  const [h, m] = [Math.floor(v / 3600), Math.floor((v % 3600) / 60)];
  return h ? `${h}:${p(m)}:${p(v % 60)}` : `${m}:${p(v % 60)}`;
}
