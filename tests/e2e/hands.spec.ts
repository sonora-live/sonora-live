// What hands do without thinking: two fingers on a score, typing as soon as the chat is open, a file dropped wherever
// there is room, words pasted from a table.

import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { crc32, deflateSync } from 'node:zlib';
import { expect, test, type Browser, type Locator, type Page } from '@playwright/test';
import { closeAll, media } from './media.ts';
import { codeOf, connected, enter, person, Q } from './people.ts';
import { burstsWav, openScore, openTool, scans } from './sim.ts';

test.afterEach(closeAll);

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
  await openScore(p);
  return p;
}

test('a file with a long name and no space in it: what is said of it stays on the screen', async ({ browser }) => {
  const at = async (width: number, height: number, code = '') => {
    const ctx = await browser.newContext({ permissions: media(), viewport: { width, height } });
    const page = await ctx.newPage();
    await page.goto(`/${Q}#${code}`);
    await enter(page);
    return page;
  };
  const p = await at(1366, 768);
  const q = await at(390, 664, await codeOf(p));
  await connected(p, 1);
  await openTool(p, 'track');
  const name = 'Rachmaninoff_Piano_Concerto_No_2_orchestra_only_karaoke.wav';
  await p
    .getByTestId('backing-track')
    .locator('input[type=file]')
    .setInputFiles({ name, mimeType: 'audio/wav', buffer: burstsWav(3) });
  const said = q.locator('.toast', { hasText: 'Rachmaninoff' });
  await expect(said).toBeVisible({ timeout: 20_000 });
  const ends = (el: Element) => [el.getBoundingClientRect().left >= 0, el.getBoundingClientRect().right <= innerWidth];
  expect(await said.evaluate(ends)).toEqual([true, true]);
  expect(await said.locator('.icon-btn').last().evaluate(ends)).toEqual([true, true]);
  await q.getByTestId('btn-chat').click();
  await expect(q.locator('.msg-sys', { hasText: 'Rachmaninoff' })).toBeVisible();
  expect(await q.locator('.chat-list').evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
});

test('someone whose camera is off, beside the score: their initial is whole, and their name is not on it', async ({
  browser,
}) => {
  const p = await withScore(browser, 390, 664);
  const other = await browser.newContext({ permissions: media() });
  const q = await other.newPage();
  await q.goto(`/${Q}#${await codeOf(p)}`);
  await enter(q);
  const tile = p.locator('.tiles .tile');
  await expect(tile.locator('video').first()).toBeAttached({ timeout: 30_000 });
  // (and one's own: the small picture)
  for (const page of [p, q]) await page.getByTestId('btn-cam').click();
  // (the initial is there before the first picture, too)
  await expect(tile.locator('video')).toHaveCount(0);
  await expect(tile.locator('.avatar')).toBeVisible();
  await expect(p.locator('.pip .avatar')).toBeVisible();
  for (const [width, height] of [
    [390, 664],
    [820, 1180],
    [844, 390],
    [1366, 650],
  ] as const) {
    await p.setViewportSize({ width, height });
    for (const who of [tile, p.locator('.pip')])
      await expect
        .poll(
          () =>
            who.evaluate((el) => {
              const box = el.getBoundingClientRect();
              const [face, name] = ['.avatar', '.tile-label > *, .pip-label'].map((q) =>
                el.querySelector(q)!.getBoundingClientRect(),
              );
              const said = [...el.querySelectorAll('.tile-center > span')].map((s) => s.getBoundingClientRect());
              const cut = [face!, ...said].filter((r) => r.height && (r.top < box.top || r.bottom > box.bottom));
              const under = [face!, ...said].filter((r) => r.height && r.bottom > name!.top + 1);
              return { cut: cut.length, under: under.length };
            }),
          `${width} × ${height}`,
        )
        .toEqual({ cut: 0, under: 0 });
  }
});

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

/** what the tests take from the page */
interface Page_ {
  sonora: {
    metronome: { start(): void; stop(): void; shared: { value: { running: boolean; bpm: number } } };
    midi: { lastLocal: { value: number } };
    peers: { value: { id: string }[] };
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
  // the metronome is started, by whoever: the notes stay in view, and the bar says that something plays
  await p.getByRole('button', { name: 'Hide the music tools' }).click();
  await p.evaluate(() => (window as unknown as Page_).sonora.metronome.start());
  await expect(p.getByTestId('btn-music').getByRole('img', { name: 'in use' })).toBeVisible();
  await expect(p.getByTestId('music')).toHaveCount(0);
  // a tool opened by hand lies over it: the last line can still be scrolled to, above the tool
  await p.getByTestId('btn-music').click();
  await p.getByTestId('chip-metronome').click();
  await expect(p.getByTestId('metronome')).toBeVisible();
  const under = () =>
    p.evaluate(() => {
      const el = document.querySelector('.score-scroll')!;
      el.scrollTop = el.scrollHeight;
      const at = (sel: string) => document.querySelector(sel)!.getBoundingClientRect();
      return at('.score-page-box').bottom - at('.music').top;
    });
  await expect.poll(under).toBeLessThanOrEqual(0);
  // (and someone's MIDI piano does not bring up the keys over the whole picture)
  await p.getByRole('button', { name: 'Hide the music tools' }).click();
  await p.evaluate(() => {
    const { midi, metronome } = (window as unknown as Page_).sonora;
    metronome.stop();
    midi.lastLocal.value = 1;
  });
  await p.waitForTimeout(300);
  await expect(p.getByTestId('keyboard')).toHaveCount(0);
});

test('a small phone held sideways: the score has the height, not a row of pictures; upright, and with the keyboard out, the page has the width', async ({
  browser,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'phones are only to be had in Chromium');
  const p = await withScore(browser, 640, 360);
  await p.getByRole('button', { name: 'Hide the music tools' }).click();
  const box = () =>
    p.evaluate(() => {
      const { width, height } = document.querySelector('.score-scroll')!.getBoundingClientRect();
      return { width, height };
    });
  expect((await box()).height).toBeGreaterThan(170);
  await p.setViewportSize({ width: 360, height: 640 });
  await expect.poll(async () => (await box()).width).toBeGreaterThan(310);
  // a word is written, with the metronome’s panel out: the box is not under it when the keyboard comes
  await p.getByTestId('btn-music').click();
  await p.getByTestId('chip-metronome').click();
  await p.getByRole('button', { name: 'Text' }).click();
  await p.locator('.score-page-box').tap({ position: { x: 100, y: 200 } });
  await expect(p.getByTestId('score-text')).toBeFocused();
  await p.setViewportSize({ width: 360, height: 350 });
  expect((await box()).width).toBeGreaterThan(310);
  await expect(p.getByTestId('music')).toBeHidden();
  await p.keyboard.type('rit.');
  await p.keyboard.press('Enter');
  await expect(p.getByTestId('music')).toBeVisible();
});

test('a tablet held sideways with a score open, and the other one starts the metronome: another tempo can be typed', async ({
  browser,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'phones are only to be had in Chromium');
  const p = await withScore(browser, 1024, 640);
  await p.getByRole('button', { name: 'Hide the music tools' }).click();
  await p.evaluate(() => (window as unknown as Page_).sonora.metronome.start());
  const tempo = p.getByRole('spinbutton', { name: 'Tempo' });
  await tempo.tap();
  // (the keyboard comes out: the page is as low as that of a phone held sideways)
  await p.setViewportSize({ width: 1024, height: 340 });
  await p.waitForTimeout(300);
  await expect(tempo).toBeFocused();
  await p.keyboard.press('Control+A');
  await p.keyboard.type('96');
  await p.keyboard.press('Enter');
  await p.setViewportSize({ width: 1024, height: 640 });
  await expect(tempo).toHaveValue('96');
  expect(await p.evaluate(() => (window as unknown as Page_).sonora.metronome.shared.value.bpm)).toBe(96);
});

test('a phone upright with a score open: whatever the other one starts, the notes keep their place', async ({
  browser,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'phones are only to be had in Chromium');
  const p = await withScore(browser, 390, 664);
  await p.getByRole('button', { name: 'Hide the music tools' }).click();
  const notes = () => p.evaluate(() => document.querySelector('.score-scroll')!.getBoundingClientRect().height);
  for (const [width, height, least] of [
    [375, 553, 250],
    [360, 640, 330],
    [390, 664, 350],
    [430, 739, 430],
  ]) {
    await p.setViewportSize({ width, height });
    await p.evaluate(() => (window as unknown as Page_).sonora.metronome.start());
    await p.waitForTimeout(300);
    await expect(p.getByTestId('music')).toHaveCount(0);
    expect(await notes()).toBeGreaterThan(least);
    // opened by hand, it lies over them
    await p.getByTestId('btn-music').click();
    await p.getByTestId('chip-metronome').click();
    await expect(p.getByTestId('metronome')).toBeVisible();
    expect(await notes()).toBeGreaterThan(least);
    await p.getByRole('button', { name: 'Hide the music tools' }).click();
    await p.evaluate(() => (window as unknown as Page_).sonora.metronome.stop());
  }
});

test('a word written on the score of a phone is seen while it is written: no picture on it, and room for it sideways', async ({
  browser,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'phones are only to be had in Chromium');
  const p = await withScore(browser, 390, 664);
  await p.getByRole('button', { name: 'Hide the music tools' }).click();
  // (what is told on entering has come and gone)
  const told = p.locator('.toast', { hasText: 'Measuring your speakers' });
  await expect(told).toBeVisible();
  await expect(told).toHaveCount(0);
  for (const [width, height, keyboard] of [
    [390, 664, 300],
    [740, 360, 180],
  ]) {
    await p.setViewportSize({ width, height });
    await p.waitForTimeout(300);
    await p.getByTestId('ink-text').click();
    const page = (await p.locator('.score-scroll').boundingBox())!;
    // (where one’s own picture lies when it is upright)
    await p.mouse.click(page.x + page.width * 0.5, page.y + page.height * 0.8);
    const field = p.getByTestId('score-text');
    await expect(field).toBeVisible();
    // the keyboard comes out, and the browser brings the field into sight
    await p.setViewportSize({ width, height: height - keyboard });
    await field.pressSequentially('plus lent, main gauche');
    await p.waitForTimeout(300);
    const seen = await field.evaluate((el) => {
      const r = el.getBoundingClientRect();
      // (where the words are, not the whole box)
      const ys = [8, 14, 20].map((down) => r.top + down);
      const xs = [10, 75, 140].map((right) => r.left + right);
      return xs.map((x) => ys.map((y) => document.elementFromPoint(x, y) === el));
    });
    expect(seen.flat(), `${width} × ${height}`).toEqual(Array(9).fill(true));
    await expect(p.getByTestId('self-view')).toBeHidden();
    await field.press('Enter');
    await p.setViewportSize({ width, height });
    await expect(p.getByTestId('btn-mic')).toBeVisible();
    await expect(p.getByTestId('self-view')).toBeVisible();
  }
});

test('a word on a photo of a page, on a phone: the page stays as large, and the next tool is chosen with one tap', async ({
  browser,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'phones are only to be had in Chromium');
  const p = await withScore(browser, 740, 360);
  // a page wider than high
  const photo = await p.evaluate(() => {
    const c = document.createElement('canvas');
    [c.width, c.height] = [1600, 1200];
    const g = c.getContext('2d')!;
    g.fillStyle = '#fff';
    g.fillRect(0, 0, 1600, 1200);
    return c.toDataURL('image/png').split(',')[1];
  });
  await p.getByTestId('score-close').click();
  const chooser = p.waitForEvent('filechooser');
  await p.getByTestId('score-open').click();
  await (await chooser).setFiles({ name: 'Foto.png', mimeType: 'image/png', buffer: Buffer.from(photo, 'base64') });
  await expect(p.getByTestId('score-page')).toHaveText('1 of 1');
  const box = p.locator('.score-page-box');
  const wide = async () => Math.round((await box.boundingBox())!.width);
  const text = p.getByTestId('score-text');
  for (const [width, height, keyboard] of [
    [740, 360, 190],
    [390, 664, 300],
    [1024, 700, 340],
  ]) {
    await p.setViewportSize({ width, height });
    await p.waitForTimeout(400);
    const before = await wide();
    const at = `${width} × ${height}`;
    for (const next of ['ink-pen', 'ink-eraser', 'ink-color']) {
      await p.getByTestId('ink-text').tap();
      // near the right edge of the page
      const scroll = (await p.locator('.score-scroll').boundingBox())!;
      const page = (await box.boundingBox())!;
      const right = Math.min(page.x + page.width, scroll.x + scroll.width);
      await p.touchscreen.tap(right - 40, scroll.y + scroll.height * 0.7);
      await expect(text).toBeFocused();
      await p.setViewportSize({ width, height: height - keyboard });
      await text.pressSequentially('mehr');
      await p.waitForTimeout(200);
      expect(await wide(), `${at}, writing`).toBe(before);
      // the field is on the page, and in sight above the keyboard
      const field = (await text.boundingBox())!;
      const seen = (await p.locator('.score-scroll').boundingBox())!;
      expect(field.x + field.width).toBeLessThanOrEqual(seen.x + seen.width + 1);
      expect(field.y + 20).toBeLessThanOrEqual(seen.y + seen.height);
      await p.getByTestId(next).tap();
      if (next === 'ink-color') await expect(p.locator('.score-colors')).toBeVisible();
      else await expect(p.getByTestId(next)).toHaveAttribute('aria-pressed', 'true');
      await expect(text).toHaveCount(0);
      await p.setViewportSize({ width, height });
      await expect(p.getByTestId('btn-mic')).toBeVisible();
      await p.waitForTimeout(200);
      expect(await wide(), `${at}, afterwards`).toBe(before);
    }
  }
  // the phone is turned in the middle of a word
  await p.setViewportSize({ width: 740, height: 360 });
  await p.waitForTimeout(400);
  const sideways = await wide();
  await p.setViewportSize({ width: 390, height: 664 });
  await p.getByTestId('ink-text').tap();
  await p.getByTestId('score-ink').tap({ position: { x: 60, y: 60 } });
  await text.pressSequentially('mehr');
  await p.setViewportSize({ width: 740, height: 360 });
  await p.waitForTimeout(300);
  await text.press('Enter');
  await expect(p.getByTestId('btn-mic')).toBeVisible();
  await p.waitForTimeout(300);
  expect(await wide()).toBe(sideways);
  const words = await p.evaluate(() =>
    (window as unknown as { sonora: { score: { ink: { value: { text?: string }[] } } } }).sonora.score.ink.value.map(
      (k) => k.text,
    ),
  );
  expect(words).toEqual(Array(10).fill('mehr'));
});

test('a phone is turned upright to see the whole page, and back: one reads on where one was', async ({ browser }) => {
  const p = await withScore(browser, 844, 390);
  /** what is at the top: how far down the page, in % */
  const place = () =>
    p.locator('.score-scroll').evaluate((el) => {
      const page = el.querySelector('.score-page-box')!.getBoundingClientRect();
      return Math.round((100 * (el.getBoundingClientRect().top - page.top)) / page.height);
    });
  // (and on a tablet, enlarged by hand: as wide both ways)
  for (const [width, height, larger] of [
    [844, 390, 0],
    [1180, 820, 2],
  ]) {
    await p.setViewportSize({ width, height });
    await p.waitForTimeout(400);
    for (let i = 0; i < larger; i++) await p.getByRole('button', { name: 'Zoom in' }).click();
    await p.waitForTimeout(300);
    await p.locator('.score-scroll').evaluate((el) => (el.scrollTop = 0.6 * (el.scrollHeight - el.clientHeight)));
    await p.waitForTimeout(300);
    const before = await place();
    expect(before).toBeGreaterThan(15);
    await p.setViewportSize({ width: height, height: width });
    await p.waitForTimeout(500);
    expect(await place()).toBeLessThanOrEqual(0);
    await p.setViewportSize({ width, height });
    await p.waitForTimeout(500);
    expect(Math.abs((await place()) - before), `${width} × ${height}`).toBeLessThanOrEqual(1);
    // a page turned while upright is read from its top
    await p.setViewportSize({ width: height, height: width });
    await p.waitForTimeout(500);
    await p.getByRole('button', { name: 'Next page' }).click();
    await p.waitForTimeout(1500);
    await p.setViewportSize({ width, height });
    await p.waitForTimeout(500);
    expect(await place()).toBeLessThanOrEqual(0);
  }
});

test('two people beside a score: one’s own picture hides neither of them', async ({ browser }) => {
  const p = await withScore(browser, 1366, 650);
  for (const name of ['Leo', 'Max']) {
    await enter(await person(browser, name, 'student', await codeOf(p)));
    if (name === 'Max') await p.getByTestId('knock').getByRole('button', { name: 'Let in' }).click({ timeout: 20_000 });
  }
  await expect(p.getByTestId('tile')).toHaveCount(2, { timeout: 20_000 });
  for (const [width, height] of [
    [1366, 650],
    [1920, 950],
    [740, 360],
  ]) {
    await p.setViewportSize({ width, height });
    await p.waitForTimeout(400);
    const own = (await p.getByTestId('self-view').boundingBox())!;
    for (const i of [0, 1]) {
      const r = (await p.getByTestId('tile').nth(i).boundingBox())!;
      const w = Math.max(0, Math.min(own.x + own.width, r.x + r.width) - Math.max(own.x, r.x));
      const h = Math.max(0, Math.min(own.y + own.height, r.y + r.height) - Math.max(own.y, r.y));
      expect((w * h) / (r.width * r.height), `picture ${i + 1} at ${width} × ${height}`).toBeLessThan(0.35);
    }
  }
});

test('the colours of the ink are put away by Escape, by another tool, and by drawing', async ({ browser }) => {
  const p = await withScore(browser, 1280, 800);
  const colours = p.locator('.score-colors');
  // (with a finger, as on a tablet: Playwright's Firefox sends no pointer events for a mouse on such a screen)
  const open = async () => {
    await p.getByTestId('ink-color').tap();
    await expect(colours).toBeVisible();
  };
  await p.getByTestId('ink-marker').tap();
  await open();
  await p.keyboard.press('Escape');
  await expect(colours).toHaveCount(0);
  await expect(p.getByTestId('ink-marker')).toHaveAttribute('aria-pressed', 'true');
  await open();
  await p.getByTestId('ink-pen').tap();
  await expect(colours).toHaveCount(0);
  await open();
  await p.getByRole('button', { name: 'Next page' }).tap();
  await expect(colours).toHaveCount(0);
  // the swatch itself still closes it, and a colour is still chosen
  await open();
  await p.getByTestId('ink-color').tap();
  await expect(colours).toHaveCount(0);
  await open();
  await colours.getByRole('radio').nth(2).tap();
  await expect(colours).toHaveCount(0);
  await p.getByTestId('ink-color').tap();
  await expect(colours.getByRole('radio').nth(2)).toHaveAttribute('aria-checked', 'true');
});

test('a long press on a word in the sound panel explains it on the screen, not below it', async ({
  browser,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'phones are only to be had in Chromium');
  const ctx = await browser.newContext({
    permissions: media(),
    viewport: { width: 390, height: 664 },
    hasTouch: true,
    isMobile: true,
  });
  const p = await ctx.newPage();
  await p.goto(`/${Q}`);
  await enter(p);
  await p.getByTestId('btn-chat').tap();
  await p.getByTestId('tab-sound').tap();
  // (it slides in: measured on the way, a word is not where it is pressed)
  const slides = await p
    .getByTestId('sound-panel')
    .evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)).then((all) => all.length));
  expect(slides).toBeGreaterThan(0);
  const cdp = await ctx.newCDPSession(p);
  const words = await p.locator('.sound-panel [data-tip]').all();
  let low = 0;
  for (const word of words) {
    const at = (await word.boundingBox())!;
    if (at.y + at.height > 664) continue;
    low = Math.max(low, at.y);
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: at.x + 10, y: at.y + at.height / 2 }],
    });
    const tip = p.locator('.sp-tip');
    await expect(tip).toBeVisible();
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    const box = (await tip.boundingBox())!;
    expect([box.y >= 0, box.y + box.height <= 664], await word.innerText()).toEqual([true, true]);
    // (beside the word, not on it)
    expect(box.y >= at.y + at.height || box.y + box.height <= at.y).toBe(true);
    await p.touchscreen.tap(200, 30);
  }
  expect(low).toBeGreaterThan(400);
});

