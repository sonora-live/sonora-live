// How large the page of a score is on the screen (src/ui/score-size-core.ts).
import { describe, expect, it } from 'vitest';
import {
  inWindow,
  isWhole,
  isLargest,
  larger,
  pageWidth,
  smaller,
  type PageSize,
  type Space,
  type Typing,
  type WindowSeen,
} from '../../src/ui/score-size-core.ts';

const A4 = Math.SQRT2;
const space = (w: number, h: number, tallest = h): Space => ({ w, h, tallest });
/** a laptop of 1366 × 768, a larger one, a phone upright: what the page has there */
const small = space(1054, 424);
const large = space(1248, 724);
const phone = space(374, 374);

describe('a score as it comes', () => {
  it('is the whole page where that can be read', () => {
    expect(pageWidth('auto', large, A4)).toBe(495);
    expect(isWhole('auto', large, A4)).toBe(true);
  });

  it('is as wide as is good to read elsewhere, and scrolled', () => {
    expect(pageWidth('auto', small, A4)).toBe(640);
    expect(pageWidth('auto', phone, A4)).toBe(350);
    // (a picture wider than high is whole and wide at once)
    expect(pageWidth('auto', small, 0.5)).toBe(800);
  });

  it('does not change from one to the other because a tool opens below it', () => {
    expect(pageWidth('auto', space(1054, 220, 424), A4)).toBe(640);
    // (whole before, whole now)
    const tool = space(1248, 450, 724);
    expect(pageWidth('auto', tool, A4)).toBe(301);
    expect(isWhole('auto', tool, A4)).toBe(true);
  });
});

describe('a score made larger or smaller by hand', () => {
  const press = (n: number, by: typeof larger, from: PageSize, s: Space) => {
    let size = from;
    for (let i = 0; i < n; i++) size = by(size, s, A4);
    return size;
  };

  it('keeps its size when a tool opens below it, and when it is closed again', () => {
    const size = press(4, larger, 'auto', small);
    const width = pageWidth(size, small, A4);
    expect(width).toBe(1563);
    for (const h of [313, 220, 424]) expect(pageWidth(size, space(1054, h, 424), A4)).toBe(width);
  });

  it('grows to four times what it was, and shrinks to the whole page', () => {
    expect(pageWidth(press(20, larger, 'auto', small), small, A4)).toBe(2560);
    // (the button says when that is)
    expect([6, 7].map((n) => isLargest(press(n, larger, 'auto', small), small, A4))).toEqual([false, true]);
    expect(isLargest('auto', small, A4)).toBe(false);
    expect(press(1, smaller, 'auto', small)).toBe(512);
    const least = press(20, smaller, 'auto', small);
    expect([least, pageWidth(least, small, A4), isWhole(least, small, A4)]).toEqual(['whole', 283, true]);
    // from the whole page on, larger again
    expect(pageWidth(larger('whole', small, A4), small, A4)).toBe(354);
  });

  it('back at the whole page where it came so, it goes on by itself', () => {
    expect(press(3, smaller, press(2, larger, 'auto', large), large)).toBe('auto');
  });
});

describe('the most room a score has had, which decides how it comes', () => {
  /** sizes one after the other: [across, down, the score's own height, what one is typing] */
  type Size = [number, number, number, Typing?];
  const field: Typing = { keyboard: true };
  const note: Typing = { keyboard: true, note: true };
  const last = (...sizes: Size[]) => {
    let seen: WindowSeen | null = null;
    for (const [across, down, h, typing = {}] of sizes) seen = inWindow(seen, across, down, h, typing);
    return seen!;
  };
  const after = (...sizes: Size[]) => last(...sizes).tallest;

  it('stays when a tool opens below it, and is another one in a window made lower or turned', () => {
    expect(after([1366, 650, 424], [1366, 650, 220])).toBe(424);
    // the full screen, and back, with the metronome open
    expect(after([1366, 650, 424], [1366, 768, 542], [1366, 650, 313])).toBe(313);
    expect(after([1280, 800, 574], [800, 1280, 1000], [1280, 800, 484])).toBe(484);
  });

  it('stays when a tablet’s keyboard comes out, and when it goes after the field has lost the focus', () => {
    // the metronome is open below the score; a tempo is typed, and Enter pressed
    const out: Size[] = [
      [1280, 800, 574],
      [1280, 800, 484, field],
      [1280, 440, 124, field],
    ];
    expect(after(...out)).toBe(574);
    expect(after(...out, [1280, 440, 124], [1280, 800, 484])).toBe(574);
    // (it goes in steps, or another one comes out that is higher)
    expect(after(...out, [1280, 600, 284], [1280, 800, 484])).toBe(574);
    expect(after(...out, [1280, 400, 84, field], [1280, 800, 484, field])).toBe(574);
    // and the full screen after that is another window
    expect(after(...out, [1280, 800, 484], [1280, 740, 424])).toBe(424);
  });

  it('the page is as large while the keyboard is out as before, and follows again when it is gone', () => {
    const out: Size[] = [
      [1280, 800, 574],
      [1280, 440, 214, field],
    ];
    expect(last(...out).h).toBe(574);
    // the field has lost the focus, and the keyboard is on its way
    expect(last(...out, [1280, 440, 214]).h).toBe(574);
    // gone; the browser shows its bar again, which was hidden before: the keyboard is not taken to be out for ever
    const gone = last(...out, [1280, 440, 214], [1280, 744, 518]);
    expect([gone.h, gone.tallest]).toEqual([518, 574]);
    expect(last(...out, [1280, 744, 518], [1280, 744, 428]).h).toBe(428);
  });

  it('a word is written on it, for which the bars around it make room: it stays as it was, before and after', () => {
    // a phone held sideways, with a photo of a page
    const written: Size[] = [
      [740, 360, 210],
      [740, 360, 298, note],
      [740, 170, 108, note],
      [740, 170, 20],
      [740, 360, 210],
    ];
    for (let n = 1; n <= written.length; n++) {
      const { h, tallest } = last(...written.slice(0, n));
      expect([h, tallest], `step ${n}`).toEqual([210, 210]);
      expect(pageWidth('auto', space(533, h, tallest), 0.75)).toBe(509);
    }
    // turned meanwhile: another window, and how much room it has there is known when the bars are back
    const turned: Size[] = [
      [360, 740, 480],
      [360, 740, 560, note],
      [740, 360, 298, note],
    ];
    expect(last(...turned).h).toBe(298);
    expect(last(...turned, [740, 360, 210])).toMatchObject({ h: 210, tallest: 210 });
  });

  it('a computer’s window made lower while one writes: no keyboard takes that room, and the page follows', () => {
    const lower: Size[] = [
      [1366, 768, 542],
      [1366, 768, 542, { note: true }],
      [1366, 500, 274, { note: true }],
    ];
    expect(last(...lower, [1366, 500, 274]).h).toBe(274);
  });
});
