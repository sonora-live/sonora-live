// The controls around the lesson, on the screens and with the hands people have: narrow phones in every language,
// the on-screen keys under a finger, the keyboard, and what stays open or is written half-way.

import { expect, test, type Browser, type Page } from '@playwright/test';
import { closeAll, media } from './media.ts';
import { codeOf, connected, enter, Q } from './people.ts';
import { openTool } from './sim.ts';

test.afterEach(closeAll);

interface Screen {
  width: number;
  height?: number;
  touch?: boolean;
  language?: string;
  /** the lesson timer is shown */
  timer?: boolean;
  /** what the browser says it is (an iPhone is offered to install the app, in a button of its own) */
  userAgent?: string;
}

const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';

/** Someone in the lobby, on a screen of this size. */
async function inLobby(browser: Browser, name: string, screen: Screen, hash = ''): Promise<Page> {
  const ctx = await browser.newContext({
    permissions: media(),
    userAgent: screen.userAgent,
    viewport: { width: screen.width, height: screen.height ?? 800 },
    hasTouch: !!screen.touch,
    isMobile: !!screen.touch,
  });
  await ctx.addInitScript(
    (settings) => {
      if (!localStorage.getItem('sonora.settings.v1')) localStorage.setItem('sonora.settings.v1', settings);
    },
    JSON.stringify({ language: screen.language ?? 'en', name, timer: { on: !!screen.timer } }),
  );
  const page = await ctx.newPage();
  await page.goto(`/${Q}${hash ? `#${hash}` : ''}`);
  return page;
}

/** And in the lesson. */
async function inLesson(browser: Browser, name: string, screen: Screen, hash = ''): Promise<Page> {
  const page = await inLobby(browser, name, screen, hash);
  await enter(page);
  return page;
}

/** How far what is directly in `box` goes over its right edge, in pixels (0: it fits), as it is drawn. */
const past = (page: Page, box: string) =>
  page.evaluate(async (box) => {
    // (what gives way does so as the next picture is made)
    for (let i = 0; i < 2; i++) await new Promise(requestAnimationFrame);
    const el = document.querySelector(box)!;
    const edge = el.getBoundingClientRect().right;
    return Math.max(0, ...[...el.children].map((c) => Math.round(c.getBoundingClientRect().right - edge)));
  }, box);

/** How far the buttons of the control bar go over the edges of their row, and over each other (0: they fit). */
const overflow = (page: Page) =>
  page.evaluate(() => {
    const row = document.querySelector('.controls')!.getBoundingClientRect();
    const boxes = [...document.querySelectorAll('.controls .ctl')]
      .map((b) => b.getBoundingClientRect())
      .filter((r) => r.width > 0)
      .sort((a, b) => a.left - b.left);
    let over = 0;
    boxes.forEach((r, i) => {
      over = Math.max(over, row.left - r.left, r.right - row.right, i ? boxes[i - 1].right - r.left : 0);
    });
    // and no word wider than its button
    for (const s of document.querySelectorAll('.controls .ctl > span:not([class])')) {
      const r = s.getBoundingClientRect();
      const b = s.parentElement!.getBoundingClientRect();
      if (r.width) over = Math.max(over, b.left - r.left, r.right - b.right);
    }
    return Math.round(over * 10) / 10;
  });

test('every button of the control bar fits, from the narrowest phone to a tablet, in every language', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  for (const language of ['en', 'fr', 'es', 'de', 'it', 'pt']) {
    const p = await inLesson(browser, 'Clara', { width: 320, height: 640, touch: true, language });
    // (200 and 240: a phone whose page is enlarged to twice its size, or nearly)
    for (const width of [200, 240, 289, 290, 320, 360, 390, 412, 439, 440, 600, 639, 640, 768, 899, 900]) {
      await p.setViewportSize({ width, height: 640 });
      expect(await overflow(p), `${language} at ${width} px`).toBeLessThanOrEqual(0.5);
    }
    await p.context().close();
  }
});

test('beside the open chat, on a small laptop, every button is there', async ({ browser }) => {
  const p = await inLesson(browser, 'Clara', { width: 1024, language: 'de' });
  await expect(p.getByTestId('chat')).toBeVisible();
  for (const width of [910, 1024, 1100, 1180, 1280]) {
    await p.setViewportSize({ width, height: 720 });
    expect(await overflow(p), `${width} px`).toBeLessThanOrEqual(0.5);
    // and the chat's own: its close button, and Send
    expect(await past(p, '.chat'), `the chat at ${width} px`).toBe(0);
  }
});

test('a tablet on its side, in German: the switches of the Sound tab are whole; and on a narrow phone, the four sounds of the piano', async ({
  browser,
}) => {
  /** what goes over the right edge of the box it is in */
  const beyond = (p: Page, box: string, what: string) =>
    p
      .locator(box)
      .evaluateAll(
        (all, what) =>
          all.flatMap((b) =>
            [...b.querySelectorAll<HTMLElement>(what)]
              .filter((e) => e.getBoundingClientRect().right > b.getBoundingClientRect().right + 0.5)
              .map((e) => e.innerText || e.className),
          ),
        what,
      );
  for (const [language, width] of [
    ['de', 1024],
    ['it', 1080],
    ['fr', 1366],
  ] as const) {
    const p = await inLesson(browser, 'Clara', { width, height: 768, language });
    await p.getByTestId('tab-sound').click();
    expect(await beyond(p, '.sp-card', 'button, .sp-label'), `${language}, ${width} px`).toEqual([]);
    expect(await p.locator('.sp-list').evaluate((l) => l.scrollWidth - l.clientWidth), language).toBe(0);
    await p.context().close();
  }
  for (const [language, width] of [
    ['it', 360],
    ['es', 375],
  ] as const) {
    const p = await inLesson(browser, 'Clara', { width, height: 740, language, touch: true });
    await p.getByTestId('btn-midi').click();
    await expect(p.locator('.seg').first()).toBeVisible();
    expect(await beyond(p, '.seg', 'button'), `${language}, ${width} px`).toEqual([]);
    await p.context().close();
  }
});

