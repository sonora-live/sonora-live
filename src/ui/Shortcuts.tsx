// Keyboard shortcuts in the lesson, for hands that are on an instrument or a keyboard: single keys, nothing to
// hold. They stand aside while one types (a message, a name) and while the computer keyboard plays the on-screen
// piano (its letters are notes then). "?" lists them.

import { useEffect } from 'preact/hooks';
import { Keyboard } from 'lucide-preact';
import { session } from '../app/session.ts';
import { say } from '../app/notify.ts';
import { settings } from '../app/settings.ts';
import { t } from '../app/i18n.ts';
import { Sheet } from './common.tsx';
import { turnCamera, turnMicrophone } from './devices.ts';
import { menu, onTop, panel, sheet, toggleChat, tool, wideScreen } from './state.ts';
import { closePanel } from './SoundPanel.tsx';
import { shown, toggleMusic } from './Music.tsx';
import { isLeftOver, letterOf, pressedIn, pressedWithSpace, typesText, usesArrows } from './keys.ts';
import { leaveMenu, stepThrough } from './focus.ts';
import { scoreShown } from './Score.tsx';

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

/** Space is Play, or Pause: there is a track. A button reached with the keys keeps its own Space, and so does a box to
 * tick; clicked, they do not: after a click on Mute, Space would open the microphone in the middle of the lesson. */
const forTheTrack = (on: EventTarget | null): boolean => !!session.backing.track.peek() && !pressedWithSpace(on);

/** the panel lies over the lesson, not beside it */
const overLesson = () => !!panel.peek() && !wideScreen.peek();

/** Tab, while the panel lies over the lesson: through what is to be seen, the notices and whoever knocks included, and not
 * through the buttons under it. */
function tabOverLesson(e: KeyboardEvent): boolean {
  if (e.key !== 'Tab' || e.defaultPrevented || !overLesson() || sheet.peek() || menu.peek() || onTop.peek())
    return false;
  stepThrough(document.querySelectorAll('.chat, .banner-stack, .toasts'), e.shiftKey ? -1 : 1);
  return true;
}

/** What a key does in the lesson (true: it was a shortcut, or nothing). */
export function handleKey(e: KeyboardEvent): boolean {
  if (e.defaultPrevented) return false;
  // a menu open: Escape closes it (the focus, when it is in there, goes back to its button)
  if (e.key === 'Escape' && menu.peek()) {
    leaveMenu(false);
    menu.value = null;
    return true;
  }
  const on = pressedIn(e);
  if (typesText(on) || e.altKey) return false;
  if (isLeftOver(e)) return true;
  // a sheet open: Escape is its own; the rest waits
  if (sheet.peek()) return false;
  // the chat lies over the lesson (a phone, a page enlarged twice): it is closed as a sheet is
  if (e.key === 'Escape' && overLesson() && !onTop.peek()) {
    closePanel();
    return true;
  }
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
  // a menu, or the colours: the arrows go through it, and turn no page behind it
  const open = document.querySelector('.menu, .score-colors');
  if (open && /^Arrow/.test(e.key) && !usesArrows(on)) {
    stepThrough([open], e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : -1);
    return true;
  }
  if (e.key === '?') {
    sheet.value = 'shortcuts';
    return true;
  }
  if (score && (e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !usesArrows(on)) {
    session.score.turn(e.key === 'ArrowLeft' ? -1 : 1);
    return true;
  }
  if (score && e.key === 'Escape' && tool.peek() !== 'view') {
    tool.value = 'view';
    return true;
  }
  // letters and Space are notes and the pedal while the computer keyboard plays the piano
  if (keysPlay()) return false;
  // (Space held a little long: left to the browser, it would press the button that was clicked last)
  if (e.repeat) return e.code === 'Space' && forTheTrack(on);
  const media = session.media;
  const letter = letterOf(e);
  switch (letter || e.code) {
    case 'm':
      // (no button was pressed whose name would tell)
      void turnMicrophone(!media.micLive.peek()).then(() =>
        say(media.micLive.peek() ? t('Microphone on') : t('Microphone off')),
      );
      return true;
    case 'v': {
      turnCamera(!media.camOn.peek());
      say(media.camOn.peek() ? t('Camera on') : t('Camera off'));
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
      if (!forTheTrack(on)) return false;
      if (session.mayChange.peek()) session.backing.toggle();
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
      if (tabOverLesson(e) || handleKey(e)) e.preventDefault();
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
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
