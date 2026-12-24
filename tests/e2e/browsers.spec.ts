// The musician's browser is not the developer's: it is some years old, translates the page by itself, keeps nothing for
// a page, or has no WebRTC. (Scores in such a browser: scores.spec.ts.)

import { expect, test, type Page } from '@playwright/test';
import { closeAll, media } from './media.ts';
import { codeOf, connected, enter, person, Q } from './people.ts';

test.afterEach(closeAll);

/** What a page translator does (Google's, looked at in Chrome): each text goes, and a <font> with its own words comes. */
const translate = (p: Page) =>
  p.evaluate(() => {
    const words = (from: Node) => {
      for (const n of [...from.childNodes]) {
        if (n.nodeType !== Node.TEXT_NODE) words(n);
        else if (n.nodeValue?.trim()) {
          const [outer, inner] = [document.createElement('font'), document.createElement('font')];
          inner.append(n.nodeValue.toUpperCase());
          outer.append(inner);
          n.parentNode!.insertBefore(outer, n);
          n.remove();
        }
      }
    };
    words(document.body);
  });

test('the browser translates the page: the buttons still say what is so, and the next page is another number', async ({
  page: p,
}) => {
  await p.goto(`/${Q}`);
  await enter(p);
  const mute = p.locator('.controls .ctl').first();
  await expect(mute).toHaveText('Mute');
  await translate(p);
  await expect(mute).toHaveText('MUTE');
  await mute.click();
  await expect(mute).toHaveText('Unmute');
  await mute.click();
  await expect(mute).toHaveText('Mute');
  // and what comes and goes is there, and gone
  await p.getByTestId('btn-music').click();
  await expect(p.getByTestId('chip-score')).toHaveText('Score');
  await translate(p);
  await p.getByTestId('btn-music').click();
  await expect(p.getByTestId('chip-score')).toHaveCount(0);
  await p.getByTestId('btn-leave').click();
  await expect(p.getByRole('heading', { name: 'You left the lesson' })).toBeVisible();
});

test('on a translated page, what was said and is so no longer goes away', async ({ browser }) => {
  const teacher = await person(browser, 'Clara', 'teacher');
  await enter(teacher);
  const student = await person(browser, 'Leo', 'student', await codeOf(teacher));
  await enter(student);
  await connected(teacher, 1);
  const tile = teacher.getByTestId('tile');
  await expect(tile.locator('[data-latency]')).toBeVisible();
  await expect(tile.locator('video')).toBeVisible();
  await translate(teacher);
  await expect(tile).toContainText('MS');
  await student.getByTestId('btn-cam').click();
  // (the delay of the sound was in the place where this is said now)
  await expect(tile.locator('.tile-center')).toHaveText(/^L\s*Camera off$/);
});

/** The page's styles as Safari 15 reads them: without container queries and mixed colours. */
const asSafari15 = (p: Page) =>
  p.evaluate(() => {
    const missing = /^not \((container-type|color):/;
    const read = (sheet: CSSStyleSheet | CSSGroupingRule) => {
      for (let i = sheet.cssRules.length - 1; i >= 0; i--) {
        const rule = sheet.cssRules[i];
        if (rule instanceof CSSContainerRule) sheet.deleteRule(i);
        else if (rule instanceof CSSSupportsRule && missing.test(rule.conditionText)) {
          const inner = [...rule.cssRules].map((r) => r.cssText);
          sheet.deleteRule(i);
          for (const css of inner.reverse()) sheet.insertRule(css, i);
        } else if (rule instanceof CSSStyleRule) {
          for (const name of [...rule.style])
            if (rule.style.getPropertyValue(name).includes('color-mix')) rule.style.removeProperty(name);
        } else if ('cssRules' in rule) read(rule as CSSGroupingRule);
      }
    };
    for (const s of document.styleSheets) read(s);
  });

test('on an iPhone or an iPad that stays on its system, every button of the bar is on the screen', async ({
  browser,
}) => {
  for (const [width, height] of [
    [320, 568],
    [375, 667],
    [414, 736],
    [736, 414],
    [768, 1024],
    [1024, 768],
  ]) {
    const ctx = await browser.newContext({ permissions: media(), viewport: { width, height } });
    const p = await ctx.newPage();
    await p.goto(`/${Q}`);
    await enter(p);
    await asSafari15(p);
    const bar = (await p.locator('.controls').boundingBox())!;
    const buttons = p.locator('.controls .ctl:visible');
    expect(await buttons.count()).toBeGreaterThan(6);
    for (const b of await buttons.all()) {
      const box = (await b.boundingBox())!;
      const name = `${await b.innerText()} at ${width}`;
      expect(box.x, name).toBeGreaterThanOrEqual(bar.x);
      expect(box.x + box.width, name).toBeLessThanOrEqual(bar.x + bar.width);
      expect(box.width, name).toBeGreaterThan(30);
    }
    // what somebody plays is seen on the keys
    if (width === 1024) {
      await p.getByTestId('btn-music').click();
      await p.getByTestId('chip-keys').click();
      const key = p.locator('.wkey').nth(10);
      const colour = () => key.evaluate((k) => getComputedStyle(k).background);
      await p.evaluate(() =>
        (window as unknown as { sonora: { midi: { fromScreen(m: number[]): void } } }).sonora.midi.fromScreen([
          0x90, 60, 90,
        ]),
      );
      const on = p.locator('.wkey.on');
      await expect(on).toHaveCount(1);
      expect(await on.evaluate((k) => getComputedStyle(k).backgroundColor)).not.toBe('rgba(0, 0, 0, 0)');
      expect(await colour()).toContain('gradient');
    }
    await ctx.close();
  }
});

test('a browser that keeps nothing for a page starts the app all the same; one that cannot read it says so', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ permissions: media(), serviceWorkers: 'block' });
  await ctx.addInitScript(() => {
    (window as unknown as { BroadcastChannel: unknown }).BroadcastChannel = class {
      constructor() {
        throw new DOMException('The operation is insecure.', 'SecurityError');
      }
    };
  });
  const p = await ctx.newPage();
  await p.goto(`/${Q}`);
  await enter(p);
  // the app's first file, with something in it that this browser has never heard of
  await ctx.route(/\/src\/main\.tsx|\/assets\/index-[^/]*\.js/, (route) =>
    route.fulfill({ contentType: 'text/javascript', body: 'let x = 1 ?!? 2;' }),
  );
  await p.goto(`/${Q}&again`);
  await expect(p.getByRole('alert')).toContainText('Sonora Live could not start in this browser');
});

test('without WebRTC (an extension takes it away), the lobby says that nobody can be reached', async ({ browser }) => {
  const ctx = await browser.newContext({ permissions: media() });
  await ctx.addInitScript(() => delete (window as { RTCPeerConnection?: unknown }).RTCPeerConnection);
  const p = await ctx.newPage();
  await p.goto(`/${Q}`);
  await expect(p.getByTestId('no-webrtc')).toContainText('WebRTC is switched off');
});
