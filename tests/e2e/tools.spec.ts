// The shared tools through what happens in real lessons (src/app/shared-state.ts, src/app/shared-file.ts,
// src/app/recorder.ts): pages reloaded in the middle, a slider dragged while the track plays, a phone filming the
// hands, a microphone muted while recording, a second tab.

import { expect, test, type Page } from '@playwright/test';
import { closeAll, media } from './media.ts';
import { codeOf, connected, enter, person, urlFor } from './people.ts';
import { openTool } from './sim.ts';

test.afterEach(closeAll);

type W = {
  sonora: {
    selfId: string;
    media: { micOn: { value: boolean } };
    backing: {
      position: { value: number };
      sounding: { value: boolean };
      track: { value: unknown };
      shared: { value: { id: string | null; playing: boolean } };
    };
    score: { ink: { value: { page: number }[] }; doc: { value: unknown }; shared: { value: { page: number } } };
    metronome: { shared: { value: { running: boolean } } };
    recorder: { kept: { value: { saved: boolean }[] }; refresh(): Promise<void> };
  };
};

const tools = (p: Page) =>
  p.evaluate(() => {
    const { backing, score } = (window as unknown as W).sonora;
    return {
      track: !!backing.track.value,
      playing: backing.shared.value.playing,
      sounding: backing.sounding.value,
      position: backing.position.value,
      score: !!score.doc.value,
      page: score.shared.value.page,
      ink: score.ink.value.map((k) => k.page),
    };
  });

/** a steady tone; in so many channels, in one of them only */
function wav(seconds: number, { channels = 1, only = 0 } = {}): Buffer {
  const sr = 48000;
  const n = sr * seconds;
  const step = 2 * channels;
  const b = Buffer.alloc(44 + n * step);
  b.write('RIFF', 0);
  b.writeUInt32LE(36 + n * step, 4);
  b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(channels, 22);
  b.writeUInt32LE(sr, 24);
  b.writeUInt32LE(sr * step, 28);
  b.writeUInt16LE(step, 32);
  b.writeUInt16LE(16, 34);
  b.write('data', 36);
  b.writeUInt32LE(n * step, 40);
  for (let i = 0; i < n; i++)
    b.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 440 * i) / sr) * 8000), 44 + i * step + only * 2);
  return b;
}

async function openTrack(p: Page, seconds: number, sound = {}): Promise<void> {
  await openTool(p, 'track');
  await p
    .getByTestId('backing-track')
    .locator('input[type=file]')
    .setInputFiles({ name: 'tone.wav', mimeType: 'audio/wav', buffer: wav(seconds, sound) });
}

async function openScore(p: Page): Promise<void> {
  const { PDFDocument } = await import('pdf-lib');
  const src = await PDFDocument.create();
  for (let i = 0; i < 3; i++) src.addPage([595, 842]);
  if (!(await p.getByTestId('music').isVisible())) await p.getByTestId('btn-music').click();
  await p.getByTestId('chip-score').click();
  const chooser = p.waitForEvent('filechooser');
  await p.getByTestId('score-open').click();
  const buffer = Buffer.from(await src.save());
  await (await chooser).setFiles({ name: 'Etude.pdf', mimeType: 'application/pdf', buffer });
  await expect(p.getByTestId('score-page')).toHaveText('1 of 3', { timeout: 20_000 });
}

/** press on the page at `from`, and draw a line to the right */
async function stroke(p: Page, x: number, y: number): Promise<void> {
  const box = (await p.getByTestId('score-ink').boundingBox())!;
  await p.mouse.move(box.x + box.width * x, box.y + box.height * y);
  await p.mouse.down();
  for (let i = 1; i <= 8; i++) await p.mouse.move(box.x + box.width * (x + 0.02 * i), box.y + box.height * y);
}

test('a track in surround sound: what is only in the middle (the singer, mostly) is heard too', async ({ browser }) => {
  const a = await person(browser, 'Clara', 'teacher');
  await enter(a);
  // (5.1, and 7.1, which the browser does not mix down by itself)
  for (const channels of [6, 8]) {
    await openTrack(a, 20, { channels, only: 2 });
    await a.getByTestId('track-play').click();
    const loudest = () =>
      a.evaluate(async () => {
        const { engine } = (window as unknown as { sonora: { engine: { ctx: AudioContext; trackBus: GainNode } } })
          .sonora;
        const ear = engine.ctx.createAnalyser();
        engine.trackBus.connect(ear);
        const buf = new Float32Array(ear.fftSize);
        let peak = 0;
        for (let i = 0; i < 20; i++) {
          await new Promise((r) => setTimeout(r, 25));
          ear.getFloatTimeDomainData(buf);
          for (const v of buf) peak = Math.max(peak, Math.abs(v));
        }
        ear.disconnect();
        return peak;
      });
    await expect.poll(loudest, { timeout: 20_000 }).toBeGreaterThan(0.05);
  }
});

