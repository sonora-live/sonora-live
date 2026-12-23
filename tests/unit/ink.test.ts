import { describe, expect, it } from 'vitest';
import {
  INK_COLORS,
  ownColor,
  type Ink,
  onText,
  placeText,
  quantize,
  simplify,
  touches,
  validInk,
  type Stroke,
  type TextNote,
} from '../../src/media/ink-core.ts';

const line = (n: number): number[] => {
  const pts: number[] = [];
  for (let i = 0; i < n; i++) pts.push(0.1 + (0.8 * i) / (n - 1), 0.5 + Math.sin(i / 3) * 0.00005);
  return pts;
};

describe('ink', () => {
  it('a straight stroke keeps its two ends; a curve keeps its shape', () => {
    expect(simplify(line(200))).toHaveLength(4);
    const arc: number[] = [];
    for (let i = 0; i <= 100; i++)
      arc.push(0.5 + 0.3 * Math.cos((i / 100) * Math.PI), 0.5 + 0.3 * Math.sin((i / 100) * Math.PI));
    const s = simplify(arc);
    expect(s.length).toBeLessThan(arc.length / 2);
    expect(s.length).toBeGreaterThan(10);
  });

  it('points are kept to a tenth of a per mille, inside the page', () => {
    expect(quantize([0.123456, 1.2, -0.1])).toEqual([0.1235, 1, 0]);
  });

  it('the eraser takes what it touches, not what is near', () => {
    const s: Stroke = {
      id: 'a',
      by: 'x',
      page: 0,
      tool: 'pen',
      color: '#000000',
      width: 0.003,
      pts: [0.1, 0.5, 0.9, 0.5],
    };
    expect(touches(s, 0.5, 0.505, 0.01)).toBe(true);
    expect(touches(s, 0.5, 0.56, 0.01)).toBe(false);
    // on a tall page, a vertical distance counts for more (measured in page widths)
    expect(touches(s, 0.5, 0.51, 0.01, 1.414)).toBe(false);
  });

  it('only well-formed ink comes in', () => {
    expect(validInk({ id: 'a', by: 'b', page: 0, pts: [0.1, 0.2, 0.3], color: '#fff' })).toBeNull();
    expect(validInk({ id: 'a', by: 'b', page: -1, pts: [0.1, 0.2] })).toBeNull();
    const k = validInk({
      id: 'a',
      by: 'b',
      page: 2,
      pts: [0.1, 0.2],
      color: 'red',
      tool: 'marker',
      width: 9,
    }) as Stroke;
    expect(k).toMatchObject({ tool: 'marker', width: 0.05, color: '#e5484d' });
    expect(
      validInk({ kind: 'text', id: 't', by: 'b', page: 0, x: 0.2, y: 0.3, text: 'rit.', color: '#2f6fed' }),
    ).toMatchObject({
      kind: 'text',
      text: 'rit.',
    });
  });
});

