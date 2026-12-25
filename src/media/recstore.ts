// Where a recording goes while it is made: in this browser's own storage, a second at a time, each piece written
// and closed at once. A crash, a closed tab or a dead battery loses at most the last second; the next visit finds
// the pieces and offers to save them. The private file system of the origin (OPFS) where it works, IndexedDB
// otherwise. Nothing leaves the device.
//
// What is recorded belongs to the person: nothing here deletes a piece of a recording that was not saved as a file.
//
//   being made (its lock is held, by this tab or another) ──► saved (`done`: given to the browser as a file)
//        └── the tab closed, a crash, the disk full: interrupted, until the person saves or deletes it ──┘
//
// A full disk. How much room there is, no page can know: Chrome says 10 GB, always (since version 133), Firefox a part
// of the whole disk. Below about 2 GB free, Chrome also clears what sites store, the ones used longest ago first, now
// and then and as soon as a piece cannot be written: also the site that is open, and with it the recording being made
// (seen on a full disk, and in its source: quota_temporary_storage_evictor.cc). Only a site it was asked to keep is
// spared, and it grants that to those it finds important. So: the spare copies are few (`outdated`), they go first when
// a piece finds no room (`RecWriter.room`), and what the browser has cleared is never said to be kept (`isStored`).

import { database } from './idb.ts';
import { lazy } from './lazy.ts';
import type { Late } from './sound-clock.ts';

export interface RecMeta {
  id: string;
  /** when it started (ms since 1970) */
  started: number;
  /** the container's type, e.g. video/webm;codecs=vp9,opus */
  mime: string;
  /** what it is: the lesson (picture and sound), or one person's sound */
  kind: 'lesson' | 'voice';
  /** whose sound, for a voice */
  name?: string;
  /** it was given to the browser as a file, and when that was, the last time (ms since 1970; not of older ones) */
  done: boolean;
  savedAt?: number;
  /** how long, when known (ms): noted as it goes, exact once `ended` */
  durationMs?: number;
  /** it was stopped properly */
  ended?: boolean;
  /** its size, once ended */
  bytes?: number;
  /** a voice that started after the lesson's recording: how long after (ms) */
  offsetMs?: number;
  /** where its sound is later than it seems (src/media/sound-clock.ts) */
  late?: Late;
  /** the disk was full: the file given to the browser may not have made it either */
  full?: boolean;
}

/** A lesson recorded on this device: its video, and each person's sound when that was chosen. */
export interface Kept {
  id: string;
  /** the video (or, when that is missing, the first sound there is) */
  head: RecMeta;
  files: RecMeta[];
  /** saved as files (false: interrupted, to offer back) */
  saved: boolean;
}

interface Backend {
  /** it is there (looked at afresh: the browser may have cleared everything meanwhile) */
  has(id: string): Promise<boolean>;
  /** every recording there is */
  ids(): Promise<string[]>;
  /** its description (null: none that can be read) */
  meta(id: string): Promise<RecMeta | null>;
  /** make its place, or note what is known of it now (in a place that is gone, nothing is noted: it would look stored) */
  open(m: RecMeta): Promise<void>;
  saveMeta(m: RecMeta): Promise<void>;
  put(id: string, n: number, data: Blob): Promise<void>;
  /** its first piece (null: none) */
  first(id: string): Promise<Blob | null>;
  parts(id: string): Promise<Blob[]>;
  remove(id: string): Promise<void>;
}

const pad = (n: number) => String(n).padStart(6, '0');

