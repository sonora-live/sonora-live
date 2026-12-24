// The tracks and scores kept on this device for next week.

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeIndexedDb } from './fake-idb.ts';

const db = fakeIndexedDb();
let lib: typeof import('../../src/media/library.ts');

const pdf = (text: string) => new File([text], 'Etude.pdf', { type: 'application/pdf' });
const kept = async () => (await lib.fetchItem(lib.libraryItems.value[0]))!.text();

beforeEach(async () => {
  db.refused = false;
  db.full = false;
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

  it('works again after the browser refused its storage once', async () => {
    db.refused = true;
    await lib.keep('score', 'Etude.pdf', pdf('bars 1-8'));
    expect(lib.libraryItems.value).toEqual([]);
    db.refused = false;
    await lib.keep('score', 'Etude.pdf', pdf('bars 1-8'));
    expect(await kept()).toBe('bars 1-8');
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