test('on a small laptop, the chat open: the tools and the button that hides them are in one line', async ({
  browser,
}) => {
  for (const language of ['it', 'fr', 'de']) {
    const p = await inLesson(browser, 'Clara', { width: 901, height: 640, language });
    await expect(p.getByTestId('chat')).toBeVisible();
    await p.getByTestId('btn-music').click();
    // (the metronome says its tempo there while it runs)
    await p.getByTestId('chip-metronome').click();
    await p.getByTestId('metro-play').click();
    const hides = await p.locator('.music-head > .icon-btn').boundingBox();
    const chip = await p.locator('.music-chip').first().boundingBox();
    expect(Math.abs(hides!.y - chip!.y), language).toBeLessThan(5);
    await p.getByTestId('metro-play').click();
    await p.getByTestId('chip-metronome').click();
    const tops = await p
      .locator('.music-head button')
      .evaluateAll((all) => all.map((b) => b.getBoundingClientRect().top + b.getBoundingClientRect().height / 2));
    expect(Math.max(...tops) - Math.min(...tops), language).toBeLessThan(5);
    await p.context().close();
  }
});

test('on a narrow phone the top bar keeps to one line, also while recording with the timer on', async ({ browser }) => {
  const a = await inLesson(browser, 'Clara', { width: 320, height: 640, touch: true, timer: true });
  const b = await inLesson(browser, 'Leo', { width: 1360 }, await codeOf(a));
  await expect(b.getByTestId('tile')).toContainText('Clara');
  await expect(a.locator('.net-chip')).toBeVisible();
  expect((await a.locator('.code-chip').innerText()).trim()).not.toContain('\n');
  expect(await past(a, '.topbar')).toBe(0);
  await a.getByTestId('btn-more').click();
  await a.getByTestId('more-rec').click();
  await a.getByTestId('rec-start').click();
  await expect(a.locator('.rec-chip.mine')).toBeVisible();
  await expect(a.getByTestId('lesson-timer')).toBeVisible();
  expect(await past(a, '.topbar')).toBe(0);
  // after an hour both times are longer
  const late = await a.evaluate(async () => {
    const bar = document.querySelector('.topbar')!;
    for (const x of ['.rec-time', '.timer-chip span']) bar.querySelector(x)!.firstChild!.nodeValue = '1:02:03';
    await new Promise(requestAnimationFrame);
    const edge = bar.getBoundingClientRect().right;
    return [...bar.children].map((c) => c.getBoundingClientRect().right).filter((r) => r > edge - 8);
  });
  expect(late).toEqual([]);
});

/** The mark that someone records says so in whole words (or REC, where they have no room), and nothing lies on it. */
const recordingSaid = (page: Page) =>
  page.evaluate(() => {
    const mark = document.querySelector('.rec-chip')!;
    const said = [...mark.querySelectorAll<HTMLElement>('.txt, .rec-short, .rec-time')].filter((x) => x.offsetWidth);
    const box = mark.getBoundingClientRect();
    const whole = said.every((x) => {
      const r = x.getBoundingClientRect();
      const top = document.elementFromPoint(r.right - 2, r.y + r.height / 2);
      return x.scrollWidth <= x.clientWidth + 1 && r.right <= box.right && r.width > 15 && !!top?.closest('.rec-chip');
    });
    return said.length === 1 && whole;
  });

test('what the lobby says while there is no picture can be read, and its button pressed, on any screen', async ({
  browser,
}) => {
  /** the words, and the button, that lie under the round buttons or the microphone's level, or outside the box */
  const hidden = (p: Page) =>
    p.evaluate(() => {
      const rect = (q: string) => document.querySelector(q)?.getBoundingClientRect();
      const box = rect('.preview')!;
      const over = [rect('.preview-bar'), rect('.preview-meter')].filter((r) => !!r);
      const out: string[] = [];
      const look = (what: string, r: DOMRect) => {
        const under = over.some(
          (o) => r.right > o.left && r.left < o.right && r.bottom > o.top + 2 && r.top < o.bottom - 2,
        );
        if (under || r.top < box.top || r.bottom > box.bottom) out.push(what);
      };
      const text = document.createTreeWalker(document.querySelector('.preview-empty')!, NodeFilter.SHOW_TEXT);
      while (text.nextNode()) {
        const line = document.createRange();
        line.selectNode(text.currentNode);
        if (!text.currentNode.parentElement!.closest('.avatar'))
          for (const r of line.getClientRects()) look(text.currentNode.textContent!, r);
      }
      const button = document.querySelector('.preview-empty .btn');
      if (button) look('(the button)', button.getBoundingClientRect());
      if (document.querySelector('.lobby')!.scrollWidth > innerWidth) out.push('(the lobby is wider than the screen)');
      return out;
    });
  for (const state of ['asking', 'refused', 'busy', 'off']) {
    const ctx = await browser.newContext({ permissions: media(), viewport: { width: 390, height: 664 } });
    await ctx.addInitScript((state) => {
      const { language = 'en' } = JSON.parse(localStorage.getItem('sonora.settings.v1') ?? '{}');
      localStorage.setItem('sonora.settings.v1', JSON.stringify({ language, camOff: state === 'off' }));
      const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia = (want) => {
        if (state === 'asking') return new Promise(() => {});
        if (state === 'refused') return Promise.reject(new DOMException('no', 'NotAllowedError'));
        // (another app has the camera: the microphone is heard)
        if (state === 'busy' && want?.video) return Promise.reject(new DOMException('no', 'NotReadableError'));
        return real(want);
      };
    }, state);
    const p = await ctx.newPage();
    for (const language of ['en', 'de', 'fr', 'es', 'it', 'pt']) {
      await p.goto(`/${Q}`);
      await p.evaluate((language) => {
        localStorage.setItem('sonora.settings.v1', JSON.stringify({ language }));
      }, language);
      await p.reload();
      await expect(p.locator('.preview-empty')).not.toBeEmpty();
      if (state === 'asking') await expect(p.getByTestId('camera-asking')).toBeVisible();
      else await expect(p.locator('.preview-empty .btn')).toBeVisible();
      if (state === 'busy' || state === 'off') await expect(p.locator('.preview-meter')).toBeVisible();
      for (const [width, height] of [
        [320, 568],
        [360, 640],
        [390, 664],
        [430, 800],
        [768, 1024],
        [901, 700],
        [932, 430],
        [1024, 768],
        [1366, 650],
      ]) {
        await p.setViewportSize({ width, height });
        expect(await hidden(p), `${state}, ${language}, ${width} px`).toEqual([]);
      }
    }
    await ctx.close();
  }
});

/** What is wider than its place inside `box`, itself included. */
const tooWide = (page: Page, box: string) =>
  page.evaluate((box) => {
    const el = document.querySelector(box)!;
    return [el, ...el.querySelectorAll('.seg, .seg button, .sp-seg, .sp-seg button, .details, .details .btn')]
      .filter((e) => e.clientWidth && e.scrollWidth > e.clientWidth + 1)
      .map((e) => `${e.className || e.textContent}: ${e.scrollWidth} in ${e.clientWidth}`);
  }, box);

