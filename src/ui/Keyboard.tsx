// The 88 keys: what everyone plays lights up in their role colour (and the sustain pedals). The keys can be
// played with the mouse, touch, or the computer keyboard; they sound on the built-in piano and reach the others.
// On a phone, the keys a finger can hit, and above them the whole piano, small: what everyone plays still shows
// there, and a tap goes to that part of it.

import { signal } from '@preact/signals';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { ChevronLeft, ChevronRight, Keyboard as KeyboardIcon, X } from 'lucide-preact';
import { session } from '../app/session.ts';
import { settings, updateMidi } from '../app/settings.ts';
import { isTouch } from '../app/platform.ts';
import { KeyPointers, type Touch } from './key-pointers.ts';
import { isLeftOver, pressedIn, pressedWithSpace, typesText } from './keys.ts';
import { takesTouches } from './common.tsx';
import { ALL, around, HIGH, layout, LOW, shift, start, whitesFor } from './keys-layout.ts';
import { lang, t, type Lang } from '../app/i18n.ts';

const NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
/** the names musicians use in each language: solfège in the Romance languages, H for B in German */
const NAMES_BY: Partial<Record<Lang, string[]>> = {
  fr: ['do', 'do♯', 'ré', 'ré♯', 'mi', 'fa', 'fa♯', 'sol', 'sol♯', 'la', 'la♯', 'si'],
  es: ['do', 'do♯', 're', 're♯', 'mi', 'fa', 'fa♯', 'sol', 'sol♯', 'la', 'la♯', 'si'],
  it: ['do', 'do♯', 're', 're♯', 'mi', 'fa', 'fa♯', 'sol', 'sol♯', 'la', 'la♯', 'si'],
  pt: ['dó', 'dó♯', 'ré', 'ré♯', 'mi', 'fá', 'fá♯', 'sol', 'sol♯', 'lá', 'lá♯', 'si'],
  de: ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'H'],
};
/** French and Italian count the octaves from one lower (middle C is do3) */
const LOWER_OCTAVE = new Set<Lang>(['fr', 'it']);

/** A note's name: C4 for middle C in English, do3 in French and Italian, do4 in Spanish, C4 in German. */
export function noteName(note: number): string {
  const l = lang.value;
  const octave = Math.floor(note / 12) - 1 - (LOWER_OCTAVE.has(l) ? 1 : 0);
  return `${(NAMES_BY[l] ?? NAMES)[note % 12]}${octave}`;
}

/** Computer keys -> semitones from the octave's C (by physical position: works on AZERTY and QWERTZ too). */
const QWERTY: Record<string, number> = {
  KeyA: 0,
  KeyW: 1,
  KeyS: 2,
  KeyE: 3,
  KeyD: 4,
  KeyF: 5,
  KeyT: 6,
  KeyG: 7,
  KeyY: 8,
  KeyH: 9,
  KeyU: 10,
  KeyJ: 11,
  KeyK: 12,
  KeyO: 13,
  KeyL: 14,
  KeyP: 15,
  Semicolon: 16,
  Quote: 17,
};

/** the first white key shown when they are not all (kept while the page lives; null: not chosen) */
const from = signal<number | null>(null);

