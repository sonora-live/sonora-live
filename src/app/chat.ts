// The lesson chat: text with emoji, links, and files (sheet music, pictures) sent directly between the browsers.
// Nothing is stored on a server; messages live in this tab. Files are kept in memory and released when you leave.
//
// Whoever joins later is handed what was written so far in the same lesson. A teacher stays in the room all afternoon,
// and one student follows the other: what was written with the first is none of the second one's business. So each
// message knows the lesson it was written in (src/app/lesson.ts says which that is); what is written here alone belongs
// to the one that whoever comes first is in.

import { computed, signal } from '@preact/signals';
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
  /** the lesson it was written in ('': alone here, for whoever comes first). Only this side's: it is told to nobody */
  lesson?: string;
  /** (on our own tablet) whoever wrote it was alone with us, and it still waits for somebody: they learn it from here
   * should they reload their page */
  waiting?: boolean;
}

/** (what the others are sent of a message) */
type Written = Omit<ChatMessage, 'mine' | 'lesson'>;

export const MAX_FILE_BYTES = 50 * 1024 * 1024;

/** Written while nobody was here, for whoever comes first. */
export const isWaiting = (m: ChatMessage): boolean => m.lesson === '';

/** a message is this long at most (characters): whoever gets a longer one cuts it */
export const MAX_TEXT = 4000;
/** what one sends with a tap */
export const REACTIONS = ['👏', '👍', '❤️', '🎵', '😂', '🔥', '🙌', '🤔'];

/** messages, on this side: the oldest go */
const MAX_KEPT = 500;

/** A text as messages of that size, each ending where a line or a word does. */
export function inMessages(text: string): string[] {
  const out: string[] = [];
  let rest = text.trim();
  // (only the space or line end where it is cut goes: a table or a tablature keeps its columns)
  while (rest.length > MAX_TEXT) {
    const most = rest.slice(0, MAX_TEXT + 1);
    const at = [most.lastIndexOf('\n'), most.lastIndexOf(' ')].find((i) => i > MAX_TEXT / 2);
    // (no space for that long: not through the middle of an emoji, which is two of these)
    const end = at ?? (/[\uD800-\uDBFF]/.test(rest[MAX_TEXT - 1]) ? MAX_TEXT - 1 : MAX_TEXT);
    out.push(rest.slice(0, end).trimEnd());
    rest = rest.slice(at === undefined ? end : end + 1);
  }
  return [...out, rest].filter((t) => t.trim());
}

/** (a message over 64 KB is more than some browsers take, over 256 KB more than any) */
const HISTORY_PART_BYTES = 48 * 1024;

export function newId(): string {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
}

export class Chat {
  readonly messages = signal<ChatMessage[]>([]);
  readonly unread = signal(0);
  /** something here has reached nobody yet: it was written, or chosen, for whoever comes first */
  readonly waits = computed(() => this.messages.value.some(isWaiting));
  /** the others left something here (more than applause): it goes with this tab */
  readonly received = computed(() =>
    this.messages.value.some((m) => !m.mine && m.kind !== 'system' && !REACTIONS.includes(m.text ?? '')),
  );
  /** files among it. (The words come back from the others, for whoever comes back in; the files do not.) */
  readonly receivedFiles = computed(() => this.messages.value.some((m) => !m.mine && m.kind === 'file'));
  readonly typing = signal<{ id: string; name: string; until: number }[]>([]);
  /** the panel is visible (no unread counting then) */
  visible = false;
  /** the lesson that goes on now */
  private lesson = '';

  /** false: it is here already */
  add(m: ChatMessage): boolean {
    if (this.messages.peek().some((x) => x.id === m.id)) return false;
    this.keep([...this.messages.peek(), { lesson: this.lesson, ...m }]);
    if (!m.mine && m.kind !== 'system' && !this.visible) this.unread.value = this.unread.peek() + 1;
    if (!m.mine) this.typing.value = this.typing.peek().filter((t) => t.id !== m.from);
    return true;
  }

  /** These, in their order, the latest of them; pictures that are not shown any more are let go of. */
  private keep(all: ChatMessage[]): void {
    all.sort((a, b) => a.ts - b.ts);
    for (const old of all.splice(0, Math.max(0, all.length - MAX_KEPT)))
      if (old.file?.url) URL.revokeObjectURL(old.file.url);
    this.messages.value = all;
  }

  system(text: string, ts = Date.now()): void {
    this.add({ id: newId(), from: '', name: '', role: null, ts, kind: 'system', text, mine: false });
  }

  updateFile(fileId: string, patch: Partial<ChatFile>): void {
    this.messages.value = this.messages
      .peek()
      .map((m) => (m.file?.id === fileId ? { ...m, file: { ...m.file, ...patch } } : m));
  }

  /** A file that was to be sent, and is not any more. */
  removeFile(fileId: string): void {
    const m = this.messages.peek().find((x) => x.file?.id === fileId);
    if (m?.file?.url) URL.revokeObjectURL(m.file.url);
    this.messages.value = this.messages.peek().filter((x) => x !== m);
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

  /** Another lesson begins: a line where it does (`text`), if anything was written in the one before. `since`: when the
   * one it begins with came. */
  begins(lesson: string, text = '', since = Date.now()): void {
    const all = this.messages.peek();
    const last = all.findLast((m) => m.kind === 'text' && m.lesson && m.lesson === this.lesson && !m.waiting);
    this.lesson = lesson;
    if (!text || !last) return;
    // (what was written for them while waiting comes after it)
    const waiting = all.find((m) => isWaiting(m) || m.waiting);
    this.system(text, Math.max(last.ts, Math.min(since, waiting?.ts ?? since) - 1));
  }

  /** Someone is in the lesson now: what was written while waiting is part of it. */
  heard(): void {
    const all = this.messages.peek();
    if (all.some((m) => isWaiting(m) || m.waiting))
      this.messages.value = all.map((m) => ({ ...m, lesson: (!m.waiting && m.lesson) || this.lesson, waiting: false }));
  }

  /** What was written in this lesson, or some of it, in parts of a size that every browser takes as one message.
   * (Files stay with the people who were there. What still waits for someone goes with it: to nobody yet but our own
   * tablet.) */
  history(which: (m: ChatMessage) => boolean = () => true): Written[][] {
    const parts: Written[][] = [];
    let room = 0;
    for (const m of this.messages
      .peek()
      .filter((x) => x.kind === 'text' && (x.lesson === this.lesson || isWaiting(x)) && which(x))
      .slice(-150)) {
      const { mine: _mine, lesson: _lesson, ...said } = m;
      const size = 200 + 3 * (m.text?.length ?? 0);
      if (size > room) {
        parts.push([]);
        room = HISTORY_PART_BYTES;
      }
      parts.at(-1)!.push({ ...said, waiting: m.waiting || isWaiting(m) });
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
        text: m.text.slice(0, MAX_TEXT),
        mine: m.from === selfId,
        // (ours, from before this page was loaded again)
        lesson: m.waiting === true && m.from === selfId ? '' : this.lesson,
        waiting: m.waiting === true,
      });
    }
    if (add.length) this.keep([...this.messages.peek(), ...add]);
    const news = known ? add.filter((m) => !m.mine && m.ts > here) : [];
    if (news.length && !this.visible) this.unread.value = this.unread.peek() + news.length;
    return news;
  }

  clear(): void {
    for (const m of this.messages.peek()) if (m.file?.url) URL.revokeObjectURL(m.file.url);
    this.messages.value = [];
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
