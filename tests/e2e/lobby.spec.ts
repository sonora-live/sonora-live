// Before the lesson: which room one goes into, and with the camera on or off.

import { expect, test, type Page } from '@playwright/test';
import { closeAll, media, tracksCanEnd } from './media.ts';
import { codeOf, connected, enter, person, Q, urlFor } from './people.ts';

test.afterEach(closeAll);

test('a student types the teacher’s code and presses the large button, not “Use”: they are in the teacher’s room', async ({
  browser,
}) => {
  const teacher = await person(browser, 'Clara', 'teacher');
  await enter(teacher);
  const code = await codeOf(teacher);
  const student = await person(browser, 'Leo', 'student');
  await student.getByRole('button', { name: 'Have a code?' }).click();
  // half of it: into no room at all yet, and why is said
  const field = student.getByPlaceholder('ABC 234');
  await field.fill(code.slice(0, 4).toLowerCase());
  await student.locator('.join-card .btn-primary').click();
  await expect(student.locator('.toast', { hasText: 'This room code is not complete' })).toBeVisible();
  await expect(student.getByTestId('room')).toHaveCount(0);
  await field.fill(` ${code.slice(0, 3).toLowerCase()} ${code.slice(3).toLowerCase()}`);
  await enter(student);
  expect(await codeOf(student)).toBe(code);
  await connected(student, 1);
});

test('muted and unmuted before the lesson: the microphone’s bars move again', async ({ browser }) => {
  const p = await person(browser, 'Leo', 'student');
  /** a bar is lit within so many ms (looked at in every frame: the simulated microphone beeps, and is silent between) */
  const lit = (ms: number) =>
    p.evaluate(
      (ms) =>
        new Promise<boolean>((said) => {
          const end = performance.now() + ms;
          const look = () => {
            if (document.querySelector('.preview-meter .bars .on')) said(true);
            else if (performance.now() > end) said(false);
            else requestAnimationFrame(look);
          };
          look();
        }),
      ms,
    );
  expect(await lit(15_000)).toBe(true);
  await p.getByRole('button', { name: 'Mute microphone', exact: true }).click();
  await p.waitForTimeout(500);
  expect(await lit(3000)).toBe(false);
  await p.getByRole('button', { name: 'Unmute microphone' }).click();
  expect(await lit(15_000)).toBe(true);
});

const cam = (p: Page) =>
  p.evaluate(
    () => (window as unknown as { sonora: { media: { cam: { value: { is: string } } } } }).sonora.media.cam.value.is,
  );

test('with two cameras and none in use yet, the list says what it is a list of', async ({ browser }) => {
  const ctx = await browser.newContext({ permissions: media() });
  await ctx.addInitScript(() => {
    localStorage.setItem('sonora.settings.v1', JSON.stringify({ language: 'en', camOff: true }));
    const real = navigator.mediaDevices.enumerateDevices.bind(navigator.mediaDevices);
    navigator.mediaDevices.enumerateDevices = async () => [
      ...(await real()).filter((d) => d.kind !== 'videoinput'),
      ...['Desk', 'Piano'].map((label) => ({ kind: 'videoinput', deviceId: label, groupId: '', label }) as never),
    ];
  });
  const p = await ctx.newPage();
  await p.goto(`/${Q}`);
  const shown = () => p.getByLabel('Camera', { exact: true }).evaluate((s: HTMLSelectElement) => s.selectedIndex);
  await expect(p.getByLabel('Camera', { exact: true })).toBeVisible();
  expect(await shown()).toBe(0);
  await expect(p.getByLabel('Camera', { exact: true }).locator('option:checked')).toHaveText('Camera');
});

test('“Start with the camera off” stays so, though the camera was on in a lesson; without it, as it was left', async ({
  browser,
}) => {
  const ctx = await browser.newContext({ permissions: media() });
  const p = await ctx.newPage();
  await p.goto(urlFor('teacher'));
  await enter(p);
  await p.getByTestId('btn-settings').click();
  await p.getByRole('tab', { name: 'Video' }).click();
  await p.getByRole('switch', { name: 'Start with the camera off' }).click();
  await p.keyboard.press('Escape');
  const lesson = async (hash: string) => {
    const page = await ctx.newPage();
    await page.goto(`/${Q}#${hash}`);
    await expect(page.locator('.preview-meter')).toBeVisible();
    return page;
  };
  for (const hash of ['ABC234', 'ABC235']) {
    const next = await lesson(hash);
    expect(await cam(next)).toBe('off');
    await enter(next);
    // (a reload in the middle of the lesson: still off)
    await next.reload();
    await expect(next.getByTestId('room')).toBeVisible();
    await expect(next.getByTestId('btn-cam')).toHaveAccessibleName('Turn camera on');
    expect(await cam(next)).toBe('off');
    await next.getByTestId('btn-cam').click();
    await expect.poll(() => cam(next)).toBe('open');
    // (and now on, as it was)
    await next.reload();
    await expect(next.getByTestId('room')).toBeVisible();
    await expect.poll(() => cam(next)).toBe('open');
    await next.close();
  }
});

test('another app takes the camera while its window is in front of the lesson: that is said once one is back', async ({
  browser,
}) => {
  const p = await person(browser, 'Clara', 'teacher');
  await p.addInitScript(tracksCanEnd);
  await p.reload();
  await enter(p);
  await expect.poll(() => cam(p)).toBe('open');
  await p.evaluate(() => {
    const w = window as unknown as { away: boolean; sonora: { media: { video: { value: MediaStreamTrack } } } };
    w.away = true;
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => w.away });
    navigator.mediaDevices.getUserMedia = async () => {
      throw new DOMException('in use', 'NotReadableError');
    };
    const track = w.sonora.media.video.value;
    track.stop();
    track.dispatchEvent(new Event('ended'));
  });
  await expect.poll(() => cam(p)).toBe('lost');
  const said = p.locator('.toast', { hasText: 'The camera is used by another app' });
  await expect(said).toHaveCount(0);
  const back = () =>
    p.evaluate(() => {
      (window as unknown as { away: boolean }).away = false;
      document.dispatchEvent(new Event('visibilitychange'));
    });
  await back();
  await expect(said).toBeVisible();
  await expect(said).toHaveCount(0, { timeout: 20_000 });
  // (looked at again: tried again, and nothing new to say)
  await back();
  await p.waitForTimeout(1500);
  await expect(said).toHaveCount(0);
});
