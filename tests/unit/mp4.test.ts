// A recording as MediaRecorder writes it in an MP4 (a second at a time), and what the app makes of it: a file that every
// player shows the length of and can move in, with sound and picture in time.

import { describe, expect, it } from 'vitest';
import { plainMp4 } from '../../src/media/mp4.ts';
import type { Late } from '../../src/media/sound-clock.ts';
import { chrome, content, head, join, piece, str, type Made } from './support/mp4.ts';

// ------------------------------------------------------------------------------------------------ the file, as a player reads it

interface Played {
  sound: boolean;
  /** its length, as its own head says (s) */
  length: number;
  /** of each sample, when it begins (s, as shown), how long it lasts, and what is in it */
  samples: { at: number; lasts: number; data: Uint8Array; key: boolean }[];
}

/** The way every player since QuickTime reads it: from the head alone. */
function play(f: Uint8Array): { boxes: string[]; length: number; tracks: Played[] } {
  const v = new DataView(f.buffer, f.byteOffset, f.length);
  type B = { type: string; body: number; end: number };
  const inside = (from: number, to: number): B[] => {
    const out: B[] = [];
    for (let at = from; at < to; at = out.at(-1)!.end) {
      const size = v.getUint32(at);
      const body = at + (size === 1 ? 16 : 8);
      const type = String.fromCharCode(...f.subarray(at + 4, at + 8));
      out.push({ type, body, end: at + (size === 1 ? Number(v.getBigUint64(at + 8)) : size) });
    }
    return out;
  };
  const find = (b: B, ...path: string[]): B | undefined =>
    path.reduce<B | undefined>((b, type) => b && inside(b.body, b.end).find((x) => x.type === type), b);
  const list = (b: B | undefined, from: number, to = Infinity) => {
    const out: number[] = [];
    for (let at = b ? b.body + from : 0; b && at < Math.min(b.end, b.body + to); at += 4) out.push(v.getUint32(at));
    return out;
  };
  const top = inside(0, f.length);
  const moov = top.find((b) => b.type === 'moov')!;
  const time = (b: B) =>
    v.getUint8(b.body)
      ? [v.getUint32(b.body + 20), Number(v.getBigUint64(b.body + 24))]
      : [v.getUint32(b.body + 12), v.getUint32(b.body + 16)];
  const [scale, length] = time(find(moov, 'mvhd')!);
  const tracks = inside(moov.body, moov.end)
    .filter((b) => b.type === 'trak')
    .map((trak): Played => {
      const [ticks, long] = time(find(trak, 'mdia', 'mdhd')!);
      const stbl = find(trak, 'mdia', 'minf', 'stbl')!;
      const sizes = list(find(stbl, 'stsz'), 12);
      const pairs = list(find(stbl, 'stts'), 8);
      const lasts = pairs.flatMap((n, i) => (i % 2 ? [] : Array<number>(n).fill(pairs[i + 1])));
      const places = list(find(stbl, 'stco'), 8);
      const runs = list(find(stbl, 'stsc'), 8);
      const starts = find(stbl, 'stss') && new Set(list(find(stbl, 'stss'), 8));
      const edits = list(find(trak, 'edts', 'elst'), 8);
      let nothing = 0;
      let from = 0;
      for (let i = 0; i < edits.length; i += 3)
        if (edits[i + 1] === 0xffffffff) nothing += edits[i] / scale;
        else from = edits[i + 1] / ticks;
      const samples: Played['samples'] = [];
      let at = 0;
      places.forEach((place, c) => {
        let many = 0;
        for (let r = 0; r < runs.length && runs[r] <= c + 1; r += 3) many = runs[r + 1];
        for (let k = 0; k < many; k++) {
          const i = samples.length;
          const data = f.slice(place, (place += sizes[i]));
          samples.push({
            at: at / ticks - from + nothing,
            lasts: lasts[i] / ticks,
            data,
            key: starts?.has(i + 1) ?? true,
          });
          at += lasts[i];
        }
      });
      expect(samples).toHaveLength(sizes.length);
      expect(at).toBe(long);
      return { sound: list(find(trak, 'mdia', 'hdlr'), 8, 12)[0] === 0x736f756e, length: long / ticks, samples };
    });
  return { boxes: top.map((b) => b.type), length: length / scale, tracks };
}

