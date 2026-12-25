// A photo of a page opened as the score, the right way up (src/media/pdf.ts).

import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

const safari = (version: string) =>
  `Mozilla/5.0 (iPhone; CPU iPhone OS ${version.replace('.', '_')} like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/${version} Mobile/15E148 Safari/604.1`;

/** what the photo is made a picture from when it is opened, or saved: the file, or an <img>, which every browser turns
 * upright */
async function madeFrom(userAgent: string, more: object = {}, saved = false): Promise<string> {
  let from = '';
  class Picture {
    src = '';
    decode = async () => {};
  }
  vi.stubGlobal('navigator', { userAgent });
  vi.stubGlobal('Image', Picture);
  vi.stubGlobal('createImageBitmap', async (x: unknown) => (from = x instanceof Picture ? 'img' : 'file'));
  for (const [name, x] of Object.entries(more)) vi.stubGlobal(name, x);
  const photo = new Blob(['a photo'], { type: 'image/jpeg' });
  const { decoded } = await import('../../src/media/pdf.ts');
  const { exportAnnotated } = await import('../../src/media/pdf-export.ts');
  // (there is no page here to draw it on: it ends once the picture is made)
  if (saved) await exportAnnotated(photo, 'Page 1.jpg', []).catch(() => {});
  else await decoded(photo);
  return from;
}

it('a photo of a page opened on an older iPhone does not lie on its side', async () => {
  expect(await madeFrom(safari('15.8'))).toBe('img');
});

it('nor in the PDF it is saved in, with what was written on it', async () => {
  expect(await madeFrom(safari('15.8'), {}, true)).toBe('img');
});

it('elsewhere the browser does it by itself, beside the page', async () => {
  expect(await madeFrom(safari('18.5'), { OffscreenCanvas: class {} })).toBe('file');
  expect(await madeFrom('Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0')).toBe('file');
});
