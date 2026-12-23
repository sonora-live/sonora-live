// What goes from a row that is too narrow for all of it (src/ui/gives-way.ts).

import { describe, expect, it } from 'vitest';
import { howMany } from '../../src/ui/gives-way.ts';

describe('what gives way in the top bar', () => {
  /** a bar `wide`, in which each thing takes so much, and the rest `rest` */
  const bar =
    (wide: number, things: number[], rest = 100) =>
    (n: number) =>
      wide - rest - things.slice(n).reduce((a, b) => a + b, 0);
  const things = [100, 50, 50, 80];

  it('as little as possible, the first first', () => {
    expect(howMany(0, 4, bar(400, things))).toBe(0);
    expect(howMany(0, 4, bar(370, things))).toBe(1);
    expect(howMany(0, 4, bar(240, things))).toBe(2);
    // (no room even for the rest: everything that can go is gone)
    expect(howMany(0, 4, bar(50, things))).toBe(4);
  });

  it('all of it is back where there is room again', () => {
    expect(howMany(4, 4, bar(900, things))).toBe(0);
    expect(howMany(3, 4, bar(300, things))).toBe(1);
  });

  it('no word comes and goes as the delay changes between two and three figures', () => {
    let gone = 0;
    const seen = new Set<number>();
    for (let i = 0; i < 20; i++) seen.add((gone = howMany(gone, 4, bar(380, things, 97 + (i % 2) * 8))));
    // (it fits with 97, not with 105: it goes once, and stays away)
    expect([...seen]).toEqual([0, 1]);
  });
});
