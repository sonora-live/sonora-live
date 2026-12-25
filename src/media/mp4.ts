// An MP4 recording as an ordinary file. MediaRecorder writes MP4 as a live stream: a head that says it is empty, then a
// piece every second, each with its own list of what is in it. Windows' Media Player and Android's players show no length
// for such a file and cannot move in it, Firefox stops at the first moment, and video editors take it badly. An ordinary
// MP4 says all of it in its head: how long it is, and where each picture and each sound lies.
//
// So a new head is made from the lists of all pieces, and what was recorded follows it as it is, in one box: the old
// lists between the pictures are bytes nobody looks at. Nothing is copied, and only the lists are read: a lesson of two
// hours is gigabytes. And sound and picture are put in time with each other, where Chrome has not (`inTime`, `onTime`).

import { lateAt, type Late } from './sound-clock.ts';

/** how much is read at a time: the lists of a second (some 500 bytes, three times that with many people's sound), and the
 * head of what follows */
const LOOK = 4096;
/** the head of a file is no larger than this */
const HEAD_MAX = 1 << 20;

/** what a recording is made of after its head */
const PIECES = /^(moof|mdat|mfra|styp|sidx|free|skip|prft|emsg)$/;

/** `sample_is_non_sync_sample`: a picture that cannot be shown without those before it */
const NOT_A_START = 0x10000;

/** A box: its name, where its content starts, and where it ends. */
interface Box {
  type: string;
  at: number;
  body: number;
  end: number;
}

/** The boxes from `from` to `to` (null: it is not what a file of boxes looks like). */
function boxes(v: DataView, from = 0, to = v.byteLength): Box[] | null {
  const out: Box[] = [];
  for (let at = from; at < to;) {
    const b = box(v, at);
    if (!b || b.end > to) return null;
    out.push(b);
    at = b.end;
  }
  return out;
}

function box(v: DataView, at: number): Box | null {
  if (at + 8 > v.byteLength) return null;
  let size = v.getUint32(at);
  const type = String.fromCharCode(...[4, 5, 6, 7].map((i) => v.getUint8(at + i)));
  let body = at + 8;
  if (size === 1) {
    if (at + 16 > v.byteLength) return null;
    size = Number(v.getBigUint64(at + 8));
    body = at + 16;
  }
  if (size < body - at || !/^[\w ]{4}$/.test(type)) return null;
  return { type, at, body, end: at + size };
}

/** One track of the file, as it is put together. */
interface Track {
  id: number;
  sound: boolean;
  /** what the browser calls it */
  name: string;
  /** ticks a second */
  scale: number;
  trak: Box;
  /** what a piece does not say of its samples */
  usual: Usual;
  /** when its first sample is, and when the next one would be (ticks; null: none yet) */
  first: number;
  next: number | null;
  /** of each sample: how long, how large, how much later it is shown than decoded; and the pictures one can start at */
  lasts: number[];
  sizes: number[];
  later: number[];
  starts: number[];
  /** the runs of samples that lie side by side: where (from the end of the old head), how many, in which piece, and when
   * the first and the last of them begin (ticks) */
  chunks: { at: number; n: number; piece: number; from: number; to: number }[];
}
interface Usual {
  lasts: number;
  size: number;
  flags: number;
}

export interface Plain {
  file: Blob;
  /** sounds in it (packets): 0, and nothing would be heard */
  sounds: number;
}

/** The recording as an ordinary MP4 (null: it is not one this knows how to read, and best left as it is). `late`: where its
 * sound stood still, or its clock was another (src/media/sound-clock.ts). */
