// Devices that come and go in the middle of a lesson, where only a real browser can tell: is it heard again, and does
// the screen say what is wrong? (Every order of events: tests/unit/{voices,microphone,engine}.test.ts.)

import { expect, test, type Browser, type BrowserContextOptions, type Page } from '@playwright/test';
import { closeAll, media } from './media.ts';
import { codeOf, connected, enter, person, Q } from './people.ts';

test.afterEach(closeAll);

/** Clara, with settings of her own and a browser prepared by `init`, and Leo, whom she hears. */
async function lesson(
  browser: Browser,
  settings: object = {},
  init: () => void = () => {},
  options: BrowserContextOptions = {},
): Promise<Page> {
  const ctx = await browser.newContext({ permissions: media(), ...options });
  await ctx.addInitScript((s) => localStorage.setItem('sonora.settings.v1', JSON.stringify(s)), settings);
  await ctx.addInitScript(init);
  const a = await ctx.newPage();
  await a.goto(`/${Q}`);
  await a.getByPlaceholder('e.g. Clara').fill('Clara');
  await enter(a);
  const b = await person(browser, 'Leo', 'student', await codeOf(a));
  await enter(b);
  await connected(a, 1);
  await expect.poll(() => plays(a), { timeout: 15_000 }).toBe(true);
  return a;
}

/** Leo's sound goes on in Clara's page: his element advances, and is not muted. */
const plays = (a: Page) =>
  a.evaluate(async () => {
    const el = document.querySelector('audio');
    if (!el || el.muted) return false;
    const from = el.currentTime;
    await new Promise((r) => setTimeout(r, 500));
    return el.currentTime - from > 0.2;
  });

const sinks = (a: Page) =>
  a.evaluate(() => {
    const { ctx } = (window as unknown as { sonora: { engine: { ctx: AudioContext & { sinkId?: string } } } }).sonora
      .engine;
    const el = document.querySelector('audio') as HTMLAudioElement & { sinkId?: string };
    return { voice: el.sinkId ?? '', engine: ctx.sinkId ?? '', engineRuns: ctx.state === 'running' };
  });

test('the chosen output is unplugged: the voices and the engine go on, on the system’s own', async ({ browser }) => {
  test.skip(test.info().project.name.startsWith('firefox'), 'the output cannot be chosen in Firefox');
  const a = await lesson(browser, {}, () => {
    // the devices without the one the test unplugs
    const md = navigator.mediaDevices;
    const real = md.enumerateDevices.bind(md);
    md.enumerateDevices = async () =>
      (await real()).filter((d) => d.deviceId !== (window as unknown as { __gone?: string }).__gone);
  });
  await a.getByTestId('btn-settings').click();
  await a.getByRole('dialog').getByRole('tab', { name: 'Sound' }).click();
  const picker = a.getByRole('combobox', { name: 'Speakers', exact: true });
  const ids = await picker.locator('option').evaluateAll((o) => o.map((x) => (x as HTMLOptionElement).value));
  const other = ids.find((x) => x !== 'default' && x !== '')!;
  await picker.selectOption(other);
  await expect.poll(() => sinks(a)).toEqual({ voice: other, engine: other, engineRuns: true });
  const plug = (gone?: string) =>
    a.evaluate((id) => {
      (window as unknown as { __gone?: string }).__gone = id;
      navigator.mediaDevices.dispatchEvent(new Event('devicechange'));
    }, gone);
  await plug(other);
  await expect.poll(() => sinks(a)).toEqual({ voice: '', engine: '', engineRuns: true });
  expect(await plays(a)).toBe(true);
  await plug();
  await expect.poll(() => sinks(a)).toEqual({ voice: other, engine: other, engineRuns: true });
  expect(await plays(a)).toBe(true);
});

