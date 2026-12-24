// What the hand on the score is doing: one thing at a time, on the sheet where it began.
//
//            pen or highlighter down                    lifted; the page was turned
//    idle ───────────────────────────► drawing ──────────────────────────────────────► idle   the stroke is kept
//     │ └──── eraser down ───────────► erasing ───────────── the same ───────────────► idle   what it touched goes
//     └────── text tool down ────────► typing ─── Enter; it loses the focus; same ───► idle   the words are kept
//                                        └─────── Escape ──────────────────────────────► idle   nothing is
//
// A finger that the browser takes over a moment after it came down was the first of two that zoom: nothing is kept.
//
// The score itself changing under the hand (another one opened, closed for everyone) ends any of them with nothing
// kept: it would land on music it was not meant for. What comes from another finger meanwhile (a resting palm, a
// second person on the same tablet) is not part of it.

import { signal } from '@preact/signals';
import {
  MARKER_WIDTH,
  MAX_NOTE,
  onText,
  PEN_WIDTH,
  quantize,
  simplify,
  touches,
  type Ink,
  type InkTool,
  type Stroke,
  type TextNote,
} from './ink-core.ts';

/** the page the hand is over, as it is shown */
export interface Sheet {
  score: string | null;
  page: number;
  /** its height over its width */
  aspect: number;
  /** how wide it is (px) */
  width: number;
}

export interface Point {
  x: number;
  y: number;
}

export type GestureState =
  | { at: 'idle' }
  | { at: 'drawing'; sheet: Sheet; pointer: number; pen: boolean; since: number; stroke: Stroke }
  | { at: 'erasing'; sheet: Sheet; pointer: number; pen: boolean; since: number; taken: Set<string>; last: Point }
  | { at: 'typing'; sheet: Sheet; pointer: number; pen: boolean; since: number; note: TextNote };

export interface GestureHost {
  /** who draws, and with what colour */
  selfId(): string;
  color(): string;
  newId(): string;
  /** the finished ink */
  ink(): Ink[];
  add(k: Ink): void;
  erase(ids: string[]): void;
  /** the stroke has grown (the same object each time) */
  drawing(s: Stroke): void;
  /** a stroke the others may have seen growing is not kept */
  drop(s: Stroke): void;
  /** the stroke being drawn, or what is left of the finished ink, looks different now */
  paint(what: 'stroke' | 'ink'): void;
}

/** the eraser's radius, in page widths; and on a small page never less than this (px): a finger is no finer */
const ERASER = 0.012;
const FINGER = 8;
const radius = (sheet: Sheet): number => Math.max(ERASER, FINGER / sheet.width);
/** a stroke this long (numbers: two a point) goes on as the next one: each is sent whole, and a message has a limit */
const LONGEST = 4000;
/** two fingers that zoom come down within this (ms): the first is known for one of them only then */
const TWO_FINGERS_MS = 600;

const IDLE: GestureState = { at: 'idle' };

export class InkGesture {
  /** (a stroke's points, what is erased and where the eraser was last change inside it: `paint` says when) */
  readonly now = signal<GestureState>(IDLE);

  constructor(private host: GestureHost) {}

  /** The hand comes down on the page (false: it is not part of what is going on). */
  down(o: {
    pointer: number;
    pen?: boolean;
    tool: InkTool | 'eraser' | 'text';
    sheet: Sheet;
    at: Point;
    /** when, on the clock of cancel() (ms) */
    time?: number;
  }): boolean {
    this.look(o.sheet);
    const g = this.now.peek();
    // a palm that lay down first is not what is meant once the pen touches
    if ((g.at === 'drawing' || g.at === 'erasing') && o.pen && !g.pen) this.giveUp();
    else if (g.at === 'typing') this.finish();
    if (this.now.peek().at !== 'idle') return false;
    const { sheet, pointer, at, tool } = o;
    const by = { sheet, pointer, pen: !!o.pen, since: o.time ?? -Infinity };
    const base = { id: this.host.newId(), by: this.host.selfId(), page: sheet.page, color: this.host.color() };
    if (tool === 'text') {
      this.now.value = { at: 'typing', ...by, note: { ...base, ...at, text: '' } };
    } else if (tool === 'eraser') {
      this.now.value = { at: 'erasing', ...by, taken: new Set(), last: at };
      this.wipe(at);
    } else {
      const width = tool === 'marker' ? MARKER_WIDTH : PEN_WIDTH;
      const stroke = { ...base, tool, width, pts: [at.x, at.y] };
      this.now.value = { at: 'drawing', ...by, stroke };
      this.host.paint('stroke');
    }
    return true;
  }

