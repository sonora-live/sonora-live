// What the hand on the score is doing: one thing at a time, on the sheet where it began.
//
//            pen or highlighter down                    lifted; the page was turned
//    idle ───────────────────────────► drawing ──────────────────────────────────────► idle   the stroke is kept
//     │ └──── eraser down ───────────► erasing ───────────── the same ───────────────► idle   what it touched goes
//     └────── text tool down ────────► typing ─── Enter; it loses the focus; same ───► idle   the words are kept
//                                        └─────── Escape ──────────────────────────────► idle   nothing is
//
// The score itself changing under the hand (another one opened, closed for everyone) ends any of them with nothing
// kept: it would land on music it was not meant for. What comes from another finger meanwhile (a resting palm, a
// second person on the same tablet) is not part of it.

import { signal } from '@preact/signals';
import {
  MARKER_WIDTH,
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
}

export interface Point {
  x: number;
  y: number;
}

export type GestureState =
  | { at: 'idle' }
  | { at: 'drawing'; sheet: Sheet; pointer: number; pen: boolean; stroke: Stroke }
  | { at: 'erasing'; sheet: Sheet; pointer: number; pen: boolean; taken: Set<string> }
  | { at: 'typing'; sheet: Sheet; note: TextNote };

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

/** the eraser's radius, in page widths */
const ERASER = 0.012;
/** a stroke this long (numbers: two a point) goes on as the next one: each is sent whole, and a message has a limit */
const LONGEST = 4000;

const IDLE: GestureState = { at: 'idle' };

export class InkGesture {
  /** (a stroke's points and what is erased grow inside it: `paint` says when) */
  readonly now = signal<GestureState>(IDLE);

  constructor(private host: GestureHost) {}

  /** The hand comes down on the page (false: it is not part of what is going on). */
  down(o: { pointer: number; pen?: boolean; tool: InkTool | 'eraser' | 'text'; sheet: Sheet; at: Point }): boolean {
    this.look(o.sheet);
    const g = this.now.peek();
    // a palm that lay down first is not what is meant once the pen touches
    if ((g.at === 'drawing' || g.at === 'erasing') && o.pen && !g.pen) this.giveUp();
    else if (g.at === 'typing') this.finish();
    if (this.now.peek().at !== 'idle') return false;
    const { sheet, pointer, at, tool } = o;
    const base = { id: this.host.newId(), by: this.host.selfId(), page: sheet.page, color: this.host.color() };
    if (tool === 'text') {
      this.now.value = { at: 'typing', sheet, note: { ...base, ...at, text: '' } };
    } else if (tool === 'eraser') {
      this.now.value = { at: 'erasing', sheet, pointer, pen: !!o.pen, taken: new Set() };
      this.eraseAt(at);
    } else {
      const width = tool === 'marker' ? MARKER_WIDTH : PEN_WIDTH;
      const stroke = { ...base, tool, width, pts: [at.x, at.y] };
      this.now.value = { at: 'drawing', sheet, pointer, pen: !!o.pen, stroke };
      this.host.paint('stroke');
    }
    return true;
  }

  /** It moves, through these points. */
  move(pointer: number, points: Point[], sheet: Sheet): void {
    this.look(sheet);
    const g = this.now.peek();
    if (g.at === 'erasing' && g.pointer === pointer) for (const p of points) this.eraseAt(p);
    if (g.at !== 'drawing' || g.pointer !== pointer) return;
    for (const p of points) g.stroke.pts.push(p.x, p.y);
    if (g.stroke.pts.length > LONGEST) {
      this.host.add(finished(g.stroke));
      this.now.value = { ...g, stroke: { ...g.stroke, id: this.host.newId(), pts: g.stroke.pts.slice(-2) } };
    } else this.host.drawing(g.stroke);
    this.host.paint('stroke');
  }

  /** It is lifted (or the system took it over). */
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
      const text = g.note.text.trim().slice(0, 500);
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

  private eraseAt(p: Point): void {
    const g = this.now.peek();
    if (g.at !== 'erasing') return;
    const before = g.taken.size;
    for (const k of this.host.ink())
      if (k.page === g.sheet.page && !g.taken.has(k.id) && under(k, p, g.sheet.aspect)) g.taken.add(k.id);
    if (g.taken.size > before) this.host.paint('ink');
  }
}

const finished = (s: Stroke): Stroke => ({ ...s, pts: quantize(simplify(s.pts)) });

/** The eraser is on it (a text: on its first letters). */
function under(k: Ink, p: Point, aspect: number): boolean {
  if (k.kind !== 'text') return touches(k as Stroke, p.x, p.y, ERASER, aspect);
  const n = k as TextNote;
  return p.x >= n.x - 0.01 && p.x <= n.x + 0.012 * n.text.length + 0.01 && p.y >= n.y - 0.01 && p.y <= n.y + 0.035;
}
