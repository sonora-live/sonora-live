import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => vi.unstubAllGlobals());

describe('the link of the room', () => {
  it('to watch: when it cannot be copied, the one shown to copy by hand is the one to watch too', async () => {
    vi.stubGlobal('location', { origin: 'https://example.org', pathname: '/' });
    vi.stubGlobal('navigator', { language: 'en' });
    vi.stubGlobal('document', {
      createElement: () => ({ style: {}, select: () => {}, remove: () => {} }),
      body: { appendChild: () => {} },
      execCommand: () => false,
      documentElement: {},
      addEventListener: () => {},
    });
    const { copyLink } = await import('../../src/ui/share.ts');
    const { toasts } = await import('../../src/app/notify.ts');
    await copyLink('abcdefghi', true);
    expect(toasts.value.at(-1)?.body).toBe('https://example.org/?watch#abcdefghi');
  });
});