test('on an iPhone nothing is wider than the screen, in every language: the lobby, and each page of the settings', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  for (const language of ['en', 'fr', 'es', 'de', 'it', 'pt'])
    for (const width of [320, 360, 390]) {
      const at = `${language} at ${width} px`;
      const p = await inLobby(browser, 'Clara', { width, height: 740, touch: true, language, userAgent: IPHONE });
      await expect(p.locator('.lobby-top .btn')).toHaveCount(2);
      expect(await tooWide(p, '.lobby'), at).toEqual([]);
      await enter(p);
      await p.getByTestId('btn-more').click();
      await p.getByTestId('more-settings').click();
      for (const tab of await p.locator('.sheet-tabs button').all()) {
        await tab.click();
        for (const more of await p.locator('.sheet .details:not([open]) summary').all()) await more.click();
        expect(await tooWide(p, '.sheet-body'), `${at}, ${await tab.innerText()}`).toEqual([]);
      }
      await p.keyboard.press('Escape');
      await p.getByTestId('btn-chat').click();
      await p.getByTestId('tab-sound').click();
      expect(await tooWide(p, '.sound-panel'), `${at}, the sound panel`).toEqual([]);
      await p.context().close();
    }
});

test('a phone held sideways, with every music tool open: Mute and Leave are still there', async ({ browser }) => {
  for (const [width, height] of [
    [667, 375],
    [852, 340],
  ]) {
    const p = await inLesson(browser, 'Clara', { width, height, touch: true, language: 'de' });
    await p.getByTestId('btn-music').click();
    for (const chip of await p.locator('.music-chip').all()) await chip.click();
    await expect(p.locator('.keyboard')).toBeAttached();
    for (const button of ['btn-mic', 'btn-leave'])
      await expect(p.getByTestId(button), `${width}x${height}`).toBeInViewport({ ratio: 1 });
    await p.context().close();
  }
});

test('the phone is turned with the sound menu open: it is on the screen, whole, and a tap beside it closes it', async ({
  browser,
}) => {
  const p = await inLesson(browser, 'Clara', { width: 740, height: 360, touch: true });
  const whole = () =>
    p.locator('.menu').evaluate((m) => {
      const [box, page] = [m.getBoundingClientRect(), document.documentElement.getBoundingClientRect()];
      return box.width > 0 && box.left >= page.left && box.right <= page.right && box.top >= 0;
    });
  await p.getByTestId('btn-sound').click();
  await expect(p.getByTestId('sound-menu')).toBeVisible();
  // (its button is under More now)
  await p.setViewportSize({ width: 360, height: 740 });
  await expect(p.getByTestId('btn-sound')).toBeHidden();
  await expect.poll(whole).toBe(true);
  // (not `click`: Playwright's Firefox, playing a phone, makes one without a pointerdown, which no finger does)
  await p.locator('.stage').dispatchEvent('pointerdown');
  await expect(p.locator('.menu')).toHaveCount(0);
  await p.getByTestId('btn-more').click();
  await p.setViewportSize({ width: 390, height: 740 });
  await expect.poll(whole).toBe(true);
  await p.getByTestId('btn-more').click();
  // (also when the phone turns in the hand that taps: the page is slow, and turned before the menu is quite there)
  await p.setViewportSize({ width: 740, height: 360 });
  await p.evaluate(() => {
    const later = window.setTimeout;
    window.setTimeout = ((f: () => void, ms = 0) => later(f, ms + 400)) as typeof setTimeout;
    document.querySelector<HTMLElement>('[data-testid=btn-sound]')!.click();
  });
  await p.setViewportSize({ width: 360, height: 740 });
  await expect(p.locator('.menu')).toBeAttached();
  await expect.poll(whole).toBe(true);
});

test('an iPhone, the page enlarged with two fingers: a menu that is opened stays open', async ({ browser }) => {
  const p = await inLesson(browser, 'Clara', { width: 390, height: 664, touch: true });
  // (Safari counts from the part of the page one sees, and gives its size as the window's)
  await p.evaluate(() => {
    const zoom = 2;
    Object.defineProperty(window, 'innerWidth', { get: () => document.documentElement.clientWidth / zoom });
    const measured = Element.prototype.getBoundingClientRect;
    Element.prototype.getBoundingClientRect = function () {
      const r = measured.call(this);
      return new DOMRect(r.x - 100, r.y, r.width, r.height);
    };
  });
  for (let i = 0; i < 2; i++) {
    await p.getByTestId('btn-more').evaluate((b: HTMLElement) => b.click());
    await expect(p.locator('.menu')).toBeAttached();
    await p.waitForTimeout(400);
    await expect(p.locator('.menu')).toBeAttached();
    await p.keyboard.press('Escape');
    await expect(p.locator('.menu')).toHaveCount(0);
  }
});

test('two people on the screen of a phone: beside each other sideways, one above the other upright', async ({
  browser,
}) => {
  const a = await inLesson(browser, 'Clara', { width: 740, height: 360 });
  await inLesson(browser, 'Leo', { width: 1360 }, await codeOf(a));
  await expect(a.getByTestId('tile')).toHaveCount(1, { timeout: 20_000 });
  await inLesson(browser, 'Max', { width: 1360 }, await codeOf(a));
  await a.getByTestId('knock').getByRole('button', { name: 'Let in' }).click({ timeout: 20_000 });
  await expect(a.getByTestId('tile')).toHaveCount(2, { timeout: 20_000 });
  const boxes = () => Promise.all([0, 1].map(async (i) => (await a.getByTestId('tile').nth(i).boundingBox())!));
  const [one, two] = await boxes();
  expect(two.y).toBeCloseTo(one.y, 0);
  expect(two.x).toBeGreaterThanOrEqual(one.x + one.width);
  expect(one.height).toBeGreaterThan(180);
  await a.setViewportSize({ width: 390, height: 664 });
  await expect
    .poll(async () => {
      const [top, below] = await boxes();
      return below.y - (top.y + top.height);
    })
    .toBeGreaterThanOrEqual(0);
});

