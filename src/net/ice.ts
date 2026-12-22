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

function splitUrls(s: string): string[] {
  return s
    .split(/[\s,]+/)
    .map((u) => u.trim())
    .filter((u) => /^(stun|turns?):/i.test(u));
}

/**
 * A server entry the browser accepts: TURN needs a username and a credential (without them, creating any
 * connection throws), so TURN addresses without both are left out; STUN ones are kept.
 */
export function usable(urls: string[], username?: string, credential?: string): RTCIceServer | null {
  const ok = urls.filter((u) => /^stun:/i.test(u) || (!!username && !!credential));
  if (!ok.length) return null;
  return ok.some((u) => /^turns?:/i.test(u)) ? { urls: ok, username, credential } : { urls: ok };
}

/**
 * The servers for a new connection. Ask every time: what takes a request is remembered here (and calling it once at
 * start-up makes the first connection quick).
 */
export async function iceServers(user?: TurnConfig | null, b: BuiltInTurn = builtInTurn()): Promise<RTCIceServer[]> {
  const list: RTCIceServer[] = [STUN];
  const add = (s: RTCIceServer | null) => s && list.push(s);
  // the fixed relay first: browsers use the first relay listed that works
  add(usable(splitUrls(b.urls), b.username || undefined, b.credential || undefined));
  if (b.api) list.push(...(await fromApi(b.api)));
  if (user && user.urls.trim())
    add(usable(splitUrls(user.urls), user.username || undefined, user.credential || undefined));
  return list;
}

/** Is any TURN relay built in? (the connection panel says so) */
export function hasBuiltInTurn(b: BuiltInTurn = builtInTurn()): boolean {
  return !!(b.urls.trim() || b.api);
}
