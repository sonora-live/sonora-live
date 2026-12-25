// The shared score, large on the stage with the cameras beside it: the same page for everyone, and ink on it — a
// pen, a highlighter, a word — each person in their own colour, seen while it is drawn (with their name at the pen's
// tip). Zoom and scrolling are one's own; the page is shared.

import { computed, effect, signal } from '@preact/signals';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Eraser,
  FileText,
  Upload,
  Hand,
  Highlighter,
  Maximize2,
  Minus,
  PenLine,
  Plus,
  Redo2,
  Type,
  Undo2,
  X,
} from 'lucide-preact';
import { session } from '../app/session.ts';
import { t } from '../app/i18n.ts';
import { log } from '../app/log.ts';
import { isEnter, isEscape, takesTouches } from './common.tsx';
import { drawStroke, drawText, INK_COLORS, MAX_NOTE, ownColor, type Stroke, type TextNote } from '../media/ink-core.ts';
import { InkGesture } from '../media/ink-gesture.ts';
import { pixelRatio } from '../media/canvas-size.ts';
import { newId } from '../app/chat.ts';
import { afterPress, focused, pressedWithSpace, typesText } from './keys.ts';
import { onTop, tool, writing } from './state.ts';
import { HeldNote } from './Host.tsx';
import { CannotOpen } from './CannotOpen.tsx';
import { Recent } from './Library.tsx';
import {
  inWindow,
  isLargest,
  isWhole,
  larger,
  pageWidth,
  smaller,
  type PageSize,
  type WindowSeen,
} from './score-size-core.ts';

const score = session.score;

/** the colour picked by hand (null: one's own, see myColor) */
const color = signal<string | null>(null);
const size = signal<PageSize>('auto');
/** hidden here by hand (until another score is opened) */
export const scoreHidden = signal(false);

export const scoreShown = computed(() => !!score.shared.value.id && !scoreHidden.value);

function myColor(): string {
  return color.value ?? ownColor(session.selfId, session.before(), score.ink.value);
}

/** (of INK_COLORS, in their order) */
const inkNames = () => [t('Red'), t('Blue'), t('Green'), t('Orange'), t('Purple'), t('Black')];

/** names by id, for the live pen's label */
function nameOf(id: string): string {
  if (id === session.selfId) return session.self.peek().name;
  return session.peers.peek().find((p) => p.id === id)?.info.name ?? '';
}

/** the field a score is being picked with. Kept: Safari forgets one that nothing refers to, and with it the file that is
 * being looked for */
let picking: HTMLInputElement | null = null;

/** Pick a PDF or a picture to share (from the strip's Score chip). */
export function pickScore(): void {
  const input = document.createElement('input');
  picking = input;
  input.type = 'file';
  input.accept = 'application/pdf,.pdf,image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp';
  input.onchange = () => {
    if (picking === input) picking = null;
    const f = input.files?.[0];
    if (f && score.load(f)) scoreHidden.value = false;
  };
  input.click();
}

/** The strip's score panel while no score is open: a file, or one used before. */
export function ScorePicker() {
  const can = session.mayChange.value;
  return (
    <div class="tool score-pick" data-testid="score-pick">
      <HeldNote />
      <div class="tool-row">
        <FileText size={18} class="track-ico" />
        <span class="muted grow">
          {t('No score open. A PDF or a photo of the page: everyone sees it, and can write on it.')}
        </span>
        {can && (
          <button class="btn btn-sm btn-ghost" onClick={pickScore} data-testid="score-open">
            <Upload size={15} /> {t('Open a score')}
          </button>
        )}
      </div>
      {can && (
        <Recent
          kind="score"
          onOpen={(f) => {
            if (score.load(f)) scoreHidden.value = false;
          }}
        />
      )}
    </div>
  );
}

/** what the page is made of on the screen, back to front (the page, the finished ink, the strokes being drawn), and how
 * often any of it was drawn again */