export async function plainMp4(blob: Blob, late: Late = []): Promise<Plain | null> {
  try {
    const head = new DataView(await blob.slice(0, HEAD_MAX).arrayBuffer());
    const ftyp = box(head, 0);
    const moov = ftyp && box(head, ftyp.end);
    if (ftyp?.type !== 'ftyp' || moov?.type !== 'moov' || moov.end > head.byteLength) return null;
    const tracks = tracksOf(head, moov);
    if (!tracks || !(await readPieces(blob, moov.end, tracks))) return null;
    const used = tracks.filter((t) => t.sizes.length);
    if (!used.length) return null;
    inTime(used);
    if (late.length) for (const t of used) if (t.sound) onTime(t, late);

    const rest = blob.slice(moov.end);
    // (from 4 GB on a box needs a longer head, and so do the places in it)
    const large = blob.size > 0xf000_0000;
    const mdat = large ? bytes(u32(1), text('mdat'), all64([rest.size + 16])) : bytes(u32(rest.size + 8), text('mdat'));
    const start = (size: number) => ftyp.end + size + mdat.length;
    // (its size does not depend on the places in it)
    const { length } = newHead(head, moov, used, 0, large);
    const made = newHead(head, moov, used, start(length), large);
    const parts = [head.buffer.slice(0, ftyp.end) as ArrayBuffer, made, mdat, rest] as BlobPart[];
    const sounds = used.reduce((n, t) => n + (t.sound ? t.sizes.length : 0), 0);
    return { file: new Blob(parts, { type: blob.type }), sounds };
  } catch {
    return null;
  }
}

// ============================================================================================= reading

function tracksOf(v: DataView, moov: Box): Track[] | null {
  const all = boxes(v, moov.body, moov.end);
  if (!all) return null;
  const usual = new Map<number, Usual>();
  for (const mvex of all.filter((b) => b.type === 'mvex'))
    for (const x of boxes(v, mvex.body, mvex.end) ?? [])
      if (x.type === 'trex')
        usual.set(v.getUint32(x.body + 4), {
          lasts: v.getUint32(x.body + 12),
          size: v.getUint32(x.body + 16),
          flags: v.getUint32(x.body + 20),
        });
  const out: Track[] = [];
  for (const trak of all.filter((b) => b.type === 'trak')) {
    const tkhd = within(v, trak, 'tkhd');
    const mdia = within(v, trak, 'mdia');
    const mdhd = mdia && within(v, mdia, 'mdhd');
    const hdlr = mdia && within(v, mdia, 'hdlr');
    if (!tkhd || !mdhd || !hdlr) return null;
    const id = v.getUint32(tkhd.body + (v.getUint8(tkhd.body) ? 20 : 12));
    out.push({
      id,
      sound: v.getUint32(hdlr.body + 8) === 0x736f756e, // 'soun'
      name: String.fromCharCode(...copy(v, hdlr).subarray(hdlr.body - hdlr.at + 24)),
      scale: v.getUint32(mdhd.body + (v.getUint8(mdhd.body) ? 20 : 12)),
      trak,
      usual: usual.get(id) ?? { lasts: 0, size: 0, flags: 0 },
      first: 0,
      next: null,
      lasts: [],
      sizes: [],
      later: [],
      starts: [],
      chunks: [],
    });
  }
  return out;
}

const within = (v: DataView, parent: Box, type: string): Box | undefined =>
  boxes(v, parent.body, parent.end)?.find((b) => b.type === type);

/** Go through the pieces, from the end of the head on (false: something else is in between). */
async function readPieces(blob: Blob, from: number, tracks: Track[]): Promise<boolean> {
  let base = from;
  let v = new DataView(await blob.slice(base, base + LOOK).arrayBuffer());
  let piece = 0;
  for (let at = from; at < blob.size;) {
    // (the one the tab went in the middle of)
    if (blob.size - at < 16) return true;
    if (at + 16 > base + v.byteLength) v = new DataView(await blob.slice((base = at), at + LOOK).arrayBuffer());
    const b = box(v, at - base);
    if (!b || !PIECES.test(b.type)) return false;
    const size = b.end - b.at;
    if (at + size > blob.size) return true;
    if (b.type === 'moof') {
      if (at + size > base + v.byteLength)
        v = new DataView(await blob.slice((base = at), at + Math.max(size, LOOK)).arrayBuffer());
      if (!readPiece(v, box(v, at - base)!, { at, from, end: blob.size, piece: piece++ }, tracks)) return false;
    }
    at += size;
  }
  return true;
}

/** A piece's lists: `moof` in `v`, at `at` in the file, the how manieth it is. (What it lists beyond the end was not
 * written any more.) */
