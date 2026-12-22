import { afterEach, expect, it, vi } from 'vitest';

const net = vi.hoisted(() => ({ up: false }));
vi.mock('../../src/app/fr.ts', () => ({
  get FR() {
    if (!net.up) throw new Error('offline');
    return { Settings: 'Réglages' };
  },
}));

afterEach(() => vi.useRealTimers());

it('a language that could not load at first is there soon after the connection is', async () => {
  vi.useFakeTimers();
  const { lang, langReady, loadLang, t } = await import('../../src/app/i18n.ts');
  await langReady;
  lang.value = 'fr';
  await loadLang('fr');
  expect(t('Settings')).toBe('Settings');
  await vi.advanceTimersByTimeAsync(15_000);
  net.up = true;
  await vi.advanceTimersByTimeAsync(15_000);
  expect(t('Settings')).toBe('Réglages');
});
