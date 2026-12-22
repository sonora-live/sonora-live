// The lesson chat: text with emoji, links, and files (sheet music, pictures) sent directly between the browsers.
// Nothing is stored on a server; messages live in this tab. Files are kept in memory and released when you leave.
//
// Whoever joins later is handed what was written so far in the same lesson. A teacher stays in the room all afternoon,
// and one student follows the other: what was written with the first is none of the second one's business. So each
// message knows whom it is for:
//
//   written alone here ──► unheard ──someone comes──► this lesson ──everyone has gone──► those who were there
//                                                      (handed to all who join it)        (handed to them alone)
//                                                                      ▲                         │
//                                                                      └──they come back, nobody─┘
//                                                                         else came meanwhile

import { signal } from '@preact/signals';
import type { Role } from '../net/room.ts';

/**
 * A file in the chat, on this side.
 *
 *   (chosen, or announced by whoever sends it) ──► moving ──► done | failed: cut off, or nobody took it
 *   (chosen while alone here) ──► waiting ──someone comes──► moving
 */
export type ChatFileState = 'waiting' | 'moving' | 'done' | 'failed';

export interface ChatFile {
  id: string;
  name: string;
  size: number;
  mime: string;
  /** waiting: chosen here while alone, sent to whoever comes first */
  state: ChatFileState;
  /** 0 to 0.99 while it moves */
  progress: number;
  /** object URL, once here whole */
  url: string | null;
}

export interface ChatMessage {
  id: string;
  from: string;
  name: string;
  role: Role | null;
  ts: number;
  kind: 'text' | 'file' | 'system';
  text?: string;
  file?: ChatFile;
  mine: boolean;
}

export const MAX_FILE_BYTES = 50 * 1024 * 1024;

/** (a message over 64 KB is more than some browsers take, over 256 KB more than any) */
const HISTORY_PART_BYTES = 48 * 1024;

export function newId(): string {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
}

export class Chat {
  readonly messages = signal<ChatMessage[]>([]);
  readonly unread = signal(0);
  readonly typing = signal<{ id: string; name: string; until: number }[]>([]);
  /** the panel is visible (no unread counting then) */
  visible = false;
  /** whom a message is for, by its id: nobody has it yet, or these people alone. (Not in here: this lesson's) */
  private readonly audience = new Map<string, 'unheard' | ReadonlySet<string>>();

  /** false: it is here already */
  add(m: ChatMessage): boolean {
    if (this.messages.peek().some((x) => x.id === m.id)) return false;
    const list = [...this.messages.peek(), m].sort((a, b) => a.ts - b.ts);
    this.messages.value = list.slice(-500);
    if (!m.mine && m.kind !== 'system' && !this.visible) this.unread.value = this.unread.peek() + 1;
    if (!m.mine) this.typing.value = this.typing.peek().filter((t) => t.id !== m.from);
    return true;
  }

  system(text: string, ts = Date.now()): void {
    this.add({ id: newId(), from: '', name: '', role: null, ts, kind: 'system', text, mine: false });
  }

  updateFile(fileId: string, patch: Partial<ChatFile>): void {
    this.messages.value = this.messages
      .peek()
      .map((m) => (m.file?.id === fileId ? { ...m, file: { ...m.file, ...patch } } : m));
  }

  setTyping(id: string, name: string): void {
    const until = Date.now() + 4000;
    this.typing.value = [...this.typing.peek().filter((t) => t.id !== id), { id, name, until }];
    setTimeout(() => {
      this.typing.value = this.typing.peek().filter((t) => t.until > Date.now());
    }, 4100);
  }

  markRead(): void {
    this.unread.value = 0;
  }

  /** Written while nobody else is here: for whoever comes first. */
  unheard(id: string): void {
    this.audience.set(id, 'unheard');
  }

  /** Everyone has gone: what was written until now was for these people. */
  allGone(who: ReadonlySet<string>): void {
    for (const m of this.messages.peek()) if (!this.audience.has(m.id)) this.audience.set(m.id, who);
  }

