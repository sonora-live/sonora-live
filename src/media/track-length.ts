// How long a backing track may be. It is played from memory, decoded: 48,000 samples a second, two channels, four
// bytes each, about 23 MB a minute, and twice that for a moment, while the decoded sound is handed to the player. A
// file of 100 MB can hold hours of MP3 (gigabytes once decoded): the browser would close the page in the middle of
// the lesson.
//
//   phones and tablets, computers with 4 GB or less:  15 minutes (345 MB, 690 MB for a moment)
//   other computers:                                  40 minutes (920 MB, 1.8 GB for a moment)

import { isMobile } from '../app/platform.ts';
import { mp3Seconds } from './mp3-length.ts';

export function maxTrackMinutes(mobile: boolean, memoryGB: number | undefined): number {
  return mobile || (memoryGB ?? 8) <= 4 ? 15 : 40;
}

export const MAX_TRACK_MINUTES = maxTrackMinutes(
  isMobile,
  typeof navigator === 'undefined' ? undefined : (navigator as { deviceMemory?: number }).deviceMemory,
);

/** no answer after this: the length is not known, and the track is opened anyway */
const GIVE_UP_MS = 1500;
const known = new WeakMap<Blob, Promise<number | null>>();

/** A sound file's length in seconds, without decoding it (null: not known). */
export function lengthOf(blob: Blob): Promise<number | null> {
  let l = known.get(blob);
  if (!l) known.set(blob, (l = mp3Seconds(blob).then((s) => s ?? told(blob))));
  return l;
}

/** What the browser says after the file's first bytes. */
function told(blob: Blob): Promise<number | null> {
  return new Promise((resolve) => {
    if (typeof Audio === 'undefined') return resolve(null);
    const el = new Audio();
    const url = URL.createObjectURL(blob);
    const done = (s: number | null) => {
      clearTimeout(timer);
      el.onloadedmetadata = el.onerror = null;
      el.removeAttribute('src');
      el.load();
      URL.revokeObjectURL(url);
      resolve(s);
    };
    const timer = setTimeout(() => done(null), GIVE_UP_MS);
    el.onloadedmetadata = () => done(Number.isFinite(el.duration) && el.duration > 0 ? el.duration : null);
    el.onerror = () => done(null);
    el.preload = 'metadata';
    el.src = url;
  });
}