test('a score on a small laptop is wide enough to read again after the full screen, also while one writes in the chat', async ({
  browser,
}) => {
  const p = await person(browser, 'Clara', 'teacher');
  await p.setViewportSize({ width: 1366, height: 650 });
  await enter(p);
  await openScore(p);
  await p.getByRole('button', { name: 'Hide the music tools' }).click();
  if (!(await p.locator('.chat textarea').count())) await p.getByTestId('btn-chat').click();
  await p.locator('.chat textarea').focus();
  const width = () => p.evaluate(() => document.querySelector<HTMLElement>('.score-page-box')!.offsetWidth);
  await expect.poll(width).toBeGreaterThan(500);
  const before = await width();
  // (F11, and back: as wide as before, and higher for a while)
  await p.setViewportSize({ width: 1366, height: 900 });
  await expect.poll(width).toBeLessThan(500);
  await p.setViewportSize({ width: 1366, height: 650 });
  await expect.poll(width).toBe(before);
});

test('a score made larger on a laptop keeps its size, and the line one reads, when a tool opens below it', async ({
  browser,
}) => {
  const p = await person(browser, 'Clara', 'teacher');
  await p.setViewportSize({ width: 1366, height: 650 });
  await enter(p);
  await openScore(p);
  await p.getByRole('button', { name: 'Hide the music tools' }).click();
  const page = () =>
    p.evaluate(() => {
      const el = document.querySelector<HTMLElement>('.score-scroll')!;
      const { offsetWidth: width } = document.querySelector<HTMLElement>('.score-page-box')!;
      return { width, line: Math.round((100 * el.scrollTop) / width) };
    });
  // (wide enough to read, from the start)
  await expect.poll(async () => (await page()).width).toBeGreaterThan(500);
  await p.locator('.score-scroll').evaluate((el) => (el.scrollTop = 300));
  await p.waitForTimeout(100);
  const { line } = await page();
  for (let i = 0; i < 2; i++) await p.getByRole('button', { name: 'Zoom in' }).click();
  const larger = await page();
  expect(larger.width).toBeGreaterThan(900);
  expect(Math.abs(larger.line - line)).toBeLessThanOrEqual(1);
  await p.evaluate(() => (window as unknown as Page_).sonora.metronome.start());
  await expect(p.getByTestId('metronome')).toBeVisible();
  await p.waitForTimeout(200);
  expect(await page()).toEqual(larger);
  // and all of it at a glance
  await p.evaluate(() => (window as unknown as Page_).sonora.metronome.stop());
  await p.getByRole('button', { name: 'The whole page' }).click();
  await expect
    .poll(() =>
      p.evaluate(() => {
        const el = document.querySelector('.score-scroll')!;
        return el.scrollHeight - el.clientHeight;
      }),
    )
    .toBeLessThanOrEqual(1);
});

