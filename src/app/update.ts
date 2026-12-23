// New releases reach everyone without a forced refresh (after Boom Buds). Two caches stand between a release
// and a browser: GitHub Pages serves every file with a 10-minute HTTP cache, and the service worker keeps a copy
// for offline use. So:
//  - every URL changes with its content (tools/versioning.ts): a page always gets files that match it;
//  - the service worker fetches pages from the network first (its copy is only for offline use). A new service worker
//    takes over at once, and throws away the files of the old build: so the browser is never told to look for one here.
//    It does by itself when a page is loaded, which is when the new files are needed. (Told so during a lesson, it took
//    away what that lesson had not loaded yet, such as the echo cancelling of a track that is opened later.)
//  - the build id written into index.html is compared with version.json on the server at start-up, every
//    5 minutes and whenever the app comes back to the foreground or online. A newer build is loaded at once in
//    the lobby; never during a lesson, where it waits for the lobby (after leaving, rejoining or a new room). Nor while
//    another tab is in one: loading this page again would take the old build's files from under it.

import { effect } from '@preact/signals';

const CHECK_MS = 5 * 60_000;
const TRIED_KEY = 'sonora.update.tried';
const RETRY_SAME_BUILD_MS = 10 * 60_000;
const TRIED_PROBE_KEY = 'sonora.update.probe';
/** in the lobby, an update waits until nobody has touched the page for this long */
const IDLE_MS = 20_000;
/** held by every tab that is in a lesson */
const LESSON_LOCK = 'sonora.in-lesson';
/** another tab is in a lesson: looked at again after this */
const ELSEWHERE_MS = 60_000;

/**
 * What this page knows of a newer build.
 *
 *   current ──look()──► asking ──there is one──► waiting ──in the lobby, untouched for a while──► installing ──► (reload)
 *      ▲                  │                        ▲       (at once when the page has just opened)     │
 *      └── none, offline ─┘                        └──────────── a lesson was entered meanwhile ───────┘
 */
type UpdateState = { at: 'current' } | { at: 'asking' } | { at: 'waiting'; build: string } | { at: 'installing' };

let now: UpdateState = { at: 'current' };
let quiet: ReturnType<typeof setTimeout> | undefined;
let lastTouch = 0;

/** The build this page belongs to (empty in development). */
export function buildId(): string {
  return document.querySelector<HTMLMetaElement>('meta[name="sonora-build"]')?.content ?? '';
}

async function onlineBuild(): Promise<string | null> {
  try {
    const r = await fetch(`${import.meta.env.BASE_URL}version.json?t=${Date.now()}`, { cache: 'no-store' });
    if (!r.ok) return null;
    const v = (await r.json()) as { build?: unknown };
    return typeof v.build === 'string' ? v.build : null;
  } catch {
    return null;
  }
}

/**
 * Load the newest build now: refresh the page's HTTP cache entry first, then reload. `mayReload` is asked at that
 * moment: the refresh takes a second or two, time enough to enter a lesson. False: the page stays, and the newest
 * build waits.
 */
export async function installUpdate(mayReload: () => boolean = () => true): Promise<boolean> {
  try {
    await fetch(location.href.split('#')[0], { cache: 'reload' });
  } catch {
    // offline: the reload will tell
  }
  if (!mayReload()) return false;
  location.reload();
  return true;
}

/**
 * May this build be loaded by itself? Once per build: a reload that still brings the old page (something between us and
 * the server, a cache that has not expired) is not tried again in this tab: no reload loop. (GitHub Pages' cache lasts
 * 10 minutes: after that, the same build is worth another try.) The attempt must be remembered for that: without
 * storage (site data blocked), no automatic reload at all; a normal visit still gets the newest page from the network.
 */