test('whoever reloads finds the track, the score and the ink again, also the one who had opened them', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const a = await person(browser, 'Clara', 'teacher');
  await enter(a);
  const b = await person(browser, 'Leo', 'student', await codeOf(a));
  await enter(b);
  await connected(a, 1);
  await connected(b, 1);
  await openTrack(a, 60);
  await openScore(a);
  await a.getByRole('button', { name: 'Next page' }).click();
  await a.getByTestId('ink-pen').click();
  await stroke(a, 0.2, 0.3);
  await a.mouse.up();
  await a.getByTestId('track-play').click();
  await expect
    .poll(() => tools(b), { timeout: 20_000 })
    .toMatchObject({ track: true, playing: true, score: true, page: 1, ink: [1] });

  // he reloads: everything comes back, the track where she hears it
  await b.reload();
  await expect
    .poll(() => tools(b), { timeout: 30_000 })
    .toMatchObject({ track: true, sounding: true, score: true, page: 1, ink: [1] });
  // (looked at more than once: on a busy test machine the browser's sound clock itself stands still for moments)
  const apart = async () => {
    const [pa, pb] = await Promise.all([tools(a), tools(b)]);
    return Math.abs(pa.position - pb.position);
  };
  await expect.poll(apart, { timeout: 15_000 }).toBeLessThan(0.5);

  // she reloads, who had the files: they come back from him, and nothing stopped on his side
  await a.reload();
  await expect
    .poll(() => tools(a), { timeout: 30_000 })
    .toMatchObject({ track: true, sounding: true, score: true, page: 1, ink: [1] });
  expect(await tools(b)).toMatchObject({ track: true, sounding: true, playing: true, score: true, page: 1 });
});

test('the page turned by one while the other is writing: the stroke stays on its page, and ends there', async ({
  browser,
}) => {
  const a = await person(browser, 'Clara', 'teacher');
  await enter(a);
  const b = await person(browser, 'Leo', 'student', await codeOf(a));
  await enter(b);
  await connected(a, 1);
  await connected(b, 1);
  await openScore(a);
  await expect(b.getByTestId('score-page')).toHaveText('1 of 3', { timeout: 20_000 });
  await b.getByTestId('ink-pen').click();
  await stroke(b, 0.2, 0.3);
  // (with a key: the two windows of a Firefox share one mouse, and his page holds it)
  await a.getByRole('button', { name: 'Next page' }).press('Enter');
  await expect(b.getByTestId('score-page')).toHaveText('2 of 3');
  // (his hand goes on, and is lifted)
  const box = (await b.getByTestId('score-ink').boundingBox())!;
  await b.mouse.move(box.x + box.width * 0.9, box.y + box.height * 0.9);
  await b.mouse.up();
  await expect.poll(async () => (await tools(a)).ink).toEqual([0]);
  expect((await tools(b)).ink).toEqual([0]);
});

test('the track’s position can be dragged while it plays', async ({ browser }) => {
  const a = await person(browser, 'Clara', 'teacher');
  await enter(a);
  const b = await person(browser, 'Leo', 'student', await codeOf(a));
  await enter(b);
  await connected(a, 1);
  await connected(b, 1);
  await openTrack(a, 100);
  await expect.poll(async () => (await tools(b)).track, { timeout: 20_000 }).toBe(true);
  await a.getByTestId('track-play').click();
  await expect.poll(async () => (await tools(a)).sounding).toBe(true);
  const bar = (await a.getByTestId('track-seek').boundingBox())!;
  const y = bar.y + bar.height / 2;
  await a.mouse.move(bar.x + bar.width * 0.1, y);
  await a.mouse.down();
  await a.mouse.move(bar.x + bar.width * 0.5, y, { steps: 5 });
  // held there for a second, the track playing on: it does not run back under the finger
  await a.waitForTimeout(1000);
  expect(Number(await a.getByTestId('track-seek').inputValue())).toBeGreaterThan(40);
  expect((await tools(b)).position).toBeLessThan(20);
  await a.mouse.up();
  await expect.poll(async () => (await tools(a)).position).toBeGreaterThan(40);
  await expect.poll(async () => (await tools(b)).position).toBeGreaterThan(40);
});

