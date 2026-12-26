// The room's link, copied or shown (src/ui/share.ts).

import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from './support/app.ts';

afterEach(() => {
  App.over();
  vi.unstubAllGlobals();
});

describe('the link of the room', () => {
  it('to watch: when it cannot be copied, the one shown to copy by hand is the one to watch too', async () => {
    const ana = await new App().open('Ana');
    await ana.page.run(async () => {
      Object.assign(window, { matchMedia: () => ({ matches: false, addEventListener: () => {} }) });
      Object.assign(document, {
        createElement: () => ({ style: {}, select: () => {}, remove: () => {} }),
        body: { appendChild: () => {} },
        execCommand: () => false,
      });
      const { copyLink } = await import('../../src/ui/share.ts');
      const { toasts } = await import('../../src/app/notify.ts');
      await copyLink('abcdefghi', true);
      expect(toasts.value.at(-1)?.body).toBe('https://lesson.test/?watch#abcdefghi');
    });
  });
});