function worthTrying(build: string): boolean {
  try {
    sessionStorage.setItem(TRIED_PROBE_KEY, '1');
    sessionStorage.removeItem(TRIED_PROBE_KEY);
  } catch {
    return false;
  }
  try {
    const tried = (JSON.parse(sessionStorage.getItem(TRIED_KEY) ?? '{}') ?? {}) as { build?: string; at?: number };
    return tried.build !== build || Date.now() - (tried.at ?? 0) >= RETRY_SAME_BUILD_MS;
  } catch {
    return true; // an old value: as if nothing had been tried
  }
}

async function look(startup: boolean, inLesson: () => boolean): Promise<void> {
  if (now.at !== 'current') return;
  now = { at: 'asking' };
  const build = await onlineBuild();
  if (!build || build === buildId() || !worthTrying(build)) {
    now = { at: 'current' };
    return;
  }
  now = { at: 'waiting', build };
  if (startup) void install(inLesson);
  else installWhenQuiet(inLesson);
}

let letGo: (() => void) | null = null;

/** This tab is in a lesson, or not: the others can tell. */
function sayInLesson(yes: boolean): void {
  if (!yes) {
    letGo?.();
    letGo = null;
  } else if (!letGo) {
    const over = new Promise<void>((r) => (letGo = r));
    void navigator.locks?.request(LESSON_LOCK, { mode: 'shared' }, () => over).catch(() => {});
  }
}

/** Another tab of this browser is in a lesson (this one is in the lobby). */
async function lessonElsewhere(): Promise<boolean> {
  try {
    return !!(await navigator.locks?.query())?.held?.some((l) => l.name === LESSON_LOCK);
  } catch {
    return false;
  }
}

/** In the lobby, once nobody has touched the page for a while. */
function installWhenQuiet(inLesson: () => boolean): void {
  clearTimeout(quiet);
  if (now.at !== 'waiting' || inLesson()) return;
  if (Date.now() - lastTouch < IDLE_MS) quiet = setTimeout(() => installWhenQuiet(inLesson), IDLE_MS);
  else
    void lessonElsewhere().then((yes) => {
      if (yes) quiet = setTimeout(() => installWhenQuiet(inLesson), ELSEWHERE_MS);
      else void install(inLesson);
    });
}

async function install(inLesson: () => boolean): Promise<void> {
  if (now.at !== 'waiting' || inLesson()) return;
  const waiting = now;
  now = { at: 'installing' };
  try {
    sessionStorage.setItem(TRIED_KEY, JSON.stringify({ build: waiting.build, at: Date.now() }));
  } catch {
    now = { at: 'current' };
    return;
  }
  if (await installUpdate(() => !inLesson())) return;
  // a lesson was entered while the new build was being fetched: it waits for the lobby (which may be back already)
  now = waiting;
  installWhenQuiet(inLesson);
}

/** The service worker: offline copy of the app, the piano and the emoji names. */
function registerServiceWorker(): void {
  if (!('serviceWorker' in navigator)) return;
  void navigator.serviceWorker
    .register(`${import.meta.env.BASE_URL}sw.js`, { scope: import.meta.env.BASE_URL, updateViaCache: 'none' })
    .catch(() => {});
}

/** Watch for new builds (production builds only). `phase`: where the person is; only 'lobby' may reload. ('left': after
 * a lesson, with the way back.) */
export function watchForUpdates(phase: () => string): void {
  if (!buildId()) return;
  registerServiceWorker();
  const inLesson = () => phase() !== 'lobby';
  for (const ev of ['pointerdown', 'keydown'])
    window.addEventListener(ev, () => (lastTouch = Date.now()), { capture: true, passive: true });
  void look(true, inLesson);
  setInterval(() => void look(false, inLesson), CHECK_MS);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) void look(false, inLesson);
  });
  window.addEventListener('online', () => void look(false, inLesson));
  // back in the lobby after a lesson: the waiting update goes in
  effect(() => {
    // (on the goodbye page nothing more is needed of the old build)
    sayInLesson(inLesson() && phase() !== 'left');
    if (!inLesson()) installWhenQuiet(inLesson);
  });
}
