import { afterEach, describe, expect, it, vi } from 'vitest';
import { mp3Seconds } from '../../src/media/mp3-length.ts';
import { lengthOf } from '../../src/media/track-length.ts';

/** a piece of an MP3 (44.1 kHz): 26 ms, in so many thousands of bits a second */
const piece = (rate: 32 | 128 | 256) => {
  const b = new Uint8Array(Math.floor((144 * rate * 1000) / 44_100));
  b.set([0xff, 0xfb, { 32: 0x10, 128: 0x90, 256: 0xd0 }[rate]]);
  return b;
};
const PIECE_S = 1152 / 44_100;
const row = (rate: 32 | 128 | 256, seconds: number) =>
  Array.from({ length: Math.round(seconds / PIECE_S) }, () => piece(rate));
const file = (...parts: BlobPart[]) => new Blob(parts, { type: 'audio/mpeg' });

/** a title and a cover picture before the sound */
const tag = (size: number) => {
  const b = new Uint8Array(10 + size).fill(0xff);
  b.set([0x49, 0x44, 0x33, 4, 0, 0, (size >> 21) & 127, (size >> 14) & 127, (size >> 7) & 127, size & 127]);
  return b;
};

/** what a browser makes of it, as Chrome and Firefox do: all of it is as its first pieces are */
function browser(says: number) {
  const asked: string[] = [];
  vi.stubGlobal(
    'Audio',
    class {
      duration = says;
      onloadedmetadata?: () => void;
      set src(url: string) {
        asked.push(url);
        setTimeout(() => this.onloadedmetadata?.());
      }
      removeAttribute() {}
      load() {}
    },
  );
  return asked;
}
afterEach(() => void vi.unstubAllGlobals());

describe('how long a track is', () => {
  it('five minutes that begin with two seconds of silence are five minutes, not twenty', async () => {
    browser(1215);
    const song = file(...row(32, 2), ...row(256, 298));
    expect(await lengthOf(song)).toBeCloseTo(300, 0);
  });

  it('a concert is as long as it is, also when its first minute was loud', async () => {
    browser(600);
    expect(await lengthOf(file(...row(256, 60), ...row(32, 1740)))).toBeCloseTo(1800, 0);
  });

  it('with a title, a cover picture, something odd in the middle and at the end', async () => {
    const odd = new Uint8Array(3000).fill(0x54);
    const song = file(tag(200_000), tag(300), ...row(128, 30), odd, ...row(128, 30), odd);
    expect(await mp3Seconds(song)).toBeCloseTo(60, 0);
  });

  it('cut off in the middle of a piece', async () => {
    const whole = file(...row(128, 10));
    expect(await mp3Seconds(whole.slice(0, whole.size - 100))).toBeCloseTo(10, 0);
  });

  it('any other sound is as long as the browser says', async () => {
    const asked = browser(83);
    // (noise, in which two bytes here and there look like the start of a piece)
    let x = 1;
    const noise = Uint8Array.from({ length: 400_000 }, () => (x = (x * 48_271) % 2_147_483_647) & 255);
    for (const b of [file(noise), file(new Uint8Array(200_000)), file('RIFF'), file()]) {
      expect(await mp3Seconds(b)).toBe(null);
      expect(await lengthOf(b)).toBe(83);
    }
    expect(asked).toHaveLength(4);
  });
});