test('“+” of the score pressed again and again, the mouse where it is: larger each time', async ({ browser }) => {
  // (a button came to the end of the row, pushed "+" away, and took its place: every other press undid the last)
  const p = await person(browser, 'Clara', 'teacher');
  await p.setViewportSize({ width: 1440, height: 900 });
  await enter(p);
  await openScore(p);
  const width = () => p.evaluate(() => document.querySelector<HTMLElement>('.score-page-box')!.offsetWidth);
  const plus = (await p.getByRole('button', { name: 'Zoom in' }).boundingBox())!;
  let before = await width();
  for (let i = 0; i < 3; i++) {
    await p.mouse.click(plus.x + plus.width / 2, plus.y + plus.height / 2);
    await expect.poll(width, { message: `press ${i + 1}` }).toBeGreaterThan(before);
    before = await width();
    await p.waitForTimeout(600);
  }
});

test('the link of another lesson, opened where one was left: that lesson’s first page', async ({ browser }) => {
  const p = await person(browser, 'Clara', 'teacher');
  await enter(p);
  // (Firefox would stop at every picture on the way to the buttons)
  expect(await p.evaluate(() => [...document.querySelectorAll('video')].every((v) => v.tabIndex === -1))).toBe(true);
  await p.getByRole('button', { name: 'Leave' }).click();
  await expect(p.getByRole('button', { name: 'Rejoin' })).toBeVisible();
  await p.evaluate(() => (location.hash = '#ABC234'));
  await expect(p.locator('.join-card')).toBeVisible();
  await expect(p.getByRole('button', { name: 'Rejoin' })).toHaveCount(0);
});

