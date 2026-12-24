// Writing on the score: what the hand does ends on the page where it began, whatever happens around it.

import { beforeEach, describe, expect, it } from 'vitest';
import { InkGesture, type Sheet } from '../../src/media/ink-gesture.ts';
import type { Ink, Stroke, TextNote } from '../../src/media/ink-core.ts';

let ink: Ink[];
let done: string[];
let sent: Stroke[];
let hand: InkGesture;
let n: number;
const page = (page: number, score = 'etude'): Sheet => ({ score, page, aspect: 1.4, width: 700 });
const at = (x: number, y: number) => ({ x, y });
const line = (id: string, page: number, y: number): Ink => ({
  id,
  by: 'leo',
  page,
  tool: 'pen',
  color: '#000000',
  width: 0.003,
  pts: [0.1, y, 0.9, y],
});

beforeEach(() => {
  ink = [line('a', 0, 0.2), line('b', 0, 0.5), line('c', 1, 0.2)];
  done = [];
  sent = [];
  n = 0;
  hand = new InkGesture({
    selfId: () => 'clara',
    color: () => '#2f6fed',
    newId: () => `new${++n}`,
    ink: () => ink,
    add: (k) => {
      ink.push(k);
      done.push(`add ${k.id} p${k.page}`);
    },
    erase: (ids) => {
      ink = ink.filter((k) => !ids.includes(k.id));
      done.push(`erase ${ids.join(' ')}`);
    },
    drawing: (s) => sent.push(s),
    drop: (s) => done.push(`drop ${s.id}`),
    paint: () => {},
  });
});

describe('two fingers on the page zoom, with any tool in the hand', () => {
  // (which the browser says a moment after the first came down: it takes both over)
  for (const tool of ['pen', 'marker', 'eraser', 'text'] as const)
    it(`${tool}: the first of them leaves nothing`, () => {
      hand.down({ pointer: 1, tool: 'pen', sheet: page(0), at: at(0.1, 0.1) });
      hand.up(1, page(0));
      done.length = 0;
      hand.down({ pointer: 2, tool, sheet: page(0), at: at(0.1, 0.1), time: 5000 });
      hand.move(2, [at(0.12, 0.1)], page(0));
      hand.cancel(2, page(0), 5140);
      expect(hand.now.value.at).toBe('idle');
      expect(done.filter((x) => !x.startsWith('drop'))).toEqual([]);
    });

  it('a line drawn for a while, or with a pen, is kept when the browser ends it', () => {
    hand.down({ pointer: 1, tool: 'pen', sheet: page(0), at: at(0.1, 0.1), time: 5000 });
    hand.move(1, [at(0.6, 0.1)], page(0));
    hand.cancel(1, page(0), 7000);
    hand.down({ pointer: 2, pen: true, tool: 'pen', sheet: page(0), at: at(0.1, 0.2), time: 8000 });
    hand.move(2, [at(0.2, 0.2)], page(0));
    hand.cancel(2, page(0), 8100);
    expect(done).toEqual(['add new1 p0', 'add new2 p0']);
  });
});

describe('the pen', () => {
  it('draws a stroke, seen by the others as it grows, kept when it is lifted', () => {
    expect(hand.down({ pointer: 1, tool: 'pen', sheet: page(0), at: at(0.1, 0.1) })).toBe(true);
    hand.move(1, [at(0.2, 0.3), at(0.3, 0.1)], page(0));
    expect(sent[0].pts).toEqual([0.1, 0.1, 0.2, 0.3, 0.3, 0.1]);
    hand.up(1, page(0));
    expect(hand.now.value.at).toBe('idle');
    expect(ink.at(-1)).toMatchObject({ id: 'new1', by: 'clara', page: 0, tool: 'pen', color: '#2f6fed' });
    expect((ink.at(-1) as Stroke).pts).toEqual([0.1, 0.1, 0.2, 0.3, 0.3, 0.1]);
  });

  it('is not pulled across the page by a second finger', () => {
    hand.down({ pointer: 1, tool: 'pen', sheet: page(0), at: at(0.1, 0.1) });
    expect(hand.down({ pointer: 2, tool: 'pen', sheet: page(0), at: at(0.9, 0.9) })).toBe(false);
    hand.move(2, [at(0.8, 0.8)], page(0));
    hand.up(2, page(0));
    expect(hand.now.value.at).toBe('drawing');
    hand.move(1, [at(0.2, 0.1)], page(0));
    hand.up(1, page(0));
    expect(done).toEqual(['add new1 p0']);
    expect((ink.at(-1) as Stroke).pts).toEqual([0.1, 0.1, 0.2, 0.1]);
  });

  it('writes though the palm came down first', () => {
    hand.down({ pointer: 1, tool: 'pen', sheet: page(0), at: at(0.9, 0.9) });
    expect(hand.down({ pointer: 2, pen: true, tool: 'pen', sheet: page(0), at: at(0.1, 0.1) })).toBe(true);
    hand.move(1, [at(0.8, 0.8)], page(0));
    hand.up(1, page(0));
    hand.up(2, page(0));
    // (what the palm drew goes from the others' screens too)
    expect(done).toEqual(['drop new1', 'add new2 p0']);
  });

  it('scribbling for minutes without lifting it is all kept, in pieces a message can carry', () => {
    hand.down({ pointer: 1, tool: 'pen', sheet: page(0), at: at(0.5, 0.5) });
    for (let i = 0; i < 9000; i++) hand.move(1, [at((i * 0.37) % 1, (i * 0.73) % 1)], page(0));
    hand.up(1, page(0));
    const strokes = ink.slice(3) as Stroke[];
    expect(strokes.length).toBeGreaterThan(3);
    for (const s of strokes) expect(JSON.stringify(s).length).toBeLessThan(40_000);
    // each goes on where the one before ended
    for (let i = 1; i < strokes.length; i++) expect(strokes[i].pts.slice(0, 2)).toEqual(strokes[i - 1].pts.slice(-2));
    expect(new Set(strokes.map((s) => s.id)).size).toBe(strokes.length);
  });

  it('when the teacher turns the page: the stroke stays on the page it was drawn on', () => {
    hand.down({ pointer: 1, tool: 'marker', sheet: page(0), at: at(0.1, 0.1) });
    hand.move(1, [at(0.2, 0.1)], page(0));
    hand.look(page(1));
    hand.move(1, [at(0.9, 0.9)], page(1));
    hand.up(1, page(1));
    expect(done).toEqual(['add new1 p0']);
    expect((ink.at(-1) as Stroke).pts).toEqual([0.1, 0.1, 0.2, 0.1]);
  });

  it('when another score is opened: the stroke does not land on it', () => {
    hand.down({ pointer: 1, tool: 'pen', sheet: page(0), at: at(0.1, 0.1) });
    hand.move(1, [at(0.2, 0.1)], page(0, 'sonata'));
    hand.up(1, page(0, 'sonata'));
    expect(done).toEqual(['drop new1']);
  });
});

