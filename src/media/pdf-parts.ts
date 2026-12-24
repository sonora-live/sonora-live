// What pdf.js needs for some PDFs only, and does not bring along: the decoders of scans (CCITT and JBIG2, as most
// scanned scores are, and JPEG 2000: without them such a page stays white, and pdf.js says nothing), the fonts a PDF may
// take for granted, and the tables for Chinese, Japanese and Korean text. Each is fetched when a PDF asks for it.

const urls = import.meta.glob<string>(
  [
    '/node_modules/pdfjs-dist/wasm/{jbig2,openjpeg}.wasm',
    '/node_modules/pdfjs-dist/standard_fonts/*.{pfb,ttf}',
    '/node_modules/pdfjs-dist/cmaps/*.bcmap',
  ],
  { query: '?url&no-inline', import: 'default', eager: true },
);
const byName = new Map(Object.entries(urls).map(([path, url]) => [path.slice(path.lastIndexOf('/') + 1), url]));

/**
 * The same decoders in plain JavaScript, where the browser cannot run those (the one for JPEG 2000 wants what no Safari
 * has yet, so no iPad, nor a Firefox before 145; the other one, what Safari 16.4 brought). pdf.js then asks for them by
 * itself, by name, in this folder (tools/pdf-older.ts).
 */
export const DECODERS = new URL(__PDF_DECODERS__, document.baseURI).href;
const runs = (code: Uint8Array) => typeof WebAssembly === 'object' && WebAssembly.validate(code as BufferSource);

const TRIES = 3;

/** pdf.js's `BinaryDataFactory`, one for each PDF. */
export function partsFor() {
  /** what could not be fetched: pdf.js goes on without it, and leaves the page white where it was needed */
  const missing = new Set<string>();
  const get = async (url: string): Promise<Uint8Array> => {
    for (let i = 1; ; i++) {
      try {
        const r = await fetch(url);
        if (!r.ok) throw new Error(`${r.status}`);
        return new Uint8Array(await r.arrayBuffer());
      } catch (e) {
        if (i === TRIES) throw e;
        await new Promise((r) => setTimeout(r, 400 * i));
      }
    }
  };
  class Parts {
    async fetch({ filename }: { filename: string }): Promise<Uint8Array> {
      const url = byName.get(filename);
      if (!url) throw new Error(`no ${filename} here`);
      try {
        const data = await get(url);
        // (here first, where it is known when it does not arrive: pdf.js would leave the page white without a word)
        if (filename.endsWith('.wasm') && !runs(data))
          await get(DECODERS + filename.replace('.wasm', '_nowasm_fallback.js'));
        missing.delete(filename);
        return data;
      } catch (e) {
        missing.add(filename);
        throw e;
      }
    }
  }
  return { Parts, missing };
}