test('the page is turned by the other one while a word is written on it: the rest of the word is no shortcut', async ({
  browser,
}) => {
  const a = await person(browser, 'Clara', 'teacher');
  await enter(a);
  const b = await person(browser, 'Leo', 'student', await codeOf(a));
  await enter(b);
  await connected(b, 1);
  await a.getByTestId('btn-music').click();
  await a.getByTestId('chip-score').click();
  const chooser = a.waitForEvent('filechooser');
  await a.getByTestId('score-open').click();
  await (await chooser).setFiles({ name: 'Scan.pdf', mimeType: 'application/pdf', buffer: scans });
  await expect(b.getByTestId('score-page')).toHaveText('1 of 3', { timeout: 20_000 });
  await b.getByRole('button', { name: 'Text' }).click();
  await b.locator('.score-page-box').click({ position: { x: 100, y: 100 } });
  await expect(b.getByTestId('score-text')).toBeFocused();
  await b.keyboard.type('f al');
  // (without a pause: a second after the last letter, the keys are shortcuts again)
  const turned = a.getByRole('button', { name: 'Next page' }).click();
  while (await b.getByTestId('score-text').count()) await b.keyboard.type('l', { delay: 30 });
  await b.keyboard.type(' tempo mv', { delay: 60 });
  await turned;
  const ticks = () => b.evaluate(() => (window as unknown as Page_).sonora.metronome.shared.value.running);
  expect(await ticks()).toBe(false);
  await expect(b.getByTestId('btn-mic')).toHaveAccessibleName('Mute microphone');
  await expect(b.getByTestId('score-page')).toHaveText('2 of 3');
  // (what was written before is kept, and after a moment the keys are shortcuts again)
  expect(await ink(b)).toBe(1);
  await b.waitForTimeout(1100);
  await b.keyboard.press('t');
  await expect.poll(ticks).toBe(true);
});

