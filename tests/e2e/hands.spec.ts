// What hands do without thinking: two fingers on a score, typing as soon as the chat is open, a file dropped wherever
// there is room, words pasted from a table.

import { readFileSync } from 'node:fs';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { closeAll, media } from './media.ts';
import { codeOf, connected, enter, person, Q } from './people.ts';

test.afterEach(closeAll);

const scans = readFileSync(new URL('files/scanned-score.pdf', import.meta.url));

/** A phone or tablet with a score open, alone in the lesson. */
async function withScore(browser: Browser, width: number, height: number): Promise<Page> {
  const ctx = await browser.newContext({
    permissions: media(),
    viewport: { width, height },
    hasTouch: true,
    isMobile: true,
  });
  const p = await ctx.newPage();
  await p.goto(`/${Q}`);
  await enter(p);
  await p.getByTestId('btn-music').click();
  await p.getByTestId('chip-score').click();
  const chooser = p.waitForEvent('filechooser');
  await p.getByTestId('score-open').click();
  await (await chooser).setFiles({ name: 'Scan.pdf', mimeType: 'application/pdf', buffer: scans });
  await expect(p.getByTestId('score-page')).toHaveText('1 of 3', { timeout: 20_000 });
  return p;
}

/** Fingers on the glass (places as on the screen, whatever part of the page it shows). */
async function fingers(p: Page) {
  const cdp = await p.context().newCDPSession(p);
  const touch = async (type: 'touchStart' | 'touchMove' | 'touchEnd', at: [number, number][]) => {
    const k = await p.evaluate(() => visualViewport!.scale);
    await cdp.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: at.map(([x, y], id) => ({ x: x / k, y: y / k, id })),
    });
  };
  return {
    async drag(x: number, y: number, dx: number, dy: number) {
      await touch('touchStart', [[x, y]]);
      for (let i = 1; i <= 12; i++) await touch('touchMove', [[x + (dx * i) / 12, y + (dy * i) / 12]]);
      await touch('touchEnd', []);
      await p.waitForTimeout(500);
    },
    /** two fingers, `from` and then `to` pixels away from the point between them */
    async pinch(x: number, y: number, from: number, to: number) {
      await touch('touchStart', [[x - from, y]]);
      for (let i = 0; i <= 20; i++) {
        const d = from + ((to - from) * i) / 20;
        await touch(i ? 'touchMove' : 'touchStart', [
          [x - d, y],
          [x + d, y],
        ]);
        await p.waitForTimeout(20);
      }
      await touch('touchEnd', []);
      await p.waitForTimeout(500);
    },
  };
}

const view = (p: Page) =>
  p.evaluate(() => ({ scale: visualViewport!.scale, x: visualViewport!.offsetLeft, y: visualViewport!.offsetTop }));
const ink = (p: Page) =>
  p.evaluate(
    () => (window as unknown as { sonora: { score: { ink: { value: unknown[] } } } }).sonora.score.ink.value.length,
  );

test('a score enlarged with two fingers is moved with one; with the pen one writes, and two still zoom', async ({
  browser,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'fingers are only to be had in Chromium');
  const p = await withScore(browser, 390, 760);
  const hand = await fingers(p);
  await hand.pinch(240, 420, 40, 130);
  const near = await view(p);
  expect(near.scale).toBeGreaterThan(1.5);
  await hand.drag(200, 450, -120, 0);
  expect((await view(p)).x).toBeGreaterThan(near.x + 20);
  await hand.drag(200, 450, 120, 0);
  await hand.drag(200, 300, 0, 200);
  expect((await view(p)).y).toBeLessThan(near.y - 20);

  await p.evaluate(() => document.querySelector<HTMLElement>('[data-testid=ink-pen]')!.click());
  await hand.drag(200, 400, 20, 120);
  expect(await ink(p)).toBe(1);
  const before = await view(p);
  await hand.pinch(195, 420, 130, 40);
  expect((await view(p)).scale).toBeLessThan(before.scale - 0.3);
  // (the first of the two fingers has not written)
  expect(await ink(p)).toBe(1);
});

test('a phone held sideways shows the score, not mostly its tools', async ({ browser, browserName }) => {
  test.skip(browserName !== 'chromium', 'phones are only to be had in Chromium');
  const p = await withScore(browser, 780, 360);
  const box = (sel: string) => p.evaluate((sel) => document.querySelector(sel)!.getBoundingClientRect().height, sel);
  expect(await box('.score-bar')).toBeLessThan(50);
  expect(await box('.score-scroll')).toBeGreaterThan(130);
});

