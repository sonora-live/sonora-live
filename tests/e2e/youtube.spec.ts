// A YouTube video on the stage, beside the other tools. (No internet in tests: a stand-in for YouTube's player. How two
// of them keep together, with the times the real one takes to load: tests/unit/shared-tools.test.ts.)

import { expect, test, type Browser, type Page } from '@playwright/test';
import { closeAll, media } from './media.ts';
import { codeOf, connected, enter, Q } from './people.ts';
import { openTool } from './sim.ts';

test.afterEach(closeAll);

type W = { made: number; YT?: unknown };

/** what the stand-in answers: the number of an error, or that the browser starts it only from a tap on it */
type Refuses = number | 'tap';

/** Someone with a stand-in for YouTube, in a room (`hash`: that one). */
async function inRoom(browser: Browser, refuse?: Refuses, hash = ''): Promise<Page> {
  const ctx = await browser.newContext({ permissions: media() });
  await ctx.addInitScript((error) => {
    const w = window as unknown as W;
    w.made = 0;
    class Player {
      state = 5;
      constructor(
        el: HTMLElement,
        private o: { events: { onReady(): void; onError(e: { data: number }): void; onAutoplayBlocked(): void } },
      ) {
        w.made++;
        el.textContent = 'video';
        el.style.height = '100%';
        el.onclick = () => (this.state = 1);
        // (the real one says that it is ready before it says what is wrong)
        setTimeout(() => {
          o.events.onReady();
          if (typeof error === 'number') o.events.onError({ data: error });
        }, 50);
      }
      playVideo() {
        if (error === 'tap' && this.state === 5) this.o.events.onAutoplayBlocked();
        else this.state = 1;
      }
      pauseVideo = () => (this.state = 2);
      getPlayerState = () => this.state;
      getCurrentTime = () => 0;
      getDuration = () => 300;
      seekTo() {}
      setPlaybackRate() {}
      destroy() {}
    }
    w.YT = { Player };
  }, refuse);
  const page = await ctx.newPage();
  await page.goto(`/${Q}${hash}`);
  await enter(page);
  return page;
}

/** Someone alone in a room, with a video shared. */
async function watching(browser: Browser, refuse?: Refuses): Promise<Page> {
  const page = await inRoom(browser, refuse);
  await openTool(page, 'track');
  await page.getByTestId('yt-toggle').click();
  await page.getByTestId('yt-link').fill('https://youtu.be/dQw4w9WgXcQ');
  await page.getByTestId('yt-open').click();
  await expect(page.getByTestId('youtube')).toBeVisible();
  return page;
}

test('in Safari a video starts only from a tap on it: it says so, and the tap reaches it through the words too', async ({
  browser,
}) => {
  const p = await watching(browser, 'tap');
  await expect(p.getByTestId('yt-seek')).toBeEnabled();
  await expect(p.getByTestId('yt-tap')).toHaveCount(0);
  await p.getByTestId('yt-play').click();
  const says = p.getByTestId('yt-tap');
  await expect(says).toHaveText('Tap the video to start it here.');
  const { x, y, width, height } = (await says.boundingBox())!;
  await p.mouse.click(x + width / 2, y + height / 2);
  await expect(says).toHaveCount(0);
});

