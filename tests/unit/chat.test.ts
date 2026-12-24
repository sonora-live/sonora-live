// The chat (src/app/chat.ts): what someone who joins later is handed.

import { describe, expect, it, vi } from 'vitest';
import { Chat, inMessages, MAX_TEXT } from '../../src/app/chat.ts';
import { isWords } from '../../src/ui/drop.ts';

const text = (chat: Chat, id: string, words: string, ts = Date.now()) =>
  chat.add({ id, from: 'clara', name: 'Clara', role: 'player', ts, kind: 'text', text: words, mine: true });

it('an afternoon of messages: a picture that is no longer shown is let go of, the ones shown are not', () => {
  const chat = new Chat();
  const gone = vi.spyOn(URL, 'revokeObjectURL');
  const picture = (id: string) => {
    const file = {
      id,
      name: 'p.png',
      size: 1,
      mime: 'image/png',
      state: 'done',
      progress: 0,
      url: `blob:${id}`,
    } as const;
    chat.add({ id, from: 'leo', name: 'Leo', role: 'player', ts: 1, kind: 'file', file, mine: false });
  };
  picture('first');
  picture('second');
  for (let i = 0; i < 499; i++) text(chat, `m${i}`, 'x', 2 + i);
  expect(gone.mock.calls).toEqual([['blob:first']]);
  expect(chat.messages.value).toHaveLength(500);
  gone.mockRestore();
});

describe('a long text', () => {
  it('goes as several messages, none cut in the middle of a word or an emoji, and nothing is missing', () => {
    const words = Array.from({ length: 9000 }, (_, i) => `bar${i}${i % 40 ? ' ' : '\n'}`)
      .join('')
      .trim();
    for (const long of [words, '🎹'.repeat(9000), `${'x'.repeat(MAX_TEXT - 1)}${'🎹'.repeat(10)}`]) {
      const parts = inMessages(long);
      expect(Math.max(...parts.map((p) => p.length))).toBeLessThanOrEqual(MAX_TEXT);
      expect(parts.join('').replace(/\s/g, '')).toBe(long.replace(/\s/g, ''));
      for (const p of parts) expect(p.isWellFormed()).toBe(true);
    }
    expect(inMessages(words).every((p) => /^bar\d/.test(p) && words.includes(`${p.split(/\s/).at(-1)} `.trim()))).toBe(
      true,
    );
    // (each line of a tablature keeps its place, also where the text is cut)
    const tab = Array.from({ length: 600 }, () => '    e|--0--3--5--|').join('\n');
    expect(inMessages(`x\n${tab}`).join('\n')).toBe(`x\n${tab}`);
    expect(inMessages('  Bar 12, please \n')).toEqual(['Bar 12, please']);
    expect(inMessages(' \n ')).toEqual([]);
  });
});

describe('what is pasted', () => {
  const copied = (text: string, ...files: [string, string][]) =>
    isWords({
      getData: () => text,
      files: files.map(([name, type]) => new File(['x'], name, { type })) as unknown as FileList,
    });

  it('from an office program is its words, not the picture of them that comes along', () => {
    expect(copied('Monday\tScales', ['image.png', 'image/png'])).toBe(true);
  });

  it('is the file when that is what was copied', () => {
    expect(copied('', ['image.png', 'image/png'])).toBe(false);
    // (the Finder gives the name of the file as well)
    expect(copied('photo.png', ['photo.png', 'image/png'])).toBe(false);
    expect(copied('Etude.pdf', ['Etude.pdf', 'application/pdf'])).toBe(false);
    expect(copied('a.png\nb.png', ['a.png', 'image/png'], ['b.png', 'image/png'])).toBe(false);
  });
});

describe('the history for someone who joins later', () => {
  it('goes in parts that every browser takes as one message, and arrives whole and in order', () => {
    const chat = new Chat();
    // the longest messages there can be, in letters that take three bytes each
    for (let i = 0; i < 150; i++) text(chat, `m${i}`, '音'.repeat(4000), 1000 + i);
    const parts = chat.history();
    for (const messages of parts)
      expect(new TextEncoder().encode(JSON.stringify({ t: 'history', messages })).length).toBeLessThan(64 * 1024);
    const late = new Chat();
    for (const p of parts) late.merge(JSON.parse(JSON.stringify(p)), 'leo');
    expect(late.messages.value.map((m) => m.id)).toEqual(chat.messages.value.map((m) => m.id));
    expect(late.messages.value[0].mine).toBe(false);
  });

  it('is not news, whatever the clock of whoever has it says; what was said since is', () => {
    for (const ahead of [0, 5 * 60_000, -5 * 60_000]) {
      const chat = new Chat();
      const now = Date.now();
      const came = now - 60_000;
      const said = (id: string, ago: number) => ({
        ...{ id, from: 'clara', name: 'Clara', role: 'player', kind: 'text', text: 'Bar 12' },
        ts: now + ahead - ago,
      });
      chat.add({ ...said('mine', 0), role: 'player', kind: 'text', mine: true, ts: now - 30_000 });
      const list = [said('before', 180_000), said('since', 20_000)];
      expect(chat.merge(list, 'leo', now + ahead, came).map((m) => m.id)).toEqual(['since']);
      expect(chat.unread.value).toBe(1);
      // and in the order it was said
      expect(chat.messages.value.map((m) => m.id)).toEqual(['before', 'mine', 'since']);
    }
    // (a page of an older version does not tell its time: nothing rings)
    const chat = new Chat();
    const m = { id: 'a', from: 'clara', name: 'Clara', role: 'player', ts: Date.now(), kind: 'text', text: 'Hello' };
    expect(chat.merge([m], 'leo', undefined, Date.now() - 1000)).toEqual([]);
    expect(chat.messages.value).toHaveLength(1);
  });

  it('is nothing in a new lesson, and one part in an ordinary one', () => {
    const chat = new Chat();
    expect(chat.history()).toEqual([]);
    for (let i = 0; i < 100; i++) text(chat, `m${i}`, 'Again from bar 12, slower', 1000 + i);
    expect(chat.history()).toHaveLength(1);
  });
});
