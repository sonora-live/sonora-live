import { describe, expect, it } from 'vitest';
import { Taps } from '../../src/ui/taps.ts';

/** taps at one place: when the finger comes down (ms) and what is there then; which of them count */
function tap(...all: [at: number, on: string, x?: number][]): string[] {
  const taps = new Taps();
  return all
    .filter(([at, on, x = 100]) => {
      taps.touched({ at, x, y: 100, on });
      return !taps.clicked({ at: at + 60, x, y: 100, on });
    })
    .map(([, on]) => on);
}

describe('taps one after the other at one place', () => {
  it('the second of two falls on what the first has brought there: it does nothing', () => {
    expect(tap([0, 'Sound: speakers'], [250, 'Headphones'])).toEqual(['Sound: speakers']);
  });

  it('on the same button each of them counts', () => {
    expect(tap([0, 'faster'], [150, 'faster'], [300, 'faster'])).toHaveLength(3);
  });

  it('someone who taps on and on presses nothing else, until they pause', () => {
    const on = 'Headphones';
    expect(tap([0, 'Sound'], [200, on], [400, on], [600, on], [1400, on])).toEqual(['Sound', on]);
  });

  it('a menu closed with Escape, and another button pressed where the mouse is: it is meant', () => {
    const taps = new Taps();
    taps.touched({ at: 0, x: 100, y: 100, on: 'Leave' });
    taps.clicked({ at: 60, x: 100, y: 100, on: 'Leave' });
    taps.key();
    taps.touched({ at: 300, x: 100, y: 100, on: 'More' });
    expect(taps.clicked({ at: 360, x: 100, y: 100, on: 'More' })).toBe(false);
  });

  it('two buttons side by side, quickly; the menu, and what one was looking for in it', () => {
    expect(tap([0, 'slower', 100], [200, 'faster', 140])).toHaveLength(2);
    expect(tap([0, 'More'], [700, 'Record'])).toHaveLength(2);
  });

  it('a key pressed, or the field a label belongs to, is never the second tap', () => {
    const taps = new Taps();
    taps.touched({ at: 0, x: 100, y: 100, on: 'label' });
    expect(taps.clicked({ at: 60, x: 100, y: 100, on: 'label' })).toBe(false);
    expect(taps.clicked({ at: 61, x: 100, y: 100, on: 'its field' })).toBe(false);
  });

  it('the second falls beside the menu that has just opened: it does not close it', () => {
    const taps = new Taps();
    expect(taps.touched({ at: 0, x: 100, y: 100, on: 'Sound' })).toBe(false);
    taps.clicked({ at: 60, x: 100, y: 100, on: 'Sound' });
    expect(taps.touched({ at: 250, x: 100, y: 100, on: null })).toBe(true);
    // (a press beside it a moment later does)
    expect(taps.touched({ at: 900, x: 100, y: 100, on: null })).toBe(false);
  });
});