const made = async (bytes: Uint8Array, late?: Late) => {
  const got = await plainMp4(new Blob([bytes as BlobPart], { type: 'video/mp4' }), late);
  return got && { ...play(new Uint8Array(await got.file.arrayBuffer())), sounds: got.sounds, type: got.file.type };
};

/** How far each sound is from where it was, counted from the pictures of the lesson (ms): the middle one. */
function offBy(tracks: Played[], late: number): number {
  const [video, audio] = tracks;
  // (the picture of the tenth second is where the lesson was ten seconds old)
  const picture = video.samples[300].at - 10;
  const off = audio.samples.slice(170).map((x, i) => x.at - picture - ((i + 170) * 0.06 + late / 1000));
  return off.sort((a, b) => a - b)[off.length >> 1] * 1000;
}

// ------------------------------------------------------------------------------------------------------------------ the tests

describe('a recording Chrome made', () => {
  it('has its length and a list of all that is in it, in its head, as every player wants', async () => {
    const { bytes, video, audio } = chrome(12);
    const f = (await made(bytes))!;
    expect(f.boxes).toEqual(['ftyp', 'moov', 'mdat']);
    expect(f.type).toBe('video/mp4');
    expect(f.length).toBeGreaterThan(11.9);
    expect(f.length).toBeLessThan(12.1);
    expect(f.sounds).toBe(audio.samples.length);
    [video, audio].forEach((t, k) => {
      const { samples } = f.tracks[k];
      expect(samples.map((x) => x.data)).toEqual(t.samples.map((x, i) => content(t, i, x.size)));
      expect(samples.map((x) => x.key)).toEqual(t.samples.map((x) => x.key));
    });
    // (each at its time, but for the few pictures at the start that go by faster)
    const off = f.tracks[0].samples.map((x, i) => x.at - video.samples[i].at / 30_000);
    expect(Math.max(...off.slice(5)) - Math.min(...off.slice(5))).toBeLessThan(1e-6);
    expect(f.tracks[1].samples.map((x) => Math.round(x.at * 48_000))).toEqual(audio.samples.map((x) => x.at));
  });

  it.each([0, 30, 180, 560, 950, -40, -400, -900])(
    'started as one enters, with the sound %i ms after the picture: they are in time all the same',
    async (late) => {
      const f = (await made(chrome(40, late).bytes))!;
      expect(Math.abs(offBy(f.tracks, late))).toBeLessThan(12);
      // nothing is lost, nothing goes backwards
      expect(f.tracks[0].samples).toHaveLength(1200);
      expect(Math.min(...f.tracks[0].samples.map((x) => x.lasts))).toBeGreaterThan(0.007);
    },
  );

  it('ends in the middle of a piece, where the tab was closed: all before that is there', async () => {
    const { bytes, pieces } = chrome(5);
    const f = (await made(bytes.slice(0, bytes.length - 900)))!;
    expect(f.tracks[0].samples.length).toBeGreaterThanOrEqual(120);
    expect(f.length).toBeGreaterThan(3.9);
    // in the lists of a piece
    const upTo = pieces.slice(0, 4).reduce((n, p) => n + p.length, 0);
    const g = (await made(bytes.slice(0, upTo + 100)))!;
    expect(g.tracks[0].samples).toHaveLength(90);
    // (and with nothing but its head, there is nothing to make)
    expect(await made(pieces[0])).toBeNull();
  });

  it.each([
    ['one pressed Stop just after a new piece had begun, before its first sound was encoded', { more: 3 }],
    ['the sound stood still for a moment, or for longer than a piece, as in a call', { stood: [4.2, 2.5] }],
  ])('%s: it is an ordinary file all the same', async (_, o) => {
    const { bytes, video, audio } = chrome(9, 180, o);
    const f = (await made(bytes))!;
    expect(f.tracks.map((t) => t.samples.length)).toEqual([video.samples.length, audio.samples.length]);
    // (and what follows the pause is where it was)
    const [pictures, sounds] = f.tracks.map((t) => t.samples);
    const off =
      sounds.at(-1)!.at - audio.samples.at(-1)!.at / 48_000 - (pictures[200].at - video.samples[200].at / 30_000);
    expect(Math.abs(off - 0.18)).toBeLessThan(0.02);
  });

  it('its sound stood still (headphones pulled out) and is AAC, which is counted, not timed: all after it is in time', async () => {
    const [from, long] = [10, 0.7];
    const { bytes, video, audio } = chrome(30, 180, { stood: [from, long], counted: true });
    const late: Late = [
      [from * 1000, 0],
      [from * 1000, long * 1000],
    ];
    const off = (f: Awaited<ReturnType<typeof made>>, s: number) => {
      const [pictures, sounds] = f!.tracks.map((t) => t.samples);
      const n = Math.round(s / 0.06);
      const really = n * 0.06 + (n * 0.06 > from ? long : 0) + 0.18;
      return sounds[n].at - really - (pictures[600].at - video.samples[600].at / 30_000);
    };
    const f = await made(bytes, late);
    for (const s of [2, 9.5, 11, 20, 28]) expect(Math.abs(off(f, s)), `after ${s} s`).toBeLessThan(0.02);
    expect(f!.tracks[1].samples).toHaveLength(audio.samples.length);
    // (without knowing of it, it would be this much too early)
    expect(off(await made(bytes), 20)).toBeCloseTo(-long, 1);
  });

  it('without a sound in it is known as such', async () => {
    const { video } = chrome(2);
    const f = join(head([video], true, 'VideoHandler'), piece(0, [{ t: video, from: 0, to: 60 }]));
    expect((await made(f))!.sounds).toBe(0);
  });

  it('with something in it that is no part of it is left as it is', async () => {
    const { pieces } = chrome(3);
    expect(await made(join(pieces[0], pieces[1], str('something else, not a box'), pieces[2]))).toBeNull();
    expect(await made(str('ftyp soun A_OPUS 1 2 3 4 end'))).toBeNull();
    expect(await made(new Uint8Array())).toBeNull();
  });
});

