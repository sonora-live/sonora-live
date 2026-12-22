// How sharp a large canvas may be. A page zoomed in on a sharp screen asks for tens of millions of pixels, four bytes
// each and several layers of them: phones and tablets refuse such a canvas (it stays blank) or close the page.

import { isMobile } from '../app/platform.ts';

/** pixels of one canvas (iOS refuses more than 16.7 million) */
export const MAX_PIXELS = isMobile ? 8e6 : 16e6;

/** Canvas pixels per CSS pixel for a canvas shown w × h: the screen's own, less when that would be too many. */
export function pixelRatio(w: number, h: number, screen = devicePixelRatio, max = MAX_PIXELS): number {
  return Math.min(3, screen || 1, Math.sqrt(max / Math.max(1, w * h)));
}
