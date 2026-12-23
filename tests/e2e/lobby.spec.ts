// Before the lesson: which room one goes into, and with the camera on or off.

import { expect, test, type Page } from '@playwright/test';
import { closeAll, media } from './media.ts';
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

const cam = (p: Page) =>
  p.evaluate(
    () => (window as unknown as { sonora: { media: { cam: { value: { is: string } } } } }).sonora.media.cam.value.is,
  );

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
    await next.getByTestId('btn-cam').click();
    await expect.poll(() => cam(next)).toBe('open');
    // (a reload in the middle of the lesson: on, as it was)
    await next.reload();
    await expect(next.getByTestId('room')).toBeVisible();
    await expect.poll(() => cam(next)).toBe('open');
    await next.close();
  }
});
