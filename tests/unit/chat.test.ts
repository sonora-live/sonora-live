// The chat (src/app/chat.ts): what someone who joins later is handed.

import { describe, expect, it } from 'vitest';
import { Chat } from '../../src/app/chat.ts';

const text = (chat: Chat, id: string, words: string, ts = Date.now()) =>
  chat.add({ id, from: 'clara', name: 'Clara', role: 'player', ts, kind: 'text', text: words, mine: true });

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