export function PianoKeys({ onClose }: { onClose: () => void }) {
  const hub = session.midi;
  void hub.version.value; // redraw on every change
  // (a phone used as a camera plays nothing)
  const peers = session.peers.value.filter((p) => !p.info.of);
  const s = settings.value;
  const qwerty = s.midi.qwerty;
  const [octave, setOctave] = useState(4);
  // read by the key handlers as it is now (changing octave must not reinstall them and cut held notes)
  const octaveRef = useRef(octave);
  octaveRef.current = octave;
  const box = useRef<HTMLDivElement>(null);
  // how many white keys: all with a mouse, as many as a finger can hit on a small touch screen
  const [count, setCount] = useState(ALL);
  useLayoutEffect(() => {
    const el = box.current;
    if (!isTouch || !el) return;
    const measure = () => setCount(whitesFor(el.clientWidth));
    measure();
    const seen = new ResizeObserver(measure);
    seen.observe(el);
    return () => seen.disconnect();
  }, []);
  const first = start(from.value, count);
  const keys = useMemo(() => layout(first, count), [first, count]);
  const pedals = hub.sustainHeld();
  const roleOf = (id: string | null) => peers.find((p) => p.id === id)?.info.role ?? 'player';

  // the keys are out: get the piano's sound ready
  useEffect(() => {
    void hub.piano.load();
  }, []);
  const loaded = hub.piano.loaded.value;
  const total = hub.piano.total.value;
  const loading = !hub.piano.ready.value && !hub.piano.failed.value && total > 0;

  const play = (note: number, vel: number) => {
    hub.piano.context();
    void hub.piano.load();
    hub.fromScreen([0x90, note, vel]);
  };
  const stop = (note: number) => hub.fromScreen([0x80, note, 64]);
  const pointers = useMemo(() => new KeyPointers(play, stop), []);
  useEffect(() => {
    // (another window has the release: Alt and Tab with the button down)
    const up = () => pointers.allUp();
    window.addEventListener('blur', up);
    return () => {
      window.removeEventListener('blur', up);
      up();
    };
  }, []);

  // computer keyboard
  useEffect(() => {
    if (!qwerty) return;
    const held = new Map<string, number>();
    let pedal = false;
    const down = (e: KeyboardEvent) => {
      // (on a Mac, a key let go while Command is down is not told to anyone)
      if (e.key === 'Meta') return blur();
      if (e.metaKey || e.ctrlKey || e.altKey || typesText(pressedIn(e)) || isLeftOver(e)) return;
      if (e.code === 'Space' && pressedWithSpace(pressedIn(e))) return;
      if (e.repeat) {
        // held: no new note, and still not a list's letter
        if (QWERTY[e.code] !== undefined || e.code === 'Space') e.preventDefault();
        return;
      }
      // a list or a slider clicked a moment ago keeps its focus, but not the letters (a list would jump to them)
      if (e.code === 'KeyZ') {
        e.preventDefault();
        return setOctave((o) => Math.max(1, o - 1));
      }
      if (e.code === 'KeyX') {
        e.preventDefault();
        return setOctave((o) => Math.min(7, o + 1));
      }
      if (e.code === 'Space') {
        e.preventDefault();
        pedal = true;
        hub.fromScreen([0xb0, 64, 127]);
        return;
      }
      const semi = QWERTY[e.code];
      if (semi === undefined || held.has(e.code)) return;
      const note = 12 * (octaveRef.current + 1) + semi;
      if (note < LOW || note > HIGH) return;
      e.preventDefault();
      held.set(e.code, note);
      play(note, 92);
    };
    const up = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        // (pressed in the chat, or elsewhere: not the pedal's)
        if (!pedal) return;
        // a focused button would take the pedal's key-up as a press
        e.preventDefault();
        pedal = false;
        hub.fromScreen([0xb0, 64, 0]);
        return;
      }
      const note = held.get(e.code);
      if (note === undefined) return;
      held.delete(e.code);
      stop(note);
    };
    // the window loses the keys (another app, the keys closed): their key-ups will never come
    const blur = () => {
      for (const n of held.values()) stop(n);
      held.clear();
      if (pedal) hub.fromScreen([0xb0, 64, 0]);
      pedal = false;
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', blur);
    return () => {
      blur();
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', blur);
    };
  }, [qwerty]);

  const noteAt = (x: number, y: number): Touch | null => {
    // (the names written on the keys are part of them)
    const n = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-note]')?.dataset.note;
    if (!n || !box.current) return null;
    const r = box.current.getBoundingClientRect();
    const depth = Math.max(0, Math.min(1, (y - r.top) / r.height));
    return { note: Number(n), vel: Math.round(48 + depth * 70) };
  };

  const percent = Math.round((loaded / total) * 100);
  return (
    <section class="keys" aria-label={t('Piano keyboard')} data-testid="keyboard">
      <div class="keys-head">
        <span class="legend" data-role="self">
          <i /> {t('You')}
        </span>
        {peers.map((p) => (
          <span class="legend" data-role={p.info.role}>
            <i /> {p.info.name}
          </span>
        ))}
        <span class={`pedal ${pedals.local ? 'on' : ''}`} data-role="self" title={t('Your sustain pedal')}>
          {t('Pedal')}
        </span>
        {peers.length > 0 && (
          <span
            class={`pedal remote ${pedals.remote ? 'on' : ''}`}
            data-role={roleOf(pedals.by)}
            title={t('Their sustain pedal')}
          >
            {t('Their pedal')}
          </span>
        )}
        <span style="flex:1" />
        {loading && (
          <span
            class="keys-loading"
            role="progressbar"
            aria-valuenow={percent}
            aria-label={t('Loading the grand piano · {pct}%', { pct: percent })}
          >
            {t('Loading the grand piano · {pct}%', { pct: percent })}
          </span>
        )}
        {!isTouch && (
          <button
            class={`btn btn-sm ${qwerty ? 'btn-primary' : 'btn-ghost'}`}
            onClick={() => updateMidi({ qwerty: !qwerty })}
            title={t(
              'Play with the computer keyboard: the letters of the middle row are the white keys, those above them the black ones, the first two of the bottom row change the octave, and Space is the pedal',
            )}
          >
            <KeyboardIcon />{' '}
            {qwerty
              ? t('Computer keys on · {note}', { note: noteName(12 * (octave + 1)) })
              : t('Play with computer keys')}
          </button>
        )}
        <button class="icon-btn" style="width:30px;height:30px" onClick={onClose} aria-label={t('Hide keyboard')}>
          <X size={16} />
        </button>
      </div>
      {count < ALL && <WholePiano first={first} count={count} roleOf={roleOf} />}
      <div
        class="keyboard"
        ref={box}
        {...takesTouches}
        onPointerDown={(e) => {
          // the first button only: another one opens a menu, which takes the release
          if (e.button !== 0) return;
          const hit = noteAt(e.clientX, e.clientY);
          // (the box keeps the finger while it slides from key to key)
          if (hit) (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
          pointers.down(e.pointerId, hit);
        }}
        onPointerMove={(e) => {
          if (e.buttons & 1) pointers.move(e.pointerId, noteAt(e.clientX, e.clientY));
          else pointers.up(e.pointerId);
        }}
        onPointerUp={(e) => pointers.up(e.pointerId)}
        onPointerCancel={(e) => pointers.up(e.pointerId)}
      >
        {keys.map((k) => {
          const h = hub.holder(k.note);
          const on = h.local || !!h.remote;
          const role = h.local ? 'self' : roleOf(h.remote);
          const name = noteName(k.note);
          return (
            <div
              key={k.note}
              data-note={k.note}
              class={`${k.black ? 'bkey' : 'wkey'} ${on ? 'on' : ''} ${k.note === 60 ? 'middle-c' : ''}`}
              style={{ left: `${k.left}%`, width: `${k.width}%` }}
              data-role={on ? role : undefined}
              aria-label={name}
              data-on={on || undefined}
            >
              {!k.black && k.note % 12 === 0 && <span class="lbl">{name}</span>}
            </div>
          );
        })}
      </div>
    </section>
  );
}