test('a phone filming the hands stays silent while the metronome and the track play', async ({ browser }) => {
  const a = await person(browser, 'Clara', 'teacher');
  await enter(a);
  const code = await codeOf(a);
  const id = await a.evaluate(() => (window as unknown as W).sonora.selfId);
  const ctx = await browser.newContext({
    permissions: media(),
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  const phone = await ctx.newPage();
  await phone.goto(`/?relay=local&debug&cam=${id}&of=Clara#${code}`);
  await expect(phone.getByTestId('camera-mode')).toContainText('Live: a camera of Clara', { timeout: 25_000 });
  await openTrack(a, 20);
  await a.getByTestId('track-play').click();
  await expect.poll(async () => (await tools(a)).sounding).toBe(true);
  await a.waitForTimeout(1500);
  expect(
    await phone.evaluate(() => {
      const { backing, metronome } = (window as unknown as W).sonora;
      return [backing.shared.value.id, backing.sounding.value, metronome.shared.value.running];
    }),
  ).toEqual([null, false, false]);
});

test('recording: muted for a moment, one’s own sound file goes on to the end; another tab leaves it alone', async ({
  browser,
}) => {
  const a = await person(browser, 'Clara', 'teacher');
  await enter(a);
  await a.getByTestId('btn-rec').click();
  await a.getByTestId('rec-menu').locator('.row-toggle').click();
  await a.getByTestId('rec-start').click();
  await expect(a.getByTestId('rec-chip')).toBeVisible();
  await a.waitForTimeout(2000);
  // another tab of the same browser does not offer it as interrupted
  const other = await a.context().newPage();
  await other.goto('/?relay=local&debug');
  await other.evaluate(() => (window as unknown as W).sonora.recorder.refresh());
  expect(await other.evaluate(() => (window as unknown as W).sonora.recorder.kept.value.length)).toBe(0);
  await a.bringToFront();

  await a.getByTestId('btn-mic').click();
  await a.waitForTimeout(2000);
  await a.getByTestId('btn-mic').click();
  await a.waitForTimeout(2000);
  const downloads: { name: string; path: string }[] = [];
  a.on('download', async (d) => downloads.push({ name: d.suggestedFilename(), path: (await d.path()) ?? '' }));
  await a.getByTestId('rec-chip').click();
  await expect.poll(() => downloads.filter((d) => d.path).length, { timeout: 20_000 }).toBe(2);
  const voice = downloads.find((d) => d.name.includes(' - Clara.'))!;
  const data = (await import('node:fs')).readFileSync(voice.path).toString('base64');
  const seconds = await a.evaluate(async (data) => {
    const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
    return (await new AudioContext().decodeAudioData(bytes.buffer)).duration;
  }, data);
  expect(seconds).toBeGreaterThan(5);
  // saved: the other tab has it too, to save again
  await expect
    .poll(() => other.evaluate(() => (window as unknown as W).sonora.recorder.kept.value.map((k) => k.saved)))
    .toEqual([true]);
});

test('a track the student’s browser cannot play: both are told, for as long as it is there', async ({ browser }) => {
  const ana = await person(browser, 'Ana', 'teacher');
  await enter(ana);
  const ben = await person(browser, 'Ben', 'student', await codeOf(ana));
  // (as with Apple's formats in Chrome)
  await ben.addInitScript(() => {
    BaseAudioContext.prototype.decodeAudioData = () => Promise.reject(new DOMException('no', 'EncodingError'));
  });
  await ben.reload();
  await enter(ben);
  await connected(ana, 1);
  await openTrack(ana, 5);
  await expect(ana.getByTestId('track-cannot')).toContainText('Not heard by Ben', { timeout: 15_000 });
  await ana.getByTestId('track-play').click();
  await expect(ben.locator('.toast', { hasText: 'cannot play tone.wav' })).toHaveCount(0, { timeout: 15_000 });
  await openTool(ben, 'track');
  await expect(ben.getByTestId('track-failed')).toContainText('This browser cannot play tone.wav');
  await ana.getByRole('button', { name: 'Remove the track for everyone' }).click();
  await expect(ana.getByTestId('track-cannot')).toHaveCount(0);
  await expect(ben.getByTestId('track-failed')).toHaveCount(0);
});

test('the student’s network is away as the first track comes: nobody calls the file broken, and it opens by itself', async ({
  browser,
}) => {
  const ana = await person(browser, 'Ana', 'teacher');
  await enter(ana);
  const ctx = await browser.newContext({ permissions: media(), serviceWorkers: 'block' });
  const ben = await ctx.newPage();
  let away = true;
  await ctx.route(/signalsmith-?stretch[^/]*\.js/i, (route) => (away ? route.abort() : route.continue()));
  await ben.goto(urlFor('student', await codeOf(ana)));
  await ben.getByPlaceholder('e.g. Clara').fill('Ben');
  await enter(ben);
  await connected(ana, 1);
  await openTrack(ana, 5);
  await expect(ana.getByTestId('track-cannot')).toContainText('Not heard by Ben yet', { timeout: 15_000 });
  await openTool(ben, 'track');
  await expect(ben.getByTestId('track-failed')).toContainText('could not be downloaded');
  away = false;
  await ben.getByTestId('track-retry').click();
  await expect(ben.getByTestId('track-failed')).toHaveCount(0);
  await expect(ana.getByTestId('track-cannot')).toHaveCount(0);
  await ctx.close();
});

test('a link that is no YouTube video: that is said, with Enter and with the button', async ({ browser }) => {
  const ana = await person(browser, 'Ana', 'teacher');
  await enter(ana);
  await openTool(ana, 'track');
  await ana.getByTestId('yt-toggle').click();
  const link = ana.getByTestId('yt-link');
  await link.fill('https://www.youtube.com/playlist?list=PL12345678');
  await expect(ana.getByTestId('yt-bad')).toHaveCount(0);
  await link.press('Enter');
  await expect(ana.getByTestId('yt-bad')).toBeVisible();
  await link.fill('https://vimeo.com/12345');
  await expect(ana.getByTestId('yt-bad')).toHaveCount(0);
  await ana.getByTestId('yt-open').click();
  await expect(ana.getByTestId('yt-bad')).toBeVisible();
});
