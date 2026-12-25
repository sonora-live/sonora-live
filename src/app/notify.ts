// Telling people what happens: toasts, small musical chimes, system notifications when the tab is in the
// background, and a counter in the tab title.

import { signal } from '@preact/signals';
import { t } from './i18n.ts';
import { browser, isAppleWebKit, isStandalone, os } from './platform.ts';
import { engine } from '../media/engine.ts';

export type ToastKind = 'info' | 'join' | 'leave' | 'warn' | 'error' | 'success' | 'knock' | 'chat';

export interface Toast {
  id: number;
  kind: ToastKind;
  title: string;
  body?: string;
  action?: { label: string; run: () => void };
  /** ms on the screen (counted there: `Toasts`); 0 = until dismissed */
  timeout: number;
  /** the keyboard goes to its button, should it have no other place (its last one went with what was pressed) */
  focus?: boolean;
}

export const toasts = signal<Toast[]>([]);
let nextId = 1;

export function toast(t: Omit<Toast, 'id' | 'timeout'> & { timeout?: number }): number {
  const id = nextId++;
  const item: Toast = { id, timeout: t.timeout ?? (t.action ? 9000 : 4500), ...t };
  // the same message again replaces the previous one
  // (looked at, not read: an effect that says something would run again at every other message)
  toasts.value = [...toasts.peek().filter((x) => x.title !== t.title || x.kind !== t.kind), item].slice(-4);
  return id;
}

export function dismiss(id: number): void {
  toasts.value = toasts.peek().filter((t) => t.id !== id);
}

/** what one press took away can be had back for this long */
const UNDO_MS = 15_000;

/** The keyboard is what presses here (not the mouse, nor a finger). */
export const keyboardIsAt = (): boolean => !!document.activeElement?.matches?.(':focus-visible');

/** One press took something away (the score, the track, the library): for a moment, the way back. Returns what withdraws
 * it, when there is nothing to have back any more: pressed after that, as it goes, it does nothing. */
export function offerUndo(title: string, back: () => void, focus = keyboardIsAt()): () => void {
  let holds = true;
  const id = toast({
    kind: 'info',
    title,
    timeout: UNDO_MS,
    focus,
    action: { label: t('Undo'), run: () => holds && back() },
  });
  return () => {
    holds = false;
    dismiss(id);
  };
}

// ------------------------------------------------------------------------------------------------- said aloud

/** What a screen reader is given to say (`Spoken`): what changed without a word that whoever does not see the screen
 * would hear of. Toasts and banners are read as they are. */
export const spoken = signal<{ id: number; text: string }[]>([]);

export function say(text: string): void {
  spoken.value = [...spoken.peek(), { id: nextId++, text }].slice(-4);
}

/** It has been said: whoever walks through the page does not find it there. */
export function wasSaid(id: number): void {
  spoken.value = spoken.peek().filter((x) => x.id !== id);
}

// ------------------------------------------------------------------------------------------------- chimes

/** The audio engine's context: chimes go to the chosen output, and the music-safe echo canceller knows them (in a
 * context of their own, the others heard them come back). */
function audio(): AudioContext | null {
  return engine.ensure();
}

/** where chimes play: the engine's output */
const out = (c: AudioContext): AudioNode => engine.out ?? c.destination;

/** Call from a click: browsers only allow sound after one. */
export function unlockChimes(): void {
  audio();
}

function bell(c: AudioContext, freq: number, at: number, gain: number, len = 1.2): void {
  const o = c.createOscillator();
  const o2 = c.createOscillator();
  const g = c.createGain();
  o.type = 'sine';
  o2.type = 'sine';
  o.frequency.value = freq;
  o2.frequency.value = freq * 2.756; // a bell's inharmonic partial
  const g2 = c.createGain();
  g2.gain.value = 0.18;
  o.connect(g);
  o2.connect(g2).connect(g);
  g.connect(out(c));
  g.gain.setValueAtTime(0, at);
  g.gain.linearRampToValueAtTime(gain, at + 0.008);
  g.gain.exponentialRampToValueAtTime(0.0001, at + len);
  o.start(at);
  o2.start(at);
  o.stop(at + len);
  o2.stop(at + len);
}

export type Chime = 'join' | 'leave' | 'message' | 'knock';

/** when the bell for a message rang last (performance.now()) */
let rang = -Infinity;

export function chime(kind: Chime): void {
  const c = audio();
  if (!c || c.state !== 'running') return;
  const t = c.currentTime + 0.01;
  if (kind === 'join') {
    bell(c, 659.25, t, 0.12); // E5
    bell(c, 987.77, t + 0.13, 0.1); // B5: an open fifth
  } else if (kind === 'leave') {
    bell(c, 987.77, t, 0.08);
    bell(c, 659.25, t + 0.13, 0.08);
  } else if (kind === 'message') {
    // (a long text comes as several messages: at once, they would be one loud bell)
    if (performance.now() - rang < 500) return;
    rang = performance.now();
    bell(c, 1318.5, t, 0.05, 0.5);
  } else {
    // two soft knocks
    for (const d of [0, 0.16]) {
      const o = c.createOscillator();
      const g = c.createGain();
      o.type = 'triangle';
      o.frequency.setValueAtTime(220, t + d);
      o.frequency.exponentialRampToValueAtTime(110, t + d + 0.08);
      g.gain.setValueAtTime(0.25, t + d);
      g.gain.exponentialRampToValueAtTime(0.0001, t + d + 0.12);
      o.connect(g).connect(out(c));
      o.start(t + d);
      o.stop(t + d + 0.13);
    }
  }
}

