// The recording's picture: everyone's camera (and a shared screen or score, large) drawn into one frame, laid out
// as the lesson is, with names. Driven by a worker's timer: a page in the background has its own timers slowed to
// once a second, a worker's are not, so the recording keeps its frame rate when the tab is hidden.

import { firstSign } from './initials.ts';
import { canvasTrack, workerTicker } from './ticker.ts';

export interface CompSource {
  /** what to draw: a video (a camera, a screen) or a canvas (the score); none (or no picture yet): their initial */
  el: HTMLVideoElement | HTMLCanvasElement | null;
  label: string;
  /** whose it is: their tile keeps its shape while another camera of theirs starts */
  of?: string;
  /** shown large, the others beside it (a screen, a score); of several, the first */
  main?: boolean;
  /** drawn mirrored (one's own camera, as one sees it) */
  mirror?: boolean;
  /** the colour of the name's dot */
  color?: string;
}

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

const GAP = 8;
const BG = '#0f0e13';

/** the shape of a tile without a picture: an initial needs no more, and leaves the room to whoever is seen playing */
export const INITIAL = 1;
/** beside a screen or a score, the others have at least this part of the width */
const BESIDE = 0.24;

const sum = (a: number[]) => a.reduce((n, x) => n + x, 0);

/** Heights that fit into `room` together: the tallest are cut down to one height, the others stay as wanted. */
function fit(wanted: number[], room: number): number[] {
  const up = [...wanted].sort((a, b) => a - b);
  let left = room;
  for (let i = 0; i < up.length; i++) {
    const share = left / (up.length - i);
    if (up[i] > share) return wanted.map((x) => Math.min(x, share));
    left -= up[i];
  }
  return wanted;
}

/** Rows of `per` pictures, as large as they go, in the middle of the frame. */
function inRows(shapes: number[], per: number, w: number, h: number): Rect[] {
  const rows: number[][] = [];
  for (let i = 0; i < shapes.length; i += per) rows.push(shapes.slice(i, i + per));
  const heights = fit(
    rows.map((r) => (w - GAP * (r.length + 1)) / sum(r)),
    h - GAP * (rows.length + 1),
  );
  let y = (h - sum(heights) - GAP * (rows.length - 1)) / 2;
  return rows.flatMap((r, i) => {
    let x = (w - heights[i] * sum(r) - GAP * (r.length - 1)) / 2;
    const rects = r.map((shape) => {
      const rect = { x, y, w: heights[i] * shape, h: heights[i] };
      x += rect.w + GAP;
      return rect;
    });
    y += heights[i] + GAP;
    return rects;
  });
}

/** The rows in which the smallest of them is the largest (by its shorter side): nobody is a stamp because somebody else,
 * alone in a row, could be large. */
function asRows(shapes: number[], w: number, h: number): Rect[] {
  let best: Rect[] = [];
  let most = 0;
  for (let per = shapes.length; per > 0; per--) {
    const rects = inRows(shapes, per, w, h);
    const least = Math.min(...rects.map((r) => Math.min(r.w, r.h)));
    if (least > most) [best, most] = [rects, least];
  }
  return best;
}

/** One of them large, the others in what it leaves of the width (a page of a score is narrow: two phones stand beside
 * each other there). */
function beside(shapes: number[], main: number, w: number, h: number): Rect[] {
  const mw = Math.min(w * (1 - BESIDE) - 2 * GAP, (h - 2 * GAP) * shapes[main]);
  const mh = mw / shapes[main];
  const others = asRows(
    shapes.filter((_, i) => i !== main),
    w - mw - GAP,
    h,
  );
  // (all of it in the middle of the frame)
  const left = Math.min(...others.map((r) => r.x));
  const right = Math.max(...others.map((r) => r.x + r.w));
  const x = (w - mw - GAP - (right - left)) / 2;
  const rects = others.map((r) => ({ ...r, x: x + mw + GAP + r.x - left }));
  rects.splice(main, 0, { x, y: (h - mh) / 2, w: mw, h: mh });
  return rects;
}

/**
 * Where each picture goes in a w×h frame: whole, as on screen (a teacher looks at the hands, and they are at its edge),
 * so each tile has its picture's shape (width by height). One of them large (`main`; -1: none), or all in rows.
 */
export function layout(shapes: number[], main: number, w: number, h: number): Rect[] {
  return main >= 0 && shapes.length > 1 ? beside(shapes, main, w, h) : asRows(shapes, w, h);
}

export class Compositor {
  readonly canvas: HTMLCanvasElement;
  readonly stream: MediaStream;
  private g: CanvasRenderingContext2D;
  private stopTicker: (() => void) | null = null;
  private pushFrame: () => void;
  /** the shape of each person's last picture */
  private shapes = new Map<string, number>();

  constructor(
    width: number,
    height: number,
    private fps: number,
    private sources: () => CompSource[],
  ) {
    this.canvas = document.createElement('canvas');
    this.canvas.width = width;
    this.canvas.height = height;
    this.g = this.canvas.getContext('2d', { alpha: false })!;
    // frames only when drawn: the worker's tick decides the rate
    const c = canvasTrack(this.canvas, fps);
    this.pushFrame = c.frame;
    this.stream = new MediaStream([c.track]);
  }

