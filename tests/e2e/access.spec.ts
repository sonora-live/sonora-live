// Whoever does not see the screen, or not all of it: what a screen reader is given to say during a lesson, and what is left
// of the tools in the system's own contrast colours. (With the keys alone: controls.spec.ts.)

import { expect, test, type Page } from '@playwright/test';
import { closeAll } from './media.ts';
import { codeOf, connected, enter, person } from './people.ts';
import { openTool } from './sim.ts';

test.afterEach(closeAll);

/** From now on, writes down what a screen reader says by itself: what comes into a live region. */
const listen = (p: Page) =>
  p.evaluate(() => {
    const said: string[] = [];
    (window as unknown as { said: string[] }).said = said;
    /** the region something is in says it (the nearest one that has a say), and it is not hidden from the reader */
    const isRead = (n: Node | null): boolean => {
      for (let e = n instanceof Element ? n : n?.parentElement; e; e = e.parentElement) {
        if (e.getAttribute('aria-hidden') === 'true') return false;
        const live = e.getAttribute('aria-live');
        if (live) return live !== 'off' && !e.closest('[aria-hidden=true]');
        if (/^(status|alert|log)$/.test(e.getAttribute('role') ?? '')) return !e.closest('[aria-hidden=true]');
      }
      return false;
    };
    new MutationObserver((changes) => {
      for (const c of changes)
        for (const n of c.type === 'characterData' ? [c.target] : c.addedNodes)
          if (isRead(n))
            said.push((n instanceof HTMLElement ? n.innerText : (n.textContent ?? '')).replace(/\s+/g, ' '));
    }).observe(document.body, { subtree: true, childList: true, characterData: true });
  });

/** What was said since the last time one asked, with `about` in it. */
const said = (p: Page, about: RegExp) =>
  p.evaluate(
    ([source]) => (window as unknown as { said: string[] }).said.filter((x) => new RegExp(source).test(x)),
    [about.source],
  );
const once = (p: Page, about: RegExp) => expect.poll(() => said(p, about), { timeout: 20_000 }).toHaveLength(1);

test('a teacher who does not see the screen hears who comes, knocks, records and is out of reach, once each', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const clara = await person(browser, 'Clara', 'teacher');
  await listen(clara);
  await enter(clara);
  await once(clara, /^You're in\. Waiting for others/);

  // (the chat is open beside the lesson: its line is not a second voice)
  const code = await codeOf(clara);
  const leo = await person(browser, 'Leo', 'student', code);
  await enter(leo);
  await connected(clara, 1);
  await once(clara, /Leo.* joined/);

  // a recording: when it begins, and when it is over
  await leo.getByTestId('btn-rec').click();
  await leo.getByTestId('rec-start').click();
  await once(clara, /Leo started recording/);
  // (its button says what it is, not only the time)
  await expect(leo.getByRole('button', { name: /^Recording · / }).first()).toBeVisible();
  await leo.waitForTimeout(1500);
  await leo.getByTestId('rec-chip').click();
  await once(clara, /Leo stopped recording/);

  // somebody at the door, with what can be done about it
  const mia = await person(browser, 'Mia', 'student', code);
  await enter(mia);
  await once(clara, /Mia .*is knocking.*Let in/);
  await mia.context().close();

  // a long file: that it comes, and that it can be opened; not its way percent by percent
  await leo
    .locator('input[type=file]')
    .first()
    .setInputFiles({
      name: 'etude.wav',
      mimeType: 'audio/wav',
      buffer: Buffer.alloc(12_000_000),
    });
  await expect(clara.getByText('tap to open')).toBeVisible({ timeout: 40_000 });
  expect(await said(clara, /etude\.wav/)).toEqual([
    expect.stringMatching(/ 0%$/),
    expect.stringMatching(/ tap to open$/),
  ]);
  expect(await said(clara, /^\d+%?$/)).toEqual([]);

  // out of reach for a moment, and back (the interface is told so; the network itself: network.spec.ts)
  await clara.evaluate(() => {
    type Peers = { value: { link: string }[] };
    const { peers } = (window as unknown as { sonora: { peers: Peers } }).sonora;
    peers.value = peers.value.map((x) => ({ ...x, link: 'reconnecting' }));
  });
  await once(clara, /^Reconnecting to Leo/);
  await once(clara, /^Leo is connected again/);

  // a key that turns the microphone off, with no button in sight
  await clara.locator('.stage').click({ position: { x: 5, y: 5 } });
  await clara.keyboard.press('m');
  await once(clara, /^Microphone off$/);
  await clara.keyboard.press('v');
  await once(clara, /^Camera off$/);

  // the settings: what has the focus is called by its name, not by all of its text
  await clara.getByTestId('btn-settings').click();
  await expect(clara.getByRole('group', { name: 'Settings', exact: true })).toBeFocused();
  await clara.keyboard.press('Escape');

  // (pressed: a browser that is shut may be gone before its goodbye is)
  await leo.getByTestId('btn-leave').click();
  await leo.getByRole('button', { name: 'Leave the lesson' }).click();
  await once(clara, /Leo left/);
  await clara.getByTestId('btn-leave').click();
  // (Leo's file is still in the chat: she is asked)
  await clara.getByRole('button', { name: 'Leave the lesson' }).click();
  await once(clara, /^You left the lesson$/);
});

