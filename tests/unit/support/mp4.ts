// Recordings as browsers write them into an MP4: a head that says it is empty, then a piece every second (or so).

const num = (bytes: number, ...n: number[]) => {
  const v = new DataView(new ArrayBuffer(bytes * n.length));
  n.forEach((x, i) => (bytes === 8 ? v.setBigInt64(8 * i, BigInt(x)) : v.setInt32(4 * i, x | 0)));
  return new Uint8Array(v.buffer);
};
export const u32 = (...n: number[]) => num(4, ...n);
const u64 = (...n: number[]) => num(8, ...n);
export const str = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));
export const join = (...parts: Uint8Array[]) => Uint8Array.from(parts.flatMap((p) => [...p]));
const box = (type: string, ...parts: Uint8Array[]) => {
  const body = join(...parts);
  return join(u32(body.length + 8), str(type), body);
};

interface Sample {
  /** ticks */
  at: number;
  lasts: number;
  size: number;
  key: boolean;
}
export interface Made {
  id: number;
  scale: number;
  sound: boolean;
  samples: Sample[];
}

/** what is in a sample: its track, and its number */
export const content = (t: Made, i: number, size: number) => new Uint8Array(size).fill((t.id * 100 + (i % 97)) & 0xff);

/** the head: long numbers as Chrome's, short ones as Apple's */
export function head(tracks: Made[], long: boolean, name: string, edit?: number): Uint8Array {
  const times = (after: number[], length = 0) =>
    long ? join(u32(0x1000000), u64(0, 0), u32(...after), u64(length)) : u32(0, 0, 0, ...after, length);
  return join(
    box('ftyp', str('isom'), u32(512), str('isomavc1')),
    box(
      'moov',
      box('mvhd', times([1000]), new Uint8Array(80)),
      ...tracks.map((t) =>
        box(
          'trak',
          box('tkhd', times([t.id, 0]), new Uint8Array(60)),
          ...(edit ? [box('edts', box('elst', u32(0, 1), u32(0, edit, 0x10000)))] : []),
          box(
            'mdia',
            box('mdhd', times([t.scale]), u32(0x55c40000)),
            box('hdlr', u32(0, 0), str(t.sound ? 'soun' : 'vide'), u32(0, 0, 0), str(`${name}\0`)),
            box(
              'minf',
              box(t.sound ? 'smhd' : 'vmhd', u32(0, 0)),
              box('dinf', box('dref', u32(0, 0))),
              box(
                'stbl',
                box('stsd', u32(0, 1), box(t.sound ? 'Opus' : 'avc1', u32(1, 2, 3))),
                ...['stts', 'stsc', 'stco'].map((x) => box(x, u32(0, 0))),
                box('stsz', u32(0, 0, 0)),
              ),
            ),
          ),
        ),
      ),
      box('mvex', ...tracks.map((t) => box('trex', u32(0, t.id, 1, 0, 0, 0)))),
    ),
  );
}

/** One piece: some samples of each track (none: it is listed all the same, as Chrome does). */
export function piece(n: number, parts: { t: Made; from: number; to: number }[]): Uint8Array {
  const build = (offset: number) => {
    let at = offset;
    return box(
      'moof',
      box('mfhd', u32(0, n + 1)),
      ...parts.map(({ t, from, to }) => {
        const list = t.samples.slice(from, to);
        const where = at;
        at += list.reduce((a, x) => a + x.size, 0);
        return box(
          'traf',
          box('tfhd', u32(0x020020, t.id, t.sound ? 0 : 0x1010000)),
          box('tfdt', u32(0x1000000), u64(list[0]?.at ?? 0)),
          box(
            'trun',
            u32(t.sound ? 0x301 : 0x305, list.length, list.length ? where : 0),
            ...(t.sound ? [] : [u32(0x2000000)]),
            u32(...list.flatMap((x) => [x.lasts, x.size])),
          ),
        );
      }),
    );
  };
  const moof = build(build(0).length + 8);
  const data = parts.flatMap(({ t, from, to }) =>
    t.samples.slice(from, to).map((x, i) => content(t, from + i, x.size)),
  );
  return join(moof, box('mdat', ...data));
}

/**
 * A lesson as Chrome records it: 30 pictures a second, one to start at every second, and a sound every 60 ms, which
 * begins `late` ms after the first picture (before it, if less than 0). Each track counts from its own beginning.
 * `stood`: from then on (s) the sound stood still for so long; its encoder times it by the clock, or (AAC) counts it. And
 * so many pictures more than there is sound for, as when one presses Stop while the last sound is being encoded.
 */
export function chrome(
  seconds: number,
  late = 0,
  { stood = [Infinity, 0], counted = false, more = 0 } = {},
): { bytes: Uint8Array; pieces: Uint8Array[]; video: Made; audio: Made } {
  const video: Made = { id: 1, scale: 30_000, sound: false, samples: [] };
  for (let i = 0; i < seconds * 30 + more; i++)
    // (they come a little unevenly)
    video.samples.push({ at: i * 1000 + (i % 3) * 40, lasts: 0, size: 50 + (i % 7), key: i % 30 === 0 });
  video.samples.forEach((x, i) => (x.lasts = (video.samples[i + 1]?.at ?? x.at + 1000) - x.at));
  const audio: Made = { id: 2, scale: 48_000, sound: true, samples: [] };
  /** when each sound is, as its encoder says: Chrome sorts what it writes by that (ms) */
  const says: number[] = [];
  for (let i = 0; ; i++) {
    const still = i * 0.06 >= stood[0] ? stood[1] * 1000 : 0;
    if (i * 60 + still + late + 60 > seconds * 1000) break;
    audio.samples.push({ at: i * 2880 + (counted ? 0 : still * 48), lasts: 2880, size: 20 + (i % 5), key: true });
    says.push(audio.samples[i].at / 48 + late);
  }
  const pieces = [head([video, audio], true, 'SoundHandler')];
  for (let n = 0, a = 0; n * 30 < video.samples.length; n++) {
    const from = a;
    while (a < audio.samples.length && (n === seconds - 1 || says[a] < (n + 1) * 1000)) a++;
    const pictures = { t: video, from: n * 30, to: Math.min(video.samples.length, (n + 1) * 30) };
    pieces.push(piece(n, [pictures, { t: audio, from, to: a }]));
  }
  return { bytes: join(...pieces), pieces, video, audio };
}
