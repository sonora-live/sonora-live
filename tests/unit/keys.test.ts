// The keys of the screen, as someone plays them: with the mouse, with fingers, and with the letters of a keyboard.
import { describe, expect, it, vi } from 'vitest';
import { KeyPointers } from '../../src/ui/key-pointers.ts';
import { LeftOver, letterOf, pressedIn, typesText } from '../../src/ui/keys.ts';
import { ALL, around, layout, shift, start, whitesFor } from '../../src/ui/keys-layout.ts';

/** what sounds, and everything that was asked of the piano */
function played() {
  const log: string[] = [];
  const sounding = new Set<number>();
  const keys = new KeyPointers(
    (n) => {
      log.push(`+${n}`);
      sounding.add(n);
    },
    (n) => {
      log.push(`-${n}`);
      sounding.delete(n);
    },
  );
  return { keys, log, sounding };
}
const at = (note: number) => ({ note, vel: 80 });

describe('fingers and the mouse on the on-screen keys', () => {
  it('a glissando plays every key it slides over, one after the other', () => {
    const { keys, log, sounding } = played();
    keys.down(1, at(60));
    keys.move(1, at(60));
    keys.move(1, at(62));
    keys.move(1, at(64));
    keys.up(1);
    expect(log).toEqual(['+60', '-60', '+62', '-62', '+64', '-64']);
    expect(sounding.size).toBe(0);
  });

  it('a second press whose release never came (a menu opened) leaves no note behind', () => {
    const { keys, sounding } = played();
    keys.down(1, at(60));
    keys.down(1, at(64));
    keys.up(1);
    expect([...sounding]).toEqual([]);
  });

  it('the keys closed under the fingers end their notes', () => {
    const { keys, sounding } = played();
    keys.down(1, at(60));
    keys.down(2, at(64));
    keys.allUp();
    expect([...sounding]).toEqual([]);
  });

  it('two fingers on one key: it sounds until the last one is lifted', () => {
    const { keys, sounding } = played();
    keys.down(1, at(60));
    keys.down(2, at(62));
    keys.move(2, at(60));
    keys.up(1);
    expect([...sounding]).toEqual([60]);
    keys.up(2);
    expect([...sounding]).toEqual([]);
  });

  it('a mouse that only passes over the keys plays nothing, and one that slides past the edge keeps its note', () => {
    const { keys, log, sounding } = played();
    keys.move(1, at(60));
    keys.down(1, null);
    keys.move(1, at(60));
    expect(log).toEqual([]);
    keys.down(1, at(60));
    keys.move(1, null);
    expect([...sounding]).toEqual([60]);
  });
});

describe('the letters of the shortcuts', () => {
  const press = (key: string, code: string) => letterOf({ key, code });

  it('are the ones printed on the keys, whatever the layout', () => {
    expect(press('m', 'KeyM')).toBe('m');
    // AZERTY: M is right of L; the key at QWERTY's M is a comma
    expect(press('m', 'Semicolon')).toBe('m');
    expect(press(',', 'KeyM')).toBe('');
    // QWERTZ: Ctrl Z is where QWERTY has Y
    expect(press('z', 'KeyY')).toBe('z');
    // with the capitals locked
    expect(press('M', 'KeyM')).toBe('m');
  });

  it('on a keyboard in another alphabet, are at their place on QWERTY', () => {
    expect(press('ь', 'KeyM')).toBe('m');
    expect(press('μ', 'KeyM')).toBe('m');
  });

  it('are not the other keys', () => {
    expect(press('Escape', 'Escape')).toBe('');
    expect(press(' ', 'Space')).toBe('');
    // Dvorak has a full stop at QWERTY's E: not the eraser
    expect(press('.', 'KeyE')).toBe('');
    expect(press('é', 'Digit2')).toBe('');
  });

  it('stay with the emoji search box while one types there', () => {
    // seen from the page, the event comes from the picker around it
    const picker = { tagName: 'EMOJI-PICKER' } as unknown as EventTarget;
    const search = { tagName: 'INPUT', type: 'search' } as unknown as EventTarget;
    const e = { target: picker, composedPath: () => [search, picker] } as unknown as Event;
    expect(typesText(pressedIn(e))).toBe(true);
    // a browser without the path of an event
    expect(pressedIn({ target: picker } as unknown as Event)).toBe(picker);
  });
});