  /** They are back, and it was the same lesson all along: whoever joins it is handed that too. */
  allBack(who: ReadonlySet<string>): void {
    for (const [id, w] of this.audience) if (w === who) this.audience.delete(id);
  }

  /** The next lesson begins, with someone else: a line where it does (`text`), if anything was written before. */
  nextLesson(text: string): void {
    const all = this.messages.peek();
    if (!all.some((m) => m.kind === 'text' && this.audience.get(m.id) instanceof Set)) return;
    // (what was written for them while waiting comes after it)
    const waiting = all.find((m) => this.audience.get(m.id) === 'unheard');
    this.system(text, waiting && waiting.ts - 1);
  }

  /** What someone who joins is handed; `was`: whether they are one of these people. */
  forNewcomer(was: (who: ReadonlySet<string>) => boolean): Omit<ChatMessage, 'mine'>[][] {
    const parts = this.history((m) => {
      const who = this.audience.get(m.id);
      return !who || who === 'unheard' || was(who);
    });
    for (const [id, who] of this.audience) if (who === 'unheard') this.audience.delete(id);
    return parts;
  }

  /** Text messages (files stay with the people who were there), or some of them, in parts of a size that every browser
   * takes as one message. */
  history(which: (m: ChatMessage) => boolean = () => true): Omit<ChatMessage, 'mine'>[][] {
    const parts: Omit<ChatMessage, 'mine'>[][] = [];
    let room = 0;
    for (const { mine: _mine, ...m } of this.messages
      .peek()
      .filter((x) => x.kind === 'text' && which(x))
      .slice(-150)) {
      const size = 200 + 3 * (m.text?.length ?? 0);
      if (size > room) {
        parts.push([]);
        room = HISTORY_PART_BYTES;
      }
      parts.at(-1)!.push(m);
      room -= size;
    }
    return parts;
  }

  /** What someone else has of the chat, and the time on their clock (`now`; a page of an older version does not say).
   * Returns what of it is news: said since `here`, when we came, by the others (we were out of reach at that moment).
   * What was said before we came is only there to be read. */
  merge(list: unknown, selfId: string, now?: unknown, here = Infinity): ChatMessage[] {
    if (!Array.isArray(list)) return [];
    // (two computers are easily minutes apart)
    const known = typeof now === 'number' && Number.isFinite(now);
    const apart = known ? Date.now() - now : 0;
    const have = new Set(this.messages.peek().map((m) => m.id));
    const add: ChatMessage[] = [];
    for (const x of list.slice(-150)) {
      const m = x as ChatMessage;
      if (!m || typeof m.id !== 'string' || have.has(m.id) || m.kind !== 'text' || typeof m.text !== 'string') continue;
      add.push({
        id: m.id,
        from: String(m.from),
        name: String(m.name).slice(0, 40),
        role: m.role === 'player' || m.role === 'observer' ? m.role : null,
        // never in the future, so it cannot jump above what is said next
        ts: Math.min(Number(m.ts) + apart || Date.now(), Date.now()),
        kind: 'text',
        text: m.text.slice(0, 4000),
        mine: m.from === selfId,
      });
    }
    if (add.length) this.messages.value = [...this.messages.peek(), ...add].sort((a, b) => a.ts - b.ts).slice(-500);
    const news = known ? add.filter((m) => !m.mine && m.ts > here) : [];
    if (news.length && !this.visible) this.unread.value = this.unread.peek() + news.length;
    return news;
  }

  clear(): void {
    for (const m of this.messages.peek()) if (m.file?.url) URL.revokeObjectURL(m.file.url);
    this.messages.value = [];
    this.audience.clear();
    this.unread.value = 0;
    this.typing.value = [];
  }
}

/** A message made only of emoji (shown large). */
export function emojiOnly(text: string): boolean {
  const t = text.trim();
  if (!t || t.length > 24) return false;
  return /^(?:\p{Extended_Pictographic}|\p{Emoji_Component}|‍|️|\s)+$/u.test(t) && /\p{Extended_Pictographic}/u.test(t);
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}
