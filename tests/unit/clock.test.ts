// When a sound given to the audio context is heard, as each browser tells it.

import { beforeEach, describe, expect, it, vi } from 'vitest';

/** how long the sound output takes (s) */
const OUTPUT = 0.04;
/** Firefox moves the context's time on so much at once (s) */
const BLOCK = 0.02;

let now = 0;
/** the context stood still for so long meanwhile (s) */
let stood = 0;
/** and stands still now, since then (null: it goes on), or this page has not heard of a new time since then */
let still: number | null = null;
const page = () => now * 1000;

/** The context as each browser shows it: its time is the page's, and what it is given is heard `OUTPUT` later. */
function contextOf(browser: 'chrome' | 'firefox' | 'safari'): AudioContext {
  const time = () => {
    const t = still ?? now;
    return (browser === 'firefox' ? Math.floor(t / BLOCK) * BLOCK + BLOCK / 2 : t) - stood;
  };
  return {
    get currentTime() {
      return time();
    },
    baseLatency: 0,
    outputLatency: OUTPUT,
    getOutputTimestamp: () => {
      if (browser === 'chrome') return { contextTime: time() - OUTPUT, performanceTime: page() };
      // (its delay is taken off both)
      if (browser === 'firefox') return { contextTime: time() - OUTPUT, performanceTime: page() - OUTPUT * 1000 };
      // (what it hands on now, and now)
      return { contextTime: time(), performanceTime: page() };
    },
  } as unknown as AudioContext;
}

async function clockOf(browser: 'chrome' | 'firefox' | 'safari') {
  vi.resetModules();
  vi.doMock('../../src/app/platform.ts', () => ({ browser, isAppleWebKit: () => browser === 'safari' }));
  return { ctx: contextOf(browser), ...(await import('../../src/media/clock.ts')) };
}

beforeEach(() => {
  now = 5;
  stood = 0;
  still = null;
  vi.spyOn(performance, 'now').mockImplementation(page);
});

describe.each(['chrome', 'firefox', 'safari'] as const)('in %s', (browser) => {
  it('a click is heard after the delay of the headphones, and it is known when', async () => {
    const { ctx, perfTimeOf, ctxTimeAt } = await clockOf(browser);
    // (looked at as the metronome does, a few times a second)
    for (let i = 0; i < 12; i++, now += 0.0923) perfTimeOf(ctx, 7);
    expect(Math.abs(perfTimeOf(ctx, 7) - (7 + OUTPUT) * 1000)).toBeLessThan(4);
    expect(Math.abs(ctxTimeAt(ctx, 7000) - (7 - OUTPUT))).toBeLessThan(0.004);
  });

  it('the clicks are even', async () => {
    const { ctx, perfTimeOf } = await clockOf(browser);
    for (let i = 0; i < 12; i++, now += 0.0923) perfTimeOf(ctx, 7);
    const off: number[] = [];
    for (let i = 0; i < 40; i++, now += 0.0923) off.push(perfTimeOf(ctx, 7));
    expect(Math.max(...off) - Math.min(...off)).toBeLessThan(6);
  });

  it('the sound stood still for a while (another app): the time is right again with the second look', async () => {
    const { ctx, perfTimeOf } = await clockOf(browser);
    for (let i = 0; i < 12; i++, now += 0.0923) perfTimeOf(ctx, 7);
    now += stood = 0.8;
    perfTimeOf(ctx, 7);
    now += 0.025;
    expect(Math.abs(perfTimeOf(ctx, 7) - (7 + stood + OUTPUT) * 1000)).toBeLessThan(BLOCK * 1000);
  });
});

describe('in Firefox, while the metronome looks at the clock forty times a second', () => {
  const looking = async () => {
    const { ctx, perfTimeOf } = await clockOf('firefox');
    const look = (s: number) => {
      const off: number[] = [];
      for (const end = now + s; now < end; now += 0.0251)
        off.push(Math.abs(perfTimeOf(ctx, 7) - (7 + stood + OUTPUT) * 1000));
      return Math.max(...off);
    };
    look(3);
    return look;
  };

  it('the sound stands still, and goes on: the next beat is right, not only the ones a second later', async () => {
    const look = await looking();
    still = now;
    look(1.5);
    stood = now - still;
    still = null;
    // (its time moves on with the next block; the first look is as uneven as Firefox's time, no beat is far off)
    now += BLOCK;
    expect(look(2)).toBeLessThan(30);
  });

  // (measured in Firefox 157: after 50 to 600 ms of work, the first look gave the time from before in 28 of 30 cases)
  it.each([0.07, 0.3, 1])(
    'the page is busy for %f s, and is given the time from before once: no beat moves',
    async (s) => {
      const look = await looking();
      still = now;
      now += s;
      expect(look(0.02)).toBeLessThan(20);
      still = null;
      now += BLOCK;
      expect(look(2)).toBeLessThan(20);
    },
  );
});