describe('a note on the page', () => {
  /** letters half as wide as they are high, on an upright page */
  const place = (text: string, x: number, y = 0.1, w = 1000, size = w * 0.022) => {
    const at = placeText({ x, y, text }, w, w * 1.4, size, (s) => (s.length * size) / 2);
    // nothing of it is beyond an edge
    expect(at.left).toBeGreaterThanOrEqual(0);
    expect(at.left + at.across).toBeLessThanOrEqual(w);
    expect(at.top).toBeGreaterThanOrEqual(0);
    expect(at.top + at.down).toBeLessThanOrEqual(w * 1.4 + 0.001);
    return at;
  };

  it('stands where it was put, in the lines it was written in', () => {
    expect(place('poco rit.\n(non troppo)', 0.2)).toMatchObject({
      lines: ['poco rit.', '(non troppo)'],
      left: 200,
      top: 140,
    });
  });

  it('goes on in the next line at the edge of the page', () => {
    const { lines, left } = place('Pedal erst auf der Drei wechseln, nicht vorher!', 0.62);
    expect(lines).toEqual(['Pedal erst auf der Drei wechseln,', 'nicht vorher!']);
    expect(left).toBe(620);
  });

  it('a word at the edge begins further left: it is whole', () => {
    const at = place('ritardando', 0.95);
    expect(at.lines).toEqual(['ritardando']);
    expect(at.left).toBeLessThan(900);
  });

  it('is no column of single words down the margin', () => {
    expect(place('Daumen nicht so fest drücken', 0.93).lines).toEqual(['Daumen nicht so', 'fest drücken']);
  });

  it('is whole on a phone too, where the letters are larger beside the page', () => {
    expect(place('Daumen nicht drücken', 0.74, 0.1, 1000).lines).toHaveLength(1);
    const phone = place('Daumen nicht drücken', 0.74, 0.1, 306, 10);
    expect(phone.lines.join(' ')).toBe('Daumen nicht drücken');
  });

  it('at the foot of the page, begins further up', () => {
    expect(place('one\ntwo\nthree', 0.1, 0.99).lines).toHaveLength(3);
  });

  it('a word longer than the page is broken, and nothing of it is lost', () => {
    const word = 'x'.repeat(500);
    const { lines } = place(`oh ${word} oh`, 0.5);
    expect(lines.length).toBeGreaterThan(5);
    expect(lines.join('').replaceAll(' ', '')).toBe(`oh${word}oh`);
  });

  it('is erased where it is seen: also in its second line, and where it was moved to', () => {
    const note = (text: string, x: number): TextNote => ({
      id: 't',
      by: 'a',
      page: 0,
      color: '#000000',
      x,
      y: 0.5,
      text,
    });
    const [ar, r] = [1.414, 0.012];
    const two = note('erste Zeile\nzweite Zeile', 0.2);
    expect(onText(two, 0.22, 0.51, r, ar, 1000)).toBe(true);
    expect(onText(two, 0.22, 0.53, r, ar, 1000)).toBe(true);
    expect(onText(two, 0.22, 0.58, r, ar, 1000)).toBe(false);
    const moved = note('ritardando', 0.98);
    expect(onText(moved, 0.9, 0.51, r, ar, 1000)).toBe(true);
    expect(onText(moved, 0.7, 0.51, r, ar, 1000)).toBe(false);
    // on a phone its letters are larger beside the page: its end is further to the right
    const word = note('left hand alone', 0.1);
    expect(onText(word, 0.33, 0.51, r, ar, 1000)).toBe(false);
    expect(onText(word, 0.33, 0.51, r, ar, 336)).toBe(true);
  });
});

describe('a colour of one’s own', () => {
  const ids = (n: number) =>
    Array.from({ length: n }, (_, i) => `${(i * 7919 + 13).toString(36)}-${(i * 104729).toString(36)}`);
  const by = (id: string, color: string): Ink => ({
    id: id + color,
    by: id,
    page: 0,
    tool: 'pen',
    color,
    width: 0.003,
    pts: [],
  });
  /** what each of them finds, by themselves (`here`: as they came) */
  const colours = (here: string[], ink: Ink[] = []) => here.map((id, i) => ownColor(id, here.slice(0, i), ink));

  it('nobody in a lesson writes in the colour of another', () => {
    const all = ids(200);
    for (const n of [2, 3, 5])
      for (let i = 0; i + n <= all.length; i++) expect(new Set(colours(all.slice(i, i + n))).size).toBe(n);
  });

  it('stays the same once something was written, whoever comes', () => {
    const all = ids(60);
    for (let i = 0; i + 2 < all.length; i++) {
      const [a, b, late] = all.slice(i, i + 3);
      const [ca, cb] = colours([a, b]);
      const ink = [by(a, ca), by(b, cb)];
      const now = colours([a, b, late], ink);
      expect(now.slice(0, 2)).toEqual([ca, cb]);
      expect(new Set(now).size).toBe(3);
      // someone who wrote has left: their words are still there
      expect(ownColor(late, [a], ink)).not.toBe(cb);
    }
  });

  it('stays the same on the next score, and for the teacher who was there first, whoever comes', () => {
    const all = ids(200);
    for (let i = 0; i + 2 < all.length; i++) {
      const [teacher, student, late] = all.slice(i, i + 3);
      const alone = ownColor(teacher, [], []);
      const first = colours([teacher, student], [by(teacher, alone)]);
      expect(colours([teacher, student])).toEqual(first);
      expect(colours([teacher, student, late]).slice(0, 2)).toEqual(first);
      expect(first[0]).toBe(alone);
    }
  });

  it('of six people, nobody has black', () => {
    expect(colours(ids(6))).not.toContain(INK_COLORS.at(-1));
  });
});
