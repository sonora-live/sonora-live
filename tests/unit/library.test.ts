// The tracks and scores kept on this device for next week.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeIndexedDb } from './fake-idb.ts';

const db = fakeIndexedDb();
Object.assign(globalThis, { window: new EventTarget() });
let lib: typeof import('../../src/media/library.ts');

const pdf = (text: string) => new File([text], 'Etude.pdf', { type: 'application/pdf' });
const kept = async () => (await lib.fetchItem(lib.libraryItems.value[0]))!.text();

beforeEach(async () => {
  db.refused = false;
  db.full = false;
  db.noFiles = false;
  for (const m of db.stores.values()) m.clear();
  vi.resetModules();
  lib = await import('../../src/media/library.ts');
});

describe('the library', () => {
  it('gives back the newest version of a score, though it has the name and the size of the one before', async () => {
    await lib.keep('score', 'Etude.pdf', pdf('bars 1-8'));
    await lib.keep('score', 'Etude.pdf', pdf('bars 9-9'));
    expect(lib.libraryItems.value).toHaveLength(1);
    expect(await kept()).toBe('bars 9-9');
  });

  it('does not write a file again that was opened from it', async () => {
    await lib.keep('score', 'Etude.pdf', pdf('bars 1-8'));
    const [blobs] = [...db.stores].filter(([k]) => k.endsWith('/blobs')).map(([, m]) => m);
    const [was] = blobs.values();
    const f = (await lib.fetchItem(lib.libraryItems.value[0]))!;
    await lib.keep('score', f.name, f);
    expect([...blobs.values()]).toEqual([was]);
    expect([...blobs.values()][0]).toBe(was);
  });

  it('nor when it is opened in a lesson, which keeps the bytes itself', async () => {
    await lib.keep('score', 'Etude.pdf', pdf('bars 1-8'));
    const [blobs] = [...db.stores].filter(([k]) => k.endsWith('/blobs')).map(([, m]) => m);
    const [was] = blobs.values();
    const f = await lib.inPage((await lib.fetchItem(lib.libraryItems.value[0]))!);
    expect([await f.text(), f.type]).toEqual(['bars 1-8', 'application/pdf']);
    await lib.keep('score', 'Etude.pdf', f);
    expect([...blobs.values()][0]).toBe(was);
  });

  it('opens a score though the disk is full, and nothing can be written', async () => {
    await lib.keep('score', 'Etude.pdf', pdf('bars 1-8'));
    db.full = true;
    expect(await kept()).toBe('bars 1-8');
  });

  it('no longer lists what was deleted in another tab, once it is asked for', async () => {
    await lib.keep('score', 'Etude.pdf', pdf('bars 1-8'));
    for (const m of db.stores.values()) m.clear();
    expect(await lib.fetchItem(lib.libraryItems.value[0])).toBe(null);
    await vi.waitFor(() => expect(lib.libraryItems.value).toEqual([]));
  });

  it('in a private window of an older Safari, which keeps no files: it lists none that is not there', async () => {
    db.noFiles = true;
    await lib.keep('score', 'Etude.pdf', pdf('bars 1-8'));
    await lib.refreshLibrary();
    expect(lib.libraryItems.value).toEqual([]);
  });

  it('works again after the browser refused its storage once', async () => {
    db.refused = true;
    await lib.keep('score', 'Etude.pdf', pdf('bars 1-8'));
    expect(lib.libraryItems.value).toEqual([]);
    db.refused = false;
    await lib.keep('score', 'Etude.pdf', pdf('bars 1-8'));
    expect(await kept()).toBe('bars 1-8');
  });
});