test('a call has stopped the sound, and somebody knocks: one press lets them in, and the sound is back', async ({
  browser,
}) => {
  const a = await inLesson(browser, 'Clara', { width: 1000, height: 700 });
  await inLesson(browser, 'Leo', { width: 1000 }, await codeOf(a));
  await expect(a.getByTestId('tile')).toHaveCount(1, { timeout: 20_000 });
  await inLesson(browser, 'Max', { width: 1000 }, await codeOf(a));
  const letIn = a.getByTestId('knock').getByRole('button', { name: 'Let in' });
  await expect(letIn).toBeVisible({ timeout: 20_000 });
  await a.evaluate(() => document.querySelectorAll('audio').forEach((x) => x.pause()));
  await expect(a.getByText('Sound is paused by the browser')).toBeVisible();
  // (as long as a hand holds a button down: the notice above it went away meanwhile, and "Let in" from under the mouse)
  await letIn.click({ delay: 120 });
  await expect(a.getByTestId('tile')).toHaveCount(2, { timeout: 20_000 });
  await expect(a.getByText('Sound is paused by the browser')).toHaveCount(0);
});

test('on a phone held sideways, recording with the timer on: one stops it from the top bar, and the others read that it runs', async ({
  browser,
}) => {
  const a = await inLesson(browser, 'Clara', { width: 740, height: 360, language: 'de', timer: true });
  const b = await inLesson(browser, 'Leo', { width: 740, height: 360, language: 'fr', timer: true }, await codeOf(a));
  await expect(b.getByTestId('tile')).toBeVisible({ timeout: 20_000 });
  // (the timer alone: the milliseconds beside it have no room either)
  await expect(b.locator('.net-chip')).toBeVisible({ timeout: 20_000 });
  for (const width of [740, 667]) {
    await b.setViewportSize({ width, height: 330 });
    expect(await past(b, '.topbar'), `timer, ${width} px`).toBe(0);
  }
  await a.getByTestId('btn-rec').click();
  await a.getByTestId('rec-start').click();
  const chip = a.getByTestId('rec-chip');
  await expect(chip).toBeVisible();
  // (and with what the notch of a phone takes on each side)
  for (const [width, notch] of [
    [740, 0],
    [667, 0],
    [568, 0],
    [844, 47],
    [874, 62],
  ]) {
    for (const p of [a, b]) {
      await p.setViewportSize({ width, height: 330 });
      await p.evaluate((px) => {
        for (const side of ['--safe-l', '--safe-r']) document.documentElement.style.setProperty(side, `${px}px`);
      }, notch);
      expect(await past(p, '.topbar'), `${width} px`).toBe(0);
    }
    for (const p of [a, b]) expect(await recordingSaid(p), `${width} px`).toBe(true);
  }
  // its square, at the end of it (pressed once the bar has settled what fits)
  await a.setViewportSize({ width: 667, height: 330 });
  await chip.locator('svg').click();
  await expect(chip).toHaveCount(0, { timeout: 15_000 });
  await expect(a.locator('.timer-menu')).toHaveCount(0);
});

test('recording with the timer on, on a tablet or beside the chat: the others read it, one’s own is stopped from the top bar', async ({
  browser,
}) => {
  const a = await inLesson(browser, 'Clara', { width: 1366, height: 700, language: 'de', timer: true });
  const b = await inLesson(browser, 'Leo', { width: 1366, height: 700, language: 'fr', timer: true }, await codeOf(a));
  for (const p of [a, b]) await expect(p.locator('.net-chip .txt')).toBeVisible({ timeout: 20_000 });
  await a.getByTestId('btn-rec').click();
  await a.getByTestId('rec-start').click();
  await expect(b.getByTestId('rec-chip')).toBeVisible();
  // (the longest that is said of the delay: through a relay)
  const relay = (p: Page) =>
    p.evaluate(() => {
      const s = (window as unknown as { sonora: { peers: { value: { stats: object }[] } } }).sonora;
      s.peers.value = s.peers.value.map((x) => ({ ...x, stats: { ...x.stats, rtt: 340, relayed: true } }));
    });
  for (const chat of [false, true]) {
    for (const p of [a, b])
      if ((await p.getByTestId('chat').isVisible()) !== chat) {
        await p.setViewportSize({ width: 1366, height: 700 });
        await p.getByTestId('btn-chat').click();
      }
    for (const [width, height] of [
      [744, 1133],
      [768, 1024],
      [834, 1194],
      [1024, 700],
      [1280, 720],
    ]) {
      // (over the lesson on a tablet)
      if (chat && width < 1000) continue;
      for (const p of [a, b]) {
        await p.setViewportSize({ width, height });
        await relay(p);
        const at = `${width} px${chat ? ', the chat open' : ''}`;
        expect(await past(p, '.topbar'), at).toBe(0);
        expect(await recordingSaid(p), at).toBe(true);
      }
      const square = await a.locator('[data-testid=rec-chip] svg').evaluate((el) => {
        const { x, y, width, height } = el.getBoundingClientRect();
        const under = document.elementFromPoint(x + width / 2, y + height / 2);
        return [Math.round(width), under?.closest('button')?.dataset.testid];
      });
      expect(square).toEqual([13, 'rec-chip']);
    }
  }
  // and all of it is said where there is room
  await b.getByTestId('btn-chat').click();
  await b.setViewportSize({ width: 1440, height: 789 });
  await expect(b.getByTestId('rec-chip')).toContainText('Clara enregistre');
  await expect(b.locator('.brand-word')).toBeVisible();
});

test('with the keys, the arrows go through an open menu and the ink colours, and turn no page', async ({ browser }) => {
  const p = await inLesson(browser, 'Clara', { width: 1366, height: 768 });
  const at = () =>
    p.evaluate(() => {
      const el = document.activeElement!;
      return el.getAttribute('aria-label') ?? el.querySelector('b')?.textContent ?? el.textContent;
    });
  await p.getByTestId('btn-sound').focus();
  await p.keyboard.press('Enter');
  await expect(p.getByTestId('sound-menu')).toBeVisible();
  const seen: (string | null)[] = [];
  for (let i = 0; i < 5; i++) {
    await p.keyboard.press('ArrowDown');
    seen.push(await at());
  }
  // (three ways to listen, the link under them, and round again)
  expect(new Set(seen).size).toBe(4);
  expect(seen[4]).toBe(seen[0]);
  await p.keyboard.press('ArrowUp');
  expect(await at()).toBe(seen[3]);
  // (with Ctrl or Cmd they are the browser's: a page back)
  await p.keyboard.press('Control+ArrowDown');
  expect(await at()).toBe(seen[3]);
  await p.keyboard.press('Escape');
  await expect(p.getByTestId('btn-sound')).toBeFocused();
});

