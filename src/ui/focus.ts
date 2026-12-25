// Where the keyboard goes. What is closed gives it back to the button that opened it: with nothing focused, Tab would
// start again from the top of the page.
//
// Tab inside an open sheet: from its last button to its first, and back. Everything between is the browser's own
// (its order, radio groups, date fields): only the step that would leave the sheet is taken over.

/** To the button that opens `what` (its `data-opens`), when it was closed with the keys. (After a click, Space is for the
 * backing track, not for that button.) */
export function focusOn(what: string): void {
  if (document.activeElement?.matches(':focus-visible'))
    document.querySelector<HTMLElement>(`[data-opens="${what}"]`)?.focus();
}

/** To the button a menu hangs from, when the focus is in the menu, which is closing. `byKeys`: only when the keys brought
 * it there. */
export function leaveMenu(byKeys: boolean): void {
  const here = document.activeElement;
  if (!here?.closest('.menu') || (byKeys && !here.matches(':focus-visible'))) return;
  document.querySelector<HTMLElement>('.controls [aria-expanded="true"], .timer-chip[aria-expanded="true"]')?.focus();
}

/**
 * Where Tab must be led, among `n` things one can Tab to; null: the browser's own step stays inside. `at` is where
 * the focus is: 0 to n - 1, or a half between two of them (on a text that takes no Tab, or before or after them
 * all: -0.5, n - 0.5).
 */
export function wrapTab(at: number, n: number, back: boolean): number | null {
  if (back) return at <= 0 ? n - 1 : null;
  return at >= n - 1 ? 0 : null;
}

const TABBABLE =
  'button, a[href], input, select, textarea, summary, audio[controls], video[controls], [tabindex]:not([tabindex="-1"])';

/** what one can go to in there, in its order */
const stops = (box: Element): HTMLElement[] =>
  [...box.querySelectorAll<HTMLElement>(TABBABLE)].filter(
    (x) => !(x as HTMLButtonElement).disabled && x.getClientRects().length > 0,
  );

/** An arrow was pressed while a menu is open: to the next thing in it (or the one before), from the last to the first. */
export function stepThrough(box: Element, by: 1 | -1): void {
  const list = stops(box);
  const at = list.indexOf(document.activeElement as HTMLElement);
  list[at < 0 ? (by > 0 ? 0 : list.length - 1) : (at + by + list.length) % list.length]?.focus();
}

/** Tab was pressed while only what is in these boxes can be seen (in their order in the page): it stays inside, and passes
 * from one to the next over all that lies between them. */
export function keepTabIn(boxes: readonly Element[], e: KeyboardEvent): void {
  const list = boxes.flatMap(stops);
  const now = document.activeElement;
  const box = boxes.find((b) => b.contains(now));
  let at = now ? list.indexOf(now as HTMLElement) : -1;
  if (at < 0) {
    // outside (what had the focus is gone), or on something in between
    const before = now && box ? list.filter((x) => follows(now, x)).length : e.shiftKey ? 0 : list.length;
    at = before - 0.5;
  }
  let to = wrapTab(at, list.length, e.shiftKey);
  if (to === null) {
    to = e.shiftKey ? Math.ceil(at) - 1 : Math.floor(at) + 1;
    // (the browser's own step inside a box: it also stops at what scrolls, for the keys that scroll it)
    if (box?.contains(list[to]!)) return;
  }
  e.preventDefault();
  list[to]?.focus();
}

/** What is pressed now goes away with what it does (Start, in the menu under Record): then the keyboard, if it was there, is
 * at the button that opens `what`. To be called before; and what it returns, after. */
export function backTo(what: string): () => void {
  const byKeys = document.activeElement?.matches(':focus-visible');
  return () =>
    requestAnimationFrame(() => {
      if (!byKeys || document.activeElement !== document.body) return;
      const all = document.querySelectorAll<HTMLElement>(`[data-opens~="${what}"]`);
      [...all].find((x) => x.getClientRects().length)?.focus();
    });
}

/** `a` comes after `b` in the page */
const follows = (a: Node, b: Node) => !!(b.compareDocumentPosition(a) & Node.DOCUMENT_POSITION_FOLLOWING);
