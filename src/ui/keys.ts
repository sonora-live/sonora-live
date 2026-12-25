// Whose key it is, and which letter. The focused element keeps the letters of the computer keyboard only where one
// types text: a slider, a list, a checkbox or a button clicked a moment ago (the track's position, "In time with",
// the file picker after choosing a track) must not take the piano's keys away until the page is clicked again.

/** Where the key was pressed. A component with its own inside (the emoji picker's search box) reports itself
 *  as `e.target` to the page: the first of the path is the element one really types in. */
export function pressedIn(e: Event): EventTarget | null {
  return e.composedPath?.()[0] ?? e.target;
}

/**
 * The letter of a key, as printed on it: 'm' is the key marked M on every layout (AZERTY has it where QWERTY has
 * the semicolon). A keyboard in another alphabet has no such key: the one at its place on QWERTY then. '' when the
 * key is not a letter.
 */
export function letterOf(e: Pick<KeyboardEvent, 'key' | 'code'>): string {
  const k = e.key.toLowerCase();
  if (/^[a-z]$/.test(k)) return k;
  return /^\p{L}$/u.test(k) && /^Key[A-Z]$/.test(e.code) ? e.code.slice(3).toLowerCase() : '';
}

const NOT_TEXT = new Set(['range', 'checkbox', 'radio', 'button', 'submit', 'reset', 'file', 'color', 'image']);

/** `t` is a place where one types text (a text field, a text area, an editable area). */
export function typesText(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  if (!el || !el.tagName) return false;
  if (el.isContentEditable || el.tagName === 'TEXTAREA') return true;
  if (el.tagName === 'INPUT') return !NOT_TEXT.has(((el as HTMLInputElement).type || 'text').toLowerCase());
  return false;
}

/** what has the focus, also inside a component with a document of its own (the emoji window's search) */
export function focused(): Element | null {
  let el = document.activeElement;
  while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
  return el;
}

/** whoever has not typed for this long has seen that the text is gone (ms) */
const PAUSE_MS = 1000;

/** Which keys are the rest of a word whose text was taken from under one's fingers (someone else turns the page one
 * writes on, or closes the score): they are no shortcuts, and no notes. Told of every key first. */
export class LeftOver {
  /** the last text a key went into, and when */
  private written: { field: Node; at: number } | null = null;
  private is: Event | null = null;

  key(e: KeyboardEvent): void {
    const on = pressedIn(e);
    if (e.key === 'Enter' || e.key === 'Escape' || e.key === 'Tab') this.written = null;
    else if (typesText(on)) this.written = { field: on as Node, at: e.timeStamp };
    // (nothing else has the keys: whoever closed it themselves is on a button now)
    else if (this.written && !this.written.field.isConnected && on === document.body) {
      const goesOn = e.timeStamp - this.written.at < PAUSE_MS;
      this.written = goesOn ? { ...this.written, at: e.timeStamp } : null;
      this.is = goesOn ? e : null;
    }
  }

  /** they looked at the screen, and go on elsewhere */
  pressed(): void {
    this.written = null;
  }

  has(e: Event): boolean {
    return this.is === e;
  }
}
const leftOver = new LeftOver();
/** `e` is the rest of a word written in a text that is gone. */
export const isLeftOver = (e: KeyboardEvent): boolean => leftOver.has(e);

/** a button of the mouse, or a finger, is on something: from there to the click that comes of it */
let pressing = false;

/**
 * Once whatever is being pressed has done what it does; now, if nothing is. A press takes the focus from a text before it
 * is a click: what goes back to its place because of that must not take the button away from under the finger.
 */
export function afterPress(then: () => void): void {
  if (!pressing) return then();
  const over = () => {
    for (const ev of OVER) window.removeEventListener(ev, over, true);
    // (the click comes right after the release)
    setTimeout(then);
  };
  for (const ev of OVER) window.addEventListener(ev, over, true);
}
/** (dragged away, a press ends without a release; and the menu of a right click keeps it to itself) */
const OVER = ['mouseup', 'dragend', 'contextmenu'] as const;

/** What the focus was brought to with the keys (not with a click), by Tab, by the arrows through a menu, or by pressing
 * something that was reached so: a message with its button takes the place of what was removed. It stays reached, also
 * when a menu gives the focus back to its button; a press of the mouse or a finger ends it. */
export class Reached {
  private all = new WeakSet<EventTarget>();
  /** what gets the focus now gets it from the keys */
  private byKeys = false;

  key(e: KeyboardEvent): void {
    const on = pressedIn(e);
    this.byKeys =
      /^(Tab|Home|End|Arrow.*)$/.test(e.key) || ((e.key === 'Enter' || e.key === ' ') && !!on && this.has(on));
  }

  pressed(): void {
    this.byKeys = false;
    this.all = new WeakSet();
  }

  focus(on: EventTarget | null): void {
    if (on && this.byKeys) this.all.add(on);
  }

  has(on: EventTarget): boolean {
    return this.all.has(on);
  }
}
const reached = new Reached();
if (typeof window !== 'undefined') {
  // (of a finger, the browser makes both of them after it is lifted, and the click with them)
  window.addEventListener('mousedown', () => (pressing = true), true);
  for (const ev of OVER) window.addEventListener(ev, () => (pressing = false), true);
  const down = (e: KeyboardEvent) => {
    reached.key(e);
    leftOver.key(e);
  };
  const pressed = () => {
    reached.pressed();
    leftOver.pressed();
  };
  window.addEventListener('keydown', down, true);
  window.addEventListener('pointerdown', pressed, true);
  window.addEventListener('focusin', (e) => reached.focus(e.target), true);
}

const PRESSED = 'button, a, summary, select, [type=checkbox], [type=radio], [role=button], [role=switch], [role=tab]';

/**
 * `t` was reached with the keys, and Space is how one presses it: it is not the pedal there, nor Play. (Reached with a
 * click, it is: `:focus-visible` does not tell, Chrome sets it at the next letter typed.)
 */
export function pressedWithSpace(t: EventTarget | null): boolean {
  return !!t && reached.has(t) && !!(t as HTMLElement).matches?.(PRESSED);
}

/** `t` uses the arrow keys itself (a slider, a list): they are not shortcuts there. (In the list of the score's pages
 * they turn the page all the same: on a Mac a list does nothing with ← and →.) */
export function usesArrows(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  if (el?.closest?.('.score-page-pick')) return false;
  return !!el && (el.tagName === 'SELECT' || (el.tagName === 'INPUT' && (el as HTMLInputElement).type === 'range'));
}
