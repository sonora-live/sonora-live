// What a browser remembers, with more than one tab of it open (src/app/settings.ts).

import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const KEY = 'sonora.settings.v1';
let disk: Map<string, string>;
let full = false;
beforeEach(() => {
  disk = new Map();
  full = false;
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => disk.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if (full) throw new DOMException('full', 'QuotaExceededError');
      disk.set(k, v);
    },
  });
});
afterEach(() => vi.unstubAllGlobals());
const tab = async () => {
  vi.resetModules();
  return import('../../src/app/settings.ts');
};
const kept = () => JSON.parse(disk.get(KEY)!);

it('what was chosen in today’s tab is not undone by yesterday’s, which is still open', async () => {
  const old = await tab();
  const today = await tab();
  today.update({ micId: 'the good one', nudge: { clara: 12 } });
  today.updateMidi({ reverb: false });
  old.update({ mirror: false });
  old.updateMidi({ pianoVolume: 0.5 });
  expect(kept()).toMatchObject({ micId: 'the good one', nudge: { clara: 12 }, mirror: false });
  expect(kept().midi).toMatchObject({ reverb: false, pianoVolume: 0.5 });
  // and the next page finds all of it
  const next = await tab();
  expect(next.settings.value).toMatchObject({ micId: 'the good one', mirror: false });
});

it('Firefox on Linux measured with a microphone that was late half of the time: the speakers are measured again, headphones kept', async () => {
  const before = { 'Speakers|Mic': 151, '|Mic': 140, 'WH-1000|Mic': 212, 'headphones|Mic': 180 };
  const old = JSON.stringify({ format: 2, name: 'Clara', calibration: before, outputs: { 'WH-1000': 'headphones' } });
  for (const [userAgent, after] of [
    [
      'Mozilla/5.0 (X11; Linux x86_64; rv:157.0) Gecko/20100101 Firefox/157.0',
      { 'WH-1000|Mic': 212, 'headphones|Mic': 180 },
    ],
    ['Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:157.0) Gecko/20100101 Firefox/157.0', before],
  ] as const) {
    vi.stubGlobal('navigator', { userAgent, platform: '', maxTouchPoints: 0 });
    disk.set(KEY, old);
    const page = await tab();
    expect(page.settings.value.calibration).toEqual(after);
    // once: what is measured from now on is kept
    page.update({ calibration: { ...after, 'Speakers|Mic': 12 } });
    expect((await tab()).settings.value.calibration).toEqual({ ...after, 'Speakers|Mic': 12 });
  }
});

it('what is taken away is gone, and a storage emptied meanwhile is filled again', async () => {
  const page = await tab();
  page.update({ nudge: { clara: 12, leo: 3 } });
  page.update({ nudge: { leo: 3 } });
  expect(kept().nudge).toEqual({ leo: 3 });
  disk.clear();
  page.update({ mirror: false });
  expect(kept()).toMatchObject({ mirror: false, nudge: { leo: 3 }, midi: { sound: 'grand' } });
});

it('what was chosen while the storage was full is kept once there is room again', async () => {
  const page = await tab();
  full = true;
  page.update({ micId: 'the good one' });
  full = false;
  page.update({ mirror: false });
  expect(kept()).toMatchObject({ micId: 'the good one', mirror: false });
});
