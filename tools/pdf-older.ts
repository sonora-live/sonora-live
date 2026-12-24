// pdf.js for the browsers that are some years old, as on every iPad that gets no newer system: what the build does for
// them (what the page does: src/media/pdf-older.ts).
import { readFileSync, readdirSync } from 'node:fs';
import { transformWithOxc, type Plugin } from 'vite';
import { hashTree } from './versioning.ts';

const DECODERS = 'node_modules/pdfjs-dist/wasm';

/**
 * The decoders of scanned pages once more in plain JavaScript, for the browsers that cannot run those of
 * src/media/pdf-parts.ts. pdf.js asks for them by their own names, all in one folder. The development server has that
 * folder; the build publishes it, under a name that changes with what is in it.
 */
export function pdfDecoders(): Plugin {
  const folder = `assets/pdf-decoders-${hashTree(DECODERS)}`;
  return {
    name: 'sonora-pdf-decoders',
    config: (_, { command }) => ({
      define: { __PDF_DECODERS__: JSON.stringify(command === 'build' ? `./${folder}/` : `/${DECODERS}/`) },
    }),
    generateBundle() {
      for (const name of readdirSync(DECODERS))
        if (name.endsWith('_nowasm_fallback.js'))
          this.emitFile({ type: 'asset', fileName: `${folder}/${name}`, source: readFileSync(`${DECODERS}/${name}`) });
    },
  };
}

/**
 * pdf.js written so that Safari 15.4 can read it: one `static { }` in a class, and the whole file is a syntax error
 * there. (This file only: our own classes would get slower by it, those of the audio thread too.)
 */
export function olderPdf(): Plugin {
  return {
    name: 'sonora-older-pdf',
    apply: 'build',
    transform: {
      filter: { id: /pdfjs-dist\/legacy\/build\/[^?]*\.mjs/ },
      handler: (code, id) => transformWithOxc(code, id.split('?')[0], { target: ['es2022', 'safari15.4'] }),
    },
  };
}