function readPiece(
  v: DataView,
  moof: Box,
  { at, from, end, piece }: { at: number; from: number; end: number; piece: number },
  tracks: Track[],
): boolean {
  for (const traf of (boxes(v, moof.body, moof.end) ?? []).filter((b) => b.type === 'traf')) {
    const inside = boxes(v, traf.body, traf.end);
    // (Chrome lists every track in every piece, also one that has nothing in it, and says of that one that it is at 0:
    // the last pictures, whose sound was still being encoded when one pressed Stop)
    if (inside && !inside.some((b) => b.type === 'trun' && v.getUint32(b.body + 4))) continue;
    const tfhd = inside?.find((b) => b.type === 'tfhd');
    const track = tfhd && tracks.find((t) => t.id === v.getUint32(tfhd.body + 4));
    if (!inside || !tfhd || !track) return false;
    const has = flagsOf(v, tfhd);
    let p = tfhd.body + 8;
    const usual = { ...track.usual };
    let base = at;
    if (has & 0x1) base = Number(v.getBigUint64((p += 8) - 8));
    // (another description of the same track: MediaRecorder has one)
    if (has & 0x2 && v.getUint32((p += 4) - 4) !== 1) return false;
    if (has & 0x8) usual.lasts = v.getUint32((p += 4) - 4);
    if (has & 0x10) usual.size = v.getUint32((p += 4) - 4);
    if (has & 0x20) usual.flags = v.getUint32((p += 4) - 4);

    const tfdt = inside.find((b) => b.type === 'tfdt');
    if (tfdt) {
      const time = v.getUint8(tfdt.body) ? Number(v.getBigUint64(tfdt.body + 4)) : v.getUint32(tfdt.body + 4);
      if (track.next === null) track.first = track.next = time;
      // (a gap, or a rounding, between two pieces: the last picture stays until the next)
      const i = track.lasts.length - 1;
      if (i >= 0) {
        const lasts = track.lasts[i] + time - track.next;
        if (lasts < 0) return false;
        track.lasts[i] = lasts;
        track.next = time;
      }
    }
    track.next ??= 0;
    let where = base;
    for (const trun of inside.filter((b) => b.type === 'trun')) {
      const has = flagsOf(v, trun);
      const n = v.getUint32(trun.body + 4);
      let p = trun.body + 8;
      if (has & 0x1) where = base + v.getInt32((p += 4) - 4);
      const first = has & 0x4 ? v.getUint32((p += 4) - 4) : null;
      const begins = where;
      const read = { lasts: [] as number[], sizes: [] as number[], later: [] as number[], starts: [] as number[] };
      for (let i = 0; i < n; i++) {
        read.lasts.push(has & 0x100 ? v.getUint32((p += 4) - 4) : usual.lasts);
        const size = has & 0x200 ? v.getUint32((p += 4) - 4) : usual.size;
        read.sizes.push(size);
        where += size;
        const own = has & 0x400 ? v.getUint32((p += 4) - 4) : usual.flags;
        if (!((i === 0 && first !== null ? first : own) & NOT_A_START)) read.starts.push(track.sizes.length + i + 1);
        read.later.push(has & 0x800 ? v.getInt32((p += 4) - 4) : 0);
      }
      if (where > end) return true;
      if (!n) continue;
      const time = track.next;
      for (let i = 0; i < n; i++) {
        track.lasts.push(read.lasts[i]);
        track.sizes.push(read.sizes[i]);
        track.later.push(read.later[i]);
        track.next += read.lasts[i];
      }
      for (const i of read.starts) track.starts.push(i);
      track.chunks.push({ at: begins - from, n, piece, from: time, to: track.next - read.lasts[n - 1] });
    }
  }
  return true;
}

const flagsOf = (v: DataView, b: Box) => v.getUint32(b.body) & 0xffffff;

// ============================================================================================= in time

/** Chrome counts the time of the pictures from the first picture, and that of the sound from the first sound, and does not
 * write down how far these were apart: up to a second, when a recording is started as one enters and the sound system is
 * still waking, or while an encoder is. The whole lesson would be that much out of time. */
function inTime(tracks: Track[]): void {
  const picture = tracks.find((t) => !t.sound);
  const sound = tracks.find((t) => t.sound);
  const late = picture && sound && soundBegan(picture, sound);
  if (!late) return;
  const ticks = Math.round(late * picture.scale);
  // the sound came first: the first picture is there from the beginning
  if (ticks < 0) picture.lasts[0] -= ticks;
  // it came later: the first pictures go by four times as fast, until it has caught up
  for (let i = 0, left = ticks; left > 0 && i < picture.lasts.length; i++) {
    const less = Math.min(left, Math.floor(picture.lasts[i] * 0.75));
    picture.lasts[i] -= less;
    left -= less;
  }
}

