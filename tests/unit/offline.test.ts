// The app without a network (vite.config.ts, PAGE): the page that the service worker shows, with the code it runs.

import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PAGE } from '../../vite.config.ts';

/** Cache, as the specification has it: a list. put() takes away what is the same and appends; match() gives the first. */
class Pages {
  list: [Request, Response][] = [];
  private same(a: Request, b: Request, o?: CacheQueryOptions): boolean {
    const [x, y] = [new URL(a.url), new URL(b.url)];
    if (o?.ignoreSearch) x.search = y.search = '';
    x.hash = y.hash = '';
    return x.href === y.href;
  }
  async put(asked: Request, page: Response) {
    this.list = this.list.filter(([r]) => !this.same(r, asked));
    this.list.push([asked, page]);
  }
  async match(asked: Request, o?: CacheQueryOptions) {
    return this.list.find(([r]) => this.same(r, asked, o))?.[1].clone();
  }
}

/** an event of a service worker */
class Happened extends Event {
  waitUntil() {}
}

/** the release on the server (null: no network) */
let online: string | null;
beforeEach(() => {
  const pages = new Pages();
  vi.stubGlobal('self', globalThis);
  vi.stubGlobal('registration', { scope: 'https://lesson.example/' });
  vi.stubGlobal('location', new URL('https://lesson.example/sw.js'));
  vi.stubGlobal('caches', {
    open: async () => pages,
    match: (r: Request, o?: CacheQueryOptions) => pages.match(r, o),
  });
  vi.stubGlobal('ExtendableEvent', Happened);
  vi.stubGlobal('FetchEvent', class extends Happened {});
  vi.stubGlobal('fetch', async () => {
    if (online === null) throw new TypeError('offline');
    return new Response(online);
  });
});
afterEach(() => vi.unstubAllGlobals());

it('opened without a network: the last page seen, and not that of an old link of a phone’s camera', async () => {
  const { NetworkFirst } = await import('workbox-strategies');
  const strategy = new NetworkFirst(PAGE);
  const open = async (address: string) => {
    const request = new Request(`https://lesson.example/${address}`);
    const event = new Happened('fetch') as unknown as FetchEvent;
    const [page, done] = strategy.handleAll({ request, event });
    const text = await (await page)!.text();
    await done;
    return text;
  };
  online = 'three weeks ago';
  await open('?cam=abc&of=Clara&by=m1');
  online = 'today';
  await open('');
  online = null;
  for (const address of ['', '?watch', '?cam=xyz', '#ABC234']) expect(await open(address), address).toBe('today');
});
