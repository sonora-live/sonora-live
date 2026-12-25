// What is open on screen (not part of the lesson itself).
//
//   sheet   null ⇄ one of the sheets: opening one replaces the other. The sound sheet carries the person it is
//           about, and closes when they leave.
//   menu    null ⇄ one of the menus: the bar's, the question before leaving among them, and the lesson timer's. A
//           sheet that opens closes it.
//   panel   null ⇄ 'chat' ⇄ 'sound': the side panel, and its tab. The chat is on screen in 'chat' only. Derived from what
//           was asked for (`asked`): the same, by hand; or 'beside', the chat that is open from the start where the
//           settings say so and there is room for it beside the lesson. That one is away while the screen is too narrow
//           (a tablet turned upright), where it would cover the lesson.
//   onTop   null ⇄ how the small window over all of these is closed (the emoji, the ink colours): it is its own.
//
// Back on Android closes one of them at a time, whatever is on top first: onTop, menu, sheet, panel (back.ts).
// Leaving the lesson closes all of it (closeAll).

import { computed, effect, signal, type ReadonlySignal } from '@preact/signals';
import { settings, update, updateMidi } from '../app/settings.ts';
import type { InkTool } from '../media/ink-core.ts';

export type SheetName = 'midi' | 'settings' | 'share' | 'lock' | 'shortcuts' | 'phone-cam';
/** the sheet with one person's sound, as this side hears it */
export type PersonSheet = { soundFrom: string };
export type SettingsTab = 'audio' | 'video' | 'room' | 'connection' | 'about';

export const sheet = signal<SheetName | PersonSheet | null>(null);
export const settingsTab = signal<SettingsTab>('audio');

export function openSettings(tab: SettingsTab = 'audio'): void {
  settingsTab.value = tab;
  sheet.value = 'settings';
}

/** whose sound the open sheet is about */
export const soundFrom = computed(() => {
  const s = sheet.value;
  return s && typeof s === 'object' ? s.soundFrom : null;
});

/** These people are in the lesson: a sheet about someone else (they left) has nothing to show. */
export function closeSheetOfOthers(here: readonly string[]): void {
  const id = soundFrom.peek();
  if (id && !here.includes(id)) sheet.value = null;
}

/** 'sound', 'rec': under their own button; 'sound-more', 'rec-more': the same, opened from More (small screens) */
export type MenuName = 'sound' | 'sound-more' | 'more' | 'rec' | 'rec-more' | 'leave' | 'timer';
export const menu = signal<MenuName | null>(null);
/** open this menu, or close it when it is the open one */
export const toggleMenu = (m: MenuName) => (menu.value = menu.peek() === m ? null : m);
effect(() => {
  if (sheet.value) menu.value = null;
});

export type PanelTab = 'chat' | 'sound';
/** there is room for the panel beside the lesson */
export const wideScreen = screenIs('(min-width: 901px)');
const asked = signal<PanelTab | 'beside' | null>(null);
export const panel = computed<PanelTab | null>(() => {
  if (asked.value !== 'beside') return asked.value;
  return wideScreen.value ? 'chat' : null;
});

/** A lesson begins. */
export function panelAtStart(): void {
  asked.value = wideScreen.peek() && settings.peek().chatOpen ? 'beside' : null;
}
/** Open the panel at a tab, or close it (null); open or not is kept for the next lesson. */
export function showPanel(tab: PanelTab | null): void {
  asked.value = tab;
  update({ chatOpen: tab !== null });
}
/** One writes in it: it stays, also when the tablet is turned and it covers the lesson. */
export function keepPanel(): void {
  asked.value = panel.peek();
}
/** the chat is being opened by whoever wants to write in it now */
let toWrite = false;
/** The Chat button and its key: to the chat, from the Sound tab too; away when the chat is there already. */
export function toggleChat(): void {
  toWrite = panel.peek() !== 'chat';
  showPanel(toWrite ? 'chat' : null);
}
/** (asked once, by the message box) */
export function takesWriting(): boolean {
  const now = toWrite;
  toWrite = false;
  return now;
}

/** what is typed in the chat and not sent yet: there again when the panel is */
export const draft = signal('');

/** a small window over everything else (the emoji, the ink colours): how it is closed */
export const onTop = signal<(() => void) | null>(null);

export type Tool = 'view' | InkTool | 'text' | 'eraser';
/** what this side's hand holds on the score */
export const tool = signal<Tool>('view');

/** The lesson is left: nothing of it stays open for the next one, or in one's hand (the first finger that scrolls the next
 * student's score would draw on it). */
export function closeAll(): void {
  tool.value = 'view';
  sheet.value = null;
  menu.value = null;
  asked.value = null;
  draft.value = '';
}

/** Follows the size of the screen (the same words are in styles.css). */
function screenIs(query: string): ReadonlySignal<boolean> {
  const media = typeof window === 'undefined' ? null : window.matchMedia(query);
  const is = signal(!!media?.matches);
  media?.addEventListener('change', () => (is.value = media.matches));
  return is;
}
/** a phone held sideways: an open tool lies over the picture */
export const lowScreen = screenIs('(max-height: 480px)');
/** any phone: it lies over the score */
export const phoneScreen = screenIs('(max-height: 480px), (max-width: 640px)');
/** a phone held sideways, or a small one: there is no room for a video and a tool */
export const smallScreen = screenIs('(max-height: 480px), (max-width: 640px) and (max-height: 600px)');

/** the on-screen keys, opened by hand (kept for next time) */
export const keyboardOpen = signal(settings.peek().midi.keysOpen);
effect(() => {
  const open = keyboardOpen.value;
  if (open !== settings.peek().midi.keysOpen) updateMidi({ keysOpen: open });
});
/** the backing track player opened or hidden by hand; null: by itself (shown while a track is shared) */
export const trackOpen = signal<boolean | null>(null);
/** the metronome's panel, the same way (shown while it runs) */
export const metroOpen = signal<boolean | null>(null);
/** the tuner's panel, opened by hand */
export const tunerOpen = signal(false);
/** the Music strip opened from the bar (it also shows while any of its tools does) */
export const musicOpen = signal(false);
/** the note being written on the score (its id): on a small screen, what is around the score makes room for it (`data-writing`
 * in styles.css). It ends a moment after the text is closed, when the press that closed it is over. */
export const writing = signal<string | null>(null);
