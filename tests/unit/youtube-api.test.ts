// YouTube's script, asked for again when it did not come (src/app/youtube.ts).

import { afterEach, expect, it, vi } from 'vitest';
import { loadYouTube } from '../../src/app/youtube.ts';

afterEach(() => vi.unstubAllGlobals());

it('“Try again” asks YouTube again, also when only the second of its two scripts was lost', async () => {
  const asked: { src: string }[] = [];
  const page: { YT?: unknown; onYouTubeIframeAPIReady?: () => void } = {};
  vi.stubGlobal('window', page);
  vi.stubGlobal('document', {
    createElement: () => ({}),
    head: { appendChild: (s: { src: string }) => asked.push(s) },
  });
  void loadYouTube();
  // the first one ran (this is what it does), and the one it loads never comes
  page.YT = { loading: 1, loaded: 0 };
  void loadYouTube();
  expect(asked).toHaveLength(1);
  const again = loadYouTube(true);
  expect(asked).toHaveLength(2);
  // (it does nothing while this is there)
  expect(page.YT).toBeUndefined();
  page.YT = { Player: class {} };
  page.onYouTubeIframeAPIReady!();
  expect(await again).toBe(page.YT);
});