  /** It moves, through these points. */
  move(pointer: number, points: Point[], sheet: Sheet): void {
    this.look(sheet);
    const g = this.now.peek();
    if (g.at === 'erasing' && g.pointer === pointer) for (const p of points) this.wipe(p);
    if (g.at !== 'drawing' || g.pointer !== pointer) return;
    for (const p of points) g.stroke.pts.push(p.x, p.y);
    if (g.stroke.pts.length > LONGEST) {
      this.host.add(finished(g.stroke));
      this.now.value = { ...g, stroke: { ...g.stroke, id: this.host.newId(), pts: g.stroke.pts.slice(-2) } };
    } else this.host.drawing(g.stroke);
    this.host.paint('stroke');
  }

  /** The browser or the system took it over: for a zoom with two fingers, a scroll, a call. */
  cancel(pointer: number, sheet: Sheet, time: number): void {
    this.look(sheet);
    const g = this.now.peek();
    if (g.at === 'idle' || g.pointer !== pointer) return;
    if (!g.pen && time - g.since < TWO_FINGERS_MS) this.giveUp();
    else this.up(pointer, sheet);
  }

  /** It is lifted. */
  up(pointer: number, sheet: Sheet): void {
    this.look(sheet);
    const g = this.now.peek();
    if ((g.at === 'drawing' || g.at === 'erasing') && g.pointer === pointer) this.finish();
  }

  /** The words so far. */
  type(text: string): void {
    const g = this.now.peek();
    if (g.at === 'typing') g.note.text = text;
  }

  /** What is shown now: whatever was being done on another page ends there. */
  look(sheet: Sheet): void {
    const g = this.now.peek();
    if (g.at === 'idle') return;
    if (g.sheet.score !== sheet.score) this.giveUp();
    else if (g.sheet.page !== sheet.page) this.finish();
  }

  /** Over, and kept. `note`: only if that is what is being typed (a box that closes loses its focus afterwards). */
  finish(note?: string): void {
    const g = this.now.peek();
    if (note !== undefined && !(g.at === 'typing' && g.note.id === note)) return;
    this.now.value = IDLE;
    if (g.at === 'drawing') {
      this.host.add(finished(g.stroke));
      this.host.paint('stroke');
    } else if (g.at === 'erasing') {
      if (g.taken.size) this.host.erase([...g.taken]);
    } else if (g.at === 'typing') {
      const text = g.note.text.trim().slice(0, MAX_NOTE);
      if (text) this.host.add({ kind: 'text', ...g.note, text });
    }
  }

  /** Over, and nothing of it is kept. */
  giveUp(): void {
    const g = this.now.peek();
    this.now.value = IDLE;
    if (g.at === 'drawing') {
      this.host.drop(g.stroke);
      this.host.paint('stroke');
    } else if (g.at === 'erasing') this.host.paint('ink');
  }

  /** The eraser goes there, over all that lies between: a hand at ordinary speed is seen every 10 or 20 px only. */
  private wipe(to: Point): void {
    const g = this.now.peek();
    if (g.at !== 'erasing') return;
    const { last, sheet, taken } = g;
    g.last = to;
    const before = taken.size;
    const steps = Math.max(1, Math.ceil(Math.hypot(to.x - last.x, (to.y - last.y) * sheet.aspect) / radius(sheet)));
    const here = this.host.ink().filter((k) => k.page === sheet.page && !taken.has(k.id));
    for (let i = 1; i <= steps; i++) {
      const p = { x: last.x + ((to.x - last.x) * i) / steps, y: last.y + ((to.y - last.y) * i) / steps };
      for (const k of here) if (!taken.has(k.id) && under(k, p, sheet)) taken.add(k.id);
    }
    if (taken.size > before) this.host.paint('ink');
  }
}

const finished = (s: Stroke): Stroke => ({ ...s, pts: quantize(simplify(s.pts)) });

/** The eraser is on it. */
const under = (k: Ink, p: Point, sheet: Sheet): boolean =>
  k.kind === 'text'
    ? onText(k as TextNote, p.x, p.y, radius(sheet), sheet.aspect, sheet.width)
    : touches(k as Stroke, p.x, p.y, radius(sheet), sheet.aspect);
