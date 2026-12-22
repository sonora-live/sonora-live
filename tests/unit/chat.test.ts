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

  it('is nothing in a new lesson, and one part in an ordinary one', () => {
    const chat = new Chat();
    expect(chat.history()).toEqual([]);
    for (let i = 0; i < 100; i++) text(chat, `m${i}`, 'Again from bar 12, slower', 1000 + i);
    expect(chat.history()).toHaveLength(1);
  });
});
