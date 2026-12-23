// How wide a page of the score is on the screen (no browser API here).
//
//   auto     as it comes: the whole page, or, where that would be too small to read (most laptops, every phone), as wide
//            as is good to read, and scrolled. Which of the two does not change because a tool opens below the score.
//   whole    the whole page, however small: asked for by hand
//   (px)     made larger or smaller by hand: it stays, whatever opens beside or below
//
//   auto ──+, −──► px ──−, down to the whole page──► whole ──+──► px        “The whole page”: whole, from anywhere
//                                (auto, where that is the whole page)

export type PageSize = 'auto' | 'whole' | number;

/** the space there is, and the most there was in this window (a tool open below takes from it) */
export interface Space {
  w: number;
  h: number;
  tallest: number;
}

/** a page less wide than this cannot be read from the piano stool, px; and how wide it is made then, where there is room */
const READABLE = 360;
const GOOD = 640;
const MARGINS = 24;
const STEP = 1.25;
const MOST = 4;

const across = (s: Space) => Math.max(100, s.w - MARGINS);
const whole = (s: Space, h: number, aspect: number) => Math.max(100, Math.min(across(s), (h - MARGINS) / aspect));
const comesWhole = (s: Space, aspect: number) => whole(s, s.tallest, aspect) >= READABLE;

/** `aspect`: height of the page by its width */
export function pageWidth(size: PageSize, s: Space, aspect: number): number {
  const all = whole(s, s.h, aspect);
  if (typeof size === 'number') return Math.round(Math.max(all, size));
  return Math.round(size === 'whole' || comesWhole(s, aspect) ? all : Math.min(across(s), GOOD));
}

export const isWhole = (size: PageSize, s: Space, aspect: number): boolean =>
  pageWidth(size, s, aspect) === pageWidth('whole', s, aspect);

export function larger(size: PageSize, s: Space, aspect: number): PageSize {
  const now = pageWidth(size, s, aspect);
  return Math.max(now, Math.min(now * STEP, MOST * pageWidth('auto', s, aspect)));
}

export function smaller(size: PageSize, s: Space, aspect: number): PageSize {
  const next = pageWidth(size, s, aspect) / STEP;
  if (next > whole(s, s.h, aspect)) return next;
  return comesWhole(s, aspect) ? 'auto' : 'whole';
}