test('a low laptop with a score and other tools open: one’s own picture hides no name, and is all picture', async ({
  browser,
}) => {
  const a = await person(browser, 'Clara', 'teacher');
  await a.setViewportSize({ width: 1366, height: 650 });
  await enter(a);
  const b = await person(browser, 'Leo', 'student', await codeOf(a));
  await enter(b);
  await connected(a, 1);
  await a.getByTestId('btn-music').click();
  await a.getByTestId('chip-score').click();
  const chooser = a.waitForEvent('filechooser');
  await a.getByTestId('score-open').click();
  await (await chooser).setFiles({ name: 'Scan.pdf', mimeType: 'application/pdf', buffer: scans });
  await expect(a.getByTestId('score-page')).toHaveText('1 of 3', { timeout: 20_000 });
  for (const chip of ['chip-metronome', 'chip-track', 'chip-tuner']) await a.getByTestId(chip).click();
  await expect(a.locator('.pip video')).toBeVisible();
  for (const [width, height] of [
    [1366, 650],
    [1024, 700],
    [1280, 720],
    [1366, 768],
  ]) {
    await a.setViewportSize({ width, height });
    await a.waitForTimeout(500);
    const seen = await a.evaluate(() => {
      const [name, own] = ['.tile .tile-label', '.pip'].map((x) => document.querySelector(x)!.getBoundingClientRect());
      const v = document.querySelector<HTMLVideoElement>('.pip video')!;
      const over = (p: 'left' | 'top', q: 'right' | 'bottom') =>
        Math.max(0, Math.min(name[q], own[q]) - Math.max(name[p], own[p]));
      return {
        // (their corners may touch)
        hidden: (over('left', 'right') * over('top', 'bottom')) / (name.width * name.height) > 0.03,
        black: Math.abs(own.width / own.height - v.videoWidth / v.videoHeight) > 0.05,
      };
    });
    expect(seen, `${width} × ${height}`).toEqual({ hidden: false, black: false });
  }
  // with the keys: the arrows go through the colours, and turn no page behind them; and the two write in two colours
  await a.getByTestId('ink-color').focus();
  await a.keyboard.press('Enter');
  await expect(a.locator('.score-colors')).toBeVisible();
  for (let i = 0; i < 2; i++) await a.keyboard.press('ArrowRight');
  await expect(a.locator('.score-colors button').nth(1)).toBeFocused();
  await expect(a.getByTestId('score-page')).toHaveText('1 of 3');
  await a.keyboard.press('Escape');
  await expect(b.getByTestId('score-page')).toHaveText('1 of 3', { timeout: 20_000 });
  const ink = (p: Page) => p.getByTestId('ink-color').locator('.swatch').getAttribute('style');
  expect(await ink(a)).not.toBe(await ink(b));
});

test('in a group with a score open, nobody’s picture lies over another’s name', async ({ browser }) => {
  const a = await person(browser, 'Clara', 'teacher');
  await a.setViewportSize({ width: 1366, height: 650 });
  await enter(a);
  await enter(await person(browser, 'Leo', 'student', await codeOf(a)));
  await connected(a, 1);
  await a.getByTestId('btn-music').click();
  await a.getByTestId('chip-score').click();
  const chooser = a.waitForEvent('filechooser');
  await a.getByTestId('score-open').click();
  await (await chooser).setFiles({ name: 'Scan.pdf', mimeType: 'application/pdf', buffer: scans });
  await expect(a.getByTestId('score-page')).toHaveText('1 of 3', { timeout: 20_000 });
  // (four more like Leo: as many real pages are more than a test machine takes)
  const gaps = await a.evaluate(async () => {
    const { peers } = (window as unknown as Page_).sonora;
    const [leo] = peers.value;
    for (;;) {
      peers.value = [leo, ...['b', 'c', 'd', 'e'].map((id) => ({ ...leo, id }))];
      for (let i = 0; i < 2; i++) await new Promise(requestAnimationFrame);
      const tiles = [...document.querySelectorAll('.tiles .tile')].map((t) => t.getBoundingClientRect());
      // (what is measured of Leo meanwhile puts the real list back: once more)
      if (tiles.length > 4) return tiles.slice(1).map((t, i) => t.top - tiles[i].bottom);
    }
  });
  expect(gaps.length).toBeGreaterThanOrEqual(4);
  expect(Math.min(...gaps)).toBeGreaterThan(0);
});

test('the keyboard comes up on an Android phone, one writes several lines: the message one answers stays in sight', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ permissions: media(), viewport: { width: 390, height: 664 } });
  const p = await ctx.newPage();
  await p.goto(`/${Q}`);
  await enter(p);
  await p.getByTestId('btn-chat').click();
  const write = p.locator('.composer textarea');
  for (let i = 1; i <= 14; i++) {
    await write.fill(`Bar ${i}, once more, slowly`);
    await write.press('Enter');
  }
  const last = p.locator('.chat-list .msg').last();
  await expect(last).toBeInViewport({ ratio: 1 });
  // (it takes its height from the page)
  await p.setViewportSize({ width: 390, height: 360 });
  await expect(last).toBeInViewport({ ratio: 1 });
  await write.fill('one\ntwo\nthree\nfour\nfive');
  await expect(last).toBeInViewport({ ratio: 1 });
  // (and letter by letter: each one measures the box again)
  await write.pressSequentially(' and six');
  await expect(last).toBeInViewport({ ratio: 1 });
  await p.evaluate(() =>
    (window as unknown as { sonora: { sendChat(s: string): void } }).sonora.sendChat('Meanwhile, another one'),
  );
  await expect(last).toContainText('Meanwhile');
  await expect(last).toBeInViewport({ ratio: 1 });
  // (also when it comes in the same moment as a message; or as the list gets higher, the box of several lines being
  // empty again, and the browser has moved the list because of that)
  for (const moment of ['a message', 'the box']) {
    await write.fill(`Yes, ${moment}\n\n\n\n\n`);
    await p.evaluate(async (moment) => {
      const composer = document.querySelector<HTMLElement>('.composer')!;
      const now = () =>
        moment === 'the box'
          ? document.querySelector('.chat-list')!.clientHeight
          : document.querySelectorAll('.chat-list .msg').length;
      composer.style.paddingTop = '';
      await new Promise((r) => setTimeout(r, 100));
      const before = now();
      document.querySelector<HTMLElement>('[data-testid=chat-send]')!.click();
      while (now() === before) await new Promise((r) => setTimeout(r));
      composer.style.paddingTop = '120px';
    }, moment);
    await expect(last).toContainText(moment);
    await expect(last).toBeInViewport({ ratio: 1 });
  }
  // (who has scrolled up to read is left there, also when the list gets higher at that moment)
  await p.evaluate(() => {
    document.querySelector<HTMLElement>('.composer')!.style.paddingTop = '';
    document.querySelector('.chat-list')!.scrollTop = 0;
  });
  await p.waitForTimeout(200);
  await p.setViewportSize({ width: 390, height: 664 });
  await expect(p.locator('.chat-list .msg').first()).toBeInViewport({ ratio: 1 });
});

test('a recording is on its way in the chat, and one scrolls up slowly meanwhile: one gets there', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ permissions: media(), viewport: { width: 1000, height: 640 } });
  const p = await ctx.newPage();
  await p.goto(`/${Q}`);
  await enter(p);
  for (let i = 1; i <= 20; i++) {
    await p.locator('.composer textarea').fill(`Bar ${i}, once more, slowly`);
    await p.locator('.composer textarea').press('Enter');
  }
  const above = await p.evaluate(async () => {
    type Chat = { add(m: object): void; updateFile(id: string, f: object): void };
    const { chat } = (window as unknown as { sonora: { chat: Chat } }).sonora;
    const file = {
      id: 'take',
      name: 'take.wav',
      size: 3e7,
      mime: 'audio/wav',
      url: null,
      progress: 0,
      state: 'moving',
    };
    chat.add({ id: 'm1', kind: 'file', ts: Date.now(), from: 'leo', name: 'Leo', role: 'player', mine: false, file });
    const list = document.querySelector('.chat-list')!;
    const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
    await wait(300);
    for (let i = 1; i <= 10; i++) {
      list.scrollTop -= 40;
      await wait(100);
      chat.updateFile('take', { progress: i / 100 });
      await wait(100);
    }
    return list.scrollHeight - list.clientHeight - list.scrollTop;
  });
  expect(above).toBeGreaterThan(300);
});

