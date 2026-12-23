// The public MQTT brokers, in memory, behind a WebSocket that behaves like the browser's: what a client sends is
// parsed as MQTT, and a broker drops a client it has not heard from for one and a half times the keep-alive it
// promised. A page that is offline (tests/unit/support/pages.ts) loses its messages without any event; one that sleeps
// reads them when it wakes up, all those that came before the broker gave up on it.

import { mqttPacket, mqttParse } from '../../../src/net/mqtt.ts';
import { outside, thisPage, type Page } from './pages.ts';

export class Brokers {
  /** one way, ms */
  latency = 20;
  /** addresses nobody can open (a school's firewall) */
  readonly blocked = new Set<string>();
  /** every connection attempt so far */
  attempts = 0;
  readonly sockets = new Set<FakeSocket>();
  readonly WebSocket: typeof WebSocket;

  constructor() {
    const net = this;
    class Socket extends FakeSocket {
      constructor(url: string) {
        super(net, url, thisPage());
      }
    }
    this.WebSocket = Socket as unknown as typeof WebSocket;
  }

  /** How many live connections listen on some room for `page`. */
  listening(page: Page): number {
    return [...this.sockets].filter((s) => s.page === page && s.topics.size > 0).length;
  }

  /** Every broker closes its connections with `page` (which hears of it). */
  drop(page: Page): void {
    for (const s of [...this.sockets]) if (s.page === page) s.shut();
  }

  /** The connections of `page` die without a sign (another Wi-Fi, a router that forgot them): they still look open. */
  lose(page: Page): void {
    for (const s of [...this.sockets]) if (s.page === page) s.die();
  }
}

const text = new TextDecoder();
const topicAt = (b: Uint8Array, at: number) => text.decode(b.subarray(at + 2, at + 2 + ((b[at] << 8) | b[at + 1])));

export class FakeSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;
  readyState = 0;
  binaryType = '';
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onmessage: ((e: { data: ArrayBuffer }) => void) | null = null;
  readonly topics = new Set<string>();
  /** the broker closes the connection then, unless it hears something */
  private patience: ReturnType<typeof setTimeout> | null = null;
  private keepAlive = 0;
  private dead = false;

  constructor(
    private net: Brokers,
    readonly url: string,
    readonly page: Page,
  ) {
    net.attempts++;
    this.later(() => {
      if (this.readyState !== 0 || !page.online) return; // offline: no answer, ever
      if (net.blocked.has(url)) {
        this.readyState = 3;
        this.onerror?.();
        this.onclose?.();
        return;
      }
      this.readyState = 1;
      net.sockets.add(this);
      this.onopen?.();
    });
  }

  /** Something that reaches this socket after the way through the network. */
  private later(fn: () => void, kept = false): void {
    outside(() => setTimeout(() => this.page.event(fn, kept), this.net.latency));
  }

  send(p: Uint8Array): void {
    if (this.readyState !== 1 || this.dead) return;
    mqttParse(p.slice(), (type, _flags, body) => {
      // (what it listens to gets there in the end, or the connection breaks and the page says it again)
      if (this.page.reachable || type === 8 || type === 10) this.packet(type, body.slice());
    });
  }

  /** The broker's side. */
  private packet(type: number, b: Uint8Array): void {
    if (type === 1) this.keepAlive = (b[8] << 8) | b[9];
    outside(() => {
      if (this.patience) clearTimeout(this.patience);
      this.patience = setTimeout(() => this.shut(), this.keepAlive * 1500);
    });
    if (type === 1) this.reply(mqttPacket(2, 0, [0, 0]));
    else if (type === 8) this.topics.add(topicAt(b, 2));
    else if (type === 10) this.topics.delete(topicAt(b, 2));
    else if (type === 12) this.reply(mqttPacket(13, 0, []));
    else if (type === 3)
      for (const s of this.net.sockets)
        if (s.url === this.url && s.topics.has(topicAt(b, 0))) s.reply(mqttPacket(3, 0, b));
  }

  private reply(p: Uint8Array): void {
    const arrives = () => {
      if (this.dead || !this.page.online) return;
      // (what reaches someone who sleeps waits in the connection, and is read when they wake up)
      this.page.event(() => {
        if (this.readyState === 1) this.onmessage?.({ data: p.slice().buffer as ArrayBuffer });
      }, true);
    };
    outside(() => setTimeout(arrives, this.net.latency));
  }

  /** Closed by the broker, or the way to it broke. */
  shut(): void {
    this.die();
    this.later(() => {
      if (this.readyState === 3) return;
      this.readyState = 3;
      this.onclose?.();
    }, true);
  }

  /** It carries nothing any more, and does not say so. */
  die(): void {
    this.dead = true;
    this.net.sockets.delete(this);
    outside(() => this.patience && clearTimeout(this.patience));
  }

  close(): void {
    if (this.readyState >= 2) return;
    this.readyState = 2;
    this.shut();
  }
}
