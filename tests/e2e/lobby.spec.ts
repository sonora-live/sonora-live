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
  const incomplete = student.locator('.toast', { hasText: 'This room code is not complete' });
  await expect(incomplete).toBeVisible();
  await expect(student.getByTestId('room')).toHaveCount(0);
  // so it is with "Go" on a phone's keyboard, and with the button beside it
  for (const press of [() => field.press('Enter'), () => student.getByRole('button', { name: 'Use' }).click()]) {
    await expect(incomplete).toHaveCount(0, { timeout: 15_000 });
    await press();
    await expect(incomplete).toBeVisible();
  }
  await field.fill(` ${code.slice(0, 3).toLowerCase()} ${code.slice(3).toLowerCase()}`);
  await enter(student);
  expect(await codeOf(student)).toBe(code);
  await connected(student, 1);
});

test('a student pastes the whole invitation where the code goes: they are in the teacher’s room', async ({
  browser,
}) => {
  const teacher = await person(browser, 'Clara', 'teacher');
  await enter(teacher);
  const code = await codeOf(teacher);
  const student = await person(browser, 'Leo', 'student');
  await student.getByRole('button', { name: 'Have a code?' }).click();
  await student.getByPlaceholder('ABC 234').focus();
  const room = `${code.slice(0, 3)} ${code.slice(3)}`;
  await student.evaluate(
    (text) => document.execCommand('insertText', false, text),
    `Join my music lesson on Sonora Live (room ${room}): https://sonora-live.github.io/#${code}`,
  );
  await enter(student);
  expect(await codeOf(student)).toBe(code);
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

test('the QR code in the lobby is large enough to scan, however long the sentence beside it; a message leaves the button free', async ({
  browser,
}) => {
  const p = await person(browser, 'Clara', 'teacher');
  for (const language of ['fr', 'de', 'en'])
    for (const width of [320, 390, 1024, 1366]) {
      await p.setViewportSize({ width, height: 768 });
      await p.getByTestId('lobby-language').selectOption(language);
      const qr = p.locator('.lobby .qr');
      if (!(await qr.count())) await p.getByRole('button', { name: 'QR' }).click();
      const { width: w, height: h } = (await qr.boundingBox())!;
      expect(Math.min(w, h), `${language} ${width}`).toBeGreaterThanOrEqual(150);
      expect(Math.abs(w - h), `${language} ${width}`).toBeLessThan(1);
    }
  await p.getByRole('button', { name: 'QR' }).click();
  await p.getByRole('button', { name: 'Copy link' }).click();
  const said = (await p.locator('.toast').boundingBox())!;
  const button = (await p.locator('.join-card .btn-primary').boundingBox())!;
  expect(said.y + said.height).toBeLessThan(button.y);
});

test('“Voice only” kept from the last lesson: the lobby says so, and an answer to its question leaves it', async ({
  browser,
}) => {
  const p = await person(browser, 'Leo', 'student');
  await p.evaluate(() => {
    const kept = JSON.parse(localStorage.getItem('sonora.settings.v1')!);
    localStorage.setItem('sonora.settings.v1', JSON.stringify({ ...kept, sound: 'voice' }));
  });
  await p.reload();
  const question = p.getByTestId('listen-q');
  await expect(question).toContainText('Your microphone is still on “Voice only”');
  await expect(question).not.toContainText('nothing processed');
  await expect(question.locator('[aria-pressed=true]')).toHaveCount(0);
  await question.getByRole('button', { name: 'Yes' }).click();
  await expect(question).toContainText('Studio sound: nothing processed');
  await expect
    .poll(() =>
      p.evaluate(() => (window as unknown as { sonora: { soundMode: { value: string } } }).sonora.soundMode.value),
    )
    .toBe('pure');
});

test('the teacher who holds the controls does not read that everyone may change who joins', async ({ browser }) => {
  const a = await person(browser, 'Clara', 'teacher');
  await enter(a);
  const b = await person(browser, 'Leo', 'student', await codeOf(a));
  await enter(b);
  await connected(a, 1);
  await a.getByTestId('lock-chip').click();
  const sheet = a.getByRole('dialog');
  await expect(sheet).toContainText('Everyone in the room can change this.');
  await sheet.getByRole('switch', { name: 'Only I control the shared tools' }).click();
  await expect(sheet).toContainText('Only you can change this while you hold the controls.');
  await expect(sheet).not.toContainText('Everyone in the room can change this.');
});

test('the student opened last week’s link, the teacher a new room: both read what may be wrong, also once the page was loaded again', async ({
  browser,
}) => {
  const teacher = await person(browser, 'Clara', 'teacher');
  await enter(teacher);
  await expect(teacher.getByTestId('waiting')).toContainText('An older link may lead to another room');
  const student = await person(browser, 'Leo', 'student', 'NRWPEB');
  await enter(student);
  const waiting = student.getByTestId('waiting');
  await expect(waiting).toContainText('compare this code with theirs');
  await expect(waiting).not.toContainText('Invite your student');
  await student.reload();
  await expect(waiting).toContainText('compare this code with theirs');
  await teacher.reload();
  await expect(teacher.getByTestId('waiting')).toContainText('Invite your student or your teacher');
  // (that student gone home, whoever waits for the next one has the right room)
  const other = await person(browser, 'Mia', 'student', 'NRWPEB');
  await enter(other);
  await connected(student, 1);
  await other.getByTestId('btn-leave').click();
  await other.getByRole('button', { name: 'Leave the lesson' }).click();
  await expect(waiting).toContainText('Invite your student or your teacher');
});

test('the last letter of the link was lost: the student reads that, and gets into the lesson all the same', async ({
  browser,
}) => {
  const teacher = await person(browser, 'Clara', 'teacher');
  await enter(teacher);
  const code = await codeOf(teacher);
  const student = await person(browser, 'Leo', 'student', code.slice(0, 5));
  const card = student.locator('.join-card');
  await expect(card.getByTestId('no-code')).toContainText('The link you opened is not complete');
  await expect(card).not.toContainText('Your room is ready');
  // (also on a phone, where the card is below the picture)
  await student.setViewportSize({ width: 390, height: 700 });
  await student.reload();
  await student.goto(urlFor('student', code.slice(0, 5)));
  await expect(card.getByTestId('no-code')).toBeInViewport({ ratio: 1 });
  await student.setViewportSize({ width: 1280, height: 720 });
  // (pressed all the same: nowhere else)
  await card.locator('.btn-primary').click();
  await expect(student.locator('.toast')).toContainText('The link you opened is not complete');
  await expect(student.getByTestId('room')).toHaveCount(0);
  const field = card.getByPlaceholder('ABC 234');
  await expect(field).toHaveValue(code.slice(0, 5));
  await field.fill(code);
  await enter(student);
  await connected(student, 1);
  // someone who wanted a room of their own after all
  const other = await person(browser, 'Mia', 'teacher', 'K0Q2MX');
  await other.getByRole('button', { name: 'Start a new room instead' }).click();
  await expect(other.locator('.join-card')).toContainText('Your room is ready');
  await expect(other.getByTestId('no-code')).toHaveCount(0);
  expect(await codeOf(other)).toMatch(/^[A-Z\d]{6}$/);
});

test('in the room before the browser’s question about the microphone is answered: that is said, and no other question covers it', async ({
  browser,
}) => {
  const ctx = await browser.newContext();
  await ctx.addInitScript(() => {
    const w = window as unknown as { asked: number; answer?: () => void };
    w.asked = 0;
    const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    let held = true;
    navigator.mediaDevices.getUserMedia = async (c) => {
      if (held) await new Promise<void>((r) => (w.answer = r));
      held = false;
      return real(c);
    };
    class Asks {
      static permission = 'default';
      static requestPermission = async () => (w.asked++, 'default');
    }
    Object.defineProperty(window, 'Notification', { value: Asks });
  });
  if (media().length) await ctx.grantPermissions(media());
  const p = await ctx.newPage();
  await p.goto(`/${Q}`);
  await p.getByPlaceholder('e.g. Clara').fill('Clara');
  await p.getByRole('button', { name: 'Copy link' }).click();
  await enter(p);
  const said = p.getByTestId('mic-trouble');
  await expect(said).toContainText('Allow the camera and microphone in your browser');
  await expect(said.getByRole('button', { name: 'Try again' })).toHaveCount(0);
  const asked = () => p.evaluate(() => (window as unknown as { asked: number }).asked);
  expect(await asked()).toBe(0);
  await p.evaluate(() => (window as unknown as { answer: () => void }).answer());
  await expect(said).toHaveCount(0);
  // now there is room for it
  await p.getByTestId('waiting').getByRole('button', { name: 'Copy' }).click();
  await expect.poll(asked).toBe(1);
  await ctx.close();
});

test('the link opened inside a messenger, which gives no microphone: how to get out of there is said', async ({
  browser,
}) => {
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 664 },
    userAgent:
      'Mozilla/5.0 (Linux; Android 15; Pixel 8; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/143.0.0.0 Mobile Safari/537.36 [FBAN/Orca-Android]',
  });
  await ctx.addInitScript(() => {
    // (the system is asked before the address line)
    Object.defineProperty(navigator, 'userAgentData', { value: { platform: 'Android' } });
    navigator.mediaDevices.getUserMedia = async () => {
      throw new DOMException('Permission denied', 'NotAllowedError');
    };
  });
  const p = await ctx.newPage();
  await p.goto(`/${Q}#NRWPEB`);
  const said = p.locator('.join-card .hint-bad');
  await expect(said).toContainText('This page is open inside another app');
  await expect(said).toContainText('Open it in Chrome instead');
  await said.getByRole('button', { name: 'Copy link' }).click();
  await expect(p.locator('.toast', { hasText: /Link copied|Could not copy/ })).toBeVisible();
});
