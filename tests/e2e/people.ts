// People in a lesson, for the browser tests: a browser context each, who enters, who is connected.
// (Over a simulated network, with a simulated instrument: tests/e2e/sim.ts.)

import { expect, type Browser, type Page } from '@playwright/test';
import { media } from './media.ts';

/** who someone is in a test: musicians all join alike; an observer comes with the observer's link */
export type Role = 'student' | 'teacher' | 'observer';

/** the local relay of the dev/preview server, and the session on window (also in a production build) */
export const Q = '?relay=local&debug';

/** The address a person opens: an observer gets the observer's link (`watch`). */
export const urlFor = (role: Role, hash = '') => `/${Q}${role === 'observer' ? '&watch' : ''}${hash ? `#${hash}` : ''}`;

export async function person(browser: Browser, name: string, role: Role, hash = ''): Promise<Page> {
  const ctx = await browser.newContext({ permissions: media() });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log(`[${name}] pageerror`, e.message));
  await page.goto(urlFor(role, hash));
  await page.getByPlaceholder('e.g. Clara').fill(name);
  return page;
}

export async function enter(page: Page): Promise<void> {
  await page.locator('.join-card .btn-primary').click();
  await expect(page.getByTestId('room')).toBeVisible();
  // (a test is faster than a hand: what it presses next at the same place would be the second tap of a double tap, which
  // does nothing: src/ui/taps.ts. After a key it is not)
  await page.keyboard.press('Shift');
}

export const codeOf = (page: Page) => page.evaluate(() => location.hash.slice(1));

/** Peer views of the session (exposed on window.sonora in development). */
export function peers(page: Page) {
  return page.evaluate(() =>
    (
      window as unknown as {
        sonora: {
          peers: { value: { info: { name: string; role: string }; link: string; stats: unknown; remote: unknown }[] };
        };
      }
    ).sonora.peers.value.map((p) => ({
      name: p.info.name,
      role: p.info.role,
      link: p.link,
      stats: p.stats as Record<string, unknown> | null,
      remote: p.remote,
    })),
  );
}

export async function connected(page: Page, n: number): Promise<void> {
  await expect
    .poll(async () => (await peers(page)).filter((p) => p.link === 'connected' && p.remote).length, { timeout: 20_000 })
    .toBe(n);
}
