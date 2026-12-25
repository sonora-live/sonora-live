// What the lesson agrees on: the track's transport, the metronome, the video, the page of the score. Each is one
// small state that everyone keeps a copy of. The newest version wins, so in whatever order messages arrive, on
// every side the last change is the one that counts.
//
//   nothing yet ──── change() here ────► mine: one version above any this side has heard of, told to everyone
//    (version 0)                           ▲ │
//        │                  change() here  │ │  receive(): a newer one, from someone who may
//        │                                 │ ▼
//        └──── receive(): any one ─────► theirs            receive(): older, or not theirs to change: ignored
//
// clear() goes back to nothing (leaving the lesson); settle() writes down what follows from the state by itself (a
// track reaching its end), which everyone works out alone: same version, nobody is told. (Only someone whose laptop slept
// through that end learns it from what the others say again: aloneHere().)
//
// A state reaches someone in two ways: as a change, from whoever made it (`by` is the sender), or passed on to
// someone who joined, reloaded or reconnected, by anyone who has it (`by` is someone else). A page that reloads knows
// nothing: it takes what it is told, whoever set it, or it would be on another page, silent, and ignored after.
// Everyone says again what they have every few seconds (tell(), from the session): a change whose author left while
// someone's connection was down reaches them from the others.

// Two people press at the same moment ("Ready? Go!", or both at the last bar of a page). The first press arrives, and turns
// the other's Play into Pause, or the page, just before they press: then theirs would undo it, or turn two pages. So what
// someone else has just done with a press is remembered for a moment (pressedAsWell()), and the same press here is not
// taken for another one.

import { signal, type Signal } from '@preact/signals';
import { timelinePos, type Timeline } from '../media/backing-core.ts';
import { t } from './i18n.ts';
import { offerUndo, toast } from './notify.ts';
import type { PeerView } from './participants.ts';

/** What the shared tools need of the lesson (the session in the app). */
export interface ToolHost {
  selfId(): string;
  /** this side only listens */
  observer(): boolean;
  peers(): PeerView[];
  /** a control message to everyone, or to one person (`fleeting`: it holds only now, and is not said to someone whom
   * nothing reaches at the moment) */
  send(msg: Record<string, unknown>, to?: string, fleeting?: boolean): void;
  /** a line in the chat, and said to whoever does not see the screen (`shown`: not said, a message on it says the same) */
  note(text: string, shown?: boolean): void;
  /** `id` may change the shared tools (not when the host holds them) */
  mayControl(id: string): boolean;
  /** the name of who holds them */
  holder?(): string | null;
}

export interface Stamp {
  /** 0: nothing yet */
  ver: number;
  /** who changed it last */
  by: string;
  /** in which visit of theirs (the time of its first change). A page that reloads counts again from what it knows: two
   * changes of the same person can have the same number, and the later visit's is the one that counts. */
  run?: number;
}

/** a press here this soon after one of someone else's arrived was meant for what was there before it */
const SAME_PRESS_MS = 600;

/** how often the one the others are in time with tells them where it is */
const REPORT_MS = 2000;

export class SharedState<T extends object> {
  readonly now: Signal<T & Stamp>;
  /** the highest version heard of, even in a message not taken: the next change must be above it to be followed */
  private highest = 0;
  /** this visit, once it changed something */
  private run = 0;
  private reportedAt = 0;
  /** the last press of someone else, when it arrived, and how many of them in a row have not been made here as well */
  private press = { way: 0, at: -Infinity, n: 0 };
  /** what was taken away last, and may be wanted back (its id), and what withdraws the offer */
  private away: { id: string; withdraw: () => void } | null = null;

  constructor(
    private host: ToolHost,
    private kind: {
      /** the message's name (`t`); its reports are this with "-at" */
      name: string;
      nothing(): T;
      /** the state as a message says it now, and back (null: not well formed) */
      write(s: T & Stamp): Record<string, unknown>;
      read(msg: Record<string, unknown>, from: string): T | null;
      /** which press makes the one of the other: 1 (start, the next page), -1 (stop, the page before), or 0, none */
      way(before: T, after: T): number;
    },
  ) {
    this.now = signal({ ...kind.nothing(), ver: 0, by: '' });
  }

  /** The host took the controls while one was choosing a file, or about to undo: nothing happens, and this is why. */
  sayHeld(): void {
    toast({
      kind: 'info',
      title: t('{name} holds the shared controls', { name: this.host.holder?.() ?? t('The host') }),
    });
  }

  /** May this side change it (musicians; only the host while they hold the controls)? */
  get canControl(): boolean {
    return !this.host.observer() && this.host.mayControl(this.host.selfId());
  }

  /** Change it here, for everyone (false: not this side's to change). */
  change(patch: Partial<T>): boolean {
    if (!this.canControl) return false;
    this.highest = Math.max(this.highest, this.now.peek().ver) + 1;
    this.run ||= Date.now();
    this.set({ ...this.now.peek(), ...patch, ver: this.highest, by: this.host.selfId(), run: this.run });
    this.tell();
    return true;
  }

  /** Somebody took away `id` (the score, the track): whoever may change the tool can have it back for a moment, unless
   * somebody else was faster. (Not in the next lesson: what one student wrote is not for the other.) */
  offerBack(id: string, title: string, back: () => void): void {
    if (!this.canControl) return;
    this.away?.withdraw();
    this.away = { id, withdraw: offerUndo(title, () => (this.canControl ? back() : this.sayHeld())) };
  }

  /** It is back, or the lesson is over. */
  private withdraw(): void {
    this.away?.withdraw();
    this.away = null;
  }

  private set(now: T & Stamp): void {
    this.now.value = now;
    if (this.away && (now as { id?: string | null }).id === this.away.id) this.withdraw();
  }

