// How large the page of a score is on the screen (src/ui/score-size-core.ts).
import { describe, expect, it } from 'vitest';
import { isWhole, larger, pageWidth, smaller, type PageSize, type Space } from '../../src/ui/score-size-core.ts';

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
