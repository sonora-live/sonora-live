// The second tap of a double tap. Whoever comes from a computer's desktop taps everything twice, and a child taps until
// something happens. When the first tap opens, closes or moves something, the second one falls on whatever has come to
// that place, and was not meant for it: it chose "Headphones" in a menu that had just opened (and the teacher heard their
// own echo), turned the camera round, let a second person in, closed the window the first one had opened.
//
// So a press that comes at once after another, at the same place and on something else than the first, does nothing. On the
// same button it counts: "+" five times is five.
//
// (Not by the browser's own count, `event.detail`: on an iPhone or iPad it is always 1.)
// (A browser test that presses two things at one place within half a second is held back like anybody else. A key pressed
// in between tells that both were meant.)

/** as soon as this after the one before (what Windows takes for a double click) */
const SOON_MS = 500;
/** and as near */
const NEAR_PX = 24;

/** A finger comes down, or a click: when, where, and on what. */
interface Press {
  at: number;
  x: number;
  y: number;
  on: unknown;
}

export class Taps {
  /** the finger that came down for the click that is to come: it is the second at this place */
  private second: boolean | null = null;
  private last: Press | null = null;

  /** A finger comes down. Is it the second tap, and not on what the first was for? */
  touched(p: Press): boolean {
    const { last } = this;
    this.second = !!last && p.at - last.at < SOON_MS && Math.hypot(p.x - last.x, p.y - last.y) < NEAR_PX;
    return this.second && p.on !== last?.on;
  }

  /** The click. Was it not meant for what it presses? */
  clicked(p: Press): boolean {
    const { second, last } = this;
    this.second = null;
    // (no finger, no mouse: a key, or what a label does to its own field)
    if (second === null) return false;
    const stray = second && p.on !== last?.on;
    // (one taps on and on: all of it was for the first)
    this.last = stray ? { ...p, on: last?.on } : p;
    return stray;
  }

  /** A key was pressed: whatever is pressed next is meant (Escape closed a menu, say). */
  key(): void {
    this.last = null;
  }
}

const CONTROL = 'button, a, label, select, input, textarea, summary';
const press = (e: MouseEvent): Press => ({
  at: e.timeStamp,
  x: e.clientX,
  y: e.clientY,
  on: (e.target as Element | null)?.closest?.(CONTROL) ?? null,
});

let stray = false;
/** The finger that is on the screen now came down for the second tap: it does not close what the first one opened. */
export const strayTap = (): boolean => stray;

/** From now on, in this window. Before anything else listens to it. */
export function dropStrayTaps(): void {
  const taps = new Taps();
  // (the times are those of the finger: a slow phone hears of it later, and shows what the first tap did still later)
  window.addEventListener('pointerdown', (e) => (stray = taps.touched(press(e))), true);
  window.addEventListener('keydown', () => taps.key(), true);
  window.addEventListener(
    'click',
    (e) => {
      if (!taps.clicked(press(e))) return;
      e.preventDefault();
      e.stopImmediatePropagation();
    },
    true,
  );
}