/** The sound was counted, not timed: each is as long as it takes until the next one, by the clock of the pictures. */
function onTime(sound: Track, late: Late): void {
  const real = (ticks: number) => Math.round(ticks + (lateAt(late, (ticks / sound.scale) * 1000) * sound.scale) / 1000);
  let at = 0;
  let begins = real(0);
  sound.lasts = sound.lasts.map((lasts) => {
    const next = Math.max(begins, real((at += lasts)));
    const now = next - begins;
    begins = next;
    return now;
  });
}

/** a moment by one clock and the same one by another's rounding (s) */
const SAME_S = 0.02;

/**
 * How long after the first picture the first sound was (s; null: it cannot be told, or the file says so itself). The
 * pieces know: a new one begins with a picture one can start at, and each sound that began before that picture lies in
 * the piece before. So every second narrows it down.
 */
function soundBegan(picture: Track, sound: Track): number | null {
  // (Apple's say when each begins)
  if (!sound.name.startsWith('SoundHandler') || picture.first || sound.first) return null;
  let least = -Infinity;
  let most = Infinity;
  const starts = new Set(picture.starts);
  const pieces = new Map(sound.chunks.map((c) => [c.piece, c]));
  let n = 1;
  for (const c of picture.chunks) {
    const first = n;
    n += c.n;
    if (!c.piece || !starts.has(first)) continue;
    const at = c.from / picture.scale;
    const [before, after] = [pieces.get(c.piece - 1), pieces.get(c.piece)];
    if (after) least = Math.max(least, at - after.from / sound.scale);
    if (before) most = Math.min(most, at - before.to / sound.scale);
  }
  return Number.isFinite(least) && Number.isFinite(most) && least - most < SAME_S ? (least + most) / 2 : null;
}

// ============================================================================================= writing

const all32 = (list: number[]) => {
  const v = new DataView(new ArrayBuffer(4 * list.length));
  list.forEach((x, i) => v.setUint32(4 * i, x));
  return new Uint8Array(v.buffer);
};
const all64 = (list: number[]) => {
  const v = new DataView(new ArrayBuffer(8 * list.length));
  list.forEach((x, i) => v.setBigUint64(8 * i, BigInt(x)));
  return new Uint8Array(v.buffer);
};
const u32 = (...n: number[]) => all32(n);
const text = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));
const bytes = (...parts: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};
const make = (type: string, ...parts: Uint8Array[]) => {
  const body = bytes(...parts);
  return bytes(u32(body.length + 8), text(type), body);
};
const copy = (v: DataView, b: Box) => new Uint8Array(v.buffer.slice(v.byteOffset + b.at, v.byteOffset + b.end));

/** The head: as it was, with the lengths and the lists in it. The recorded begins at `start` in the new file. */
function newHead(v: DataView, moov: Box, tracks: Track[], start: number, large: boolean): Uint8Array {
  const mvhd = within(v, moov, 'mvhd')!;
  const scale = v.getUint32(mvhd.body + (v.getUint8(mvhd.body) ? 20 : 12));
  const traks = tracks.map((t) => newTrack(v, t, scale, start, large));
  const others = boxes(v, moov.body, moov.end)!.filter((b) => !/mvhd|trak|mvex/.test(b.type));
  return make(
    'moov',
    withLength(v, mvhd, Math.max(...traks.map((t) => t.shown)), [24, 16]),
    ...traks.map((t) => t.trak),
    ...others.map((b) => copy(v, b)),
  );
}

/** mvhd, tkhd or mdhd with its length written in it. (`where` it is in its content: with long numbers, and short ones) */
function withLength(v: DataView, b: Box, length: number, where: [long: number, short: number]): Uint8Array {
  const out = copy(v, b);
  const w = new DataView(out.buffer);
  const body = b.body - b.at;
  if (v.getUint8(b.body)) w.setBigUint64(body + where[0], BigInt(Math.round(length)));
  else w.setUint32(body + where[1], Math.round(length));
  return out;
}