interface Shown {
  layers: HTMLCanvasElement[];
  drawn: number;
}
let shown: Shown | null = null;
let flat: { canvas: HTMLCanvasElement; of: Shown; drawn: number } | null = null;
/** more than a recording shows of it */
const FLAT_PIXELS = 3e6;

const drawnAgain = () => {
  if (shown) shown.drawn++;
};

function flatCanvas(): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.addEventListener('contextrestored', () => (flat = null));
  return c;
}

/** One picture of the page with its ink (the recording draws it as the large view, many times a second: it is put
 * together again only when something on it changed). */
export function scoreFrame(): HTMLCanvasElement | null {
  const [page] = shown?.layers ?? [];
  if (!shown || !page.width || !score.doc.peek()) return null;
  if (flat?.of === shown && flat.drawn === shown.drawn) return flat.canvas;
  const canvas = flat?.canvas ?? flatCanvas();
  flat = { canvas, of: shown, drawn: shown.drawn };
  const k = Math.min(1, Math.sqrt(FLAT_PIXELS / (page.width * page.height)));
  canvas.width = Math.round(page.width * k);
  canvas.height = Math.round(page.height * k);
  const g = canvas.getContext('2d')!;
  g.imageSmoothingQuality = 'high';
  for (const c of shown.layers) if (c.width && c.height) g.drawImage(c, 0, 0, canvas.width, canvas.height);
  return canvas;
}

session.recorder.extraPicture = scoreFrame;

// a new score shows again, here too
let lastScore: string | null = null;
effect(() => {
  const id = score.shared.value.id;
  if (id && id !== lastScore) scoreHidden.value = false;
  lastScore = id;
});

/** the page shown, of the score that is open */
function pageShown(): number {
  return Math.min(score.shared.value.page, Math.max(0, (score.doc.value?.pages ?? 0) - 1));
}

/** A canvas ready to draw on: w × h on the screen, and empty. */
function blank(c: HTMLCanvasElement, w: number, h: number) {
  const ratio = pixelRatio(w, h);
  const pw = Math.round(w * ratio);
  const ph = Math.round(h * ratio);
  if (c.width !== pw || c.height !== ph) {
    c.width = pw;
    c.height = ph;
  }
  const g = c.getContext('2d')!;
  g.clearRect(0, 0, pw, ph);
  return { g, pw, ph, ratio };
}

/** The page is white where nothing is printed: is it there at all? */
function isGone(c: HTMLCanvasElement): boolean {
  return c.width > 0 && c.getContext('2d')!.getImageData(0, 0, 1, 1).data[3] === 0;
}

const NONE = new Set<string>();

