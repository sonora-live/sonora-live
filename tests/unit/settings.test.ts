// What a browser remembers, with more than one tab of it open (src/app/settings.ts).

import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const KEY = 'sonora.settings.v1';
let disk: Map<string, string>;
beforeEach(() => {
  disk = new Map();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => disk.get(k) ?? null,
    setItem: (k: string, v: string) => void disk.set(k, v),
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

it('what is taken away is gone, and a storage emptied meanwhile is filled again', async () => {
  const page = await tab();
  page.update({ nudge: { clara: 12, leo: 3 } });
  page.update({ nudge: { leo: 3 } });
  expect(kept().nudge).toEqual({ leo: 3 });
  disk.clear();
  page.update({ mirror: false });
  expect(kept()).toMatchObject({ mirror: false, nudge: { leo: 3 }, midi: { sound: 'grand' } });
});
