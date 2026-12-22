// Where the piano's keys are drawn. All 88 on a computer or a large tablet; on a phone 52 white keys would be 7
// pixels wide each, so only as many as a finger can hit are shown, and one moves along the piano an octave at a
// time. White keys are counted from the lowest A (0) to the highest C (51).

export const LOW = 21;
export const HIGH = 108;
const BLACK = new Set([1, 3, 6, 8, 10]);

export interface KeyGeom {
  note: number;
  black: boolean;
  /** percent of the width of the keys shown */
  left: number;
  width: number;
}

/** the notes of the white keys, from the lowest */
const WHITES: number[] = [];
for (let n = LOW; n <= HIGH; n++) if (!BLACK.has(n % 12)) WHITES.push(n);
export const ALL = WHITES.length;

/** The keys of `count` white ones from the white key `from`, with the black ones between them. */
export function layout(from = 0, count = ALL): KeyGeom[] {
  const w = 100 / count;
  const last = WHITES[from + count - 1];
  const out: KeyGeom[] = [];
  let wi = 0;
  for (let n = WHITES[from]; n <= last; n++) {
    if (BLACK.has(n % 12)) {
      // black keys sit a little off-centre, as on a real keyboard
      const pc = n % 12;
      const shift = pc === 1 || pc === 6 ? -0.12 : pc === 3 || pc === 10 ? 0.12 : 0;
      out.push({ note: n, black: true, left: (wi + shift) * w - w * 0.31, width: w * 0.62 });
    } else {
      out.push({ note: n, black: false, left: wi * w, width: w });
      wi++;
    }
  }
  return out;
}

/** the narrowest white key a finger still hits, in pixels; and what all 88 must have to be shown at once */
const FINGER = 28;
const ENOUGH = 18;

/** How many white keys to show a finger in `width` pixels: all of them, or as many as it can hit, never less than
 *  an octave. */
export function whitesFor(width: number): number {
  if (width >= ALL * ENOUGH) return ALL;
  return Math.max(8, Math.floor(width / FINGER));
}

/** the white keys that are a C */
const isC = (i: number) => WHITES[i] % 12 === 0;
const MIDDLE_C = WHITES.indexOf(60);
const within = (from: number, count: number) => Math.max(0, Math.min(ALL - count, from));

/** Start from the C that brings the place `at` (0..1 of the whole piano) closest to the middle of the keys shown. */
export function around(at: number, count: number): number {
  const want = at * ALL - count / 2;
  let best = 0;
  for (let i = 0; i < ALL; i++) if (isC(i) && Math.abs(i - want) < Math.abs(best - want)) best = i;
  return within(best, count);
}

/** Where to start: from `from`, or (null: not chosen) with middle C at hand and the melody above it. */
export function start(from: number | null, count: number): number {
  return from === null ? around((MIDDLE_C + 5.5) / ALL, count) : within(from, count);
}

/** The next C to start from, up or down the piano (at its ends: its last keys). */
export function shift(from: number, count: number, up: boolean): number {
  let i = from + (up ? 1 : -1);
  while (i > 0 && i < ALL && !isC(i)) i += up ? 1 : -1;
  return within(i, count);
}