test('the lesson timer’s menu: on the screen, closed by Escape and by a tap elsewhere, and gone when it is put away', async ({
  browser,
}) => {
  // (no `touch`: Playwright's Firefox, playing a phone, clicks without a pointerdown, which no finger does)
  const a = await inLesson(browser, 'Clara', { width: 320, height: 640, language: 'de', timer: true });
  const b = await inLesson(browser, 'Leo', { width: 1360 }, await codeOf(a));
  const chip = a.getByTestId('lesson-timer');
  const menu = a.locator('.timer-menu');
  for (const width of [700, 390, 360, 320]) {
    await a.setViewportSize({ width, height: 640 });
    await chip.click();
    const box = (await menu.boundingBox())!;
    expect(box.x, `${width} px`).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width, `${width} px`).toBeLessThanOrEqual(width);
    await a.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
  }
  await chip.click();
  await a.locator('.stage').click({ position: { x: 60, y: 200 } });
  await expect(menu).toHaveCount(0);
  // put away from its own menu, and wanted again later: it is there, its menu is not
  await chip.click();
  await menu.getByTestId('timer-on').click();
  await expect(chip).toHaveCount(0);
  await a.getByTestId('btn-more').click();
  await a.getByTestId('more-settings').click();
  await a.locator('.sheet-tabs button').nth(2).click();
  await a.getByTestId('timer-on').click();
  await expect(chip).toBeVisible();
  await expect(menu).toHaveCount(0);
  // what is told meanwhile (someone leaves, the time is up) does not lie on it
  await a.keyboard.press('Escape');
  await chip.click();
  await b.evaluate(() => (window as unknown as { sonora: { leave(): void } }).sonora.leave());
  const told = a.locator('.toast');
  await expect(told.first()).toBeVisible();
  const [m, w] = [(await menu.boundingBox())!, (await told.first().boundingBox())!];
  expect(w.y).toBeGreaterThan(m.y + m.height);
});

test('on a phone, what one has opened is not covered: neither by someone who knocks nor by a message', async ({
  browser,
}) => {
  const a = await inLesson(browser, 'Clara', { width: 390, height: 664, timer: true });
  const b = await inLesson(browser, 'Leo', { width: 1360 }, await codeOf(a));
  await expect(a.locator('.tile video').first()).toBeVisible();
  const c = await inLesson(browser, 'Max', { width: 1360 }, await codeOf(a));
  const knock = a.getByTestId('knock');
  await expect(knock).toBeVisible({ timeout: 20_000 });
  /** what one meets in the middle of the top, the middle and the end of the open menu */
  const free = (menu: string) =>
    a.evaluate((menu) => {
      const el = document.querySelector(menu)!;
      const r = el.getBoundingClientRect();
      return [r.top + 12, (r.top + r.bottom) / 2, r.bottom - 12].map((y) =>
        el.contains(document.elementFromPoint((r.left + r.right) / 2, y)),
      );
    }, menu);
  await a.getByTestId('lesson-timer').click();
  expect(await free('.timer-menu')).toEqual([true, true, true]);
  await a.keyboard.press('Escape');
  await knock.getByRole('button', { name: 'Leave them outside' }).click();
  // held sideways, a menu takes the whole height: a message waits until it is closed
  await a.setViewportSize({ width: 740, height: 360 });
  await expect(a.locator('.toast')).toHaveCount(0, { timeout: 20_000 });
  await a.getByTestId('btn-sound').click();
  await b.evaluate(() => (window as unknown as { sonora: { leave(): void } }).sonora.leave());
  await a.waitForTimeout(6000);
  expect(await free('.sound-menu')).toEqual([true, true, true]);
  await expect(a.locator('.toast')).toHaveCount(0);
  await a.keyboard.press('Escape');
  await expect(a.locator('.toast', { hasText: 'Leo' })).toBeVisible();
  // (and goes by itself, in its time)
  await expect(a.locator('.toast', { hasText: 'Leo' })).toHaveCount(0, { timeout: 8000 });
  await c.close();
});

test('on a phone held sideways, a music tool open: who knocks, and that one is not heard, lie over it with their buttons', async ({
  browser,
}) => {
  const a = await inLesson(browser, 'Clara', { width: 750, height: 342 });
  const code = await codeOf(a);
  await inLesson(browser, 'Leo', { width: 1360 }, code);
  await connected(a, 1);
  await inLesson(browser, 'Max', { width: 1360 }, code);
  const letIn = a.getByTestId('knock').getByRole('button', { name: 'Let in' });
  await expect(letIn).toBeVisible({ timeout: 20_000 });
  for (const tool of ['track', 'keys'] as const) {
    await openTool(a, tool);
    for (const [width, height] of [
      [667, 375],
      [844, 390],
      [750, 342],
    ]) {
      await a.setViewportSize({ width, height });
      await a.waitForTimeout(100);
      // (what a finger would press: not merely there. A message that says who came goes by itself)
      await letIn.click({ trial: true, timeout: 20_000 });
    }
  }
  await letIn.click();
  await connected(a, 2);
  // a call takes the microphone. (Said again if need be: in Firefox on Linux, a busy machine that stood still has it opened
  // again by itself, and it is not silent then: late-mic.ts)
  await expect(async () => {
    await a.evaluate(() => {
      const { media } = (window as any).sonora;
      media.mic.value = { ...media.mic.value, silent: 'here' };
    });
    await a.getByTestId('mic-trouble').getByRole('button', { name: 'Try again' }).click({ timeout: 8000 });
  }).toPass({ timeout: 40_000 });
  await expect(a.getByTestId('mic-trouble')).toHaveCount(0);
});

test('someone turns the camera off and on again: their initials until the first picture, not a dark box', async ({
  browser,
}) => {
  const a = await inLesson(browser, 'Clara', { width: 1280 });
  const b = await inLesson(browser, 'Leo', { width: 1280 }, await codeOf(a));
  await expect(a.locator('.tile video:not(.pending)')).toBeVisible({ timeout: 20_000 });
  await b.getByTestId('btn-cam').click();
  await expect(a.locator('.tile')).toContainText('Camera off');
  // what the tile shows at the moment the camera is there again
  await a.evaluate(() => {
    const seen = ((window as unknown as { seen: boolean[] }).seen = []);
    const tile = document.querySelector('.tile')!;
    new MutationObserver(() => {
      if (tile.querySelector('video')) seen.push(!!tile.querySelector('.avatar') as never);
    }).observe(tile, { childList: true, subtree: true });
  });
  await b.getByTestId('btn-cam').click();
  await expect(a.locator('.tile video:not(.pending)')).toBeVisible({ timeout: 20_000 });
  expect(await a.evaluate(() => (window as unknown as { seen: boolean[] }).seen[0])).toBe(true);
});

