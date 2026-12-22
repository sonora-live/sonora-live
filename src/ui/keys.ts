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

let tabbing = false;
let tabbed: EventTarget | null = null;
if (typeof window !== 'undefined') {
  window.addEventListener('keydown', (e) => (tabbing = e.key === 'Tab'), true);
  window.addEventListener('pointerdown', () => (tabbing = false), true);
  window.addEventListener('focusin', (e) => (tabbed = tabbing ? e.target : null), true);
}

const PRESSED = 'button, a, summary, select, [type=checkbox], [type=radio], [role=button], [role=switch], [role=tab]';

/**
 * `t` was reached with the Tab key, and Space is how one presses it: it is not the pedal there, nor Play. (Reached
 * with a click, it is: `:focus-visible` does not tell, Chrome sets it at the next letter typed.)
 */
export function pressedWithSpace(t: EventTarget | null): boolean {
  return !!t && t === tabbed && !!(t as HTMLElement).matches?.(PRESSED);
}

/** `t` uses the arrow keys itself (a slider, a list): they are not shortcuts there. */
export function usesArrows(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  return !!el && (el.tagName === 'SELECT' || (el.tagName === 'INPUT' && (el as HTMLInputElement).type === 'range'));
}
