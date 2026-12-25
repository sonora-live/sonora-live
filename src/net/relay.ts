// Message relays for the rendezvous (src/net/room.ts). Peers meet through free public MQTT brokers, several at
// once so that one being down does not matter; the local development server can stand in for them
// (`?relay=local`, used by the browser tests). Only the short, encrypted handshake goes through a relay: audio,
// video, chat and MIDI travel directly between the browsers over WebRTC.

import { signal, type ReadonlySignal } from '@preact/signals';
import { MqttClient } from './mqtt.ts';

export interface Relay {
  /** Connect; resolves as soon as one connection works, rejects if none does. */
  start(): Promise<void>;
  /** The network came back: reconnect what is down now, rather than at its next attempt. `all`: also what looks
   * connected (its socket may have died without a sign, while the page was asleep or the network changed). */
  kick(all?: boolean): void;
  /** Do those that look connected still answer? One that does not is tried anew. */
  check(): void;
  /** Messages published on `topic` by anyone (this client included). */
  subscribe(topic: string, cb: (data: Uint8Array) => void): () => void;
  publish(topic: string, data: Uint8Array): void;
  /** working connections */
  readonly up: number;
  /** how many connections it tries */
  readonly total: number;
  /** called whenever `up` changes */
  onChange: () => void;
  /** nobody new can find us: no broker reachable, for longer than renewing the connections takes */
  readonly unreachable: ReadonlySignal<boolean>;
  close(): void;
}

/** without any broker for this long: worth telling the person */
export const UNREACHABLE_AFTER_MS = 5000;

/** Says so when no broker has been reachable for a while, and takes it back as soon as one is. */
class Reach {
  readonly unreachable = signal(false);
  private timer: ReturnType<typeof setTimeout> | null = null;

  /** `anew`: the wait starts again (a page that slept, whose time without brokers tells nothing) */
  update(up: number, anew = false): void {
    if (up || anew) this.stop();
    if (up) this.unreachable.value = false;
    else this.timer ??= setTimeout(() => (this.unreachable.value = true), UNREACHABLE_AFTER_MS);
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }
}

/** Free public MQTT brokers with WebSocket access (the same set as Boom Buds, checked 2026-10). */
export const PUBLIC_BROKERS = [
  'wss://broker.emqx.io:8084/mqtt',
  'wss://broker.hivemq.com:8884/mqtt',
  'wss://test.mosquitto.org:8081',
];

type Listener = (data: Uint8Array) => void;

/** the first wait before trying a broker again, doubled after every attempt that fails, up to the longest one */
const RETRY_MS = 1000;
const RETRY_MAX_MS = 30_000;
/** the longest wait while none is up: the internet behind the router is back, and nothing says so (a browser tells of the
 * network it is on, not of what is behind it). Without a broker nobody finds anybody again */
const RETRY_NONE_MS = 8000;
/** a broker that held this long works: when it drops, it is tried again at once */
const HOLDS_MS = 10_000;

/**
 * One broker, which is always in one of three states:
 *
 *               works                 drops (one that held: trying again at once)
 *   trying ───────────────► up ───────────────────┐
 *    ▲  │ fails                                    ▼
 *    │  └────────────────────────────────────► waiting
 *    └───── the wait is over, or kick() ──────────┘
 *
 * (kick(true) tries every one anew. Those that are up may only look it, and an attempt that began while there was no
 * network gets nowhere.)
 *
 * One attempt or one wait at a time: with timers of their own, every return to the page added another endless round
 * of attempts at a broker the network blocks (a school's firewall).
 */
type BrokerState =
  { at: 'trying' } | { at: 'up'; since: number } | { at: 'waiting'; timer: ReturnType<typeof setTimeout> };

interface Broker {
  client: MqttClient;
  now: BrokerState;
  /** the next wait */
  delay: number;
}

/** Publishes to every connected broker and listens on all of them (the room layer drops duplicates). */
export class MqttRelay implements Relay {
  onChange: () => void = () => {};
  private brokers: Broker[];
  private subs = new Map<string, Set<Listener>>();
  private closed = false;
  /** messages published while no broker was reachable (sent as soon as one is) */
  private backlog: { topic: string; data: Uint8Array; at: number }[] = [];
  private reach = new Reach();
  readonly unreachable: ReadonlySignal<boolean> = this.reach.unreachable;