test('one’s own picture does not follow the mouse once the button is up, when a menu took the release', async ({
  browser,
}) => {
  const p = await inLesson(browser, 'Clara', { width: 1280 });
  const pip = p.getByTestId('self-view');
  const box = (await pip.boundingBox())!;
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  await p.mouse.move(x, y);
  // (Control and a click on a Mac: a press of the first button, and then a menu)
  const at = { pointerId: 1, pointerType: 'mouse', isPrimary: true, bubbles: true };
  await pip.evaluate((el) => (el.setPointerCapture = () => {}));
  await pip.dispatchEvent('pointerdown', { ...at, button: 0, buttons: 1, ctrlKey: true, clientX: x, clientY: y });
  await pip.dispatchEvent('pointermove', { ...at, button: -1, buttons: 0, clientX: x - 200, clientY: y - 100 });
  await expect(pip).not.toHaveClass(/dragging/);
  // dragged, it does
  await pip.dispatchEvent('pointerdown', { ...at, button: 0, buttons: 1, clientX: x, clientY: y });
  await pip.dispatchEvent('pointermove', { ...at, button: -1, buttons: 1, clientX: x - 200, clientY: y - 100 });
  await expect(pip).toHaveClass(/dragging/);
});

test('someone with a long name records: the connection’s chip stays in the top bar of a tablet', async ({
  browser,
}) => {
  const a = await inLesson(browser, 'Clara', { width: 768, height: 1024, language: 'fr', timer: true });
  const b = await inLesson(browser, 'Maximiliane-Alexandra von Hohenstein', { width: 1360 }, await codeOf(a));
  await b.getByTestId('btn-rec').click();
  await b.getByTestId('rec-start').click();
  await expect(a.getByTestId('rec-chip')).toBeVisible();
  expect(await past(a, '.topbar')).toBe(0);
});

test('what is wrong is said in a few lines on a narrow phone, in every language, with its buttons', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  for (const language of ['en', 'fr', 'es', 'de', 'it', 'pt']) {
    const p = await inLesson(browser, 'Clara', { width: 320, height: 640, touch: true, language });
    for (const why of ['busy', 'system']) {
      await p.evaluate((why) => {
        const { mic } = (window as unknown as { sonora: { media: { mic: { value: unknown } } } }).sonora.media;
        // (it is asked for again by itself now and then: with the same answer)
        const [name, message] = why === 'busy' ? ['NotReadableError', ''] : ['NotAllowedError', 'denied by system'];
        navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException(message, name));
        mic.value = { is: 'lost', why, again: false };
      }, why);
      const said = p.getByTestId('mic-trouble');
      // (away for the moment it is asked for again)
      await expect(async () => {
        const box = await said.boundingBox({ timeout: 1000 });
        expect(box, `${language} ${why}`).not.toBeNull();
        expect(box!.height, `${language} ${why}`).toBeLessThan(250);
        expect(await past(p, '[data-testid=mic-trouble]'), language).toBe(0);
      }).toPass({ timeout: 10_000 });
    }
    await p.context().close();
  }
});

test('the menus opened from More stay on the screen of a narrow phone', async ({ browser }) => {
  const p = await inLesson(browser, 'Clara', { width: 320, height: 700, touch: true, language: 'de' });
  const inside = async () => {
    const box = (await p.locator('.menu').boundingBox())!;
    const width = p.viewportSize()!.width;
    expect(box.x, `${width} px`).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width, `${width} px`).toBeLessThanOrEqual(width);
  };
  for (const width of [320, 340, 392, 430]) {
    await p.setViewportSize({ width, height: 700 });
    await p.getByTestId('btn-more').click();
    await inside();
    await p.locator('.menu-item').first().click();
    await expect(p.getByTestId('sound-menu')).toBeVisible();
    await inside();
    await p.keyboard.press('Escape');
    await expect(p.locator('.menu')).toHaveCount(0);
    await p.getByTestId('btn-more').click();
    await p.getByTestId('more-rec').click();
    await inside();
    await p.keyboard.press('Escape');
  }
});

test('the page enlarged to twice its size on a phone: every menu opens, and nothing of it is beside the screen', async ({
  browser,
}) => {
  const p = await inLesson(browser, 'Clara', { width: 206, height: 430, touch: true, language: 'fr' });
  // (somebody is there: Leave asks first)
  await inLesson(browser, 'Leo', { width: 800 }, await codeOf(p));
  await expect(p.getByTestId('tile')).toHaveCount(1);
  for (const width of [206, 274]) {
    await p.setViewportSize({ width, height: 430 });
    for (const [button, next, menu] of [
      ['btn-more', null, '.menu'],
      ['btn-more', '.more-wrap .menu-item', '.sound-menu'],
      ['btn-more', '[data-testid=more-rec]', '.rec-menu'],
      ['btn-leave', null, '.menu.at-end'],
    ] as const) {
      await p.getByTestId(button).click();
      if (next) await p.locator(next).first().click();
      const what = `${menu} at ${width} px`;
      await expect(p.locator(menu), what).toBeVisible();
      const sticksOut = await p.locator(menu).evaluate((m) => {
        const { left, right } = m.getBoundingClientRect();
        const page = document.documentElement.getBoundingClientRect();
        return Math.max(page.left - left, right - page.right, m.scrollWidth - m.clientWidth);
      });
      expect(sticksOut, what).toBeLessThanOrEqual(0);
      await p.keyboard.press('Escape');
      await expect(p.locator('.menu')).toHaveCount(0);
    }
  }
});

test('a window beside a score editor: the screen is shared, and no longer, from More', async ({ browser }) => {
  const p = await inLesson(browser, 'Clara', { width: 620 });
  await p.evaluate(() => {
    const screen = async () => document.createElement('canvas').captureStream(1);
    navigator.mediaDevices.getDisplayMedia = screen;
  });
  const extra = () =>
    p.evaluate(
      () =>
        (window as unknown as { sonora: { media: { extra: { value: { is: string } } } } }).sonora.media.extra.value.is,
    );
  for (const is of ['screen', 'off']) {
    await p.getByTestId('btn-more').click();
    await p.getByTestId('more-share').click();
    await expect.poll(extra).toBe(is);
    await expect(p.locator('.menu')).toHaveCount(0);
  }
});

