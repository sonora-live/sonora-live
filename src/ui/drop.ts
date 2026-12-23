// What comes from another program: a file dragged into the window, or something copied.
//
// Left to itself, the browser goes to a file that is dropped: in the middle of a lesson the lesson is gone (or behind a
// new tab). So wherever it is dropped it is taken, and shared in the chat.

import { signal } from '@preact/signals';
import { useEffect } from 'preact/hooks';

/** a file is over the window now, and would be taken */
export const dragging = signal(false);

const withFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files');

/** While this is on the screen: files dropped anywhere go to `take` (null: nowhere, but the page stays). */
export function useFilesDropped(take: ((files: FileList) => void) | null): void {
  useEffect(() => {
    const over = (e: DragEvent) => {
      // (words dragged into the message box are the browser's own business)
      if (!withFiles(e)) return;
      e.preventDefault();
      e.dataTransfer!.dropEffect = take ? 'copy' : 'none';
      dragging.value = !!take;
    };
    const out = (e: DragEvent) => {
      if (!e.relatedTarget) dragging.value = false;
    };
    const drop = (e: DragEvent) => {
      dragging.value = false;
      if (!withFiles(e)) return;
      e.preventDefault();
      if (e.dataTransfer!.files.length) take?.(e.dataTransfer!.files);
    };
    window.addEventListener('dragover', over);
    window.addEventListener('dragleave', out);
    window.addEventListener('drop', drop);
    return () => {
      dragging.value = false;
      window.removeEventListener('dragover', over);
      window.removeEventListener('dragleave', out);
      window.removeEventListener('drop', drop);
    };
  }, [!take]);
}

/** What was copied is words: an office program puts a picture of them beside them. (A file copied in the Finder brings
 * its name along: it is the file that is meant.) */
export function isWords(d: Pick<DataTransfer, 'files' | 'getData'>): boolean {
  const text = d.getData('text/plain').trim();
  const [only, more] = Array.from(d.files);
  return !!text && !!only && !more && /^image\/(png|bmp|tiff)$/.test(only.type) && text !== only.name;
}
