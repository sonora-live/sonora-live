import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { hasBuiltInTurn, iceServers, relayIncomplete } from '../../src/net/ice.ts';
import { NO_TURN, scramble, unscramble } from '../../src/net/scramble.ts';

afterEach(() => vi.unstubAllGlobals());

const built = {
  urls: 'turn:free.relay.example:3478?transport=udp,turn:free.relay.example:3478?transport=tcp',
  username: 'u1',
  credential: 'p1-secret-password',
  api: 'https://api.relay.example/credentials?apiKey=k-secret-key',
};

describe('ICE servers', () => {
  it('keeps the relays of the credentials endpoint in reserve: a lesson the fixed one can carry takes nothing of them', async () => {
    const asked = vi.fn(async () =>
      Response.json([
        { urls: 'turn:fallback.relay.example:80', username: 'u2', credential: 'p2' },
        { urls: 'turns:fallback.relay.example:443?transport=tcp', username: 'u2', credential: 'p2' },
      ]),
    );
    vi.stubGlobal('fetch', asked);
    const relays = (list: RTCIceServer[]) => list.flatMap((s) => [s.urls].flat()).filter((u) => /^turns?:/.test(u));
    const fixed = ['turn:free.relay.example:3478?transport=udp', 'turn:free.relay.example:3478?transport=tcp'];
    const fallback = ['turn:fallback.relay.example:80', 'turns:fallback.relay.example:443?transport=tcp'];
    vi.stubGlobal(
      'RTCPeerConnection',
      class {
        setConfiguration() {}
      },
    );
    const { servers: list, reserve } = await iceServers(null, built);
    expect([relays(list), asked.mock.calls.length]).toEqual([fixed, 0]);
    expect(relays(await reserve!())).toEqual(fallback);
    // (alone, they are no reserve)
    const alone = await iceServers(null, { ...built, urls: '' });
    expect([relays(alone.servers), alone.reserve]).toEqual([fallback, undefined]);
    // a browser that takes no other relays later on gets them all at once, the fixed one first
    vi.stubGlobal('RTCPeerConnection', class {});
    const old = await iceServers(null, built);
    expect([relays(old.servers), old.reserve]).toEqual([[...fixed, ...fallback], undefined]);
    expect(list.find((s) => [s.urls].flat().some((u) => u.includes('free.relay')))).toMatchObject({
      username: 'u1',
      credential: 'p1-secret-password',
    });
    expect(hasBuiltInTurn(built)).toBe(true);
  });

  describe('the credentials endpoint', () => {
    const relay = [{ urls: 'turn:relay.example:80', username: 'u', credential: 'p' }];
    let at = 0;
    /** a page with nothing remembered of the endpoint: every test asks another one */
    const page = () => ({ ...NO_TURN, api: `https://api.relay.example/${++at}` });
    const relays = async (b: typeof NO_TURN) =>
      (await iceServers(null, b)).servers.filter((s) => String(s.urls).startsWith('turn')).length;

    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it('is asked once for all the connections made in half an hour, also when they start together', async () => {
      const asked = vi.fn(async () => Response.json(relay));
      vi.stubGlobal('fetch', asked);
      const b = page();
      expect(await Promise.all([relays(b), relays(b), relays(b)])).toEqual([1, 1, 1]);
      await vi.advanceTimersByTimeAsync(29 * 60_000);
      expect(await relays(b)).toBe(1);
      expect(asked).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(2 * 60_000);
      expect(await relays(b)).toBe(1);
      expect(asked).toHaveBeenCalledTimes(2);
    });

    it('that failed once is asked again soon: the lesson is not without a relay for half an hour', async () => {
      let works = false;
      const asked = vi.fn(async () => {
        if (!works) throw new TypeError('network');
        return Response.json(relay);
      });
      vi.stubGlobal('fetch', asked);
      const b = page();
      expect(await relays(b)).toBe(0);
      works = true;
      // (not for every connection, though: one that is slow to fail would delay each of them)
      await vi.advanceTimersByTimeAsync(5000);
      expect(await relays(b)).toBe(0);
      expect(asked).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(20_000);
      expect(await relays(b)).toBe(1);
    });

    it('that does not answer, or stops halfway, holds a connection up for two and a half seconds at the most', async () => {
      const aborted = (signal: AbortSignal) =>
        new Promise<never>((_, no) => signal.addEventListener('abort', () => no(new DOMException('', 'AbortError'))));
      for (const fetch of [
        (_: string, o: RequestInit) => aborted(o.signal!),
        async (_: string, o: RequestInit) => ({ json: () => aborted(o.signal!) }),
      ]) {
        vi.stubGlobal('fetch', fetch);
        let got = -1;
        void relays(page()).then((n) => (got = n));
        await vi.advanceTimersByTimeAsync(2400);
        expect(got).toBe(-1);
        await vi.advanceTimersByTimeAsync(200);
        expect(got).toBe(0);
      }
    });

    it('that answers with something else (its plan is over) gives no relay, and breaks nothing', async () => {
      for (const body of [{ error: 'quota' }, [], null, [null, {}]]) {
        vi.stubGlobal('fetch', async () => Response.json(body));
        expect(await relays(page())).toBe(0);
      }
    });
  });

  it('works with nothing built in (direct paths only)', async () => {
    const { servers: list } = await iceServers(null, NO_TURN);
    expect(list.flatMap((s) => [s.urls].flat()).every((u) => u.startsWith('stun:'))).toBe(true);
    expect(hasBuiltInTurn(NO_TURN)).toBe(false);
  });
});

