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
  const { os, telephoneEcho } = await import('../../src/app/platform.ts');
  return { os, music: musicSafe('auto', telephoneEcho) };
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

describe('a piano beside a Mac, on its speakers', () => {
  const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)';
  const mac = (userAgent: string) => on({ userAgent, platform: 'MacIntel', maxTouchPoints: 0 }, false);
  it('in Safari: the echo cancelling that leaves the piano alone (its own is the telephone’s, as on an iPhone)', async () => {
    const safari = `${MAC} AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15`;
    expect(await mac(safari)).toEqual({ os: 'macos', music: true });
  });
  it('in Chrome: Chrome’s own, which is told to leave the rest alone', async () => {
    const chrome = `${MAC} AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36`;
    expect(await mac(chrome)).toEqual({ os: 'macos', music: false });
  });
});

describe('a link tapped in a messenger opens in a window of that app, without the browser’s address bar', () => {
  const APPLE = 'AppleWebKit/605.1.15 (KHTML, like Gecko)';
  const IPHONE = `Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) ${APPLE}`;
  const PIXEL = 'Mozilla/5.0 (Linux; Android 15; Pixel 8';
  const CHROME = 'AppleWebKit/537.36 (KHTML, like Gecko)';
  it.each([
    [
      'Messenger on Android',
      `${PIXEL}; wv) ${CHROME} Version/4.0 Chrome/143.0.0.0 Mobile Safari/537.36 [FBAN/Orca]`,
      true,
    ],
    ['Chrome on Android', `${PIXEL}) ${CHROME} Chrome/143.0.0.0 Mobile Safari/537.36`, false],
    ['Firefox on Android', 'Mozilla/5.0 (Android 15; Mobile; rv:146.0) Gecko/146.0 Firefox/146.0', false],
    ['Messenger on an iPhone', `${IPHONE} Mobile/22F76 [FBAN/MessengerForiOS;FBAV/500.0]`, true],
    ['Safari on an iPhone', `${IPHONE} Version/18.5 Mobile/15E148 Safari/604.1`, false],
    ['Chrome on an iPhone', `${IPHONE} CriOS/143.0.0.0 Mobile/15E148 Safari/604.1`, false],
    ['a computer', LINUX, false],
  ])('%s', async (_, userAgent, inside) => {
    await on({ userAgent }, true);
    const { insideApp } = await import('../../src/app/platform.ts');
    expect(insideApp()).toBe(inside);
  });

  it('nor is the app on an iPhone’s home screen, which does not name Safari either', async () => {
    await on({ userAgent: `${IPHONE} Mobile/15E148`, standalone: true }, true);
    const { insideApp } = await import('../../src/app/platform.ts');
    expect(insideApp()).toBe(false);
  });
});
