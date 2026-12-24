// What stands for someone whose picture is not there: the first sign of their name.

/** The first sign of a word as one reads it: a flag, or a letter with its accent beside it, is one sign made of several. */
export function firstSign(word: string): string {
  const w = word.trim();
  const sign = typeof Intl.Segmenter === 'function' ? [...new Intl.Segmenter().segment(w)][0]?.segment : [...w][0];
  return (sign ?? '').toUpperCase();
}

/** Of the first and the last name. */
export function initials(name: string): string {
  const parts = name.trim().split(/\s+/);
  return firstSign(parts[0]) + (parts.length > 1 ? firstSign(parts[parts.length - 1]) : '') || '?';
}