describe('the eraser', () => {
  it('takes what it touched when it is lifted, all in one step', () => {
    hand.down({ pointer: 1, tool: 'eraser', sheet: page(0), at: at(0.5, 0.2) });
    hand.move(1, [at(0.5, 0.35), at(0.5, 0.5)], page(0));
    expect(done).toEqual([]);
    hand.up(1, page(0));
    expect(done).toEqual(['erase a b']);
  });

  it('does not go on erasing on the next page', () => {
    hand.down({ pointer: 1, tool: 'eraser', sheet: page(0), at: at(0.5, 0.5) });
    hand.move(1, [at(0.5, 0.2)], page(1));
    hand.up(1, page(1));
    expect(done).toEqual(['erase b']);
  });

  it('that touched nothing changes nothing', () => {
    hand.down({ pointer: 1, tool: 'eraser', sheet: page(0), at: at(0.5, 0.8) });
    hand.up(1, page(0));
    expect(done).toEqual([]);
  });

  it('wiped at ordinary speed across a line takes it away, on a phone too', () => {
    const phone = { ...page(0), width: 336 };
    hand.down({ pointer: 1, tool: 'eraser', sheet: phone, at: at(0.5, 0.4) });
    // (28 px from one point the browser reports to the next)
    for (const y of [0.46, 0.52, 0.58]) hand.move(1, [at(0.5, y)], phone);
    hand.up(1, phone);
    expect(done).toEqual(['erase b']);
    // and a tap beside a line, as near as a finger is
    hand.down({ pointer: 1, tool: 'eraser', sheet: phone, at: at(0.5, 0.2 + 7 / 336 / 1.4) });
    hand.up(1, phone);
    expect(done).toEqual(['erase b', 'erase a']);
  });

  it('takes a text by its first letters', () => {
    ink.push({ kind: 'text', id: 't', by: 'leo', page: 0, x: 0.3, y: 0.7, text: 'rit.', color: '#000000' });
    hand.down({ pointer: 1, tool: 'eraser', sheet: page(0), at: at(0.32, 0.71) });
    hand.up(1, page(0));
    expect(done).toEqual(['erase t']);
  });
});

describe('the eraser', () => {
  it('goes to the pen when a palm lay down first, and nothing under the palm is erased', () => {
    const erase = { tool: 'eraser', sheet: page(0) } as const;
    hand.down({ ...erase, pointer: 1, at: at(0.5, 0.5) });
    expect(hand.down({ ...erase, pointer: 2, pen: true, at: at(0.5, 0.2) })).toBe(true);
    hand.up(2, page(0));
    hand.up(1, page(0));
    expect(done).toEqual(['erase a']);
  });
});

describe('a text', () => {
  const type = (text: string, x = 0.5) => {
    hand.down({ pointer: 1, tool: 'text', sheet: page(0), at: at(x, 0.5) });
    hand.type(text);
    return (hand.now.value as { note: TextNote }).note.id;
  };

  it('is kept once, though its box closes and then loses the focus', () => {
    const id = type(' rit. ');
    hand.finish(id);
    hand.finish(id);
    expect(done).toEqual(['add new1 p0']);
    expect(ink.at(-1)).toMatchObject({ kind: 'text', text: 'rit.', x: 0.5, y: 0.5 });
  });

  it('stays where it was typed when the next one is begun elsewhere', () => {
    const first = type('rit.', 0.2);
    const second = type('a tempo', 0.8);
    // (the first box goes, and says so late)
    hand.finish(first);
    expect(hand.now.value.at).toBe('typing');
    hand.finish(second);
    expect(ink.slice(-2)).toMatchObject([
      { text: 'rit.', x: 0.2 },
      { text: 'a tempo', x: 0.8 },
    ]);
  });

  it('is kept on its page when the page is turned; Escape or nothing typed leaves nothing', () => {
    type('rit.');
    hand.look(page(1));
    expect(done).toEqual(['add new1 p0']);
    type('no');
    hand.giveUp();
    hand.finish(type('  '));
    expect(done).toHaveLength(1);
    expect(hand.now.value.at).toBe('idle');
  });
});