test('the chat is opened and one types at once: a message, and no shortcuts', async ({ browser }) => {
  const p = await person(browser, 'Clara', 'teacher');
  await enter(p);
  const box = p.getByRole('textbox', { name: 'Message' });
  for (const open of [() => p.getByTestId('btn-chat').click(), () => p.keyboard.press('c')]) {
    if (await p.getByTestId('chat').isVisible()) await p.getByTestId('btn-chat').click();
    await expect(p.getByTestId('chat')).toHaveCount(0);
    await open();
    await expect(box).toBeFocused();
    await p.keyboard.type('Move to 12');
    await expect(box).toHaveValue('Move to 12');
    await expect(p.getByTestId('btn-mic')).toHaveAccessibleName('Mute microphone');
    await p.keyboard.press('Enter');
    await expect(p.getByTestId('chat')).toContainText('Move to 12');
    // (and the keys are shortcuts again)
    await p.keyboard.press('Escape');
    await p.keyboard.press('m');
    await expect(p.getByTestId('btn-mic')).toHaveAccessibleName('Unmute microphone');
    await p.keyboard.press('m');
  }
});

test('a file dropped anywhere on the lesson is shared, and the lesson stays; words pasted with their picture are words', async ({
  browser,
}) => {
  const a = await person(browser, 'Clara', 'teacher');
  await enter(a);
  const b = await person(browser, 'Leo', 'student', await codeOf(a));
  await enter(b);
  await connected(a, 1);
  /** what the page did not leave to the browser (which would open the file) */
  const dropped = (on: string) =>
    a.evaluate((on) => {
      const data = new DataTransfer();
      data.items.add(new File(['%PDF-1.4'], 'etude.pdf', { type: 'application/pdf' }));
      const el = document.querySelector(on)!;
      return ['dragover', 'drop'].map((type) => {
        const e = new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: data });
        el.dispatchEvent(e);
        return e.defaultPrevented;
      });
    }, on);
  await a.getByTestId('tab-sound').click();
  expect(await dropped('.topbar')).toEqual([true, true]);
  await expect(a.getByTestId('chat')).toContainText('etude.pdf');
  await b.getByTestId('btn-chat').click();
  await b.getByTestId('btn-chat').click();
  await expect(b.getByTestId('chat')).toContainText('etude.pdf');

  const paste = (text: string) =>
    a.evaluate((text) => {
      const data = new DataTransfer();
      if (text) data.setData('text/plain', text);
      data.items.add(new File([new Uint8Array(50)], 'image.png', { type: 'image/png' }));
      const e = new ClipboardEvent('paste', { bubbles: true, cancelable: true });
      // (Firefox leaves the files out of an event made by hand)
      Object.defineProperty(e, 'clipboardData', { value: data });
      document.querySelector('.composer textarea')!.dispatchEvent(e);
      return e.defaultPrevented;
    }, text);
  // (left to the browser, which puts the words in)
  expect(await paste('Monday\tScales')).toBe(false);
  await expect(a.getByTestId('chat')).not.toContainText('image.png');
  expect(await paste('')).toBe(true);
  await expect(a.getByTestId('chat')).toContainText('image.png');
});

test('someone leaves the lesson: their phone, a camera until then, films for nobody any more', async ({ browser }) => {
  const a = await person(browser, 'Clara', 'teacher');
  await enter(a);
  const code = await codeOf(a);
  const b = await person(browser, 'Leo', 'student', code);
  await enter(b);
  await connected(a, 1);
  const id = await b.evaluate(() => (window as unknown as { sonora: { selfId: string } }).sonora.selfId);
  const phone = await (await browser.newContext({ permissions: media() })).newPage();
  await phone.goto(`/${Q}&cam=${id}&of=Leo#${code}`);
  await expect(phone.getByTestId('camera-mode')).toContainText('Live: a camera of Leo', { timeout: 25_000 });
  const tile = a.locator('[data-testid=tile]', { hasText: 'Leo · phone' });
  await expect(tile).toBeVisible({ timeout: 15_000 });
  await b.getByRole('button', { name: 'Leave' }).first().click();
  await b.getByRole('menu').getByRole('button', { name: 'Leave' }).click();
  await expect(b.getByText('Camera and microphone are off')).toBeVisible();
  await expect(phone.getByTestId('camera-mode')).toContainText('This camera is stopped', { timeout: 5000 });
  await expect(tile).toHaveCount(0);
});
