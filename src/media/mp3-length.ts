// How long an MP3 is, counted. An MP3 is a row of short pieces (frames) of 1152 samples, or 576; how long it is stands
// nowhere, unless whoever made it wrote it into the first of them. Where that is missing (a file that was cut, or kept
// from a stream), browsers go by how large the first pieces are: with a second of silence at the start, which takes
// hardly any room, five minutes were twenty, and the track was refused as too long.

/** thousands of bits a second, by the number in the head of a frame (0: not said; 15: not allowed) */
const RATES = [
  [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
  [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
];
const HERTZ = [44_100, 48_000, 32_000];

/** as much of the file as is read at a time */
const CHUNK = 1 << 20;
/** no sound within this of where it should begin: it is no MP3 */
const LOOK = 1 << 16;

interface Frame {
  bytes: number;
  samples: number;
  hertz: number;
}

/** The frame that begins at `i` (null: none does). */
function frameAt(b: Uint8Array, i: number): Frame | null {
  if (b[i] !== 0xff || (b[i + 1] & 0xe6) !== 0xe2) return null;
  // (3: the usual kind; 2: with half as many samples a second; 0: a quarter; 1: there is none)
  const kind = (b[i + 1] >> 3) & 3;
  const rate = RATES[kind === 3 ? 1 : 0][b[i + 2] >> 4];
  const hertz = HERTZ[(b[i + 2] >> 2) & 3] / (kind === 3 ? 1 : kind === 2 ? 2 : 4);
  if (kind === 1 || !rate || !hertz) return null;
  const samples = kind === 3 ? 1152 : 576;
  const bytes = Math.floor(((samples / 8) * rate * 1000) / hertz) + ((b[i + 2] >> 1) & 1);
  return { bytes, samples, hertz };
}

/** Three in a row, as nothing but an MP3 has them. */
function begins(b: Uint8Array, i: number): Frame | null {
  const first = frameAt(b, i);
  for (let f = first, n = 0; f && n < 2; n++) {
    f = frameAt(b, (i += f.bytes));
    if (f?.hertz !== first!.hertz) return null;
  }
  return first;
}

/** Where the sound may begin: after the title, the cover picture and the like. */
async function afterTags(blob: Blob): Promise<number> {
  for (let at = 0; ;) {
    const b = new Uint8Array(await blob.slice(at, at + 10).arrayBuffer());
    if (b.length < 10 || String.fromCharCode(b[0], b[1], b[2]) !== 'ID3') return at;
    at += 10 + ((b[6] << 21) | (b[7] << 14) | (b[8] << 7) | b[9]) + (b[5] & 0x10 ? 10 : 0);
  }
}

/** An MP3's length in seconds (null: this is not one). */
export async function mp3Seconds(blob: Blob): Promise<number | null> {
  let at = await afterTags(blob);
  const last = at + LOOK;
  let b = new Uint8Array(0);
  let from = 0;
  let first: Frame | null = null;
  let samples = 0;
  while (at + 4 <= blob.size) {
    if (at + 4 > from + b.length) {
      from = at;
      b = new Uint8Array(await blob.slice(at, at + CHUNK).arrayBuffer());
    }
    const f: Frame | null = first ? frameAt(b, at - from) : begins(b, at - from);
    if (f && f.hertz === (first ??= f).hertz) {
      samples += f.samples;
      at += f.bytes;
    } else if (!first && at > last) return null;
    // (something else in between, or a damaged piece: from the next good one)
    else at++;
  }
  return first && samples / first.hertz;
}
