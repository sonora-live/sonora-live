// What comes from another program: a file dragged into the window, or something copied.
//
// Left to itself, the browser goes to a file or a link that is dropped: in the middle of a lesson the lesson is gone (or
// behind a new tab). So wherever a file is dropped it is taken, and shared in the chat; and nothing else is, but words
// (or a link) in a place where one writes. The same for a picture that is pasted: a screenshot has no other place to go.

import { signal } from '@preact/signals';
import { useEffect } from 'preact/hooks';
import { t } from '../app/i18n.ts';
import { toast } from '../app/notify.ts';
import { pressedIn, typesText } from './keys.ts';

/** a file is over the window now, and would be taken */
export const dragging = signal(false);

const withFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files');

/** The files that were dropped; a folder is none (it cannot be read as one). */
function filesOf(d: DataTransfer): File[] {
  const things = Array.from(d.items).filter((i) => i.kind === 'file');
  const folder = (i: number) => !!things[i]?.webkitGetAsEntry?.()?.isDirectory;
  const files = Array.from(d.files);
  const taken = files.filter((_, i) => !folder(i));
  if (taken.length < files.length)
    toast({
      kind: 'info',
      title: t('A folder cannot be shared'),
      body: t('Open it, and drop the files that are in it.'),
    });
  return taken;
}

/** While this is on the screen: files dropped anywhere, or pasted, go to `take` (null: nowhere, but the page stays). */
export function useFilesDropped(take: ((files: File[]) => void) | null): void {
  useEffect(() => {
    // something of this page is dragged: a picture in the chat counts as a file, and would be shared a second time by a
    // click that slips
    let ours = false;
    const over = (e: DragEvent) => {
      if (!withFiles(e) && typesText(e.target)) return;
      const taken = !!take && withFiles(e) && !ours;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = taken ? 'copy' : 'none';
      dragging.value = taken;
    };
    const out = (e: DragEvent) => {
      if (!e.relatedTarget) dragging.value = false;
    };
    const drop = (e: DragEvent) => {
      dragging.value = false;
      if (!withFiles(e) && typesText(e.target)) return;
      e.preventDefault();
      if (!take || !withFiles(e) || ours) return;
      const files = filesOf(e.dataTransfer!);
      if (files.length) take(files);
    };
    // (where one writes, it is the text's: the chat's own box takes pictures itself)
    const paste = (e: ClipboardEvent) => {
      const d = e.clipboardData;
      if (!take || e.defaultPrevented || typesText(pressedIn(e)) || !d?.files.length || isWords(d)) return;
      e.preventDefault();
      take(Array.from(d.files));
    };
    const end = () => (ours = false);
    const start = () => {
      ours = true;
      // (what was dragged may have left the page, and its end is told to nobody: while something is dragged, the mouse
      // is not told to move)
      window.addEventListener('pointermove', end, { once: true });
    };
    window.addEventListener('dragstart', start);
    window.addEventListener('dragend', end);
    window.addEventListener('dragover', over);
    window.addEventListener('dragleave', out);
    window.addEventListener('drop', drop);
    window.addEventListener('paste', paste);
    return () => {
      dragging.value = false;
      window.removeEventListener('dragstart', start);
      window.removeEventListener('dragend', end);
      window.removeEventListener('pointermove', end);
      window.removeEventListener('dragover', over);
      window.removeEventListener('dragleave', out);
      window.removeEventListener('drop', drop);
      window.removeEventListener('paste', paste);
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
