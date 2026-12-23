// Keyboard shortcuts in the lesson, for hands that are on an instrument or a keyboard: single keys, nothing to
// hold. They stand aside while one types (a message, a name) and while the computer keyboard plays the on-screen
// piano (its letters are notes then). "?" lists them.

import { useEffect } from 'preact/hooks';
import { Keyboard } from 'lucide-preact';
import { session } from '../app/session.ts';
import { settings } from '../app/settings.ts';
import { t } from '../app/i18n.ts';
import { Sheet } from './common.tsx';
import { turnCamera } from './devices.ts';
import { menu, sheet, toggleChat } from './state.ts';
import { shown, toggleMusic } from './Music.tsx';
import { letterOf, pressedIn, pressedWithSpace, typesText, usesArrows } from './keys.ts';
import { scoreShown, tool } from './Score.tsx';

/** the computer keyboard plays the on-screen piano: its letters are notes */
const keysPlay = () => shown.peek().keys && settings.peek().midi.qwerty;

const mac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

interface Shortcut {
  keys: () => string[];
  what: () => string;
}

/** The list, as the sheet shows it. */
const LIST: { group: () => string; items: Shortcut[] }[] = [
  {
    group: () => t('In the lesson'),
    items: [
      { keys: () => ['M'], what: () => t('Microphone on or off') },
      { keys: () => ['V'], what: () => t('Camera on or off') },
      { keys: () => ['C'], what: () => t('Chat') },
      { keys: () => ['U'], what: () => t('Music tools') },
      { keys: () => ['?'], what: () => t('These shortcuts') },
    ],
  },
  {
    group: () => t('Playing'),
    items: [
      { keys: () => [t('Space')], what: () => t('Play or pause the backing track') },
      { keys: () => ['T'], what: () => t('Start or stop the metronome') },
    ],
  },
  {
    group: () => t('On the score'),
    items: [
      { keys: () => ['←', '→'], what: () => t('Previous or next page') },
      { keys: () => ['P'], what: () => t('Pen') },
      { keys: () => ['H'], what: () => t('Highlighter') },
      { keys: () => ['E'], what: () => t('Eraser') },
      { keys: () => ['Esc'], what: () => t('Back to scrolling') },
      { keys: () => [mac ? '⌘ Z' : 'Ctrl Z'], what: () => t('Undo') },
      { keys: () => [mac ? '⇧ ⌘ Z' : 'Ctrl Y'], what: () => t('Redo') },
    ],
  },
];

/** the last key that went into a text, and where: a text can be taken from under one's fingers (someone else turns the
 * page one writes on, or closes the score), and the rest of the word is no shortcut */
let written: { field: Node; at: number } | null = null;
/** whoever has not typed for this long has seen it (ms) */
const PAUSE_MS = 1000;

/** What a key does in the lesson (true: it was a shortcut, or nothing). */
export function handleKey(e: KeyboardEvent): boolean {
  const on = pressedIn(e);
  const ends = e.key === 'Enter' || e.key === 'Escape';
  if (typesText(on)) written = ends ? null : { field: on as Node, at: e.timeStamp };
  if (e.defaultPrevented) return false;
  // a menu open: Escape closes it (the focus, when it is in there, goes back to its button)
  if (e.key === 'Escape' && menu.peek()) {
    const button = document.querySelector<HTMLElement>(
      '.controls [aria-expanded="true"], .timer-chip[aria-expanded="true"]',
    );
    if (document.activeElement?.closest('.menu')) button?.focus();
    menu.value = null;
    return true;
  }
  if (typesText(on) || e.altKey) return false;
  // (nothing else has the keys: whoever closed it themselves is on a button now)
  if (written && !written.field.isConnected && on === document.body && !ends && e.key !== 'Tab') {
    const going = e.timeStamp - written.at < PAUSE_MS;
    written = going ? { ...written, at: e.timeStamp } : null;
    if (going) return true;
  }
  // a sheet open: Escape is its own; the rest waits
  if (sheet.peek()) return false;
  const score = scoreShown.peek();
  const mod = e.ctrlKey || e.metaKey;
  if (mod) {
    if (!score) return false;
    const k = letterOf(e);
    if (k === 'z' && !e.shiftKey) session.score.undo();
    else if ((k === 'z' && e.shiftKey) || k === 'y') session.score.redo();
    else return false;
    return true;
  }
  if (e.key === '?') {
    sheet.value = 'shortcuts';
    return true;
  }
  if (score && (e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !usesArrows(on)) {
    session.score.setPage(session.score.shared.peek().page + (e.key === 'ArrowLeft' ? -1 : 1));
    return true;
  }
  if (score && e.key === 'Escape' && tool.peek() !== 'view') {
    tool.value = 'view';
    return true;
  }
  // letters and Space are notes and the pedal while the computer keyboard plays the piano
  if (keysPlay() || e.repeat) return false;
  const media = session.media;
  const letter = letterOf(e);
  switch (letter || e.code) {
    case 'm':
      media.setMicOn(!media.micLive.peek());
      return true;
    case 'v': {
      turnCamera(!media.camOn.peek());
      return true;
    }
    case 'c':
      toggleChat();
      return true;
    case 'u':
      toggleMusic();
      return true;
    case 't':
      if (!session.mayChange.peek()) return false;
      session.metronome.toggle();
      return true;
    case 'Space': {
      // a focused button keeps its own Space, and so does a box to tick reached with the keys
      if (pressedWithSpace(on)) return false;
      if ((on as HTMLElement | null)?.closest?.('button, a, [role=button], [role=switch]')) return false;
      const b = session.backing;
      if (!b.track.peek() || !session.mayChange.peek()) return false;
      if (b.shared.peek().playing) b.pause();
      else b.play();
      return true;
    }
  }
  if (score) {
    const next = letter === 'p' ? 'pen' : letter === 'h' ? 'marker' : letter === 'e' ? 'eraser' : null;
    if (next) {
      tool.value = next;
      return true;
    }
  }
  return false;
}

/** Listens in the lesson. */
export function useShortcuts(): void {
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (handleKey(e)) e.preventDefault();
    };
    const pressed = () => (written = null);
    window.addEventListener('keydown', k);
    window.addEventListener('pointerdown', pressed, true);
    return () => {
      window.removeEventListener('keydown', k);
      window.removeEventListener('pointerdown', pressed, true);
    };
  }, []);
}

export function ShortcutsSheet() {
  return (
    <Sheet title={t('Keyboard shortcuts')} icon={<Keyboard />} onClose={() => (sheet.value = null)}>
      <div class="shortcuts" data-testid="shortcuts">
        {LIST.map((g) => (
          <section>
            <h3>{g.group()}</h3>
            <dl>
              {g.items.map((s) => (
                <>
                  <dt>
                    {s.keys().map((k) => (
                      <kbd>{k}</kbd>
                    ))}
                  </dt>
                  <dd>{s.what()}</dd>
                </>
              ))}
            </dl>
          </section>
        ))}
        <p class="hint">
          {t('While the computer keyboard plays the on-screen piano, its letters and Space are notes and the pedal.')}
        </p>
      </div>
    </Sheet>
  );
}