const WHOLE = layout();

/** The whole piano, small: which part of it the keys below are, what sounds anywhere, and the way to another part. */
function WholePiano({ first, count, roleOf }: { first: number; count: number; roleOf: (id: string | null) => string }) {
  const hub = session.midi;
  void hub.version.value;
  const lit = WHOLE.map((k) => ({ k, h: hub.holder(k.note) })).filter(({ h }) => h.local || h.remote);
  const go = (e: PointerEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    from.value = around((e.clientX - r.left) / r.width, count);
  };
  const blacks = useMemo(
    () => WHOLE.filter((k) => k.black).map((k) => <i style={{ left: `${k.left}%`, width: `${k.width}%` }} />),
    [],
  );
  return (
    <div class="keys-range" data-testid="keys-range">
      <button
        class="icon-btn"
        aria-label={t('Lower keys')}
        disabled={first === 0}
        onClick={() => (from.value = shift(first, count, false))}
      >
        <ChevronLeft />
      </button>
      <div
        class="keys-whole"
        aria-hidden="true"
        {...takesTouches}
        onPointerDown={(e) => {
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
          go(e);
        }}
        onPointerMove={(e) => e.buttons & 1 && go(e)}
      >
        {blacks}
        <i class="here" style={{ left: `${(first / ALL) * 100}%`, width: `${(count / ALL) * 100}%` }} />
        {lit.map(({ k, h }) => (
          <i
            class={`lit ${k.black ? '' : 'white'}`}
            data-role={h.local ? 'self' : roleOf(h.remote)}
            style={{ left: `${k.left}%`, width: `${k.width}%` }}
          />
        ))}
      </div>
      <button
        class="icon-btn"
        aria-label={t('Higher keys')}
        disabled={first === ALL - count}
        onClick={() => (from.value = shift(first, count, true))}
      >
        <ChevronRight />
      </button>
    </div>
  );
}
