// YouTube's script, asked for again when it did not come; and what a link says (src/app/youtube.ts).

import { afterEach, expect, it, vi } from 'vitest';
import { loadYouTube, youtubeId, youtubeStart } from '../../src/app/youtube.ts';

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

it('a link shared with “Start at” begins at the bar that is meant', () => {
  for (const [link, at] of [
    ['https://youtu.be/dQw4w9WgXcQ?si=abc_t=9&t=83', 83],
    ['youtu.be/dQw4w9WgXcQ?t=83s', 83],
    ['https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=1h2m3s', 3723],
    ['https://www.youtube.com/watch?t=2m&v=dQw4w9WgXcQ', 120],
    ['https://www.youtube.com/embed/dQw4w9WgXcQ?start=5', 5],
    ['https://www.youtube.com/watch?v=dQw4w9WgXcQ#t=40', 40],
    // no time, or none that can be read
    ['https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PL1&index=4', 0],
    ['https://youtu.be/dQw4w9WgXcQ?t=soon', 0],
    ['dQw4w9WgXcQ', 0],
  ] as const) {
    expect(youtubeId(link), link).toBe('dQw4w9WgXcQ');
    expect(youtubeStart(link), link).toBe(at);
  }
  expect(youtubeStart('youtu.be/dQw4w9WgXcQ?t=99999999999999')).toBe(360_000);
});