// ------------------------------------------------------------------------------------------------- system

export function notificationsSupported(): boolean {
  return typeof Notification !== 'undefined';
}

export const notifyPermission = signal<NotificationPermission | 'unsupported'>(
  typeof Notification === 'undefined' ? 'unsupported' : Notification.permission,
);

// the permission can also change from the browser's own controls (the icon in the address bar)
if (typeof navigator !== 'undefined' && notificationsSupported()) {
  void navigator.permissions
    ?.query({ name: 'notifications' })
    .then((st) => {
      st.onchange = () => (notifyPermission.value = Notification.permission);
    })
    .catch(() => {});
}

/**
 * Ask for system notifications; call it from a click (some browsers only ask then). `explain`: the person asked
 * for them, so say what to do when the browser shows its request discreetly, or not at all.
 */
let offered = false;

export async function askNotifications(explain = false): Promise<boolean> {
  if (!notificationsSupported()) return false;
  notifyPermission.value = Notification.permission;
  if (Notification.permission === 'granted') return true;
  // offered on our own initiative: once per visit, not at every link copied
  if (!explain && offered) return false;
  offered = true;
  if (Notification.permission === 'denied') {
    if (explain) blockedToast();
    return false;
  }
  const started = Date.now();
  // the request may be a small bell in the address bar (Edge, and Chrome's quieter requests)
  const hint = explain
    ? setTimeout(
        () =>
          toast({
            kind: 'info',
            title: t('Your browser is asking'),
            body: t(
              'Allow notifications in its request, at the top of the window or behind the bell in the address bar.',
            ),
          }),
        1500,
      )
    : 0;
  try {
    const p = await Notification.requestPermission();
    notifyPermission.value = p;
    if (explain && p === 'denied') blockedToast();
    // answered at once without asking: the browser holds back requests from this site for now
    if (explain && p === 'default' && Date.now() - started < 500) blockedToast();
    return p === 'granted';
  } catch {
    return false;
  } finally {
    clearTimeout(hint);
  }
}

/** Notifications are blocked: where they are allowed again. (The app on the home screen has no address bar. On a phone it
 * has a place of its own in the settings: Chromium's InstalledWebappPermissionManager.java.) */
export function howToAllow(): string {
  if (!isStandalone())
    return t('Allow them for this site from the icon at the left of the address bar, then come back.');
  return isAppleWebKit() || (os === 'android' && browser !== 'firefox')
    ? t('Allow them for this app in the settings of your device, then come back.')
    : t(
        'Open this page in the browser itself, allow them there from the icon at the left of the address bar, then come back.',
      );
}

function blockedToast(): void {
  toast({
    kind: 'warn',
    title: t('Notifications are blocked'),
    body: howToAllow(),
    timeout: 9000,
  });
}

/** the notifications of this page nobody has touched, by what they are about */
const shown = new Map<string, { close(): void }>();

/** A system notification, only while the page is hidden (otherwise the toast says it). */
export function systemNotify(title: string, body: string, tag: string): void {
  if (!document.hidden || !notificationsSupported() || Notification.permission !== 'granted') return;
  // renotify: it takes the place of the one before, which may still be listed from the last student, and is seen and
  // heard as that one was (without it, it is put there in silence)
  const about = { body, tag, renotify: true, icon: './icons/icon-192.png' };
  try {
    // (the app on an iPhone's home screen makes one without complaint, and shows nothing)
    if (os === 'ios') throw new Error('from the service worker only');
    const n = new Notification(title, { ...about, badge: './icons/badge-96.png' });
    shown.set(tag, n);
    n.onclick = () => {
      window.focus();
      n.close();
    };
  } catch {
    // Android and iOS show one only from the service worker (a tap on it: public/notify-sw.js)
    void navigator.serviceWorker?.ready
      .then(async (r) => {
        await r.showNotification(title, { ...about, data: location.href });
        const close = () => void r.getNotifications({ tag }).then((all) => all.forEach((n) => n.close()));
        shown.set(tag, { close });
      })
      .catch(() => {});
  }
}

/** Whoever is back at the page knows. */
function seen(): void {
  for (const n of shown.values()) n.close();
  shown.clear();
}

// ------------------------------------------------------------------------------------------------- title

const BASE_TITLE = 'Sonora Live';
let unseen = 0;
let roomLabel = '';

export function setTitleRoom(code: string): void {
  roomLabel = code ? ` · ${code}` : '';
  renderTitle();
}

export function bumpTitle(): void {
  if (!document.hidden) return;
  unseen++;
  renderTitle();
}

function renderTitle(): void {
  document.title = `${unseen ? `(${unseen}) ` : ''}${BASE_TITLE}${roomLabel}`;
}

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    seen();
    if (!unseen) return;
    unseen = 0;
    renderTitle();
  });
}

export function buzz(pattern: number | number[]): void {
  try {
    navigator.vibrate?.(pattern);
  } catch {
    // not supported
  }
}