class OpfsBackend implements Backend {
  private outdated = () => {};
  private root = lazy(async (gone) => {
    this.outdated = gone;
    const d = await navigator.storage.getDirectory();
    return d.getDirectoryHandle('recordings', { create: true });
  });
  async has(id: string): Promise<boolean> {
    try {
      const d = await navigator.storage.getDirectory();
      await (await d.getDirectoryHandle('recordings')).getDirectoryHandle(id);
      return true;
    } catch (e) {
      if ((e as Error).name !== 'NotFoundError') return true;
      // (the folder known until now may be gone with it)
      this.outdated();
      return false;
    }
  }
  private async dir(id: string): Promise<FileSystemDirectoryHandle> {
    return (await this.root()).getDirectoryHandle(id);
  }
  private async write(dir: FileSystemDirectoryHandle, name: string, data: Blob | string): Promise<void> {
    const f = await dir.getFileHandle(name, { create: true });
    const w = await f.createWritable();
    await w.write(data);
    await w.close();
  }
  private async *names(dir: FileSystemDirectoryHandle, kind: 'file' | 'directory'): AsyncGenerator<string> {
    for await (const [name, h] of dir as unknown as AsyncIterable<[string, FileSystemHandle]>)
      if (h.kind === kind) yield name;
  }
  async ids(): Promise<string[]> {
    const out: string[] = [];
    for await (const name of this.names(await this.root(), 'directory')) out.push(name);
    return out;
  }
  async meta(id: string): Promise<RecMeta | null> {
    try {
      const f = await (await this.dir(id)).getFileHandle('meta.json');
      return JSON.parse(await (await f.getFile()).text()) as RecMeta;
    } catch {
      return null;
    }
  }
  async open(m: RecMeta): Promise<void> {
    // (the folders known from before may have been cleared since)
    await this.has(m.id);
    await (await this.root()).getDirectoryHandle(m.id, { create: true });
    await this.saveMeta(m);
  }
  async saveMeta(m: RecMeta): Promise<void> {
    await this.write(await this.dir(m.id), 'meta.json', JSON.stringify(m));
  }
  async put(id: string, n: number, data: Blob): Promise<void> {
    await this.write(await this.dir(id), `${pad(n)}.part`, data);
  }
  async first(id: string): Promise<Blob | null> {
    const dir = await this.dir(id);
    let first: string | null = null;
    for await (const name of this.names(dir, 'file'))
      if (name.endsWith('.part') && (!first || name < first)) first = name;
    return first ? (await dir.getFileHandle(first)).getFile() : null;
  }
  async parts(id: string): Promise<Blob[]> {
    const dir = await this.dir(id);
    const names: string[] = [];
    for await (const name of this.names(dir, 'file')) if (name.endsWith('.part')) names.push(name);
    names.sort();
    return Promise.all(names.map(async (n) => (await dir.getFileHandle(n)).getFile()));
  }
  async remove(id: string): Promise<void> {
    await (await this.root()).removeEntry(id, { recursive: true });
  }
}

type Piece = Blob | ArrayBuffer;

/** IndexedDB: one store of pieces (keyed id/n), one of descriptions. */
class IdbBackend implements Backend {
  private ask = database('sonora-recordings', (db) => {
    db.createObjectStore('parts');
    db.createObjectStore('meta', { keyPath: 'id' });
  });
  private tx<T>(store: string, mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    return this.ask(store, mode, (t) => f(t.objectStore(store)));
  }
  private range(id: string): IDBKeyRange {
    return IDBKeyRange.bound(`${id}/`, `${id}/￿`);
  }
  async has(id: string): Promise<boolean> {
    return !!(await this.meta(id).catch(() => true));
  }
  async ids(): Promise<string[]> {
    return (await this.tx('meta', 'readonly', (s) => s.getAllKeys())).map(String);
  }
  async meta(id: string): Promise<RecMeta | null> {
    return (await this.tx('meta', 'readonly', (s) => s.get(id) as IDBRequest<RecMeta | undefined>)) ?? null;
  }
  async open(m: RecMeta): Promise<void> {
    await this.tx('meta', 'readwrite', (s) => s.put(m));
  }
  async saveMeta(m: RecMeta): Promise<void> {
    // (cleared by the browser meanwhile: its beginning is gone, and what follows does not make it a recording)
    if (await this.meta(m.id)) await this.open(m);
  }
  private keep(data: Piece, id: string, n: number): Promise<unknown> {
    return this.tx('parts', 'readwrite', (s) => s.put(data, `${id}/${pad(n)}`));
  }
  async put(id: string, n: number, data: Blob): Promise<void> {
    await this.keep(data, id, n).catch(async (e) => {
      // (a private window of Safari before 18.4 keeps no files here, but takes what is in them)
      if ((e as Error).name !== 'DataCloneError') throw e;
      await this.keep(await data.arrayBuffer(), id, n);
    });
  }
  private async pieces(id: string, most?: number): Promise<Blob[]> {
    const all = await this.tx('parts', 'readonly', (s) => s.getAll(this.range(id), most) as IDBRequest<Piece[]>);
    return all.map((x) => (x instanceof Blob ? x : new Blob([x])));
  }
  async first(id: string): Promise<Blob | null> {
    return (await this.pieces(id, 1))[0] ?? null;
  }
  parts(id: string): Promise<Blob[]> {
    return this.pieces(id);
  }
  async remove(id: string): Promise<void> {
    await this.tx('parts', 'readwrite', (s) => s.delete(this.range(id)));
    await this.tx('meta', 'readwrite', (s) => s.delete(id));
  }
}