test('on a narrow phone, in every language, the empty Track panel says in full what it is for', async ({ browser }) => {
  for (const language of ['en', 'fr', 'es', 'de', 'it', 'pt']) {
    const p = await inLesson(browser, 'Clara', { width: 360, height: 740, touch: true, language });
    await openTool(p, 'track');
    const cut = await p.locator('.track .track-name').evaluate((el) => {
      const text = el.firstElementChild as HTMLElement;
      return [text.offsetWidth > el.clientWidth, el.scrollHeight > el.clientHeight + 1, el.clientWidth < 200];
    });
    expect(cut, language).toEqual([false, false, false]);
    expect(await past(p, '.track-row'), language).toBe(0);
    await p.context().close();
  }
});

/** the notes held on this side's on-screen keys */
const held = (page: Page) =>
  page.evaluate(() =>
    (window as unknown as { sonora: { midi: { local: { held(ch: number): number[] } } } }).sonora.midi.local.held(0),
  );

test('on a phone the keys are as wide as a finger, and one moves along the piano', async ({ browser }) => {
  const p = await inLesson(browser, 'Leo', { width: 390, height: 844, touch: true });
  await openTool(p, 'keys');
  const first = p.locator('[data-note="60"]');
  await expect(first).toBeVisible();
  expect((await first.boundingBox())!.width).toBeGreaterThanOrEqual(28);
  await expect(p.locator('[data-note="21"]')).toHaveCount(0);
  await p.getByRole('button', { name: 'Lower keys' }).click();
  await expect(p.locator('[data-note="48"]')).toBeVisible();
  // the left end of the small piano: the lowest keys
  await p.locator('.keys-whole').tap({ position: { x: 2, y: 10 } });
  await expect(p.locator('[data-note="21"]')).toBeVisible();
});

test('on a computer all 88 keys, and no note stays after the right button or with the keys closed', async ({
  browser,
}) => {
  const p = await inLesson(browser, 'Leo', { width: 1360, height: 860 });
  await openTool(p, 'keys');
  await expect(p.locator('[data-note]')).toHaveCount(88);
  await expect(p.getByTestId('keys-range')).toHaveCount(0);
  await p.locator('[data-note="64"]').click({ button: 'right' });
  expect(await held(p)).toEqual([]);
  // the name written on middle C is part of the key
  const name = (await p.locator('[data-note="60"] .lbl').boundingBox())!;
  await p.mouse.move(name.x + name.width / 2, name.y + name.height / 2);
  await p.mouse.down();
  expect(await held(p)).toEqual([60]);
  // sliding along the keys
  const e = (await p.locator('[data-note="64"]').boundingBox())!;
  await p.mouse.move(e.x + e.width / 2, e.y + e.height * 0.9);
  expect(await held(p)).toEqual([64]);
  await p.getByRole('button', { name: 'Hide keyboard' }).evaluate((b: HTMLElement) => b.click());
  await expect(p.getByTestId('keyboard')).toHaveCount(0);
  await expect.poll(() => held(p)).toEqual([]);
  await p.mouse.up();
});

test('a sheet keeps the Tab key inside, and Escape goes back to where one was', async ({ browser }) => {
  const p = await inLesson(browser, 'Clara', { width: 1360, height: 860 });
  await p.getByTestId('btn-settings').focus();
  // (reached with a key: Firefox does not count a focus given by a script as one)
  await p.keyboard.press('Shift+Tab');
  await p.keyboard.press('Tab');
  await expect(p.getByTestId('btn-settings')).toBeFocused();
  await p.keyboard.press('Enter');
  const sheet = p.getByRole('dialog');
  await expect(sheet).toBeVisible();
  const inside = () => p.evaluate(() => !!document.activeElement?.closest('[role=dialog]'));
  expect(await inside()).toBe(true);
  await p.keyboard.press('Shift+Tab');
  await p.keyboard.press('Shift+Tab');
  for (let i = 0; i < 60; i++) {
    await p.keyboard.press('Tab');
    expect(await inside()).toBe(true);
  }
  await p.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await expect(p.getByTestId('btn-settings')).toBeFocused();
});

test('searching an emoji types letters: it does not mute, and the chat stays', async ({ browser }) => {
  const p = await inLesson(browser, 'Clara', { width: 1360, height: 860 });
  await p.getByRole('button', { name: 'Emoji', exact: true }).click();
  const search = p.locator('emoji-picker').getByRole('combobox');
  await expect(search).toBeFocused();
  await p.keyboard.type('music');
  await expect(search).toHaveValue('music');
  await expect(p.getByTestId('chat')).toBeVisible();
  await expect(p.getByTestId('btn-mic')).toHaveAccessibleName('Mute microphone');
});

test('the emoji window is closed, and one writes on: the letters are no shortcuts', async ({ browser }) => {
  const p = await inLesson(browser, 'Clara', { width: 1360, height: 860 });
  const box = p.getByPlaceholder('Message');
  const picker = p.locator('emoji-picker');
  const emoji = p.getByRole('button', { name: 'Emoji', exact: true });
  const pick = async () => {
    await emoji.click();
    await expect(picker.getByRole('combobox')).toBeFocused();
  };
  await box.fill('Bravo ');
  await pick();
  await p.keyboard.press('Escape');
  await expect(picker).toHaveCount(0);
  await p.keyboard.type('merci ');
  // with one chosen in between, and closed with its button
  await pick();
  await picker.locator('[role=tabpanel] button.emoji').first().click();
  await expect(box).toHaveValue(/^Bravo merci \S+$/);
  await p.keyboard.press('Escape');
  await expect(picker).toHaveCount(0);
  await p.keyboard.type(' mm ');
  await pick();
  await emoji.click();
  await expect(picker).toHaveCount(0);
  await p.keyboard.type('cv');
  await expect(box).toHaveValue(/^Bravo merci \S+ mm cv$/);
  await expect(p.getByTestId('btn-mic')).toHaveAccessibleName('Mute microphone');
  await expect(p.getByTestId('btn-cam')).toHaveAccessibleName('Turn camera off');
  // Escape again, and the keys are shortcuts again
  await p.keyboard.press('Escape');
  await p.keyboard.press('m');
  await expect(p.getByTestId('btn-mic')).toHaveAccessibleName('Unmute microphone');
});