  start(): void {
    this.draw();
    this.stopTicker = workerTicker(Math.round(1000 / this.fps), () => this.draw());
  }

  stop(): void {
    this.stopTicker?.();
    this.stopTicker = null;
    for (const t of this.stream.getTracks()) t.stop();
  }

  private draw(): void {
    const g = this.g;
    const { width: w, height: h } = this.canvas;
    g.fillStyle = BG;
    g.fillRect(0, 0, w, h);
    // a person without a picture keeps a tile (their initial); a screen or score only once it shows something
    const list = this.sources().filter((s) => !s.main || sizeOf(s).h);
    const rects = layout(
      list.map((s) => this.shape(s)),
      list.findIndex((s) => s.main),
      w,
      h,
    );
    list.forEach((s, i) => this.tile(s, rects[i]));
    this.pushFrame();
  }

  private shape(s: CompSource): number {
    const { w, h } = sizeOf(s);
    if (!s.of) return h ? w / h : INITIAL;
    if (h) this.shapes.set(s.of, w / h);
    return (s.el && this.shapes.get(s.of)) || INITIAL;
  }

  private tile(s: CompSource, r: Rect): void {
    const g = this.g;
    if (!s.el || !sizeOf(s).h) {
      this.initial(s, r);
      if (s.label) this.label(s, r);
      return;
    }
    g.save();
    roundRect(g, r, Math.min(14, r.w * 0.03));
    g.clip();
    if (s.mirror) {
      g.translate(r.x + r.w, r.y);
      g.scale(-1, 1);
      g.drawImage(s.el, 0, 0, r.w, r.h);
      g.setTransform(1, 0, 0, 1, 0, 0);
    } else {
      g.drawImage(s.el, r.x, r.y, r.w, r.h);
    }
    g.restore();
    if (s.label) this.label(s, r);
  }

  private initial(s: CompSource, r: Rect): void {
    const g = this.g;
    g.save();
    roundRect(g, r, Math.min(14, r.w * 0.03));
    g.fillStyle = '#18161d';
    g.fill();
    const rad = Math.min(r.w, r.h) * 0.16;
    g.beginPath();
    g.arc(r.x + r.w / 2, r.y + r.h / 2, rad, 0, Math.PI * 2);
    g.fillStyle = s.color ?? '#3a3445';
    g.globalAlpha = 0.85;
    g.fill();
    g.globalAlpha = 1;
    g.fillStyle = '#f2eef5';
    g.font = `600 ${Math.round(rad)}px "Instrument Sans", system-ui, sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(firstSign(s.label) || '?', r.x + r.w / 2, r.y + r.h / 2 + 1);
    g.restore();
  }

  private label(s: CompSource, r: Rect): void {
    const g = this.g;
    const size = Math.max(12, Math.round(Math.min(r.w, r.h) * 0.045));
    g.font = `600 ${size}px "Instrument Sans", system-ui, sans-serif`;
    const pad = size * 0.55;
    const dot = s.color ? size * 0.7 : 0;
    // (a long name on the narrow picture of a phone: as much of it as fits)
    const room = r.w - size * 1.2 - pad * 2 - (dot ? dot + pad * 0.6 : 0);
    let text = s.label;
    // (letter by letter: an emoji is several of a string's units)
    const letters = Array.from(text);
    while (letters.length > 1 && g.measureText(text).width > room) {
      letters.pop();
      text = `${letters.join('')}…`;
    }
    const tw = g.measureText(text).width;
    const bw = tw + pad * 2 + (dot ? dot + pad * 0.6 : 0);
    const bh = size * 1.7;
    const x = r.x + size * 0.6;
    const y = r.y + r.h - bh - size * 0.6;
    g.fillStyle = 'rgba(15, 14, 19, 0.62)';
    roundRect(g, { x, y, w: bw, h: bh }, bh / 2);
    g.fill();
    let tx = x + pad;
    if (s.color) {
      g.fillStyle = s.color;
      g.beginPath();
      g.arc(tx + dot / 2, y + bh / 2, dot / 2, 0, Math.PI * 2);
      g.fill();
      tx += dot + pad * 0.6;
    }
    g.fillStyle = '#f2eef5';
    g.textAlign = 'left';
    g.textBaseline = 'middle';
    g.fillText(text, tx, y + bh / 2 + 1);
  }
}

/** The picture's own size; nothing while there is none yet. */
function sizeOf({ el }: CompSource): { w: number; h: number } {
  if (el instanceof HTMLVideoElement) return el.readyState >= 2 ? { w: el.videoWidth, h: el.videoHeight } : NONE;
  return el?.width ? { w: el.width, h: el.height } : NONE;
}
const NONE = { w: 0, h: 0 };

function roundRect(g: CanvasRenderingContext2D, r: Rect, rad: number): void {
  g.beginPath();
  if (g.roundRect) g.roundRect(r.x, r.y, r.w, r.h, rad);
  else g.rect(r.x, r.y, r.w, r.h);
}