function newTrack(v: DataView, t: Track, scale: number, start: number, large: boolean) {
  const length = t.lasts.reduce((a, x) => a + x, 0);
  const old = readEdit(v, t.trak);
  // (what is shown first, counted from the first sample; a track that begins later than the others has nothing before)
  const from = old.from - t.first;
  const empty = old.empty + (from < 0 ? (-from * scale) / t.scale : 0);
  const shown = ((endOf(t) - Math.max(0, from)) * scale) / t.scale;
  const edits = [
    ...(empty >= 1 ? [u32(Math.round(empty), 0xffff_ffff, 0x1_0000)] : []),
    u32(Math.round(shown), Math.max(0, from), 0x1_0000),
  ];
  const edts = empty >= 1 || from > 0 ? [make('edts', make('elst', u32(0, edits.length), ...edits))] : [];

  const rebuilt = (b: Box): Uint8Array[] => {
    const inside = () => boxes(v, b.body, b.end)!.flatMap(rebuilt);
    if (b.type === 'tkhd') return [withLength(v, b, empty + shown, [28, 20]), ...edts];
    if (b.type === 'edts') return [];
    if (b.type === 'mdhd') return [withLength(v, b, length, [24, 16])];
    if (b.type === 'mdia' || b.type === 'minf') return [make(b.type, ...inside())];
    if (b.type === 'stbl') return [make('stbl', copy(v, within(v, b, 'stsd')!), ...lists(t, start, large))];
    return [copy(v, b)];
  };
  return { trak: make('trak', ...boxes(v, t.trak.body, t.trak.end)!.flatMap(rebuilt)), shown: empty + shown };
}

/** When the last of it is over. (The pictures are not always shown in the order they come in.) */
function endOf(t: Track): number {
  let time = 0;
  let end = 0;
  t.lasts.forEach((lasts, i) => {
    end = Math.max(end, time + t.later[i] + lasts);
    time += lasts;
  });
  return end;
}

/** From when on the track is shown (its ticks), after how much of nothing (the file's ticks). */
function readEdit(v: DataView, trak: Box): { from: number; empty: number } {
  const edts = within(v, trak, 'edts');
  const elst = edts && within(v, edts, 'elst');
  const out = { from: 0, empty: 0 };
  if (!elst) return out;
  const long = v.getUint8(elst.body);
  const n = v.getUint32(elst.body + 4);
  for (let i = 0; i < n; i++) {
    const p = elst.body + 8 + i * (long ? 20 : 12);
    const lasts = long ? Number(v.getBigUint64(p)) : v.getUint32(p);
    const from = long ? Number(v.getBigInt64(p + 8)) : v.getInt32(p + 4);
    if (from >= 0) return { ...out, from };
    out.empty += lasts;
  }
  return out;
}

/** Everything about each sample: how long, whether one can start at it, how large, and where. */
function lists(t: Track, start: number, large: boolean): Uint8Array[] {
  const places = t.chunks.map((c) => c.at + start);
  const out = [table('stts', runs(t.lasts))];
  if (t.later.some((x) => x)) out.push(table('ctts', runs(t.later), 0x0100_0000));
  // (none listed: every one is a start, as with sound)
  if (t.starts.length < t.sizes.length) out.push(make('stss', u32(0, t.starts.length), all32(t.starts)));
  const many: number[] = [];
  t.chunks.forEach(({ n }, i) => {
    if (n !== t.chunks[i - 1]?.n) many.push(i + 1, n, 1);
  });
  out.push(make('stsc', u32(0, many.length / 3), all32(many)));
  out.push(make('stsz', u32(0, 0, t.sizes.length), all32(t.sizes)));
  out.push(make(large ? 'co64' : 'stco', u32(0, places.length), large ? all64(places) : all32(places)));
  return out;
}

/** The same number again and again, as how often and what. */
function runs(list: number[]): number[] {
  const out: number[] = [];
  for (const x of list)
    if (out.length && out.at(-1) === x) out[out.length - 2]++;
    else out.push(1, x);
  return out;
}
const table = (type: string, pairs: number[], version = 0) => make(type, u32(version, pairs.length / 2), all32(pairs));