describe('a recording Safari made', () => {
  const video: Made = { id: 1, scale: 600, sound: false, samples: [] };
  for (let i = 0; i < 90; i++) video.samples.push({ at: i * 20, lasts: 20, size: 40, key: i % 30 === 0 });
  /** AAC: the encoder's first 2112 samples are its own, and the file says so */
  const audio: Made = { id: 2, scale: 48_000, sound: true, samples: [] };
  for (let i = 0; i < 140; i++) audio.samples.push({ at: i * 1024, lasts: 1024, size: 30, key: true });

  it('keeps what it says of where its sound begins', async () => {
    const f = join(
      head([audio], false, 'Core Media Audio', 2112),
      ...[0, 47, 94].map((from, n) => piece(n, [{ t: audio, from, to: Math.min(140, from + 47) }])),
    );
    const { tracks, length } = (await made(f))!;
    expect(tracks[0].samples[0].at).toBeCloseTo(-2112 / 48_000, 6);
    expect(length).toBeCloseTo((140 * 1024 - 2112) / 48_000, 2);
  });

  it('a track that begins later than the other does so still, and nothing else is moved', async () => {
    for (const x of audio.samples) x.at += 24_000;
    const f = join(
      head([video, audio], false, 'Core Media Audio'),
      piece(0, [
        { t: video, from: 0, to: 45 },
        { t: audio, from: 0, to: 70 },
      ]),
      piece(1, [
        { t: video, from: 45, to: 90 },
        { t: audio, from: 70, to: 140 },
      ]),
    );
    const { tracks } = (await made(f))!;
    expect(tracks[1].samples[0].at).toBeCloseTo(0.5, 2);
    expect(tracks[0].samples.map((x) => Math.round(x.at * 600))).toEqual(video.samples.map((x) => x.at));
  });
});