test('sound the system paused: a button brings it back, and so does a tap anywhere', async ({ browser }) => {
  const phone = !test.info().project.name.startsWith('firefox');
  const a = await lesson(browser, {}, () => {}, { hasTouch: phone });
  const pause = () => a.evaluate(() => document.querySelector('audio')!.pause());
  const press = (what: ReturnType<Page['locator']>) => (phone ? what.tap() : what.click());
  const button = a.getByRole('button', { name: 'Turn on sound' });
  await pause();
  await expect(button).toBeVisible();
  await press(button);
  await expect(button).toBeHidden();
  await expect.poll(() => plays(a)).toBe(true);
  await pause();
  await expect(button).toBeVisible();
  await press(a.locator('.stage'));
  await expect(button).toBeHidden();
  await expect.poll(() => plays(a)).toBe(true);
});

test('the microphone is lost to another app: the room says so, and Unmute asks for it again', async ({ browser }) => {
  const a = await lesson(browser, {}, () => {
    const md = navigator.mediaDevices;
    const real = md.getUserMedia.bind(md);
    md.getUserMedia = (c) =>
      (window as unknown as { __taken?: boolean }).__taken
        ? Promise.reject(new DOMException('Could not start audio source', 'NotReadableError'))
        : real(c);
    // Firefox tells the listeners of a track only what it says itself, unless this fourth argument asks for more: the
    // test could not say that the microphone ended
    const add = EventTarget.prototype.addEventListener as (...a: unknown[]) => void;
    MediaStreamTrack.prototype.addEventListener = function (this: MediaStreamTrack, ...a: unknown[]) {
      add.call(this, a[0], a[1], a[2] ?? false, true);
    };
  });
  type M = { sonora: { media: { audio: { value: MediaStreamTrack | null } } }; __taken?: boolean };
  await expect(a.getByTestId('btn-mic')).toHaveText('Mute');
  await a.evaluate(() => {
    const w = window as unknown as M;
    w.__taken = true;
    const track = w.sonora.media.audio.value!;
    track.stop();
    track.dispatchEvent(new Event('ended'));
  });
  const trouble = a.getByTestId('mic-trouble');
  await expect(trouble).toContainText('The others do not hear you');
  await expect(trouble).toContainText('used by another app');
  await expect(a.getByTestId('btn-mic')).toHaveText('Unmute');
  await a.evaluate(() => ((window as unknown as M).__taken = false));
  await a.getByTestId('btn-mic').click();
  await expect(trouble).toBeHidden();
  await expect(a.getByTestId('btn-mic')).toHaveText('Mute');
  await expect.poll(() => a.evaluate(() => (window as unknown as M).sonora.media.audio.value?.readyState)).toBe('live');
});

test('the noise reduction fails on the audio thread: Leo is heard from his element again', async ({ browser }) => {
  const ctx = await browser.newContext({ permissions: media() });
  await ctx.addInitScript(() => {
    localStorage.setItem('sonora.settings.v1', JSON.stringify({ cleanNoise: ['Leo'] }));
    // in place of the real one (what a worklet loads passes by Playwright's routes): runs for some seconds, then dies
    const dies = `let n = 0;
      registerProcessor('sonora-denoise', class extends AudioWorkletProcessor {
        process() {
          if (++n > 3000) throw new Error('dead');
          return true;
        }
      });`;
    const real = AudioWorklet.prototype.addModule;
    AudioWorklet.prototype.addModule = function (url, options) {
      const its = String(url).includes('denoise');
      return real.call(this, its ? URL.createObjectURL(new Blob([dies], { type: 'text/javascript' })) : url, options);
    };
  });
  const a = await ctx.newPage();
  await a.goto(`/${Q}`);
  await a.getByPlaceholder('e.g. Clara').fill('Clara');
  await enter(a);
  const b = await person(browser, 'Leo', 'student', await codeOf(a));
  await enter(b);
  await connected(a, 1);
  // through the engine first
  await expect.poll(() => a.evaluate(() => document.querySelector('audio')?.muted)).toBe(true);
  await expect.poll(() => plays(a), { timeout: 20_000 }).toBe(true);
});
