// What a teacher who works in another window is told of (src/app/notify.ts).

import { afterEach, beforeEach, expect, it, vi } from 'vitest';

let hidden = true;
let turned: () => void = () => {};
/** what the system still lists */
let listed: Note[] = [];
class Note {
  static permission = 'granted';
  onclick: (() => void) | null = null;
  constructor(
    readonly title: string,
    readonly how: NotificationOptions & { renotify?: boolean },
  ) {
    listed = [...listed.filter((n) => n.how.tag !== how.tag), this];
  }
  close() {
    listed = listed.filter((n) => n !== this);
  }
}

beforeEach(() => {
  hidden = true;
  listed = [];
  vi.resetModules();
  vi.stubGlobal('Notification', Note);
  vi.stubGlobal('window', { Notification: Note, focus() {} });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {} }));
  vi.stubGlobal('document', {
    title: '',
    documentElement: {},
    get hidden() {
      return hidden;
    },
    addEventListener: (type: string, f: () => void) => type === 'visibilitychange' && (turned = f),
  });
});
afterEach(() => vi.unstubAllGlobals());

it('the second student is announced as the first one was, though the first one’s notification is still there', async () => {
  const { systemNotify } = await import('../../src/app/notify.ts');
  systemNotify('Leo joined your lesson', '', 'join');
  systemNotify('Mia joined your lesson', '', 'join');
  // (a system puts one in the place of another without a sound, unless it is told to)
  expect(listed.map((n) => [n.title, n.how.renotify])).toEqual([['Mia joined your lesson', true]]);
});

it('on an iPhone, in the app on the home screen: from the service worker, the only place it shows one from', async () => {
  const said: string[] = [];
  vi.stubGlobal('navigator', {
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)',
    serviceWorker: { ready: Promise.resolve({ showNotification: async (title: string) => void said.push(title) }) },
  });
  vi.stubGlobal('location', { href: '' });
  const { systemNotify } = await import('../../src/app/notify.ts');
  systemNotify('Leo joined your lesson', '', 'join');
  await vi.waitFor(() => expect(said).toEqual(['Leo joined your lesson']));
  expect(listed).toEqual([]);
});

it('whoever is back at the lesson finds nothing old among the system’s notifications', async () => {
  const { systemNotify } = await import('../../src/app/notify.ts');
  systemNotify('Someone is knocking', '', 'knock');
  systemNotify('Leo', 'I am late', 'chat');
  hidden = false;
  turned();
  expect(listed).toEqual([]);
});