let all: Backend[] | null = null;
/** The places a recording can be in, the one to write to first. A browser may offer the first and refuse it when it
 * is used (a private window): then the next. */
function backends(): Backend[] {
  if (!all) {
    all = [];
    if (
      typeof navigator !== 'undefined' &&
      !!navigator.storage?.getDirectory &&
      typeof FileSystemFileHandle !== 'undefined' &&
      'createWritable' in FileSystemFileHandle.prototype
    )
      all.push(new OpfsBackend());
    if (typeof indexedDB !== 'undefined') all.push(new IdbBackend());
  }
  return all;
}

/** where each recording is */
const home = new Map<string, Backend>();
function placeOf(id: string): Backend {
  const b = home.get(id) ?? backends()[0];
  if (!b) throw new Error('no storage');
  return b;
}

let keptAsked = false;
/** Ask the browser to keep this site's storage (no eviction under pressure), where it can. Never waited for, and once
 * a visit: Firefox asks the person, a recording must start at once, and its question in front of the page every
 * second, for every piece stored, would let nobody press Stop. */
function keepStorage(): void {
  if (keptAsked) return;
  keptAsked = true;
  void navigator.storage?.persist?.().catch(() => false);
}

/** a piece that cannot be stored is tried this many times, this far apart (ms) */
const TRIES = 3;
const AGAIN_MS = 250;

/** One recording being written: its pieces, in order, each stored as it comes. */
export class RecWriter {
  private opened: Promise<void> | null = null;
  /** pieces not stored yet: the next ones to store, or, once storage failed, the end of the recording */
  private queue: Blob[] = [];
  private storing: Promise<void> | null = null;
  private noting: Promise<void> | null = null;
  private stored = 0;
  private unwanted = false;
  /** bytes stored so far */
  bytes = 0;
  /** a piece could not be stored (the disk is full): that one and what follows stay in memory, for the file */
  failed = false;
  onfail: (() => void) | null = null;

  /** `room`: there is none for the next piece: does anything else go? (Asked once for a piece.) */
  constructor(
    readonly meta: RecMeta,
    private room: () => Promise<boolean> = () => Promise.resolve(false),
  ) {}

  /** Make its place (it fails when there is nowhere to write). */
  open(): Promise<void> {
    keepStorage();
    return (this.opened ??= this.settle());
  }

  private async settle(asked = false): Promise<void> {
    let why: unknown = null;
    for (const b of backends()) {
      try {
        await b.open(this.meta);
        home.set(this.meta.id, b);
        return;
      } catch (e) {
        why ??= e;
        await b.remove(this.meta.id).catch(() => {});
      }
    }
    if (why && !asked && (await this.room())) return this.settle(true);
    throw why ?? new Error('no storage');
  }

  /** Store the next piece (in order, after the ones before it). */
  write(data: Blob): void {
    if (!data.size || this.unwanted) return;
    this.queue.push(data);
    if (!this.failed) this.storing ??= this.store();
  }

  private async store(): Promise<void> {
    try {
      await this.open();
      while (this.queue.length) {
        const data = this.queue[0];
        await this.put(data);
        this.stored++;
        this.bytes += data.size;
        this.queue.shift();
      }
      this.storing = null;
    } catch {
      this.failed = true;
      this.storing = null;
      this.onfail?.();
    }
  }

  /** One piece: a storage that fails for a moment is not a full one, and ends no recording. Nor does a full one, while
   * something else can go. */
  private async put(data: Blob): Promise<void> {
    const { id } = this.meta;
    let asked = false;
    for (let tries = 1; ; tries++) {
      try {
        return await placeOf(id).put(id, this.stored + 1, data);
      } catch (e) {
        if (this.unwanted) throw e;
        if (tries < TRIES) await new Promise((r) => setTimeout(r, AGAIN_MS));
        else if (!asked && (await isStored(id)) && (await this.room())) {
          asked = true;
          tries = 0;
        } else throw e;
      }
    }
  }

  /** How long it is so far (what an interrupted recording is known to last). */
  note(durationMs: number): void {
    this.meta.durationMs = durationMs;
    if (this.noting || this.failed || !home.has(this.meta.id)) return;
    this.noting = this.describe().then(() => {
      this.noting = null;
    });
  }

  private async describe(): Promise<void> {
    try {
      await placeOf(this.meta.id).saveMeta(this.meta);
    } catch {
      // what its pieces are can still be told without it
    }
  }

