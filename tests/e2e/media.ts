// The permissions a test's browser context starts with: Chromium takes camera and microphone; Firefox knows no
// such permissions (its fake devices and prefs, playwright.config.ts, stand in for them).

import { test } from '@playwright/test';

export function media(...names: ('camera' | 'microphone')[]): string[] {
  const list = names.length ? names : ['camera', 'microphone'];
  return test.info().project.name.startsWith('firefox') ? [] : list;
}

/**
 * Closes every page a test opened (the tests make their own contexts, which Playwright leaves open): without it,
 * the people of earlier tests stay in their lessons, cameras and microphones running, and slow down the next ones.
 */
export async function closeAll({ browser }: { browser: import('@playwright/test').Browser }): Promise<void> {
  await Promise.all(browser.contexts().map((c) => c.close().catch(() => {})));
}

/**
 * For a page (`addInitScript`) whose microphone or camera is lost in the test: Firefox tells the listeners of a track
 * only what it says itself, unless this fourth argument asks for more. The test could not say that the track ended.
 */
export function tracksCanEnd(): void {
  const add = EventTarget.prototype.addEventListener as (...a: unknown[]) => void;
  MediaStreamTrack.prototype.addEventListener = function (this: MediaStreamTrack, ...a: unknown[]) {
    add.call(this, a[0], a[1], a[2] ?? false, true);
  };
}