  constructor(urls: string[] = PUBLIC_BROKERS) {
    this.brokers = urls.map((u) => {
      const client = new MqttClient(u);
      const b: Broker = { client, now: { at: 'trying' }, delay: RETRY_MS };
      client.onMessage = (topic, payload) => {
        for (const cb of this.subs.get(topic) ?? []) cb(payload);
      };
      client.onClose = () => {
        // (one that held: once more at once, a lesson may wait for it. Some accept and drop, again and again)
        const held = b.now.at === 'up' && Date.now() - b.now.since > HOLDS_MS;
        if (held) {
          b.delay = RETRY_MS;
          void this.attempt(b);
        } else this.wait(b);
        this.changed();
      };
      return b;
    });
  }

  get up(): number {
    return this.brokers.filter((b) => b.client.connected).length;
  }

  get total(): number {
    return this.brokers.length;
  }

  private changed(anew = false): void {
    this.reach.update(this.up, anew);
    this.onChange();
  }

  /** An attempt at this broker, now: true if it works; if not, the next one is planned. */
  private async attempt(b: Broker): Promise<boolean> {
    if (b.now.at === 'waiting') clearTimeout(b.now.timer);
    const now: BrokerState = { at: 'trying' };
    b.now = now;
    try {
      // (closes the connection it had, if any, and ignores its late events)
      await b.client.connect(`sl${Math.random().toString(36).slice(2, 12)}`);
    } catch {
      if (!this.closed && b.now === now) this.wait(b);
      return false;
    }
    // (given up for a newer one, by kick)
    if (b.now !== now) return false;
    const first = !this.brokers.some((x) => x.now.at === 'up');
    b.now = { at: 'up', since: Date.now() };
    // (the others are there again as well, it may be: the two in a lesson need one that both have)
    if (first) for (const x of this.brokers) if (x.now.at === 'waiting') void this.attempt(x);
    for (const t of this.subs.keys()) b.client.subscribe(t);
    for (const m of this.backlog.splice(0)) if (Date.now() - m.at < 20_000) b.client.publish(m.topic, m.data);
    this.changed();
    return true;
  }

  private wait(b: Broker): void {
    b.now = { at: 'waiting', timer: setTimeout(() => void this.attempt(b), b.delay) };
    b.delay = Math.min(b.delay * 2, this.up ? RETRY_MAX_MS : RETRY_NONE_MS);
  }

  async start(): Promise<void> {
    this.reach.update(0);
    const works = this.brokers.map(async (b) => {
      if (!(await this.attempt(b))) throw new Error('not reachable');
    });
    try {
      await Promise.any(works);
    } catch {
      // (unless a newer attempt, by kick, has)
      if (!this.up) throw new Error('no relay reachable');
    }
  }

  kick(all = false): void {
    for (const b of this.brokers) {
      b.delay = RETRY_MS;
      if (all) b.client.close();
      if (all || b.now.at === 'waiting') void this.attempt(b);
    }
    this.changed(true);
  }

  check(): void {
    for (const b of this.brokers) if (b.now.at === 'up') b.client.check();
  }

  subscribe(topic: string, cb: Listener): () => void {
    let set = this.subs.get(topic);
    if (!set) {
      set = new Set();
      this.subs.set(topic, set);
      for (const { client } of this.brokers) if (client.connected) client.subscribe(topic);
    }
    set.add(cb);
    return () => {
      set.delete(cb);
      if (set.size || this.subs.get(topic) !== set) return;
      this.subs.delete(topic);
      for (const { client } of this.brokers) if (client.connected) client.unsubscribe(topic);
    };
  }

  publish(topic: string, data: Uint8Array): void {
    let sent = false;
    for (const { client } of this.brokers) {
      // only a socket that can send now: one being replaced (a reconnect) would drop it silently
      if (client.ready) {
        client.publish(topic, data);
        sent = true;
      }
    }
    if (!sent) {
      this.backlog.push({ topic, data, at: Date.now() });
      if (this.backlog.length > 64) this.backlog.shift();
    }
  }

  close(): void {
    this.closed = true;
    this.backlog = [];
    this.reach.stop();
    for (const b of this.brokers) {
      if (b.now.at === 'waiting') clearTimeout(b.now.timer);
      b.client.close();
    }
  }
}

function toBase64(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
  return btoa(s);
}