  /** The last piece is in. Never fails, nor waits for ever: what is not stored is in memory. */
  async close(durationMs: number): Promise<void> {
    if (this.storing) await within(15_000, this.storing);
    if (this.noting) await within(5000, this.noting);
    Object.assign(this.meta, { ended: true, durationMs, bytes: this.size(), full: this.failed || undefined });
    await within(5000, this.describe());
  }

  private size(): number {
    return this.queue.reduce((n, b) => n + b.size, this.bytes);
  }

  /** All of it: what was stored, and what could not be. */
  async file(): Promise<{ blob: Blob; pieces: number }> {
    // (a piece still being stored is both: counted once)
    const rest = [...this.queue];
    const n = this.stored;
    // (looked at first: from a folder that the browser has cleared, an answer may take ten seconds)
    if (n && !(await isStored(this.meta.id))) throw new Error('the browser has cleared it');
    const parts = n ? (await placeOf(this.meta.id).parts(this.meta.id)).slice(0, n) : [];
    return join(this.meta, [...parts, ...rest]);
  }

  /** It came to nothing: no trace of it. */
  async discard(): Promise<void> {
    this.unwanted = true;
    this.queue = [];
    // (a piece stored after its folder is gone would make it again)
    for (const p of [this.opened, this.storing, this.noting]) if (p) await within(5000, p);
    await removeRecording(this.meta.id);
  }
}

/** `p`, or no more than `ms`. */
export function within(ms: number, p: Promise<unknown>): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    const over = () => {
      clearTimeout(timer);
      resolve();
    };
    p.then(over, over);
  });
}

const join = (meta: RecMeta, parts: Blob[]) => ({
  blob: new Blob(parts, { type: meta.mime.split(';')[0] }),
  // (the one being written when the page went is there, and empty)
  pieces: parts.filter((p) => p.size).length,
});

/** The recording as one file, and how many pieces it was stored in (one a second). */
export async function assemble(meta: RecMeta): Promise<{ blob: Blob; pieces: number }> {
  return join(meta, await placeOf(meta.id).parts(meta.id));
}

/** Given to the browser as a file (of this length, and size), as far as it goes. */
export async function markDone(meta: RecMeta, durationMs: number, bytes: number): Promise<void> {
  await placeOf(meta.id).saveMeta({ ...meta, done: true, savedAt: Date.now(), durationMs, bytes });
}

/** What was stored of it is still in this browser. */
export const isStored = async (id: string): Promise<boolean> => placeOf(id).has(id);

export async function removeRecording(id: string): Promise<void> {
  try {
    await placeOf(id).remove(id);
  } catch {
    // gone already
  }
  home.delete(id);
}

// =============================================================================================== what is kept

/** The id of a lesson's recording. (Its last part begins with a letter of its own, so that it is never taken for the end
 * of a voice's: "-v" and a number.) */
export const newLessonId = (started: number): string =>
  `rec-${started.toString(36)}-r${Math.random().toString(36).slice(2, 6)}`;

/** The lesson a file was recorded in: a voice's id is its lesson's, and "-v" and a number. */
export const lessonOf = (id: string): string => id.replace(/-v\d+$/, '');

/** nothing in it after this long: nothing was recorded (a recording being made has its first piece after a second) */
const EMPTY_MS = 60_000;

/** The recordings kept in this browser, newest first, without those being made (`live`). */
export async function listRecordings(live: Set<string>): Promise<Kept[]> {
  const out: RecMeta[] = [];
  for (const b of backends()) {
    const ids = await b.ids().catch(() => []);
    for (const id of ids) {
      if (live.has(lessonOf(id))) continue;
      home.set(id, b);
      const meta = await b.meta(id).catch(() => null);
      if (meta?.done) out.push({ ...meta, id });
      else {
        // interrupted: whatever its description says, it is what its pieces are
        const first = await b.first(id).catch(() => undefined);
        if (first?.size) out.push(meta ? { ...meta, id } : await describe(id, first));
        // (undefined: it cannot be read right now; an empty piece: the page went before the first one was written)
        else if (first !== undefined && Date.now() - startOf(id) > EMPTY_MS) await removeRecording(id);
      }
    }
  }
  return grouped(out);
}

/** When a recording started, from its id (rec-<time>-<random>). */
const startOf = (id: string): number => parseInt(id.split('-')[1] ?? '', 36) || 0;