export function ScoreView() {
  const s = score.shared.value;
  const doc = score.doc.value;
  const failed = score.failed.value;
  const incoming = score.incoming.value;
  const can = session.mayChange.value;
  const pages = doc?.pages ?? 0;
  const page = pageShown();
  const wrap = useRef<HTMLDivElement>(null);
  const pageCanvas = useRef<HTMLCanvasElement>(null);
  const inkCanvas = useRef<HTMLCanvasElement>(null);
  const liveCanvas = useRef<HTMLCanvasElement>(null);
  const [box, setBox] = useState({ w: 0, h: 0, tallest: 0 });
  const [, setMeasured] = useState(0);
  const [paletteOpen, setPaletteOpen] = useState(false);
  // the colours are put away by a press anywhere else (another tool, the page), by Escape, and with their page
  useLayoutEffect(() => {
    if (!paletteOpen) return;
    const press = (e: PointerEvent) => {
      if (!(e.target as Element).closest('.score-color-wrap')) setPaletteOpen(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setPaletteOpen(false);
      // (the pen is still wanted: the next Escape puts it away)
      e.stopPropagation();
    };
    window.addEventListener('pointerdown', press, true);
    window.addEventListener('keydown', key, true);
    onTop.value = () => setPaletteOpen(false);
    return () => {
      onTop.value = null;
      window.removeEventListener('pointerdown', press, true);
      window.removeEventListener('keydown', key, true);
    };
  }, [paletteOpen]);
  useEffect(() => setPaletteOpen(false), [page]);
  /** the page in the picture: a scan takes a second or two to be drawn, and until then it is the one before (or that it
   * could not be drawn); and how often drawing was asked for again */
  const [paper, setPaper] = useState<{ doc: unknown; page: number; failed: boolean } | null>(null);
  const [again, setAgain] = useState(0);
  const paint = useRef({ ink: () => {}, stroke: () => {} });
  const hand = useMemo(
    () =>
      new InkGesture({
        selfId: () => session.selfId,
        color: myColor,
        newId,
        ink: () => score.ink.peek(),
        add: (k) => {
          score.add(k);
          // (at once: the stroke under the pen is taken away now)
          paint.current.ink();
        },
        erase: (ids) => score.erase(ids),
        drawing: (k) => score.drawing(k),
        drop: (k) => score.drop(k),
        paint: (what) => paint.current[what](),
      }),
    [],
  );
  const doing = hand.now.value;

  // the space the page has
  const win = useRef<WindowSeen | null>(null);
  /** how large what is seen of it was then */
  const view = useRef({ w: 0, h: 0 });
  const measure = () => {
    const el = wrap.current!;
    view.current = { w: el.clientWidth, h: el.clientHeight };
    const { clientWidth, clientHeight } = document.documentElement;
    const keyboard = matchMedia('(pointer: coarse)').matches && typesText(focused());
    const typing = { keyboard, note: !!writing.peek() };
    const { h, tallest } = (win.current = inWindow(win.current, clientWidth, clientHeight, el.clientHeight, typing));
    setBox((b) =>
      b.w === el.clientWidth && b.h === h && b.tallest === tallest ? b : { w: el.clientWidth, h, tallest },
    );
    seeWords(el);
  };
  /** The keyboard is out, or the device was turned: what one writes stays in sight. */
  const seeWords = (el: HTMLElement) => {
    const field = el.querySelector('.score-text')?.getBoundingClientRect();
    const seen = el.getBoundingClientRect();
    if (field && field.bottom > seen.bottom) el.scrollTop += field.bottom - seen.bottom + 8;
  };
  useLayoutEffect(() => {
    const ro = new ResizeObserver(measure);
    ro.observe(wrap.current!);
    return () => ro.disconnect();
  }, []);

  // what is around the score makes room for the words, and comes back when the press that ends them is over
  const note = doing.at === 'typing' ? doing.note.id : null;
  useLayoutEffect(() => {
    if (!note) return;
    writing.value = note;
    return () =>
      afterPress(() => {
        if (writing.peek() === note) writing.value = null;
      });
  }, [note]);
  // (what opened beside the page meanwhile counts from now on)
  const wrote = writing.value;
  useLayoutEffect(measure, [wrote]);

  const mine = myColor();
  const aspect = doc ? doc.aspect(page) : 1.414;
  const width = pageWidth(size.value, box, aspect);
  const height = Math.round(width * aspect);
  const entire = isWhole(size.value, box, aspect);

  // made larger or smaller, it stays where one is reading: the same line at the top
  const place = useRef({ x: 0.5, y: 0, width });
  const scrolled = () => {
    const el = wrap.current!;
    // (the device was just turned, and the page not yet: nobody scrolled, the browser ran out of page)
    if (el.clientWidth !== view.current.w || el.clientHeight !== view.current.h) return;
    const { x, y, width } = place.current;
    // (all of it is seen, on a phone turned upright: that is no place, and where one was reading is found again)
    place.current = {
      x: el.scrollWidth > el.clientWidth ? (el.scrollLeft + el.clientWidth / 2) / width : x,
      y: el.scrollHeight > el.clientHeight ? el.scrollTop / width : y,
      width,
    };
  };
  useLayoutEffect(() => {
    const el = wrap.current;
    const was = place.current;
    place.current = { ...was, width };
    if (!el) return;
    el.scrollTop = was.y * width;
    el.scrollLeft = was.x * width - el.clientWidth / 2;
    seeWords(el);
    // (turned and back, a page of the same width was seen whole in between, and is at its top)
  }, [width, box.h]);

  // the ink goes with the picture, and nobody writes on a page that is not there yet
  const seen = paper && paper.doc === doc ? paper.page : null;
  const turning = seen !== page;
  // a new page is read from its top
  useLayoutEffect(() => {
    place.current.y = 0;
    if (wrap.current) wrap.current.scrollTop = 0;
  }, [doc, seen]);

  // a page of another shape than the first one is shown as it is once it is measured; the next one is made ready
  useEffect(() => {
    if (!doc) return;
    let on = true;
    void doc
      .measure(page)
      .then(() => {
        if (on && doc.aspect(page) !== aspect) setMeasured((n) => n + 1);
        if (on && page + 1 < doc.pages) return doc.measure(page + 1);
      })
      .catch(() => {});
    return () => {
      on = false;
    };
  }, [doc, page]);

  useEffect(() => {
    const c = pageCanvas.current;
    if (!doc || !c) return;
    let on = true;
    doc.render(page, c, width).then(
      (drew) => {
        if (on && drew)
          setPaper((p) => (p?.doc === doc && p.page === page && !p.failed ? p : { doc, page, failed: false }));
        drawnAgain();
      },
      (e) => {
        log('score: page could not be drawn', page + 1, e);
        if (!on) return;
        // not the page before under this one's number
        c.width = c.height = 0;
        setPaper({ doc, page, failed: true });
      },
    );
    return () => {
      on = false;
    };
  }, [doc, page, width, again]);

  // two layers of ink: the finished one, drawn again when it changes; and above it what is being drawn now, by anyone,
  // many times a second (on a score full of ink, drawing all of it for each move made the pen lag)
  const ink = score.ink.value;
  const live = score.live.value;
  paint.current = {
    ink: () => {
      if (!inkCanvas.current) return;
      const { g, pw, ph } = blank(inkCanvas.current, width, height);
      const now = hand.now.peek();
      const taken = now.at === 'erasing' ? now.taken : NONE;
      for (const k of score.ink.peek()) {
        if (k.page !== seen || taken.has(k.id)) continue;
        if (k.kind === 'text') drawText(g, k as TextNote, pw, ph);
        else drawStroke(g, k as Stroke, pw, ph);
      }
      drawnAgain();
    },
    stroke: () => {
      if (!liveCanvas.current) return;
      const { g, pw, ph, ratio } = blank(liveCanvas.current, width, height);
      for (const k of score.live.peek()) {
        if (k.page !== seen) continue;
        drawStroke(g, k, pw, ph);
        penLabel(g, k, pw, ph, ratio);
      }
      const now = hand.now.peek();
      if (now.at === 'drawing' && now.stroke.page === seen) drawStroke(g, now.stroke, pw, ph);
      drawnAgain();
    },
  };
  useLayoutEffect(() => paint.current.ink(), [ink, seen, width, height]);
  useLayoutEffect(() => paint.current.stroke(), [live, seen, width, height]);

  useEffect(() => {
    const layers = [pageCanvas.current!, inkCanvas.current!, liveCanvas.current!];
    shown = { layers, drawn: 0 };
    // The graphics were reset (their driver started again, the laptop slept): each canvas comes back empty, and says so.
    // Safari does not say it: there it is looked at when one comes back to the page.
    const anew = () => {
      score.doc.peek()?.letGo();
      setAgain((n) => n + 1);
    };
    const redraw = [anew, () => paint.current.ink(), () => paint.current.stroke()];
    const look = () => {
      if (!document.hidden && isGone(layers[0])) for (const f of redraw) f();
    };
    layers.forEach((c, i) => c.addEventListener('contextrestored', redraw[i]));
    document.addEventListener('visibilitychange', look);
    return () => {
      shown = null;
      document.removeEventListener('visibilitychange', look);
      // hidden here: the memory is for the others' pictures meanwhile
      score.doc.peek()?.letGo();
    };
  }, []);

  // ------------------------------------------------------------------------------------------- the hand on the page

  /** as it is at this moment (another one may be on its way to the screen) */
  const sheet = () => {
    const page = score.doc.peek() ? pageShown() : 0;
    return { score: score.shared.peek().id, page, aspect: score.doc.peek()?.aspect(page) ?? aspect, width };
  };
  // the page is turned, or the score replaced, under the hand; or it is hidden here
  useEffect(() => hand.look(sheet()), [s.id, page]);
  useEffect(
    () => () => {
      hand.look(sheet());
      hand.finish();
    },
    [],
  );

  const points = (events: PointerEvent[]) => {
    const r = liveCanvas.current!.getBoundingClientRect();
    return events.map((e) => ({ x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height }));
  };

  const down = (e: PointerEvent) => {
    const tl = tool.value;
    if (tl === 'view' || e.button > 0 || turning) return;
    e.preventDefault();
    const [at] = points([e]);
    const by = { pointer: e.pointerId, pen: e.pointerType === 'pen', time: e.timeStamp };
    const began = hand.down({ ...by, tool: tl, sheet: sheet(), at });
    if (began && tl !== 'text') (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };

  const move = (e: PointerEvent) => {
    if (hand.now.peek().at === 'idle') return;
    // lifted already (a menu took the release: Control and a click on a Mac): nothing draws, or wipes, by itself
    if (!e.buttons) return up(e);
    // every point the pen passed (a fast stroke stays smooth)
    const passed = e.getCoalescedEvents?.() ?? [];
    hand.move(e.pointerId, points(passed.length ? passed : [e]), sheet());
  };

  const up = (e: PointerEvent) => hand.up(e.pointerId, sheet());
  const cancel = (e: PointerEvent) => hand.cancel(e.pointerId, sheet(), e.timeStamp);

  return (
    <section class="score" data-testid="score" aria-label={t('Score: {name}', { name: s.name })}>
      <div class="score-bar" role="toolbar" aria-label={t('Score tools')}>
        {/* a single page (a photo): no pages to turn */}
        <div class="score-group" hidden={pages === 1}>
          <button
            class="icon-btn sm"
            onClick={() => score.turn(-1)}
            disabled={!can || page <= 0}
            aria-label={t('Previous page')}
            title={t('Previous page')}
          >
            <ChevronLeft size={18} />
          </button>
          <span class="score-page-pick">
            <span class="score-page" data-testid="score-page">
              {pages ? t('{n} of {total}', { n: page + 1, total: pages }) : '…'}
            </span>
            {/* a method book: straight to page 45 */}
            {pages > 2 && (
              <select
                value={String(page)}
                disabled={!can}
                aria-label={t('Go to page')}
                title={t('Go to page')}
                // (reached with the keys in a bar that is scrolled: all of it is to be seen)
                onFocus={(e) =>
                  (e.currentTarget as HTMLElement).scrollIntoView({ block: 'nearest', inline: 'nearest' })
                }
                onChange={(e) => {
                  const list = e.currentTarget as HTMLSelectElement;
                  score.setPage(Number(list.value));
                  // (clicked, it leaves the arrow keys to the score again)
                  if (!pressedWithSpace(list)) list.blur();
                }}
              >
                {Array.from({ length: pages }, (_, i) => (
                  <option value={String(i)}>{i + 1}</option>
                ))}
              </select>
            )}
          </span>
          <button
            class="icon-btn sm"
            onClick={() => score.turn(1)}
            disabled={!can || page >= pages - 1}
            aria-label={t('Next page')}
            title={t('Next page')}
          >
            <ChevronRight size={18} />
          </button>
        </div>
        <div class="score-group tools">
          {(
            [
              ['view', Hand, t('Scroll and zoom')],
              ['pen', PenLine, t('Pen')],
              ['marker', Highlighter, t('Highlighter')],
              ['text', Type, t('Text')],
              ['eraser', Eraser, t('Eraser')],
            ] as const
          ).map(([id, Icon, label]) => (
            <button
              class={`icon-btn sm ${tool.value === id ? 'on' : ''}`}
              aria-pressed={tool.value === id}
              aria-label={label}
              title={label}
              onClick={() => (tool.value = id)}
              data-testid={`ink-${id}`}
            >
              <Icon size={17} />
            </button>
          ))}
          {/* one swatch, the palette under it */}
          <span class="score-color-wrap">
            <button
              class="icon-btn sm"
              aria-label={t('Ink colour')}
              title={t('Ink colour')}
              aria-expanded={paletteOpen}
              onClick={() => setPaletteOpen(!paletteOpen)}
              data-testid="ink-color"
            >
              <i class="swatch" style={`--c:${mine}`} />
            </button>
            {paletteOpen && (
              <span class="score-colors" role="radiogroup" aria-label={t('Ink colour')}>
                {INK_COLORS.map((c, i) => (
                  <button
                    role="radio"
                    aria-checked={mine === c}
                    aria-label={inkNames()[i]}
                    title={inkNames()[i]}
                    class="swatch"
                    style={`--c:${c}`}
                    onClick={() => {
                      color.value = c;
                      if (tool.value === 'view' || tool.value === 'eraser') tool.value = 'pen';
                      setPaletteOpen(false);
                    }}
                  />
                ))}
              </span>
            )}
          </span>
        </div>
        <div class="score-group">
          <button
            class="icon-btn sm"
            onClick={() => score.undo()}
            disabled={!score.canUndo.value}
            aria-label={t('Undo')}
            title={t('Undo')}
            data-testid="ink-undo"
          >
            <Undo2 size={17} />
          </button>
          <button
            class="icon-btn sm"
            onClick={() => score.redo()}
            disabled={!score.canRedo.value}
            aria-label={t('Redo')}
            title={t('Redo')}
          >
            <Redo2 size={17} />
          </button>
          <button
            class="icon-btn sm hide-xs"
            onClick={() => (size.value = smaller(size.peek(), box, aspect))}
            disabled={entire}
            aria-label={t('Zoom out')}
            title={t('Zoom out')}
          >
            <Minus size={17} />
          </button>
          <button
            class="icon-btn sm hide-xs"
            onClick={() => (size.value = larger(size.peek(), box, aspect))}
            disabled={isLargest(size.value, box, aspect)}
            aria-label={t('Zoom in')}
            title={t('Zoom in')}
          >
            <Plus size={17} />
          </button>
          {/* (always there: when it came and went, it pushed "+" from under the finger, and undid the next press on it) */}
          <button
            class={`icon-btn sm ${size.value === 'auto' ? 'hide-xs' : ''}`}
            onClick={() => (size.value = 'whole')}
            disabled={entire}
            aria-label={t('The whole page')}
            title={t('The whole page')}
          >
            <Maximize2 size={16} />
          </button>
          <button
            class="icon-btn sm"
            onClick={() => void score.save()}
            disabled={!score.file.value || score.saving.value}
            aria-label={score.saving.value ? t('Saving…') : t('Save with the annotations (PDF)')}
            title={score.saving.value ? t('Saving…') : t('Save with the annotations (PDF)')}
            data-testid="score-save"
          >
            {score.saving.value ? <span class="spinner" /> : <Download size={17} />}
          </button>
          <button
            class="icon-btn sm"
            onClick={() => (can ? score.close() : (scoreHidden.value = true))}
            aria-label={can ? t('Close the score for everyone') : t('Hide the score')}
            title={can ? t('Close the score for everyone') : t('Hide the score')}
            data-testid="score-close"
          >
            <X size={17} />
          </button>
        </div>
      </div>
      <HeldNote />
      <CannotOpen id={s.id} what="score" here={!!doc} />
      <div class={`score-scroll tool-${tool.value}`} ref={wrap} onScroll={scrolled}>
        {!doc && (
          <div class="score-wait">
            {failed
              ? score.locked.value
                ? t('This PDF asks for a password. Save a copy without it (print it to a PDF), and open that.')
                : t('This file could not be opened.')
              : incoming
                ? t('Receiving {name}… {pct}%', { name: incoming.name, pct: Math.round(incoming.progress * 100) })
                : score.file.value
                  ? t('Opening {name}…', { name: s.name })
                  : t('Waiting for the score…')}
            {failed && !score.locked.value && (
              <p>
                <button class="btn btn-sm" onClick={() => score.retry()} data-testid="score-retry">
                  {t('Try again')}
                </button>
              </p>
            )}
          </div>
        )}
        {!turning && paper?.failed && (
          <div class="score-wait score-undrawn" role="alert">
            {t('This page could not be shown.')}
            <p>
              <button class="btn btn-sm" onClick={() => setAgain(again + 1)} data-testid="score-redraw">
                {t('Try again')}
              </button>
            </p>
          </div>
        )}
        <div
          class={`score-page-box ${turning ? 'turning' : ''}`}
          style={doc ? `width:${width}px;height:${height}px` : 'display:none'}
        >
          {/* (0: nothing is on it yet, which is how the recording knows; its size comes with the page) */}
          <canvas
            ref={pageCanvas}
            width={0}
            height={0}
            class="score-canvas"
            style={`width:${width}px;height:${height}px`}
          />
          <canvas ref={inkCanvas} class="score-canvas" style={`width:${width}px;height:${height}px`} />
          <canvas
            ref={liveCanvas}
            class="score-ink"
            {...takesTouches}
            style={`width:${width}px;height:${height}px`}
            onPointerDown={down}
            onPointerMove={move}
            onPointerUp={up}
            onPointerCancel={cancel}
            data-testid="score-ink"
          />
          {doing.at === 'typing' && (
            <textarea
              key={doing.note.id}
              class="score-text"
              maxLength={MAX_NOTE}
              style={`--x:${doing.note.x * width}px;top:${doing.note.y * height}px;color:${doing.note.color}`}
              placeholder={t('Type, then Enter')}
              ref={(el) => {
                if (el) setTimeout(() => el.focus(), 0);
              }}
              onInput={(e) => hand.type((e.currentTarget as HTMLTextAreaElement).value)}
              onKeyDown={(e) => {
                if (isEnter(e) && !e.shiftKey) {
                  e.preventDefault();
                  hand.finish(doing.note.id);
                  // (in Japanese, Chinese and Korean it closes the list of words, and the note stays)
                } else if (isEscape(e)) hand.giveUp();
              }}
              onBlur={() => hand.finish(doing.note.id)}
              data-testid="score-text"
            />
          )}
        </div>
      </div>
    </section>
  );
}

/** Whose pen it is, at its tip, while they draw. */
function penLabel(g: CanvasRenderingContext2D, s: Stroke, w: number, h: number, dpr: number): void {
  const name = nameOf(s.by);
  if (!name || s.pts.length < 2) return;
  const x = s.pts[s.pts.length - 2] * w;
  const y = s.pts[s.pts.length - 1] * h;
  const size = 12 * dpr;
  g.save();
  g.font = `600 ${size}px "Instrument Sans", system-ui, sans-serif`;
  const tw = g.measureText(name).width;
  const pad = 6 * dpr;
  g.fillStyle = s.color;
  g.globalAlpha = 0.92;
  g.beginPath();
  g.roundRect?.(x + 8 * dpr, y + 8 * dpr, tw + pad * 2, size + pad, (size + pad) / 2);
  g.fill();
  g.globalAlpha = 1;
  g.fillStyle = '#fff';
  g.textBaseline = 'middle';
  g.fillText(name, x + 8 * dpr + pad, y + 8 * dpr + (size + pad) / 2);
  g.restore();
}
