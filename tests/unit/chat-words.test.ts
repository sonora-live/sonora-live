import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { settings } from '../../src/app/settings.ts';
import { clock, lang, LANGUAGES, loadLang } from '../../src/app/i18n.ts';
import { emojiData, pickerWords } from '../../src/ui/emoji.ts';

afterEach(() => {
  settings.value = { ...settings.peek(), language: 'en' };
});

describe('the emoji picker', () => {
  it('finds emoji by their names in every language of the app', () => {
    for (const { value } of LANGUAGES) {
      const file = emojiData(value).split('?')[0].replace(/^\//, 'public/');
      const list = JSON.parse(readFileSync(file, 'utf8')) as { emoji: string; annotation: string; tags: string[] }[];
      expect(list.length, value).toBeGreaterThan(1500);
      expect(list.find((e) => e.emoji === '🎹')?.annotation, value).toBeTruthy();
    }
  });

  it('speaks each of them', async () => {
    const search = await Promise.all(
      LANGUAGES.map(async ({ value }) => (await pickerWords(value))?.searchLabel ?? 'Search'),
    );
    expect(new Set(search).size).toBeGreaterThan(4);
  });
});

describe('the time of a message', () => {
  it('is written as in the language in use', async () => {
    const at = new Date(2026, 0, 5, 15, 7).getTime();
    settings.value = { ...settings.peek(), language: 'en' };
    expect(clock(at)).toMatch(/^03:07.PM$/);
    await loadLang('fr');
    settings.value = { ...settings.peek(), language: 'fr' };
    expect(lang.value).toBe('fr');
    expect(clock(at)).toBe('15:07');
  });

  it('that makes no sense leaves the chat standing', () => {
    expect(clock(Number.NaN)).toBe('');
    expect(clock(-Infinity)).toBe('');
  });
});
