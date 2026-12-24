// The library on this device: every backing track and score used in a lesson (opened here or received), kept so
// that next week's lesson reopens it with one tap. In the browser's own storage (IndexedDB), never uploaded; the
// least recently used go first past a size budget.

import { signal } from '@preact/signals';
import { database } from './idb.ts';

export type LibKind = 'track' | 'score';

export interface LibItem {
  id: string;
  kind: LibKind;
  name: string;
  size: number;
  mime: string;
  added: number;
  used: number;
  /** when it was taken out: it is not listed any more, and can be had back for a while */
  away?: number;
}

/** what was taken out of the library is really deleted after this */
const AWAY_KEPT_MS = 2 * 60_000;

/** what the library may take of this device (the oldest go beyond it) */
export const LIBRARY_BUDGET = 600 * 1024 * 1024;

const tx = database('sonora-library', (db) => {
  db.createObjectStore('items', { keyPath: 'id' });
  db.createObjectStore('blobs');
});

/** The items, most recently used first (shown in the panels). */
export const libraryItems = signal<LibItem[]>([]);

export async function refreshLibrary(): Promise<void> {
  try {
    await eraseDue(AWAY_KEPT_MS);
    libraryItems.value = (await recordsOf()).filter((x) => !x.away).sort((a, b) => b.used - a.used);
  } catch {
    libraryItems.value = [];
  }
}

const sameFile = (a: { name: string; size: number; kind: LibKind }, b: typeof a) =>
  a.kind === b.kind && a.name === b.name && a.size === b.size;

/** the files opened from here: what is in them is what is kept */
const own = new WeakSet<Blob>();

/** A file as the page has it itself, whatever happens on the disk. What a browser gives when one is picked is only a
 * reference to it: once it is exported again by a notation program, moved, or on a stick that was pulled out, it cannot
 * be read any more (Firefox reads the new one, cut to the old size). */
export async function inPage(blob: Blob): Promise<Blob> {
  if (!(blob instanceof File)) return blob;
  const copy = new Blob([await blob.arrayBuffer()], { type: blob.type });
  if (own.has(blob)) own.add(copy);
  return copy;
}

/** Keep a file. One with the name and size of one kept is its new version (an exported score often has both): it takes
 * its place. */
export async function keep(kind: LibKind, name: string, blob: Blob): Promise<void> {
  if (!blob.size || blob.size > LIBRARY_BUDGET / 4) return;
  try {
    await refreshLibrary();
    const now = Date.now();
    const found = (await recordsOf()).filter((x) => sameFile(x, { kind, name, size: blob.size }));
    if (found.length) {
      // (one taken out a moment ago, and opened again: it is back)
      const { away: _, ...known } = found.find((x) => !x.away) ?? found[0];
      await tx(['items', 'blobs'], 'readwrite', (t) => {
        t.objectStore('items').put({ ...known, used: now });
        if (!own.has(blob)) t.objectStore('blobs').put(blob, known.id);
      });
    } else {
      const item: LibItem = {
        id: `${kind}-${now.toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
        kind,
        name,
        size: blob.size,
        mime: blob.type,
        added: now,
        used: now,
      };
      await tx(['items', 'blobs'], 'readwrite', (t) => {
        t.objectStore('items').put(item);
        t.objectStore('blobs').put(blob, item.id);
      });
      await trim();
    }
    await refreshLibrary();
  } catch {
    // private browsing, storage refused: the lesson goes on without a library
  }
}

/** The file of an item, to open again. */
export async function fetchItem(item: LibItem): Promise<File | null> {
  try {
    const blob = await tx<Blob | undefined>(['blobs'], 'readonly', (t) => t.objectStore('blobs').get(item.id));
    if (!blob) {
      // (deleted in another tab)
      void refreshLibrary();
      return null;
    }
    // (on a full disk nothing can be noted: the file opens all the same)
    void tx(['items'], 'readwrite', (t) => t.objectStore('items').put({ ...item, used: Date.now() })).then(
      refreshLibrary,
      () => {},
    );
    const file = new File([blob], item.name, { type: item.mime || blob.type });
    own.add(file);
    return file;
  } catch {
    return null;
  }
}

const recordsOf = () => tx<LibItem[]>(['items'], 'readonly', (t) => t.objectStore('items').getAll());

/** Delete them, for good. */
const erase = (items: LibItem[]) =>
  tx(['items', 'blobs'], 'readwrite', (t) => {
    for (const { id } of items) {
      t.objectStore('items').delete(id);
      t.objectStore('blobs').delete(id);
    }
  });

/** Take files out of the library (all of them, without `ids`). They are gone from the lists at once, and deleted a little
 * later, or when the page is closed: one press must not cost a term's scores. Returns what puts them back (null: they
 * are deleted, a full disk leaves nothing to write on). */
export async function forget(ids?: string[]): Promise<(() => Promise<void>) | null> {
  let out: LibItem[] = [];
  let back: (() => Promise<void>) | null = null;
  try {
    const away = Date.now();
    out = (await recordsOf()).filter((x) => !x.away && (!ids || ids.includes(x.id)));
    await write(out.map((x) => ({ ...x, away })));
    // (not what another tab has just taken out)
    const mine = new Set(out.map((x) => x.id));
    window.addEventListener('pagehide', () => void eraseDue(0, mine).catch(() => {}), { once: true });
    setTimeout(() => void refreshLibrary(), AWAY_KEPT_MS + 1000);
    back = async () => {
      const still = new Set((await recordsOf().catch(() => [])).map((x) => x.id));
      await write(out.filter((x) => still.has(x.id))).catch(() => {});
      await refreshLibrary();
    };
  } catch {
    // (nothing can be noted: then they go at once)
    await erase(out).catch(() => {});
  }
  await refreshLibrary();
  return back;
}

const write = (items: LibItem[]) =>
  tx(['items'], 'readwrite', (t) => {
    for (const x of items) t.objectStore('items').put(x);
  });

/** Those taken out longer ago than `ms` (or, by a clock that was set back since, in the future) are deleted; of all, or
 * of some. */
async function eraseDue(ms: number, of?: Set<string>): Promise<void> {
  const due = (await recordsOf()).filter((x) => x.away && Math.abs(Date.now() - x.away) >= ms && (!of || of.has(x.id)));
  if (due.length) await erase(due);
}

/** Past the budget, those taken out go first, then the least recently used. */
async function trim(): Promise<void> {
  const age = (x: LibItem) => (x.away ? 0 : x.used);
  const all = (await recordsOf()).sort((a, b) => age(b) - age(a));
  let total = 0;
  const drop: LibItem[] = [];
  for (const it of all) {
    total += it.size;
    if (total > LIBRARY_BUDGET) drop.push(it);
  }
  if (drop.length) await erase(drop);
}

export const librarySize = (items: LibItem[]) => items.reduce((a, b) => a + b.size, 0);