describe('the part of the piano a phone shows', () => {
  const shown = (from: number, count: number) => layout(from, count).map((k) => k.note);

  it('all 88 keys where there is room for them', () => {
    expect(whitesFor(1200)).toBe(ALL);
    const all = layout();
    expect(all).toHaveLength(88);
    expect(all[0].note).toBe(21);
    expect(all[87].note).toBe(108);
    expect(all.at(-1)!.left + all.at(-1)!.width).toBeCloseTo(100);
  });

  it('else keys wide enough for a finger, an octave at least', () => {
    for (const width of [292, 332, 363, 402, 740]) {
      const n = whitesFor(width);
      expect(width / n).toBeGreaterThanOrEqual(28);
      expect(n).toBeGreaterThanOrEqual(8);
    }
    expect(whitesFor(200)).toBe(8);
  });

  it('starts with middle C and the melody above it', () => {
    for (const width of [292, 332, 363, 402, 740]) {
      const n = whitesFor(width);
      const notes = shown(start(null, n), n);
      expect(notes).toContain(60);
      expect(notes).toContain(72);
      expect(notes[0] % 12).toBe(0);
    }
    expect(shown(start(null, 11), 11)[0]).toBe(60);
  });

  it('moves an octave at a time, from C to C, and stops at both ends', () => {
    const n = 11;
    let from = start(null, n);
    const lows: number[] = [shown(from, n)[0]];
    for (let i = 0; i < 5; i++) lows.push(shown((from = shift(from, n, false)), n)[0]);
    expect(lows).toEqual([60, 48, 36, 24, 21, 21]);
    for (let i = 0; i < 9; i++) from = shift(from, n, true);
    expect(shown(from, n).at(-1)).toBe(108);
    expect(shown(shift(from, n, false), n)[0] % 12).toBe(0);
  });

  it('a tap on the small piano goes there', () => {
    const n = 11;
    expect(shown(around(0, n), n)[0]).toBe(21);
    expect(shown(around(1, n), n).at(-1)).toBe(108);
    // around middle C (white key 23 of 52)
    expect(shown(around(23.5 / ALL, n), n)).toContain(60);
  });

  it('shows no half black key at its edges', () => {
    const keys = layout(start(null, 11), 11);
    for (const k of keys) {
      expect(k.left).toBeGreaterThanOrEqual(0);
      expect(k.left + k.width).toBeLessThanOrEqual(100.001);
    }
  });
});

describe('a text taken away while one types in it (someone turns the page it is on)', () => {
  const body = { tagName: 'BODY' };
  const typing = () => {
    vi.stubGlobal('document', { body });
    const field = { tagName: 'TEXTAREA', isConnected: true };
    const keys = new LeftOver();
    /** is this key the rest of the word? */
    const key = (key: string, timeStamp: number, on: object = body) => {
      const e = { key, timeStamp, target: on } as unknown as KeyboardEvent;
      keys.key(e);
      return keys.has(e);
    };
    return { field, keys, key };
  };

  it('the rest of the word is no shortcut and no note, until one has stopped for a second', () => {
    const { field, key } = typing();
    expect(key('f', 0, field)).toBe(false);
    field.isConnected = false;
    expect([key('o', 200), key('r', 900), key('t', 1700), key('e', 2600)]).toEqual([true, true, true, true]);
    expect([key('m', 3700), key('m', 3800)]).toEqual([false, false]);
  });

  it('finished by oneself (Enter, Escape, Tab, a click), the next key is a shortcut at once', () => {
    for (const end of ['Enter', 'Escape', 'Tab']) {
      const { field, key } = typing();
      key('f', 0, field);
      key(end, 100, field);
      field.isConnected = false;
      expect([end, key('m', 200)]).toEqual([end, false]);
    }
    const { field, keys, key } = typing();
    key('f', 0, field);
    keys.pressed();
    field.isConnected = false;
    expect(key('m', 200)).toBe(false);
    vi.unstubAllGlobals();
  });
});
