// A row that is never wider than its place: what matters least in it goes, one thing after another, until the rest has
// room. By measuring, whatever the language, the width of the screen, the chat beside it, or a notch: how much room there
// is, and how much the words need, is known nowhere else.

import { useLayoutEffect } from 'preact/hooks';
import type { RefObject } from 'preact';

/** what is gone comes back only where it leaves this much room (px): the delay changes every second, and 99 ms or 100
 * ms must not make a word come and go */
const SPARE = 16;

/**
 * How many of the `most` things go, now that `gone` are: as few as possible. `room(n)`: how much is left with n of them
 * gone (less than 0: it does not fit).
 */
export function howMany(gone: number, most: number, room: (n: number) => number): number {
  let n = gone;
  if (room(n) < 0) {
    while (n < most && room(++n) < 0);
    return n;
  }
  while (n > 0 && room(n - 1) >= SPARE) n--;
  return n;
}

/** Keeps the row within its place: `data-gone` has the names of what went, the first of `order` first. The row's
 * `.spacer` takes the room that is left. */
export function useGivesWay(row: RefObject<HTMLElement | null>, order: string[]): void {
  useLayoutEffect(() => {
    const el = row.current!;
    const spacer = el.querySelector<HTMLElement>(':scope > .spacer')!;
    let gone = 0;
    const show = (n: number) => {
      const names = order.slice(0, n).join(' ');
      if (el.dataset.gone !== names) el.dataset.gone = names;
    };
    const room = (n: number) => {
      show(n);
      const edge = el.getBoundingClientRect().right - parseFloat(getComputedStyle(el).paddingRight);
      const over = Math.max(...[...el.children].map((x) => x.getBoundingClientRect().right)) - edge;
      return over > 0.5 ? -over : spacer.getBoundingClientRect().width;
    };
    const fit = () => show((gone = howMany(gone, order.length, room)));
    fit();
    // (what is said changes; and the place, or the letters, once their font has come)
    const said = new MutationObserver(fit);
    said.observe(el, { childList: true, characterData: true, subtree: true });
    const size = new ResizeObserver(fit);
    size.observe(el);
    size.observe(spacer);
    return () => {
      said.disconnect();
      size.disconnect();
    };
  }, []);
}