/** A recording whose description cannot be read: what its id and its first bytes say. */
async function describe(id: string, first: Blob): Promise<RecMeta> {
  const voice = lessonOf(id) !== id;
  const head = new Uint8Array(await first.slice(0, 4).arrayBuffer());
  const webm = [0x1a, 0x45, 0xdf, 0xa3].every((v, i) => head[i] === v);
  return {
    id,
    started: startOf(id) || Date.now(),
    mime: `${voice ? 'audio' : 'video'}/${webm ? 'webm' : 'mp4'}`,
    kind: voice ? 'voice' : 'lesson',
    done: false,
  };
}

/** Files recorded together, as one. */
export function grouped(files: RecMeta[]): Kept[] {
  const by = new Map<string, RecMeta[]>();
  for (const m of files) by.set(lessonOf(m.id), [...(by.get(lessonOf(m.id)) ?? []), m]);
  return [...by]
    .map(([id, list]) => {
      const sorted = list.sort((a, b) => a.id.localeCompare(b.id, 'en', { numeric: true }));
      const head = sorted.find((m) => m.kind === 'lesson') ?? sorted[0];
      return { id, head, files: [head, ...sorted.filter((m) => m !== head)], saved: list.every((m) => m.done) };
    })
    .sort((a, b) => b.head.started - a.head.started);
}

/** When it was last saved as files (ms since 1970): it is a spare copy since then, however old the lesson is. */
export const savedAt = (k: Kept): number =>
  Math.max(...k.files.map((m) => m.savedAt ?? m.started + (m.durationMs ?? 0)));

/** a recording saved a moment ago: its file may still be being written, or not be what was wanted */
const FRESH_MS = 10 * 60_000;

/** Spare copies stay this long, and no more of them than this (about three hours of 720p; the last one always). They are
 * there to save a file again that did not arrive, which is noticed soon; a disk that they fill costs the recording being
 * made. */
const SPARE_MS = 14 * 86400_000;
const SPARE_BYTES = 3 * 1024 ** 3;

/** The spare copies that go by themselves. */
export function outdated(kept: Kept[], now: number): Kept[] {
  const last = [...kept].filter((k) => k.saved).sort((a, b) => savedAt(b) - savedAt(a));
  let bytes = 0;
  const over = last.filter((k, i) => (bytes += keptBytes(k)) > SPARE_BYTES && i > 0);
  const may = removable(kept, now);
  return last.filter((k) => now - savedAt(k) > SPARE_MS || (over.includes(k) && may.includes(k)));
}

/** The recordings that may go when a new one needs the room, the oldest first: spare copies of files already saved. */
export function removable(kept: Kept[], now: number): Kept[] {
  return kept
    .filter((k) => k.saved && !k.files.some((m) => m.full))
    .filter((k) => now - savedAt(k) > FRESH_MS)
    .sort((a, b) => a.head.started - b.head.started);
}

export const keptBytes = (k: Kept): number => k.files.reduce((n, m) => n + (m.bytes ?? 0), 0);

// =============================================================================================== being made

const LOCK = 'sonora-rec:';
const here = new Set<string>();

/** This tab is making the recording `id`: no tab takes it for an interrupted one, until the function returned is
 * called (or the tab is gone: the browser then lets go of the lock by itself). */
export function holdLive(id: string): () => void {
  let release!: () => void;
  const held = new Promise<void>((r) => (release = r));
  here.add(id);
  void locks()
    ?.request(LOCK + id, () => held)
    .catch(() => {});
  return () => {
    here.delete(id);
    release();
  };
}

/** The recordings being made, in this tab and the others. */
export async function liveRecordings(): Promise<Set<string>> {
  const ids = new Set(here);
  try {
    const q = await locks()?.query();
    for (const l of [...(q?.held ?? []), ...(q?.pending ?? [])])
      if (l.name?.startsWith(LOCK)) ids.add(l.name.slice(LOCK.length));
  } catch {
    // a browser that cannot say: this tab's own
  }
  return ids;
}

/** When another tab's recording is over (saved, or its tab gone). */
export async function liveOver(id: string): Promise<void> {
  await locks()?.request(LOCK + id, () => {});
}

const locks = (): LockManager | undefined => (typeof navigator === 'undefined' ? undefined : navigator.locks);

/** How much this site may still store (bytes), when the browser says. */
export async function storageLeft(): Promise<number | null> {
  try {
    const e = await navigator.storage?.estimate?.();
    if (!e || e.quota == null) return null;
    return e.quota - (e.usage ?? 0);
  } catch {
    return null;
  }
}