describe('a relay of one’s own, typed in the settings', () => {
  /** a browser: it refuses the whole connection for one address that it cannot read */
  class Browser {
    constructor({ iceServers = [] }: RTCConfiguration = {}) {
      for (const u of iceServers.flatMap((s) => s.urls))
        if (!/^(stuns?|turns?):[\w.-]+(:\d+)?(\?transport=(udp|tcp))?$/i.test(u)) throw new SyntaxError(u);
    }
    close() {}
  }
  const typed = (urls: string, username = 'ana', credential = 'secret') => ({ urls, username, credential });
  const used = async (r: ReturnType<typeof typed>) =>
    (await iceServers(r, NO_TURN)).servers.slice(1).flatMap((s) => s.urls);

  beforeEach(() => vi.stubGlobal('RTCPeerConnection', Browser));

  it('is used as it was meant, with a space or two strokes in the address as well', async () => {
    const both = ['turn:relay.example.com:3478', 'turns:relay.example.com:443?transport=tcp'];
    for (const urls of [
      both.join(', '),
      both.join('\n'),
      both.join(',').replaceAll(':r', ': r'),
      `turn://${both[0].slice(5)}`,
    ]) {
      expect(relayIncomplete(typed(urls)), urls).toBe(false);
      expect(await used(typed(urls)), urls).toEqual(urls.includes('//') ? both.slice(0, 1) : both);
    }
  });

  it('is said to be of no use where some of it is; and the lesson connects all the same', async () => {
    for (const r of [
      typed('turn:'),
      typed('relay.example.com'),
      typed('turn:relay.example.com:port'),
      typed('turn:relay.example.com', ''),
      typed('stun:relay.example.com, turn:relay.example.com', 'ana', ''),
    ]) {
      expect(relayIncomplete(r), r.urls).toBe(true);
      const { servers } = await iceServers(r, NO_TURN);
      expect(() => new Browser({ iceServers: servers })).not.toThrow();
    }
    // (nothing typed, or a STUN server alone, which needs no name)
    for (const r of [typed('', '', ''), typed(' ', '', ''), typed('stun:relay.example.com', '', '')])
      expect(relayIncomplete(r), r.urls).toBe(false);
  });
});

describe('the built-in relay settings, scrambled', () => {
  const key = (n: number) => Uint8Array.from({ length: 24 }, (_, i) => (i * 37 + n) & 255);

  it('come back exactly, and nothing of them reads in the page', () => {
    const s = scramble(built, key(1));
    expect(unscramble(s)).toEqual(built);
    for (const plain of ['turn:', 'relay', 'secret', 'apiKey', 'p1-', 'u1', 'https']) expect(s).not.toContain(plain);
  });

  it('look different with every build (a new key each time)', () => {
    expect(scramble(built, key(1))).not.toBe(scramble(built, key(2)));
    expect(unscramble(scramble(built, key(2)))).toEqual(built);
  });

  it('give nothing (no relay) when absent or damaged', () => {
    expect(scramble(NO_TURN, key(1))).toBe('');
    expect(unscramble('')).toEqual(NO_TURN);
    expect(unscramble('abc~def')).toEqual(NO_TURN);
    expect(unscramble('not scrambled at all')).toEqual(NO_TURN);
  });
});
