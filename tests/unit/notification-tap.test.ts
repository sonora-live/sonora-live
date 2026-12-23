// “Mia is knocking”, on an Android phone or tablet: a tap on it leads back to the lesson (public/notify-sw.js, a part of
// the service worker, which is the only one to hear of it there).

import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { expect, it } from 'vitest';

const LESSON = 'https://lesson.test/#ABC234';

/** What a tap does while these pages are open (the one looked at last comes first). */
async function tap(open: string[]): Promise<string[]> {
  const did: string[] = [];
  let heard: (e: object) => void = () => {};
  const clients = {
    matchAll: async (o: { includeUncontrolled?: boolean }) =>
      o.includeUncontrolled ? open.map((url) => ({ url, focus: async () => void did.push(`shows ${url}`) })) : [],
    openWindow: async (url: string) => void did.push(`opens ${url}`),
  };
  const self = { clients, addEventListener: (_: string, f: typeof heard) => (heard = f) };
  runInNewContext(readFileSync('public/notify-sw.js', 'utf8'), { self });
  let done: Promise<unknown> | undefined;
  heard({
    notification: { data: LESSON, close: () => did.push('gone') },
    waitUntil: (p: Promise<unknown>) => (done = p),
  });
  await done;
  return did;
}

it.each([
  ['shows the lesson’s page', ['https://lesson.test/#XYZ789', LESSON], `shows ${LESSON}`],
  [
    'shows the page looked at last when its address has changed',
    ['https://lesson.test/'],
    'shows https://lesson.test/',
  ],
  ['opens the lesson again when its page is gone', [], `opens ${LESSON}`],
])('a tap on the notification %s', async (_, open, does) => {
  expect(await tap(open)).toEqual(['gone', does]);
});
