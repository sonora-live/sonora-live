// Files between the browsers (a picture in the chat, the backing track, the score), over each connection's file
// channel: the description as text, the bytes in chunks, then the end.
//
//   out, for each person:   waiting for the channel ──► sending ──► arrived | not (their link closed, the file
//                           could not be read, or it is not wanted any more)
//   in, from each person:   (nothing) ──description──► receiving ──end──► whole | incomplete (short, or their link
//                           closed)
//
// Each person has their own queue: someone whose network stalls keeps nobody else waiting. The end is always sent,
// also after a file given up half way: the other side then knows that it is incomplete. And no faster than leaves the
// sound alone (src/app/pace.ts), for which the other side says how much has come.

import { Pace } from './pace.ts';

export type FileKind = 'file' | 'track' | 'score';

export interface FileHead {
  /** what it is for: the chat ('file'), the backing track, the score */
  t: FileKind;
  id: string;
  name: string;
  size: number;
  mime: string;
}

const MAX_NAME = 120;

/** A file's name, not longer than is sent and shown: what goes is before its ending, which says what opens it. */
export function shortName(name: string): string {
  if (name.length <= MAX_NAME) return name;
  const ending = /\.[^.\s]{1,12}$/.exec(name)?.[0] ?? '';
  // (not half an emoji)
  const start = name.slice(0, MAX_NAME - 1 - ending.length).replace(/[\uD800-\uDBFF]$/, '');
  return `${start}…${ending}`;
}

/** What sending needs of a connection (src/net/peer.ts). */
export interface FileLink {
  readonly id: string;
  readonly file: RTCDataChannel;
  readonly pc: { readonly sctp: { readonly maxMessageSize: number } | null };
  /** theirs is a page that says what has come of a file */
  readonly tells: boolean;
}

/** read from the file at once (many small reads are slow) */
const PIECE = 1024 * 1024;
/** waiting in the channel at most: more would only fill the browser's memory */
const HIGH = 256 * 1024;
/** how often a channel is looked at: one closed by this side fires no event */
const LOOK_MS = 250;

export class FileSender {
  /** what is on its way on each channel, one file after the other */
  private queues = new WeakMap<RTCDataChannel, Promise<unknown>>();
  /** the file on its way on each */
  private paces = new WeakMap<RTCDataChannel, { id: string; pace: Pace }>();

  /** They say that so many bytes of a file have come, and when, by their clock (a page of a day ago does not). */
  got(ch: RTCDataChannel, id: unknown, bytes: unknown, at?: unknown): void {
    const now = this.paces.get(ch);
    if (now?.id === id && typeof bytes === 'number')
      now!.pace.arrived(bytes, Number.isFinite(at) ? (at as number) : undefined);
  }

  /**
   * Send `blob` to everyone in `links`. `progress`: 0 to 0.99, once per percent. `done`: how many have it whole, and
   * which of the `links` have not.
   * Returns a function that gives it up.
   */
  send(
    links: FileLink[],
    head: FileHead,
    blob: Blob,
    progress: (p: number) => void = () => {},
    done: (arrived: number, missed: number[]) => void = () => {},
  ): () => void {
    let wanted = true;
    let sent = 0;
    let shown = 0;
    const total = blob.size * links.length;
    const step = (bytes: number) => {
      sent += bytes;
      const pct = Math.min(99, Math.floor((100 * sent) / total));
      if (pct === shown) return;
      shown = pct;
      progress(pct / 100);
    };
    const jobs = links.map((l) => {
      const before = this.queues.get(l.file) ?? Promise.resolve();
      const job = before.then(() => {
        const pace = new Pace(undefined, () => l.tells);
        this.paces.set(l.file, { id: head.id, pace });
        return push(l, head, blob, pace, () => wanted, step);
      });
      this.queues.set(l.file, job);
      return job;
    });
    void Promise.all(jobs).then((r) => {
      const missed = r.flatMap((whole, i) => (whole ? [] : [i]));
      done(r.length - missed.length, missed);
    });
    return () => (wanted = false);
  }
}

/** One file to one person: true when all of it is there (to a page of a day ago: when all of it left). Never throws. */
async function push(
  link: FileLink,
  head: FileHead,
  blob: Blob,
  pace: Pace,
  wanted: () => boolean,
  step: (bytes: number) => void,
): Promise<boolean> {
  const ch = link.file;
  // (the file channel opens a moment after the control channel, on which the other side is greeted)
  if (!wanted() || !(await until(ch, () => ch.readyState === 'open')) || !wanted()) return false;
  const most = link.pc.sctp?.maxMessageSize || Infinity;
  try {
    ch.send(JSON.stringify(head));
    let whole = true;
    for (let at = 0; whole && at < blob.size; at += PIECE) {
      const piece = await blob
        .slice(at, at + PIECE)
        .arrayBuffer()
        // the file was changed or removed on the disk meanwhile
        .catch(() => null);
      if (!piece) whole = false;
      for (let off = 0; piece && whole && off < piece.byteLength;) {
        if (!pace.open && !(await until(ch, () => pace.open, pace))) return false;
        if (ch.bufferedAmount > HIGH && !(await until(ch, () => ch.bufferedAmount <= ch.bufferedAmountLowThreshold)))
          return false;
        whole = wanted();
        if (!whole) break;
        const part = new Uint8Array(piece, off, Math.min(Math.floor(pace.chunk), most, piece.byteLength - off));
        pace.sending(part.byteLength);
        ch.send(part);
        step(part.byteLength);
        off += part.byteLength;
      }
    }
    ch.send(JSON.stringify({ t: 'end', id: head.id }));
    return whole && (await until(ch, () => ch.bufferedAmount === 0 && pace.arrivedWhole, pace));
  } catch {
    // the channel closed between two chunks
    return false;
  }
}