test('a large photo comes in the chat, its size known before all of it is here: it is seen, and what is said of it', async ({
  browser,
}) => {
  // (a picture of 900 x 1200, nothing in it; its first bytes say how large it is)
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const ends = Buffer.alloc(4);
    ends.writeUInt32BE(crc32(body));
    const size = Buffer.alloc(4);
    size.writeUInt32BE(data.length);
    return Buffer.concat([size, body, ends]);
  };
  const size = Buffer.from([0, 0, 900 >> 8, 900 & 255, 0, 0, 1200 >> 8, 1200 & 255, 8, 0, 0, 0, 0]);
  const rows = deflateSync(Buffer.alloc(901 * 1200), { level: 0 });
  const photo = Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', size),
    chunk('IDAT', rows),
    chunk('IEND', Buffer.alloc(0)),
  ]);
  let rest = () => {};
  const server = createServer((_, res) => {
    res.writeHead(200, { 'content-type': 'image/png', 'content-length': photo.length });
    res.write(photo.subarray(0, 300_000));
    rest = () => void res.end(photo.subarray(300_000));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/photo.png`;
  try {
    const ctx = await browser.newContext({ permissions: media(), viewport: { width: 1000, height: 640 } });
    const p = await ctx.newPage();
    await p.goto(`/${Q}`);
    await enter(p);
    // (the chat is open beside the picture, at this width)
    for (let i = 1; i <= 14; i++) {
      await p.locator('.composer textarea').fill(`Bar ${i}, once more, slowly`);
      await p.locator('.composer textarea').press('Enter');
    }
    type Chat = { add(m: object): void; updateFile(id: string, f: object): void };
    const chat = (f: string, arg: object) =>
      p.evaluate(
        ([f, arg]) => {
          const { chat } = (window as unknown as { sonora: { chat: Chat } }).sonora;
          if (f === 'add') chat.add({ ts: Date.now(), from: 'leo', name: 'Leo', role: 'player', mine: false, ...arg });
          else chat.updateFile('photo', arg);
        },
        [f, arg] as const,
      );
    const file = { id: 'photo', name: 'photo.png', size: photo.length, mime: 'image/png', url: null, progress: 0 };
    await chat('add', { id: 'm1', kind: 'file', file: { ...file, state: 'moving' } });
    const end = () =>
      p.locator('.chat-list').evaluate((el) => Math.round(el.scrollHeight - el.scrollTop - el.clientHeight));
    await expect.poll(end).toBeLessThan(2);
    await chat('update', { state: 'done', url });
    // (the size is known, and the rest of it on its way)
    const height = () => p.locator('.file-img').evaluate((el) => (el as HTMLElement).offsetHeight);
    await expect.poll(height).toBeGreaterThan(150);
    expect(await p.locator('.file-img').evaluate((el) => (el as HTMLImageElement).complete)).toBe(false);
    await expect.poll(end).toBeLessThan(2);
    rest();
    await expect.poll(() => p.locator('.file-img').evaluate((el) => (el as HTMLImageElement).complete)).toBe(true);
    await expect.poll(end).toBeLessThan(2);
    await chat('add', { id: 'm2', kind: 'text', text: 'Bar 9, look' });
    await expect(p.locator('.chat-list .msg').last()).toBeInViewport({ ratio: 1 });
    // (the card gone, and the photo's size known before the next frame)
    await chat('add', { id: 'm3', kind: 'file', file: { ...file, id: 'second', state: 'moving' } });
    await expect.poll(end).toBeLessThan(2);
    const kept = () =>
      p.evaluate(async () => {
        const { chat } = (window as unknown as { sonora: { chat: Chat } }).sonora;
        const list = document.querySelector('.chat-list')!;
        // (a picture of one point: one that cannot be shown would become a file card)
        const url = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
        chat.updateFile('second', { state: 'done', url });
        while (list.querySelectorAll('.file-img').length < 2) await Promise.resolve();
        void list.scrollHeight;
        list.querySelectorAll<HTMLElement>('.file-img')[1].style.cssText = 'height: 240px; width: 180px';
      });
    await kept();
    await p.waitForTimeout(300);
    expect(await end()).toBeLessThan(2);
    // (whoever reads further up is left there)
    await p.locator('.chat-list').evaluate((el) => (el.scrollTop -= 300));
    await p.waitForTimeout(200);
    await p
      .locator('.file-img')
      .last()
      .evaluate((el) => (el.style.height = '400px'));
    await p.waitForTimeout(200);
    expect(await end()).toBeGreaterThan(300);
  } finally {
    server.close();
    server.closeAllConnections();
  }
});

test('a phone held sideways, with the keyboard out: one sees what one writes, in the chat, the tempo and a link', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ permissions: media(), viewport: { width: 740, height: 340 }, hasTouch: true });
  const p = await ctx.newPage();
  await p.goto(`/${Q}`);
  await enter(p);
  /** the keyboard leaves this much */
  const keyboard = async (left: number | null) => {
    await p.setViewportSize({ width: 740, height: left ?? 340 });
    await p.waitForTimeout(200);
  };
  const whole = async (what: Locator, when: string) => {
    // (as the browser does when the keyboard comes)
    await what.scrollIntoViewIfNeeded();
    await expect(what, when).toBeInViewport({ ratio: 1 });
  };
  await p.getByTestId('btn-music').tap();
  await p.getByTestId('chip-metronome').tap();
  await p.locator('.bpm-input').tap();
  for (const left of [200, 170, 150, 120, 100, 70]) {
    await keyboard(left);
    await whole(p.locator('.bpm-input'), `tempo, ${left}`);
  }
  await keyboard(null);
  await p.getByTestId('chip-metronome').tap();
  await p.getByTestId('chip-track').tap();
  await p.getByTestId('yt-toggle').tap();
  await p.getByTestId('yt-link').tap();
  for (const left of [200, 170, 150, 120, 100, 70]) {
    await keyboard(left);
    await whole(p.getByTestId('yt-link'), `link, ${left}`);
  }
  await keyboard(null);
  await p.getByTestId('btn-chat').tap();
  const write = p.locator('.composer textarea');
  await write.tap();
  await keyboard(150);
  await write.pressSequentially(
    'Can we look at bar 41 together, with the pedal, and slower than last time? '.repeat(3),
  );
  for (const what of [write, p.getByTestId('chat-send')]) await expect(what).toBeInViewport({ ratio: 1 });
  // (a line at least, where there is room for no more: a browser's tab, with its address bar)
  for (const left of [120, 100, 70]) {
    await keyboard(left);
    for (const what of [write, p.getByTestId('chat-send')])
      await expect(what, `message, ${left}`).toBeInViewport({ ratio: 1 });
  }
  // (and the buttons are there again without it)
  await keyboard(null);
  await expect(p.getByTestId('btn-mic')).toBeInViewport();
});

test('a word written on the score with a phone held sideways, the keyboard out: it is seen', async ({ browser }) => {
  const p = await withScore(browser, 780, 300);
  await p.locator('.music .icon-btn').last().tap();
  await p.getByTestId('ink-text').tap();
  const page = (await p.locator('.score-scroll').boundingBox())!;
  await p.touchscreen.tap(page.x + page.width * 0.3, page.y + page.height * 0.7);
  await p.keyboard.type('slower');
  for (const left of [120, 100, 70]) {
    await p.setViewportSize({ width: 780, height: left });
    await p.waitForTimeout(200);
    await p.locator('.score-text').scrollIntoViewIfNeeded();
    await expect(p.locator('.score-text'), `${left}`).toBeInViewport({ ratio: 0.95 });
  }
});

test('a tablet is turned upright: the chat that was open beside the teacher does not cover them', async ({
  browser,
}) => {
  const ctx = await browser.newContext({
    permissions: media(),
    viewport: { width: 1180, height: 820 },
    hasTouch: true,
  });
  const p = await ctx.newPage();
  const turn = async (width: number, height: number) => {
    await p.setViewportSize({ width, height });
    await p.waitForTimeout(200);
  };
  await p.goto(`/${Q}`);
  await enter(p);
  const chat = p.getByTestId('chat');
  await expect(chat).toBeVisible();
  await turn(820, 1180);
  await expect(chat).toHaveCount(0);
  await turn(1180, 820);
  await expect(chat).toBeVisible();
  // one writes in it, and turns it to do so
  await chat.locator('textarea').tap();
  await turn(820, 1180);
  await expect(chat).toBeVisible();
  // turned before one enters: the same; and entered upright, it does not come by itself when the tablet is turned
  await p.evaluate(() => (window as unknown as { sonora: { leave(): void } }).sonora.leave());
  await turn(1180, 820);
  await p.goto('about:blank');
  await p.goto(`/${Q}`);
  await expect(p.locator('.join-card .btn-primary')).toBeEnabled();
  await turn(820, 1180);
  await enter(p);
  await expect(p.getByTestId('btn-mic')).toBeVisible();
  await expect(chat).toHaveCount(0);
  await p.goto('about:blank');
  await p.goto(`/${Q}`);
  await enter(p);
  await expect(p.getByTestId('btn-mic')).toBeVisible();
  await turn(1180, 820);
  await expect(chat).toHaveCount(0);
});

test('a phone is turned with the chat open: the last messages, and the next ones, are in sight; what one was writing too', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ permissions: media(), viewport: { width: 390, height: 664 } });
  const p = await ctx.newPage();
  await p.goto(`/${Q}`);
  await enter(p);
  const q = await person(browser, 'Leo', 'student', await codeOf(p));
  await enter(q);
  await connected(p, 1);
  await p.getByTestId('btn-chat').click();
  const write = p.locator('.composer textarea');
  for (let i = 1; i <= 14; i++) {
    await write.fill(`Bar ${i}: once more, slowly, with the pedal, and listen to the left hand while you play`);
    await write.press('Enter');
  }
  const last = p.locator('.chat-list .msg').last();
  await expect(last).toBeInViewport({ ratio: 1 });
  await write.fill('Shall I play it with the pedal, as we did last week, or without it and a little slower this time?');
  const cut = () => write.evaluate((el) => el.scrollHeight - el.clientHeight);
  const say = (text: string) =>
    q.evaluate((s) => (window as unknown as { sonora: { sendChat(s: string): void } }).sonora.sendChat(s), text);
  for (const [i, [width, height]] of [
    [740, 340],
    [390, 664],
    [850, 400],
  ].entries()) {
    await p.setViewportSize({ width, height });
    await p.waitForTimeout(300);
    await expect(last, `${width} px`).toBeInViewport({ ratio: 1 });
    await say(`Can you hear me? ${i}`);
    await expect(last).toContainText(`Can you hear me? ${i}`);
    await expect(last, `${width} px`).toBeInViewport({ ratio: 1 });
    expect(await cut(), `${width} px`).toBeLessThanOrEqual(1);
  }
});

test('the camera of a phone held upright is turned off in the lesson: one’s own box is not left tall and empty', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ permissions: media(), viewport: { width: 390, height: 664 } });
  await ctx.addInitScript(() => {
    const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async (c) => {
      if (!c?.video) return real(c);
      const canvas = document.createElement('canvas');
      [canvas.width, canvas.height] = [720, 1280];
      const g = canvas.getContext('2d')!;
      setInterval(() => ((g.fillStyle = '#8fa7b8'), g.fillRect(0, 0, 720, 1280)), 60);
      return new MediaStream([
        ...canvas.captureStream(15).getTracks(),
        ...(c.audio ? (await real({ audio: c.audio })).getTracks() : []),
      ]);
    };
  });
  const p = await ctx.newPage();
  await p.goto(`/${Q}`);
  await enter(p);
  const own = async () => {
    const box = (await p.getByTestId('self-view').boundingBox())!;
    return box.width / box.height;
  };
  await expect.poll(own).toBeLessThan(0.7);
  await p.getByTestId('btn-cam').click();
  await expect.poll(own).toBeGreaterThan(1.4);
  await p.getByTestId('btn-cam').click();
  await expect.poll(own).toBeLessThan(0.7);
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
  // the key held a little long writes nothing
  await p.getByTestId('btn-chat').click();
  for (let i = 0; i < 6; i++) await p.keyboard.down('c');
  await expect(box).toBeFocused();
  await expect(box).toHaveValue('');
  await p.keyboard.up('c');
  await p.keyboard.type('coda');
  await expect(box).toHaveValue('coda');
  // closed with its button and the keys: Tab goes on from there, not from the top of the page
  await p.getByTestId('chat').getByRole('button', { name: 'Close' }).focus();
  await p.keyboard.press('Shift+Tab');
  await p.keyboard.press('Tab');
  await p.keyboard.press('Enter');
  await expect(p.getByTestId('btn-chat')).toBeFocused();
  // with the mouse: Space is for the track then, and does not open the chat again
  await p.keyboard.press('Space');
  await p.getByTestId('chat').getByRole('button', { name: 'Close' }).click();
  await p.keyboard.press('Space');
  await p.waitForTimeout(300);
  await expect(p.getByTestId('chat')).toHaveCount(0);
});

test('a word being written in Japanese: Enter and Escape are for the word, in the chat and on the score', async ({
  browser,
}) => {
  const p = await person(browser, 'Clara', 'teacher');
  await enter(p);
  /** the key as it comes while the list of words is open (from Safari only its number says so) */
  const press = (on: Locator, name: string) =>
    on.evaluate((el, key) => {
      for (const word of [{ isComposing: true }, { keyCode: 229 }])
        el.dispatchEvent(new KeyboardEvent('keydown', { key, ...word, bubbles: true, cancelable: true }));
    }, name);
  const box = p.getByRole('textbox', { name: 'Message' });
  await box.fill('もういちど');
  await press(box, 'Enter');
  await press(box, 'Escape');
  await expect(box).toHaveValue('もういちど');
  await expect(box).toBeFocused();
  await box.press('Enter');
  await expect(box).toHaveValue('');

  await openScore(p);
  await p.getByRole('button', { name: 'Text' }).click();
  await p.locator('.score-page-box').click({ position: { x: 100, y: 100 } });
  const note = p.getByTestId('score-text');
  await note.fill('ゆっくり');
  await press(note, 'Enter');
  await press(note, 'Escape');
  await expect(note).toHaveValue('ゆっくり');
  await note.press('Escape');
  await expect(note).toHaveCount(0);
});

test('a very long lesson: the chat stays at its last message, also once the first ones make room', async ({
  browser,
}) => {
  const p = await person(browser, 'Clara', 'teacher');
  await enter(p);
  const box = p.getByRole('textbox', { name: 'Message' });
  // (the app keeps 500)
  await p.evaluate(() => {
    const { chat } = (window as unknown as { sonora: { chat: { system(text: string): void } } }).sonora;
    for (let i = 0; i < 499; i++) chat.system(`Bar ${i}`);
  });
  for (const word of ['one', 'two', 'three', 'four']) {
    await box.fill(`Message ${word}`);
    await box.press('Enter');
    await expect(p.getByTestId('chat').getByText(`Message ${word}`)).toBeInViewport();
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
  /** what the page did not leave to the browser (which would open the file); `from`: dragged from there in the page */
  const dropped = (on: string, name = 'etude.pdf', from = '') =>
    a.evaluate(
      ([on, name, from]) => {
        const data = new DataTransfer();
        data.items.add(new File(['%PDF-1.4'], name, { type: 'application/pdf' }));
        const el = document.querySelector(on)!;
        const say = (type: string, at: Element) => {
          const e = new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: data });
          at.dispatchEvent(e);
          return e.defaultPrevented;
        };
        if (from) say('dragstart', document.querySelector(from)!);
        const taken = ['dragover', 'drop'].map((type) => say(type, el));
        if (from) say('dragend', document.querySelector(from)!);
        return taken;
      },
      [on, name, from],
    );
  await a.getByTestId('tab-sound').click();
  expect(await dropped('.topbar')).toEqual([true, true]);
  await expect(a.getByTestId('chat')).toContainText('etude.pdf');
  await b.getByTestId('btn-chat').click();
  await b.getByTestId('btn-chat').click();
  await expect(b.getByTestId('chat')).toContainText('etude.pdf');

  const paste = (text: string, on = '.composer textarea') =>
    a.evaluate(
      ([text, on]) => {
        const data = new DataTransfer();
        if (text) data.setData('text/plain', text);
        data.items.add(new File([new Uint8Array(50)], 'image.png', { type: 'image/png' }));
        const e = new ClipboardEvent('paste', { bubbles: true, cancelable: true });
        // (Firefox leaves the files out of an event made by hand)
        Object.defineProperty(e, 'clipboardData', { value: data });
        document.querySelector(on)!.dispatchEvent(e);
        return e.defaultPrevented;
      },
      [text, on],
    );
  // (left to the browser, which puts the words in)
  expect(await paste('Monday\tScales')).toBe(false);
  await expect(a.getByTestId('chat')).not.toContainText('image.png');
  expect(await paste('')).toBe(true);
  await expect(a.getByTestId('chat')).toContainText('image.png');
  // a screenshot, straight after it was taken: nobody clicks into the message box first
  await a.getByTestId('btn-chat').click();
  await expect(a.getByTestId('chat')).toHaveCount(0);
  expect(await paste('Monday\tScales', 'body')).toBe(false);
  expect(await paste('', 'body')).toBe(true);
  await expect(a.getByTestId('chat').getByText('image.png')).toHaveCount(2);
  // a click on something in the chat that slips a little: the browser calls the picture a file, and it is not shared again
  expect(await dropped('.stage', 'again.pdf', '.chat-list .msg')).toEqual([true, true]);
  await a.waitForTimeout(500);
  await expect(a.getByTestId('chat')).not.toContainText('again.pdf');
  // a folder is said to be one
  await a.evaluate(() => {
    DataTransferItem.prototype.webkitGetAsEntry = () => ({ isDirectory: true }) as FileSystemEntry;
  });
  await dropped('.stage', 'Bach');
  await expect(a.getByText('A folder cannot be shared')).toBeVisible();
  await expect(a.getByTestId('chat')).not.toContainText('Bach');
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
  // (nor does it film again when its browser loads the page anew, as phones do when one looks at an old tab)
  await phone.reload();
  await expect(phone.getByTestId('camera-mode')).toContainText('This camera is stopped');
  // Leo comes back for another hour: the phone is still where it was, and starts again from its own button
  await b.getByRole('button', { name: 'Rejoin' }).click();
  await enter(b);
  await phone.getByTestId('cam-restart').click();
  await expect(phone.getByTestId('camera-mode')).toContainText('Live: a camera of Leo', { timeout: 25_000 });
  await expect(tile).toBeVisible({ timeout: 15_000 });
});

test('muted with a click, then Space for the track: it plays, and the microphone stays off', async ({ browser }) => {
  const p = await person(browser, 'Clara', 'teacher');
  await enter(p);
  await openTool(p, 'track');
  const player = p.getByTestId('backing-track');
  await player
    .locator('input[type=file]')
    .setInputFiles({ name: 'bursts.wav', mimeType: 'audio/wav', buffer: burstsWav(20) });
  await expect(player.getByRole('button', { name: 'Play', exact: true })).toBeEnabled({ timeout: 20_000 });
  const mic = p.getByTestId('btn-mic');
  await mic.click();
  await expect(mic).toHaveAccessibleName('Unmute microphone');
  await p.keyboard.press('Space');
  await expect(player.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
  await expect(mic).toHaveAccessibleName('Unmute microphone');
  // held a little long
  for (let i = 0; i < 4; i++) await p.keyboard.down('Space');
  await p.keyboard.up('Space');
  await expect(player.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
  await expect(mic).toHaveAccessibleName('Unmute microphone');
  // reached with the keys, it is the button's
  await p.keyboard.press('Shift+Tab');
  await p.keyboard.press('Tab');
  await expect(mic).toBeFocused();
  await p.keyboard.press('Space');
  await expect(mic).toHaveAccessibleName('Mute microphone');
});

test('two fingers sideways on the trackpad, or a pull on a phone: the lesson stays, with nothing to scroll beside it', async ({
  browser,
}) => {
  const p = await person(browser, 'Clara', 'teacher');
  await enter(p);
  const page = () =>
    p.evaluate(() => {
      const el = document.documentElement;
      // (browsers ask the page itself what a swipe does at its edge, not its body)
      return { below: el.scrollHeight - innerHeight, swipe: getComputedStyle(el).overscrollBehaviorX };
    });
  expect(await page()).toEqual({ below: 0, swipe: 'none' });
});