function fromBase64(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** The relay of the development / preview server (server/relay.ts, WebSocket on /relay). */
export class LocalRelay implements Relay {
  readonly url: string;
  readonly total = 1;
  onChange: () => void = () => {};
  private ws: WebSocket | null = null;
  private subs = new Map<string, Set<Listener>>();
  private closed = false;
  private reach = new Reach();
  readonly unreachable: ReadonlySignal<boolean> = this.reach.unreachable;

  constructor(url?: string) {
    this.url = url ?? new URL('relay', location.href.split('#')[0].split('?')[0]).href.replace(/^http/, 'ws');
  }

  get up(): number {
    return this.ws && this.ws.readyState === WebSocket.OPEN ? 1 : 0;
  }

  private changed(): void {
    if (!this.closed) this.reach.update(this.up);
    this.onChange();
  }

  /** (it tries again every second as it is) */
  kick(): void {}
  check(): void {}

  start(timeoutMs = 4000): Promise<void> {
    this.reach.update(this.up);
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(this.url);
      this.ws = ws;
      const timer = setTimeout(() => {
        ws.close();
        reject(new Error('local relay not reachable'));
      }, timeoutMs);
      ws.onopen = () => {
        clearTimeout(timer);
        for (const t of this.subs.keys()) this.send({ type: 'sub', topic: t });
        this.changed();
        resolve();
      };
      ws.onerror = () => {
        clearTimeout(timer);
        reject(new Error('local relay not reachable'));
      };
      ws.onclose = () => {
        this.changed();
        if (!this.closed) setTimeout(() => this.start().catch(() => {}), 1000);
      };
      ws.onmessage = (ev) => {
        let m: { type?: string; topic?: string; data?: string };
        try {
          m = JSON.parse(String(ev.data));
        } catch {
          return;
        }
        if (m.type !== 'msg' || !m.topic || typeof m.data !== 'string') return;
        const data = fromBase64(m.data);
        for (const cb of this.subs.get(m.topic) ?? []) cb(data);
      };
    });
  }

  private send(m: Record<string, unknown>): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m));
  }

  subscribe(topic: string, cb: Listener): () => void {
    let set = this.subs.get(topic);
    if (!set) {
      set = new Set();
      this.subs.set(topic, set);
      this.send({ type: 'sub', topic });
    }
    set.add(cb);
    return () => {
      set.delete(cb);
      if (set.size || this.subs.get(topic) !== set) return;
      this.subs.delete(topic);
      this.send({ type: 'unsub', topic });
    };
  }

  publish(topic: string, data: Uint8Array): void {
    this.send({ type: 'pub', topic, data: toBase64(data) });
  }

  close(): void {
    this.closed = true;
    this.reach.stop();
    this.ws?.close();
    this.ws = null;
  }
}

/** In-memory relay shared by several clients in one process (unit tests). */
export class MemoryRelay implements Relay {
  static readonly hub = new Map<string, Set<Listener>>();
  readonly total = 1;
  onChange: () => void = () => {};
  up = 1;
  readonly unreachable: ReadonlySignal<boolean> = signal(false);
  private mine: { topic: string; cb: Listener }[] = [];

  start(): Promise<void> {
    return Promise.resolve();
  }

  kick(): void {}
  check(): void {}

  subscribe(topic: string, cb: Listener): () => void {
    let set = MemoryRelay.hub.get(topic);
    if (!set) {
      set = new Set();
      MemoryRelay.hub.set(topic, set);
    }
    set.add(cb);
    const entry = { topic, cb };
    this.mine.push(entry);
    return () => {
      set.delete(cb);
      this.mine = this.mine.filter((e) => e !== entry);
    };
  }

  publish(topic: string, data: Uint8Array): void {
    if (!this.up) return;
    for (const cb of [...(MemoryRelay.hub.get(topic) ?? [])]) queueMicrotask(() => cb(data.slice()));
  }

  close(): void {
    for (const e of this.mine) MemoryRelay.hub.get(e.topic)?.delete(e.cb);
    this.mine = [];
    this.up = 0;
  }
}

/** The relay for this page: `?relay=local` (development server), `?relay=public`, or the default. */
export function createRelay(): Relay {
  const search = typeof location === 'undefined' ? '' : location.search;
  const want = new URLSearchParams(search).get('relay');
  if (want === 'local' || (!want && import.meta.env?.DEV)) return new LocalRelay();
  return new MqttRelay();
}