/** Wait for something of an open (or opening) channel, or of its pace; false once it is closed. */
function until(ch: RTCDataChannel, ready: () => boolean, pace?: Pace): Promise<boolean> {
  const state = () => (ch.readyState === 'closing' || ch.readyState === 'closed' ? false : ready() ? true : undefined);
  const now = state();
  if (now !== undefined) return Promise.resolve(now);
  return new Promise((resolve) => {
    const look = () => {
      const s = state();
      if (s === undefined) return;
      clearInterval(poll);
      for (const e of ['open', 'bufferedamountlow', 'close']) ch.removeEventListener(e, look);
      pace?.removeEventListener('got', look);
      resolve(s);
    };
    const poll = setInterval(look, LOOK_MS);
    for (const e of ['open', 'bufferedamountlow', 'close']) ch.addEventListener(e, look);
    pace?.addEventListener('got', look);
  });
}

export interface FileHooks {
  /** so many bytes of this file have come, wanted or not: they are to know (`FileSender.got`) */
  got(from: string, id: string, bytes: number): void;
  /** someone starts sending a file */
  start(from: string, head: FileHead): void;
  /** 0 to 0.99, once per percent */
  progress(from: string, head: FileHead, p: number): void;
  /** it is here; null: it will not come whole */
  end(from: string, head: FileHead, blob: Blob | null): void;
}

export class FileReceiver {
  /** what each person is sending now (one file at a time: their queue is ordered) */
  private coming = new Map<string, { head: FileHead; chunks: ArrayBuffer[]; got: number; shown: number }>();
  /** and how much has come of it, also when it is not kept */
  private came = new Map<string, { id: string; bytes: number }>();

  constructor(
    private readonly max: Record<FileKind, number>,
    private readonly hooks: FileHooks,
  ) {}

  data(from: string, data: ArrayBuffer | string): void {
    if (typeof data !== 'string') return this.chunk(from, data);
    let m: Record<string, unknown> | null;
    try {
      m = JSON.parse(data) as Record<string, unknown> | null;
    } catch {
      return;
    }
    if (!m || typeof m.id !== 'string') return;
    const id = m.id.slice(0, 40);
    if (m.t === 'file' || m.t === 'track' || m.t === 'score') {
      this.gone(from);
      this.came.set(from, { id, bytes: 0 });
      const head: FileHead = {
        t: m.t,
        id,
        name: shortName(String(m.name ?? m.t)),
        size: Math.max(0, Number(m.size) || 0),
        mime: safeMime(String(m.mime || '')),
      };
      this.hooks.start(from, head);
      // larger than this app ever sends: not taken
      if (head.size > this.max[m.t]) this.hooks.end(from, head, null);
      else this.coming.set(from, { head, chunks: [], got: 0, shown: 0 });
    } else if (m.t === 'end') {
      const f = this.coming.get(from);
      if (!f || f.head.id !== id) return;
      this.coming.delete(from);
      this.hooks.end(from, f.head, f.got === f.head.size ? new Blob(f.chunks, { type: f.head.mime }) : null);
    }
  }

  private chunk(from: string, data: ArrayBuffer): void {
    const came = this.came.get(from);
    if (came) this.hooks.got(from, came.id, (came.bytes += data.byteLength));
    const f = this.coming.get(from);
    if (!f) return;
    f.got += data.byteLength;
    // (more than it said: counted, so that it ends as incomplete, but not kept)
    if (f.got > f.head.size) return;
    f.chunks.push(data);
    const pct = Math.min(99, Math.floor((100 * f.got) / f.head.size));
    if (pct === f.shown) return;
    f.shown = pct;
    this.hooks.progress(from, f.head, pct / 100);
  }

  /** Their connection is gone (or was replaced): what they were sending will not come whole. */
  gone(from: string): void {
    this.came.delete(from);
    const f = this.coming.get(from);
    if (!f) return;
    this.coming.delete(from);
    this.hooks.end(from, f.head, null);
  }
}

/**
 * Files from others open from a blob: URL of this site, so only types that cannot run script keep their type
 * (HTML or SVG would run in our origin); anything else is downloaded instead of opened.
 */
export function safeMime(mime: string): string {
  const m = mime.toLowerCase().trim();
  if (/^image\/(png|jpe?g|gif|webp|avif|bmp)$/.test(m)) return m;
  if (/^audio\/[a-z0-9.+-]+$/.test(m) || /^video\/(mp4|webm|ogg)$/.test(m)) return m;
  if (m === 'application/pdf' || m === 'text/plain') return m;
  return 'application/octet-stream';
}
