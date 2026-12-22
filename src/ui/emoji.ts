// What the emoji picker says and searches in, by language: its own words, and the names of the emoji (public/emoji,
// one file per language, from emoji-picker-element-data). Loaded when the picker opens.

import type { I18n } from 'emoji-picker-element/shared';
import versions from 'virtual:sonora-assets';
import type { Lang } from '../app/i18n.ts';

const WORDS: Record<Exclude<Lang, 'en'>, () => Promise<{ default: I18n }>> = {
  fr: () => import('emoji-picker-element/i18n/fr'),
  es: () => import('emoji-picker-element/i18n/es'),
  de: () => import('emoji-picker-element/i18n/de'),
  it: () => import('emoji-picker-element/i18n/it'),
  pt: () => import('emoji-picker-element/i18n/pt_BR'),
};

/** The picker's own words (undefined: English, which it has). */
export async function pickerWords(l: Lang): Promise<I18n | undefined> {
  return l === 'en' ? undefined : (await WORDS[l]()).default;
}

/** Where the emoji and their names are, in this language. */
export function emojiData(l: Lang): string {
  const v = versions.emoji[l];
  return `${import.meta.env.BASE_URL}emoji/${l}.json${v ? `?v=${v}` : ''}`;
}
