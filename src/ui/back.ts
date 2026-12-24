// The Back button of an Android phone, or its swipe from the edge: it closes what lies over the lesson, as in every app
// there. Left to itself it leaves the page, with the chat still open in front.
//
// Browsers tell it to whoever asks through a CloseWatcher: Chrome, Edge and Samsung's. The others (Firefox, and iPhones,
// which have no such button) do as before: the page asks before it goes.

import { useSignalEffect } from '@preact/signals';
import { isMobile } from '../app/platform.ts';
import { menu, onTop, panel, sheet, showPanel, wideScreen } from './state.ts';

interface Watcher {
  onclose: (() => void) | null;
  destroy(): void;
}

/** What is on top, and how it is closed. */
function closing(): (() => void) | null {
  if (onTop.value) return onTop.value;
  if (menu.value) return () => (menu.value = null);
  if (sheet.value) return () => (sheet.value = null);
  // (on a tablet it is beside the lesson, not over it)
  if (panel.value && !wideScreen.value) return () => showPanel(null);
  return null;
}

export function useBackCloses(): void {
  useSignalEffect(() => {
    const close = closing();
    const { CloseWatcher } = window as { CloseWatcher?: new () => Watcher };
    // (on a computer it would be Escape, which each of them takes itself)
    if (!close || !isMobile || !CloseWatcher) return;
    let w: Watcher | undefined;
    // (in a while: the key that has just closed a sheet over the chat is not for the chat too)
    const timer = setTimeout(() => {
      w = new CloseWatcher();
      w.onclose = close;
    });
    return () => {
      clearTimeout(timer);
      w?.destroy();
    };
  });
}
