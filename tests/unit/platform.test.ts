// Which device it is, when it does not say so (src/app/platform.ts).

import { afterEach, describe, expect, it, vi } from 'vitest';
import { musicSafe } from '../../src/media/mic-plan.ts';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

const LINUX = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36';

async function on(navigator: object, finger: boolean) {
  vi.stubGlobal('navigator', navigator);
  vi.stubGlobal('matchMedia', (q: string) => ({ matches: q === '(pointer: coarse)' && finger }));
  const { os, isMobile } = await import('../../src/app/platform.ts');
  return { os, music: musicSafe('auto', isMobile) };
}

describe('a tablet that calls itself a computer', () => {
  // (Chrome asks for the desktop site on large tablets, as it comes)
  it('an Android tablet in Chrome: the echo cancelling that leaves the piano alone, and its two cameras', async () => {
    const tablet = { userAgent: LINUX, userAgentData: { platform: 'Linux', mobile: false }, maxTouchPoints: 5 };
    expect(await on(tablet, true)).toEqual({ os: 'android', music: true });
    vi.resetModules();
    expect(await on({ userAgent: LINUX, maxTouchPoints: 5 }, true)).toEqual({ os: 'android', music: true });
  });

  it('an iPad', async () => {
    const ipad = {
      userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)',
      platform: 'MacIntel',
      maxTouchPoints: 5,
    };
    expect(await on(ipad, true)).toEqual({ os: 'ios', music: true });
  });

  it('a laptop with Linux stays one, with a touch screen too', async () => {
    const laptop = { userAgent: LINUX, userAgentData: { platform: 'Linux', mobile: false }, maxTouchPoints: 10 };
    expect(await on(laptop, false)).toEqual({ os: 'linux', music: false });
    vi.resetModules();
    expect(await on({ ...laptop, maxTouchPoints: 0 }, false)).toEqual({ os: 'linux', music: false });
  });
});