test('with the keys alone on a page enlarged twice: nothing under the chat is reached, who knocks is, and Escape goes back', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const p = await person(browser, 'Clara', 'teacher');
  await p.setViewportSize({ width: 640, height: 400 });
  await enter(p);
  const code = await codeOf(p);
  const leo = await person(browser, 'Leo', 'student', code);
  await enter(leo);
  await connected(p, 1);
  const button = (id: string) => p.getByTestId(id);
  await button('btn-chat').focus();
  await p.keyboard.press('Enter');
  const box = p.getByTestId('chat').getByRole('textbox');
  await expect(box).toBeFocused();
  const mia = await person(browser, 'Mia', 'student', code);
  await enter(mia);
  await expect(p.getByTestId('knock')).toBeVisible({ timeout: 20_000 });
  // (the message that says who came lies over it on so small a screen, and goes by itself)
  await expect(p.locator('.toast')).toHaveCount(0, { timeout: 20_000 });
  // all the way round: what has the focus is what is seen there
  const names: string[] = [];
  for (let i = 0; i < 40; i++) {
    await p.keyboard.press('Tab');
    if (await box.evaluate((e) => e === document.activeElement)) break;
    const { name, seen } = await p.evaluate(() => {
      const e = document.activeElement as HTMLElement;
      const r = e.getBoundingClientRect();
      const there = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return { name: (e.ariaLabel || e.innerText).trim(), seen: e !== document.body && e.contains(there) };
    });
    expect(seen, name).toBe(true);
    names.push(name);
  }
  await expect(box).toBeFocused();
  expect(names).toContain('Let in');
  expect(names).not.toContain('Leave');
  await p.keyboard.press('Shift+Tab');
  await expect(box).not.toBeFocused();
  await p.keyboard.press('Escape');
  await expect(p.getByTestId('chat')).toHaveCount(0);
  await expect(button('btn-chat')).toBeFocused();
  // (from the box as well)
  await p.keyboard.press('Enter');
  await expect(box).toBeFocused();
  await p.keyboard.type('Wait');
  await p.keyboard.press('Escape');
  await expect(p.getByTestId('chat')).toHaveCount(0);
  await expect(button('btn-chat')).toBeFocused();

  // a recording begins and ends: one is at its button again, not at the top of the page
  await button('btn-rec').focus();
  await p.keyboard.press('Enter');
  await button('rec-start').focus();
  await p.keyboard.press('Enter');
  await expect(button('rec-chip')).toBeVisible({ timeout: 20_000 });
  await expect(button('btn-rec')).toBeFocused();
  await p.waitForTimeout(1500);
  await button('rec-chip').focus();
  await p.keyboard.press('Enter');
  await expect(button('rec-chip')).toHaveCount(0, { timeout: 20_000 });
  await expect(button('btn-rec')).toBeFocused();
});

test('in the system’s contrast colours the metronome’s lights are lit, and a switch is seen', async ({ browser }) => {
  for (const colorScheme of ['light', 'dark'] as const) {
    const p = await person(browser, 'Clara', 'teacher');
    await p.emulateMedia({ forcedColors: 'active', colorScheme });
    await enter(p);
    await openTool(p, 'metronome');
    await p.getByTestId('metro-play').click();
    const colour = (light: string) =>
      p
        .locator(light)
        .first()
        .evaluate((el) => getComputedStyle(el).backgroundColor);
    await expect(p.locator('.beat.lit')).toBeVisible();
    expect(await colour('.beat.lit'), colorScheme).not.toBe(await colour('.beat:not(.lit)'));
    await p.getByTestId('btn-settings').click();
    // (its knob against its ground, on or off)
    const knobs = await p
      .locator('.switch')
      .evaluateAll((all) =>
        all.map((el) => [getComputedStyle(el, '::after').backgroundColor, getComputedStyle(el).backgroundColor]),
      );
    expect(knobs.length).toBeGreaterThan(2);
    for (const [knob, ground] of knobs) expect(knob, colorScheme).not.toBe(ground);
    await p.context().close();
  }
});