describe('taken out of the library by mistake', () => {
  const names = () => lib.libraryItems.value.map((x) => x.name).sort();
  const blobs = () => [...db.stores].filter(([k]) => k.endsWith('/blobs')).flatMap(([, m]) => [...m.values()]).length;
  const three = async () => {
    for (const n of ['Etude', 'Sonata', 'Waltz']) await lib.keep('score', `${n}.pdf`, pdf(n));
  };
  afterEach(() => vi.useRealTimers());

  it('one file, or all of them: Undo puts back what was there, and opens as before', async () => {
    await three();
    const back = await lib.forget([lib.libraryItems.value.find((x) => x.name === 'Etude.pdf')!.id]);
    expect(names()).toEqual(['Sonata.pdf', 'Waltz.pdf']);
    const all = await lib.forget();
    expect(names()).toEqual([]);
    await all!();
    expect(names()).toEqual(['Sonata.pdf', 'Waltz.pdf']);
    await back!();
    expect(names()).toEqual(['Etude.pdf', 'Sonata.pdf', 'Waltz.pdf']);
    const etude = lib.libraryItems.value.find((x) => x.name === 'Etude.pdf')!;
    expect(await (await lib.fetchItem(etude))!.text()).toBe('Etude');
  });

  it('and meant: the files are gone from the device a little later, or when the page is closed', async () => {
    await three();
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    await lib.forget([lib.libraryItems.value[0].id]);
    expect(blobs()).toBe(3);
    await vi.advanceTimersByTimeAsync(3 * 60_000);
    expect(blobs()).toBe(2);
    const back = await lib.forget();
    window.dispatchEvent(new Event('pagehide'));
    await vi.advanceTimersByTimeAsync(10);
    expect(blobs()).toBe(0);
    await back!();
    expect(names()).toEqual([]);
  });

  it('and opened again from the disk: it is there once, whether one presses Undo or not', async () => {
    await three();
    const back = await lib.forget([lib.libraryItems.value.find((x) => x.name === 'Etude.pdf')!.id]);
    await lib.keep('score', 'Etude.pdf', pdf('Etude'));
    expect(names()).toEqual(['Etude.pdf', 'Sonata.pdf', 'Waltz.pdf']);
    await back!();
    expect(names()).toEqual(['Etude.pdf', 'Sonata.pdf', 'Waltz.pdf']);
  });

  it('gives its room to the next file: none that nobody touched goes for it', async () => {
    const big = (name: string) => {
      const f = new File(['x'], name, { type: 'application/pdf' });
      Object.defineProperty(f, 'size', { value: 110 * 1024 * 1024 });
      return f;
    };
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    for (const n of ['1', '2', '3', '4', '5']) {
      await lib.keep('score', n, big(n));
      vi.setSystemTime(Date.now() + 1000);
    }
    await lib.forget(lib.libraryItems.value.filter((x) => x.name > '3').map((x) => x.id));
    await lib.keep('score', '6', big('6'));
    expect(names()).toEqual(['1', '2', '3', '6']);
  });

  it('another tab that is closed takes away only what it took out itself', async () => {
    await three();
    const [here] = [lib];
    vi.resetModules();
    const there = await import('../../src/media/library.ts');
    // (each tab is a window of its own)
    const win = globalThis.window;
    Object.assign(globalThis, { window: new EventTarget() });
    await there.refreshLibrary();
    await there.forget([there.libraryItems.value.find((x) => x.name === 'Waltz.pdf')!.id]);
    const closed = globalThis.window;
    Object.assign(globalThis, { window: win });
    const back = await here.forget([here.libraryItems.value.find((x) => x.name === 'Etude.pdf')!.id]);
    closed.dispatchEvent(new Event('pagehide'));
    await new Promise((r) => setTimeout(r, 20));
    await back!();
    expect(names()).toEqual(['Etude.pdf', 'Sonata.pdf']);
  });

  it('the next visit deletes what a page that crashed had taken out', async () => {
    await three();
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    await lib.forget();
    vi.resetModules();
    vi.setSystemTime(Date.now() + 3_600_000);
    lib = await import('../../src/media/library.ts');
    await lib.refreshLibrary();
    expect([names(), blobs()]).toEqual([[], 0]);
  });

  it('on a full disk, where nothing can be noted, they go at once, and nothing is promised', async () => {
    await three();
    let asked = 0;
    // (read; written: refused; deleted, which leaves room)
    db.full = () => ++asked === 2;
    expect(await lib.forget()).toBeNull();
    expect([names(), blobs()]).toEqual([[], 0]);
  });
});

describe('the library, after the browser closed it (Safari, a page long in the background)', () => {
  for (const told of [true, false])
    it(`still has the scores, and keeps new ones${told ? '' : ' (the page was not told)'}`, async () => {
      await lib.keep('score', 'Etude.pdf', pdf('bars 1-8'));
      const [item] = lib.libraryItems.value;
      db.close(told);
      expect(await (await lib.fetchItem(item))?.text()).toBe('bars 1-8');
      db.close(told);
      await lib.keep('score', 'Sonata.pdf', pdf('another one'));
      expect(lib.libraryItems.value.map((x) => x.name).sort()).toEqual(['Etude.pdf', 'Sonata.pdf']);
    });
});

describe('how long a backing track may be', () => {
  it('follows the memory it takes once it is decoded: less on a phone', async () => {
    const { maxTrackMinutes } = await import('../../src/media/track-length.ts');
    expect(maxTrackMinutes(true, undefined)).toBe(15);
    expect(maxTrackMinutes(false, 8)).toBe(40);
    expect(maxTrackMinutes(false, 2)).toBeLessThan(40);
  });
});