  /** What follows from it by itself, the same on every side. */
  settle(patch: Partial<T>): void {
    this.now.value = { ...this.now.peek(), ...patch };
  }

  /** Tell everyone (a change; and what it is, every few seconds), or someone who joined or connected again. */
  tell(to?: string): void {
    const s = this.now.peek();
    if (!s.by) return;
    this.host.send({ t: this.kind.name, ...this.kind.write(s), ver: s.ver, by: s.by, run: s.run }, to);
  }

  /** A message from someone: what it replaced here, or null when it is not taken. */
  receive(from: string, msg: Record<string, unknown>): (T & Stamp) | null {
    const peer = this.host.peers().find((p) => p.id === from);
    const by = typeof msg.by === 'string' ? msg.by : '';
    const ver = Number(msg.ver);
    if (!peer || !by || !Number.isSafeInteger(ver) || ver < 0) return null;
    // an observer changes nothing, but passes on what the others set
    if (by === from && peer.info.role === 'observer') return null;
    const cur = this.now.peek();
    const run = Number(msg.run) || 0;
    const newer = ver > cur.ver || (ver === cur.ver && (by > cur.by || (by === cur.by && run > (cur.run ?? 0))));
    this.highest = Math.max(this.highest, ver);
    // while the host holds the controls only their changes count, and what they pass on (someone else's, from before)
    if (cur.by && !this.host.mayControl(by) && !this.host.mayControl(from)) {
      // it crossed the host taking the controls: said again, or that side would stay on its own version
      if (newer) this.change({});
      return null;
    }
    if (!newer) return null;
    const next = this.kind.read(msg, from);
    if (!next) return null;
    const way = by !== this.host.selfId() ? this.kind.way(cur, next) : 0;
    if (way) this.press = { way, at: performance.now(), n: this.lately(way) ? this.press.n + 1 : 1 };
    this.set({ ...next, ver, by, run });
    return cur;
  }

  private lately(way: number): boolean {
    return way === this.press.way && performance.now() - this.press.at < SAME_PRESS_MS;
  }

  /** Is a press `way` the one that someone else has just made as well? Asked by each press, and true once for each of
   * theirs: two pages back are two presses, on both sides. */
  pressedAsWell(way = this.press.way): boolean {
    if (!this.lately(way) || !this.press.n) return false;
    this.press.n--;
    return true;
  }

  /** What someone has of the very change that holds here (null: of another one). What followed from it by itself may be
   * different there. */
  theirs(from: string, msg: Record<string, unknown>): T | null {
    const { ver, by, run } = this.now.peek();
    const same = !!by && Number(msg.ver) === ver && msg.by === by && (Number(msg.run) || 0) === (run ?? 0);
    return same ? this.kind.read(msg, from) : null;
  }

  clear(): void {
    this.withdraw();
    this.highest = 0;
    this.run = 0;
    this.now.value = { ...this.kind.nothing(), ver: 0, by: '' };
  }

  /** The one the others are in time with: where it is, to everyone, every few seconds (clocks drift, and the first
   * guess of the network's delay may be off); `now`: at once. */
  report(where: Record<string, unknown>, now = false): void {
    const t = performance.now();
    if (!now && t - this.reportedAt < REPORT_MS) return;
    this.reportedAt = t;
    this.host.send(
      { t: `${this.kind.name}-at`, ver: this.now.peek().ver, which: this.which, ...where },
      undefined,
      true,
    );
  }

  /** A report about the state as it is now (one that crossed a change on the way is about the state before; or about
   * the change that lost, when two made one at the same moment. A page of before 2027 says only the number), made just
   * now: one that waited for a network that was gone says where they were then, and a newer one follows. */
  isCurrent(msg: Record<string, unknown>): boolean {
    if (msg.heldUp) return false;
    return Number(msg.ver) === this.now.peek().ver && (msg.which === undefined || msg.which === this.which);
  }

  /** Which change it is as it is now: two people who change it at the same moment give it the same number. */
  get which(): string {
    const { ver, by, run } = this.now.peek();
    return `${ver} ${by} ${run ?? 0}`;
  }

  /** The name of someone here ('' : this side itself, or someone who left). */
  nameOf(id: string): string {
    return this.host.peers().find((p) => p.id === id)?.info.name ?? '';
  }
}

/** Each side ends a track by itself, a moment sooner or later. With more than this left here (s), it is not that. */
const ALONE_S = 10;

/** It plays here, and has come to its end for someone else: this side slept meanwhile, and would play on alone. (Its
 * real end, as this side knows it: a player may be wrong about its length.) */
export function aloneHere(here: Timeline, there: { playing: boolean; pos: number } | null): boolean {
  if (!here.playing || !there || there.playing || !(here.duration > 0) || there.pos < here.duration - 1) return false;
  return (here.duration - timelinePos(here, performance.now())) / here.rate > ALONE_S;
}

/** A start may be this far ahead: the longest count-in there is (12 beats at 20 a minute), and its lead. */
export const MAX_LEAD_MS = 12 * 3000 + 2000;

/** A timeline as a message says it: where it is as the message leaves, or how long until it starts. */
export function leaving(tl: Timeline): { pos: number; lead: number } {
  const now = performance.now();
  const lead = tl.playing ? Math.max(0, tl.anchor - now) : 0;
  return { pos: lead > 0 || !tl.playing ? tl.pos : timelinePos(tl, now), lead: Math.round(lead) };
}

/** The moment, on this side's clock, that a message with this `lead` speaks of (sent so long ago: `sentAgo`). */
export function arriving(lead: unknown, agoMs: number): number {
  return performance.now() + Math.max(0, Math.min(MAX_LEAD_MS, Number(lead) || 0)) - agoMs;
}