test('a score opened while a video plays: the video goes on, small in its corner', async ({ browser }) => {
  const p = await watching(browser);
  const made = () => p.evaluate(() => (window as unknown as W).made);
  const width = async () => (await p.getByTestId('youtube').boundingBox())!.width;
  await expect.poll(made).toBe(1);
  await p.setViewportSize({ width: 1280, height: 800 });
  // (on a phone the chat would lie over the stage)
  if (await p.locator('.room[data-chat="true"]').count()) await p.getByTestId('btn-chat').click();
  const large = await width();
  const { PDFDocument } = await import('pdf-lib');
  const src = await PDFDocument.create();
  src.addPage([595, 842]);
  await p.getByTestId('chip-score').click();
  const chooser = p.waitForEvent('filechooser');
  await p.getByTestId('score-open').click();
  const buffer = Buffer.from(await src.save());
  await (await chooser).setFiles({ name: 'Etude.pdf', mimeType: 'application/pdf', buffer });
  await expect(p.getByTestId('score-page')).toHaveText('1 of 1', { timeout: 20_000 });
  expect(await width()).toBeLessThan(large * 0.6);
  // whole, also on a phone: not under one's own picture, not cut off where there is hardly any stage (on its side)
  for (const [w, h] of [
    [390, 844],
    [844, 390],
  ]) {
    await p.setViewportSize({ width: w, height: h });
    const seen = () =>
      p.getByTestId('youtube').evaluate((yt) => {
        const { left, right, top, bottom } = yt.getBoundingClientRect();
        const at = (x: number, y: number) => yt.contains(document.elementFromPoint(x, y));
        return [at((left + right) / 2, top + 4), at((left + right) / 2, bottom - 4), at(right - 4, (top + bottom) / 2)];
      });
    await expect.poll(seen).toEqual([true, true, true]);
  }
  await p.setViewportSize({ width: 1280, height: 800 });
  // hidden, and shown again
  await p.getByTestId('chip-score').click();
  await expect(p.getByTestId('score')).toHaveCount(0);
  expect(await width()).toBeCloseTo(large, -1);
  await p.getByTestId('chip-score').click();
  await expect(p.getByTestId('score')).toBeVisible();
  expect(await made()).toBe(1);
});

test('the teacher held the controls and gives them back: the student can play the video, and show again what they had hidden', async ({
  browser,
}) => {
  const teacher = await watching(browser);
  const student = await inRoom(browser, undefined, `#${await codeOf(teacher)}`);
  await connected(teacher, 1);
  await connected(student, 1);
  const hold = async (on: boolean) => {
    await teacher.getByTestId('lock-chip').click();
    await teacher.getByTestId('host-section').getByRole('switch').click();
    await expect(teacher.getByTestId('host-section').getByRole('switch')).toBeChecked({ checked: on });
    await teacher.keyboard.press('Escape');
    await expect(teacher.locator('.scrim')).toHaveCount(0);
  };
  await openTool(student, 'track');
  await hold(true);
  const controls = student.getByTestId('yt-controls');
  await expect(student.getByTestId('yt-play')).toBeDisabled();
  await controls.getByRole('button', { name: 'Hide the video' }).click();
  await expect(student.getByTestId('youtube')).toHaveCount(0);
  // (the video stands still: nothing else on the student's screen changes)
  await hold(false);
  await expect(student.getByTestId('yt-play')).toBeEnabled();
  await controls.getByRole('button', { name: 'Show the video' }).click();
  await expect(student.getByTestId('youtube')).toBeVisible();
  await expect(controls.getByRole('button', { name: 'Close the video for everyone' })).toBeVisible();
});

test('a link typed as one reads it, without https://, is taken', async ({ browser }) => {
  const p = await inRoom(browser);
  await openTool(p, 'track');
  await p.getByTestId('yt-toggle').click();
  await p.getByTestId('yt-link').fill('youtu.be/dQw4w9WgXcQ');
  await p.getByTestId('yt-open').click();
  await expect(p.getByTestId('youtube')).toBeVisible();
});

test('a video that may not be played here says why, and the recording says that it is not in it', async ({
  browser,
}) => {
  const p = await watching(browser, 150);
  await expect(p.getByTestId('youtube')).toContainText('Its owner lets this video be played on YouTube only');
  await p.getByTestId('btn-rec').click();
  await expect(p.getByTestId('rec-no-video')).toBeVisible();
});

