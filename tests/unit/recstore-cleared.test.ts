// Recordings where the browser keeps them in a database (Safari), and clears them in the middle of one.

import { expect, it } from 'vitest';
import { fakeIndexedDb } from './fake-idb.ts';

const db = fakeIndexedDb();

it('the site’s data is cleared in the middle of a recording: it is said to be gone, not saved without its beginning', async () => {
  const { RecWriter, isStored } = await import('../../src/media/recstore.ts');
  const w = new RecWriter({ id: 'rec-1', started: 1, mime: 'video/mp4', kind: 'lesson', done: false });
  await w.open();
  const write = async (from: number, to: number) => {
    for (let i = from; i <= to; i++) {
      w.write(new Blob([`${i}`]));
      w.note(i * 1000);
      await new Promise((r) => setTimeout(r, 5));
    }
  };
  await write(1, 5);
  expect(await isStored('rec-1')).toBe(true);
  for (const store of db.stores.values()) store.clear();
  await write(6, 9);
  await w.close(9000);
  expect(await isStored('rec-1')).toBe(false);
  await expect(w.file()).rejects.toThrow('cleared');
});

it('in a private window of an older Safari, which keeps no files: a recording goes on, and is whole', async () => {
  db.noFiles = true;
  const { RecWriter } = await import('../../src/media/recstore.ts');
  const w = new RecWriter({ id: 'rec-2', started: 1, mime: 'video/mp4', kind: 'lesson', done: false });
  await w.open();
  for (const piece of ['one ', 'two ', 'three']) w.write(new Blob([piece]));
  await w.close(3000);
  expect(w.failed).toBe(false);
  expect(await (await w.file()).blob.text()).toBe('one two three');
  db.noFiles = false;
});
