// A YouTube video on the stage, beside the other tools. (No internet in tests: a stand-in for YouTube's player. How two
// of them keep together, with the times the real one takes to load: tests/unit/shared-tools.test.ts.)

import { expect, test, type Browser, type Page } from '@playwright/test';
import { closeAll, media } from './media.ts';
import { enter, Q } from './people.ts';
import { openTool } from './sim.ts';

test.afterEach(closeAll);

type W = { made: number; YT: unknown; refuse?: number };

/** Someone alone in a room, with a video shared; `refuse`: the number of the error YouTube answers with. */
async function watching(browser: Browser, refuse?: number): Promise<Page> {
  const ctx = await browser.newContext({ permissions: media() });
  await ctx.addInitScript((error) => {
    const w = window as unknown as W;
    w.made = 0;
    class Player {
      state = 5;
      constructor(el: HTMLElement, o: { events: { onReady(): void; onError(e: { data: number }): void } }) {
        w.made++;
        el.textContent = 'video';
        setTimeout(() => (error ? o.events.onError({ data: error }) : o.events.onReady()), 50);
      }
      playVideo = () => (this.state = 1);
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
  await page.goto(`/${Q}`);
  await enter(page);
  await openTool(page, 'track');
  await page.getByTestId('yt-toggle').click();
  await page.getByTestId('yt-link').fill('https://youtu.be/dQw4w9WgXcQ');
  await page.getByTestId('yt-open').click();
  await expect(page.getByTestId('youtube')).toBeVisible();
  return page;
}

test('a score opened while a video plays: the video goes on, small in its corner', async ({ browser }) => {
  const p = await watching(browser);
  const made = () => p.evaluate(() => (window as unknown as W).made);
  const width = async () => (await p.getByTestId('youtube').boundingBox())!.width;
  await expect.poll(made).toBe(1);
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
  // hidden, and shown again
  await p.getByTestId('chip-score').click();
  await expect(p.getByTestId('score')).toHaveCount(0);
  expect(await width()).toBeCloseTo(large, -1);
  await p.getByTestId('chip-score').click();
  await expect(p.getByTestId('score')).toBeVisible();
  expect(await made()).toBe(1);
});

test('a video that may not be played here says why, and the recording says that it is not in it', async ({
  browser,
}) => {
  const p = await watching(browser, 150);
  await expect(p.getByTestId('youtube')).toContainText('Its owner lets this video be played on YouTube only');
  await p.getByTestId('btn-rec').click();
  await expect(p.getByTestId('rec-no-video')).toBeVisible();
});