test('a tab, or something in a menu, chosen with the keys: the focus is not lost', async ({ browser }) => {
  const p = await inLesson(browser, 'Clara', { width: 1360, height: 860 });
  await p.getByTestId('tab-chat').focus();
  await p.keyboard.press('Tab');
  await expect(p.getByTestId('tab-sound')).toBeFocused();
  await p.keyboard.press('Enter');
  await expect(p.getByTestId('tab-sound')).toHaveAttribute('aria-selected', 'true');
  await expect(p.getByTestId('tab-sound')).toBeFocused();
  const button = p.getByTestId('btn-sound');
  await p.getByTestId('btn-cam').focus();
  for (let i = 0; i < 6 && !(await button.evaluate((el) => el === document.activeElement)); i++)
    await p.keyboard.press('Tab');
  await expect(button).toBeFocused();
  await p.keyboard.press('Enter');
  await expect(p.getByTestId('sound-menu')).toBeVisible();
  await p.keyboard.press('ArrowDown');
  await p.keyboard.press('ArrowDown');
  await p.keyboard.press('Enter');
  await expect(p.getByTestId('sound-menu')).toHaveCount(0);
  await expect(button).toBeFocused();
});

test('a message that comes while the Sound tab shows is counted, and what was being written is kept', async ({
  browser,
}) => {
  const a = await inLesson(browser, 'Clara', { width: 1360, height: 860 });
  const b = await inLesson(browser, 'Leo', { width: 1360, height: 860 }, await codeOf(a));
  await expect(a.getByTestId('tile')).toContainText('Leo');
  await a.getByPlaceholder('Message').fill('Next week we');
  await a.getByTestId('tab-sound').click();
  await b.getByPlaceholder('Message').fill('See you!');
  await b.getByTestId('chat-send').click();
  await expect(a.getByTestId('tab-chat').locator('.badge')).toHaveText('1', { timeout: 20_000 });
  await a.getByTestId('btn-chat').click();
  await expect(a.getByTestId('chat')).toContainText('See you!');
  await expect(a.locator('.badge')).toHaveCount(0);
  await expect(a.getByPlaceholder('Message')).toHaveValue('Next week we');
});

test('small screens and long languages: the chat can be closed, and the top of an open menu can be reached', async ({
  browser,
}) => {
  for (const [width, height, language] of [
    [320, 568, 'fr'],
    [320, 454, 'fr'],
    [1024, 700, 'fr'],
    [568, 320, 'de'],
    [911, 433, 'en'],
  ] as const) {
    const at = `${width} × ${height}, ${language}`;
    const p = await inLesson(browser, 'Clara', { width, height, language, touch: width < 900 });
    if (!(await p.getByTestId('chat').count())) await p.getByTestId('btn-chat').click();
    const more = p.locator('.more-wrap > button');
    if (width === 911) {
      await more.click();
      expect(await p.locator('.menu').evaluate((m) => m.getBoundingClientRect().top), at).toBeGreaterThanOrEqual(0);
      await p.keyboard.press('Escape');
    }
    expect(await past(p, '.chat-head'), at).toBe(0);
    await p.locator('.chat-head > .icon-btn').click({ timeout: 3000 });
    await expect(p.getByTestId('chat'), at).toHaveCount(0);
    if (width < 900) {
      await more.click();
      expect(await p.locator('.menu').evaluate((m) => m.getBoundingClientRect().top), at).toBeGreaterThanOrEqual(0);
      await p.locator('.menu').getByRole('button').last().scrollIntoViewIfNeeded();
      await expect(p.locator('.menu').getByRole('button').last(), at).toBeInViewport();
    }
    await p.context().close();
  }
});

const ANDROID =
  'Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Mobile Safari/537.36';

test('Back on an Android phone closes what is open, one after the other, not the lesson', async ({
  browser,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'Firefox does not tell of it');
  const p = await inLesson(browser, 'Ana', { width: 390, touch: true, userAgent: ANDROID });
  // (as the browser tells it to the page; on a computer it is Escape that does)
  const back = async () => {
    await p.waitForTimeout(100);
    await p.keyboard.press('Escape');
  };
  await p.getByTestId('btn-chat').tap();
  await expect(p.getByTestId('chat')).toBeVisible();
  // the emoji over the chat first
  await p.getByRole('button', { name: 'Emoji' }).tap();
  await expect(p.locator('.emoji-pop')).toBeVisible();
  await back();
  await expect(p.locator('.emoji-pop')).toHaveCount(0);
  await back();
  await expect(p.getByTestId('chat')).toHaveCount(0);
  await p.getByTestId('btn-chat').tap();
  await p.evaluate(() => (document.activeElement as HTMLElement).blur());
  await back();
  await expect(p.getByTestId('chat')).toHaveCount(0);
  await expect(p.getByTestId('room')).toBeVisible();
});

test('the system takes the camera away for a call: that the others see nothing is said, and one’s own box shows it', async ({
  browser,
}) => {
  const p = await inLesson(browser, 'Ana', { width: 390, touch: true });
  const own = p.getByTestId('self-view');
  await expect(own.locator('video')).toBeVisible();
  const system = (silent: 'here' | 'no') =>
    p.evaluate((silent) => {
      const { cam } = (window as unknown as { sonora: { media: { cam: { value: object } } } }).sonora.media;
      cam.value = { ...cam.value, silent };
    }, silent);
  await system('here');
  await expect(p.getByText('The others do not see you')).toBeVisible();
  await expect(own.locator('video')).toHaveCount(0);
  await system('no');
  await expect(p.getByText('The others do not see you')).toHaveCount(0);
  await expect(own.locator('video')).toBeVisible();
});

test('a student who does not hear one yet, beside a score: a sign on their picture, not a torn sentence over their face', async ({
  browser,
}) => {
  const a = await inLesson(browser, 'Clara', { width: 1280 });
  const b = await inLobby(browser, 'Leo', { width: 1280 }, await codeOf(a));
  // (a browser that wants a tap first, and starts nothing by itself)
  await b.evaluate(() => {
    Object.defineProperty(HTMLAudioElement.prototype, 'autoplay', { set() {}, get: () => false });
    HTMLAudioElement.prototype.play = () => Promise.reject(new DOMException('not yet', 'NotAllowedError'));
  });
  await b.locator('.join-card .btn-primary').click();
  await connected(a, 1);
  const note = a.getByTestId('deaf');
  await expect(note).toHaveText('Leo does not hear you yet: their browser waits for a tap.');
  expect((await note.boundingBox())!.width).toBeGreaterThan(200);
  await a.getByTestId('btn-music').click();
  await a.getByTestId('chip-score').click();
  const chooser = a.waitForEvent('filechooser');
  await a.getByTestId('score-open').click();
  await (await chooser).setFiles(new URL('files/scanned-score.pdf', import.meta.url).pathname);
  await expect(a.getByTestId('score-page')).toHaveText('1 of 3', { timeout: 20_000 });
  const box = (await note.boundingBox())!;
  expect(box.width).toBeLessThan(40);
  await expect(note).toHaveAttribute('title', /Leo does not hear you yet/);
});
