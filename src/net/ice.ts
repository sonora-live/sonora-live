// ICE servers. Public STUN servers let two browsers find a direct path through their routers, which works for
// the vast majority of home, school and mobile networks. A few networks (strict company firewalls, some
// carrier-grade NATs) block every direct path; a TURN relay gets through those. It can be configured at build
// time (repository variables, see README) or by the user in Settings → Connection.
//
//   TURN_URLS        comma separated, e.g. "turn:relay.example.com:3478?transport=udp"
//   TURN_USERNAME / TURN_CREDENTIAL
//   TURN_API         URL answering with a JSON array of RTCIceServer (e.g. Metered's credentials API)
//
// They reach the page scrambled (src/net/scramble.ts, written by vite.config.ts), not as plain text.

import { unscramble, type BuiltInTurn } from './scramble.ts';

/** The relay settings built into this page (none in development unless set when starting it). */
let built: BuiltInTurn | null = null;
function builtInTurn(): BuiltInTurn {
  built ??= unscramble(typeof __TURN__ === 'string' ? __TURN__ : '');
  return built;
}

export interface TurnConfig {
  urls: string;
  username: string;
  credential: string;
}

const STUN: RTCIceServer = { urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] };

/** relay addresses from the credentials endpoint are kept this long */
const API_KEEP_MS = 30 * 60_000;
/** the endpoint did not answer: not asked again for this long, so its slowness is not added to every connection */
const API_RETRY_MS = 20_000;
const API_TIMEOUT_MS = 2500;

/** the endpoint's last answer (`servers` empty: it had none), and until when it holds */
let answer: { url: string; servers: RTCIceServer[]; until: number } | null = null;
/** the request under way: several connections starting together share it */
let asking: { url: string; servers: Promise<RTCIceServer[]> } | null = null;

function fromApi(url: string): Promise<RTCIceServer[]> {
  if (answer?.url === url && Date.now() < answer.until) return Promise.resolve(answer.servers);
  if (asking?.url === url) return asking.servers;
  const servers = askApi(url).then((list) => {
    // none this time (direct connections still work on most networks): asked again soon, not in half an hour
    answer = { url, servers: list, until: Date.now() + (list.length ? API_KEEP_MS : API_RETRY_MS) };
    asking = null;
    return list;
  });
  asking = { url, servers };
  return servers;
}

/** The relays the endpoint offers; none when it does not answer, or not as expected. */
async function askApi(url: string): Promise<RTCIceServer[]> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), API_TIMEOUT_MS);
  try {
    const r = await fetch(url, { signal: ctrl.signal, cache: 'no-store' });
    const j = await r.json();
    const list = (Array.isArray(j) ? j : j?.iceServers) as RTCIceServer[] | undefined;
    return Array.isArray(list) ? list.filter((s) => s && s.urls) : [];
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

/** the addresses in what was typed or set ("turn: relay.example.com" and "turn://relay.example.com" are meant so too) */
const pieces = (s: string): string[] =>
  s
    .replace(/\b(stun|turns?):(\s+|\/\/)/gi, '$1:')
    .split(/[\s,]+/)
    .filter(Boolean);

const splitUrls = (s: string): string[] => pieces(s).filter((u) => /^(stun|turns?):./i.test(u));

/**
 * A server entry the browser accepts: TURN needs a username and a credential (without them, creating any
 * connection throws), so TURN addresses without both are left out; STUN ones are kept.
 */
export function usable(urls: string[], username?: string, credential?: string): RTCIceServer | null {
  const ok = urls.filter((u) => /^stun:/i.test(u) || (!!username && !!credential));
  if (!ok.length) return null;
  return ok.some((u) => /^turns?:/i.test(u)) ? { urls: ok, username, credential } : { urls: ok };
}

/** the last one tried on the browser: typing asks at every letter */
let tried = { what: '', ok: true };

/** Does the browser take it? At an address that it cannot read it refuses the whole connection, to everyone. */
function taken(s: RTCIceServer): boolean {
  if (!globalThis.RTCPeerConnection) return true;
  const what = JSON.stringify(s);
  if (what !== tried.what) {
    let ok = true;
    try {
      new RTCPeerConnection({ iceServers: [s] }).close();
    } catch {
      ok = false;
    }
    tried = { what, ok };
  }
  return tried.ok;
}

/** The relay someone typed in the settings (null: none, or not as the browser takes it). */
export function ownRelay(r: TurnConfig): RTCIceServer | null {
  const s = usable(splitUrls(r.urls), r.username || undefined, r.credential || undefined);
  return s && taken(s) ? s : null;
}

/** Some of what was typed is of no use as it is. */
export const relayIncomplete = (r: TurnConfig): boolean =>
  pieces(r.urls).length !== ((ownRelay(r)?.urls ?? []) as string[]).length;

export interface IceServers {
  servers: RTCIceServer[];
  /** relays with a small allowance, for whoever the others are of no use to: only offered then (src/net/peer.ts) */
  reserve?: () => Promise<RTCIceServer[]>;
}

/**
 * The servers for a new connection. Ask every time: what takes a request is remembered here (and calling it once at
 * start-up makes the first connection quick).
 *
 * The relays of the credentials endpoint are a reserve when there is a fixed one. Listing them after it is not enough:
 * a browser prefers the first of the relays it has heard from, but stops asking as soon as one connects. With the fixed
 * one far away and the other near, half of a lesson went through the one that was to be spared, every time.
 */
export async function iceServers(user?: TurnConfig | null, b: BuiltInTurn = builtInTurn()): Promise<IceServers> {
  const servers: RTCIceServer[] = [STUN];
  const add = (s: RTCIceServer | null) => !!s && servers.push(s) > 0;
  const fixed = add(usable(splitUrls(b.urls), b.username || undefined, b.credential || undefined));
  const reserve = b.api ? () => fromApi(b.api) : undefined;
  // (Firefox before version 119 takes no other relays once a connection is made)
  const later = fixed && 'setConfiguration' in (globalThis.RTCPeerConnection?.prototype ?? {});
  if (reserve && !later) servers.push(...(await reserve()));
  if (user) add(ownRelay(user));
  return later && reserve ? { servers, reserve } : { servers };
}

/** Is any TURN relay built in? (the connection panel says so) */
export function hasBuiltInTurn(b: BuiltInTurn = builtInTurn()): boolean {
  return !!(b.urls.trim() || b.api);
}