test('a video opened during a recording: whoever records is told that it is not in it, once', async ({ browser }) => {
  const teacher = await inRoom(browser);
  const student = await inRoom(browser, undefined, `#${await codeOf(teacher)}`);
  await connected(teacher, 1);
  await teacher.getByTestId('btn-rec').click();
  await teacher.getByTestId('rec-start').click();
  await expect(teacher.getByTestId('rec-chip')).toBeVisible();
  const told = (p: Page) => p.locator('.toast', { hasText: 'The YouTube video is not in the recording' });
  await expect(told(teacher)).toHaveCount(0);
  await openTool(student, 'track');
  await student.getByTestId('yt-toggle').click();
  await student.getByTestId('yt-link').fill('https://youtu.be/dQw4w9WgXcQ');
  await student.getByTestId('yt-open').click();
  await expect(told(teacher)).toHaveCount(1);
  await expect(student.getByTestId('youtube')).toBeVisible();
  await expect(told(student)).toHaveCount(0);
});

test('the video plays for the teacher and not at the student’s: the teacher is told, under it', async ({ browser }) => {
  const teacher = await watching(browser);
  const student = await inRoom(browser, 150, `#${await codeOf(teacher)}`);
  await connected(teacher, 1);
  await expect(student.getByTestId('youtube')).toContainText('Its owner lets this video be played on YouTube only');
  await openTool(teacher, 'track');
  await expect(teacher.getByTestId('video-cannot')).toContainText('YouTube does not play the video there');
  await student.getByTestId('btn-leave').click();
  await student.getByTestId('confirm-leave').click();
  await expect(teacher.getByTestId('video-cannot')).toHaveCount(0);
});

test('YouTube out of reach for a moment: it says so, and Try again plays the video', async ({ browser }) => {
  const p = await watching(browser);
  const made = () => p.evaluate(() => (window as unknown as W).made);
  await expect.poll(made).toBe(1);
  // the internet is away as the next one is shared
  await p.evaluate(() => {
    const w = window as unknown as W & { was: unknown };
    w.was = w.YT;
    delete w.YT;
  });
  await p.route('https://www.youtube.com/**', (r) => r.abort());
  await p.getByRole('button', { name: 'Close the video for everyone' }).click();
  await p.getByTestId('yt-toggle').click();
  await p.getByTestId('yt-link').fill('https://youtu.be/9bZkp7q19f0');
  await p.getByTestId('yt-open').click();
  await expect(p.getByTestId('youtube')).toContainText('YouTube could not be reached from here');
  await p.evaluate(() => {
    const w = window as unknown as W & { was: unknown };
    w.YT = w.was;
  });
  await p.getByTestId('yt-again').click();
  await expect.poll(made).toBe(2);
  await expect(p.getByTestId('youtube')).not.toContainText('YouTube could not be reached');
});

test('a video is shared with someone whose phone lies sideways: it is no strip under its buttons, and files dropped on it are shared', async ({
  browser,
}) => {
  const p = await inRoom(browser);
  await p.setViewportSize({ width: 844, height: 390 });
  await p.evaluate(() => {
    const w = window as unknown as { sonora: { video: { open(link: string): void } } };
    w.sonora.video.open('https://youtu.be/dQw4w9WgXcQ');
  });
  await expect(p.getByTestId('youtube')).toBeVisible();
  await p.waitForTimeout(500);
  expect((await p.getByTestId('youtube').boundingBox())!.height).toBeGreaterThan(200);
  // (its frame is another page: it lets go of the mouse while a file is over the window)
  const takes = await p.evaluate(async () => {
    const frame = document.querySelector('[data-testid=youtube]')!.appendChild(document.createElement('iframe'));
    const takes = () => getComputedStyle(frame).pointerEvents !== 'none';
    const before = takes();
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File(['x'], 'Etude.txt'));
    window.dispatchEvent(new DragEvent('dragover', { dataTransfer, bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 100));
    return [before, takes()];
  });
  expect(takes).toEqual([true, false]);
});
