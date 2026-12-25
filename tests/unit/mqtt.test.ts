// The MQTT client's sockets across reconnections, with a fake WebSocket (after the review's simulations): a late
// event from an old socket must not touch the new one, overlapping connects must not race, and nothing published
// while a connection is being replaced may be lost.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MqttClient, mqttPacket } from '../../src/net/mqtt.ts';
import { MqttRelay } from '../../src/net/relay.ts';

let sockets: FakeWS[] = [];
class FakeWS {
  static OPEN = 1;
  readyState = 0;
  binaryType = '';
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onmessage: ((e: { data: ArrayBuffer }) => void) | null = null;
  sent: Uint8Array[] = [];
  closed = false;
  constructor(public url: string) {
    sockets.push(this);
  }
  send(p: Uint8Array) {
    this.sent.push(p);
  }
  close() {
    this.closed = true;
  }
  open() {
    this.readyState = 1;
    this.onopen?.();
  }
  connack() {
    this.onmessage?.({ data: mqttPacket(2, 0, [0, 0]).buffer as ArrayBuffer });
  }
  dies() {
    this.readyState = 3;
    this.onclose?.();
  }
  publishes() {
    return this.sent.filter((x) => x[0] >> 4 === 3).length;
  }
  pings() {
    return this.sent.filter((x) => x[0] >> 4 === 12).length;
  }
  pong() {
    this.onmessage?.({ data: mqttPacket(13, 0, []).buffer as ArrayBuffer });
  }
}

/** Every socket opened so far that waits for an answer gets one (`url`: only those to this broker). */
async function answer(works: boolean, url?: string): Promise<void> {
  for (const s of sockets) {
    if (s.readyState !== 0 || s.closed || (url && s.url !== url)) continue;
    if (works) {
      s.open();
      s.connack();
    } else s.dies();
  }
  await vi.advanceTimersByTimeAsync(0);
}

const g = globalThis as unknown as { WebSocket: unknown };
let saved: unknown;
beforeEach(() => {
  sockets = [];
  saved = g.WebSocket;
  g.WebSocket = FakeWS;
  vi.useFakeTimers();
});
afterEach(() => {
  g.WebSocket = saved;
  vi.useRealTimers();
});

describe('MQTT client sockets', () => {
  it('a late close of the old socket does not touch the new connection', async () => {
    const c = new MqttClient('wss://x');
    let drops = 0;
    c.onClose = () => drops++;
    const p1 = c.connect('a');
    sockets[0].open();
    sockets[0].connack();
    await p1;
    // back from the background: a new connection replaces the old one
    const p2 = c.connect('b');
    expect(sockets[0].closed).toBe(true);
    sockets[1].open();
    sockets[1].connack();
    await p2;
    sockets[0].dies(); // its close event arrives late
    expect(c.connected).toBe(true);
    expect(c.ready).toBe(true);
    expect(drops).toBe(0);
    // the keep-alive still runs on the new socket
    await vi.advanceTimersByTimeAsync(20_000);
    expect(sockets[1].sent.some((x) => x[0] >> 4 === 12)).toBe(true);
  });

  it('a second connect while one is in progress joins it, rather than racing with another socket', async () => {
    const c = new MqttClient('wss://y');
    const p1 = c.connect('a');
    const p2 = c.connect('b');
    expect(p2).toBe(p1);
    expect(sockets).toHaveLength(1);
    sockets[0].open();
    sockets[0].connack();
    await p1;
    expect(c.connected).toBe(true);
  });

  it('a timed-out attempt does not close a socket that came after it', async () => {
    const c = new MqttClient('wss://z');
    const slow = c.connect('a').catch(() => 'failed');
    c.close(); // given up on
    const p2 = c.connect('b');
    sockets[1].open();
    sockets[1].connack();
    await p2;
    await vi.advanceTimersByTimeAsync(8000);
    expect(await slow).toBe('failed');
    expect(sockets[1].closed).toBe(false);
    expect(c.connected).toBe(true);
  });

  it('an established socket that errors (then closes) is reported once, so the relay reconnects', async () => {
    const c = new MqttClient('wss://e');
    let drops = 0;
    c.onClose = () => drops++;
    const p = c.connect('a');
    sockets[0].open();
    sockets[0].connack();
    await p;
    sockets[0].onerror?.();
    sockets[0].dies();
    expect(c.connected).toBe(false);
    expect(drops).toBe(1);
  });

  it('a socket that stops answering pings counts as dead', async () => {
    const c = new MqttClient('wss://p');
    let drops = 0;
    c.onClose = () => drops++;
    const p = c.connect('a');
    sockets[0].open();
    sockets[0].connack();
    await p;
    await vi.advanceTimersByTimeAsync(20_000 + 9_000);
    expect(drops).toBe(0);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(drops).toBe(1);
    expect(c.connected).toBe(false);
  });

  it('a socket that answers its pings stays up', async () => {
    const c = new MqttClient('wss://q');
    let drops = 0;
    c.onClose = () => drops++;
    const p = c.connect('a');
    sockets[0].open();
    sockets[0].connack();
    await p;
    for (let i = 0; i < 5; i++) {
      await vi.advanceTimersByTimeAsync(20_000);
      sockets[0].onmessage?.({ data: mqttPacket(13, 0, []).buffer as ArrayBuffer });
    }
    expect(drops).toBe(0);
    expect(c.connected).toBe(true);
  });

  it('a page hidden for long (its timers run once a minute) keeps what it promised the brokers', () => {
    void new MqttClient('wss://k').connect('a').catch(() => {});
    sockets[0].open();
    // CONNECT: 2 bytes of header, "MQTT" with its length, version, flags, then the seconds
    const [hi, lo] = sockets[0].sent[0].slice(10, 12);
    expect((hi << 8) | lo).toBeGreaterThanOrEqual(90);
  });

  it('a message sent after a long silence finds out within seconds whether the connection is dead', async () => {
    const c = new MqttClient('wss://s');
    let drops = 0;
    c.onClose = () => drops++;
    const p = c.connect('a');
    sockets[0].open();
    sockets[0].connack();
    await p;
    c.publish('t', new Uint8Array([1]));
    expect(sockets[0].pings()).toBe(0); // it answered a moment ago
    await vi.advanceTimersByTimeAsync(10_000);
    c.publish('t', new Uint8Array([2]));
    c.publish('t', new Uint8Array([3]));
    await vi.advanceTimersByTimeAsync(1000);
    sockets[0].pong();
    await vi.advanceTimersByTimeAsync(8000);
    expect(drops).toBe(0);
    // another Wi-Fi: the socket looks open, and carries nothing. Asking again does not give it more time
    for (let i = 0; i < 4; i++) {
      c.publish('t', new Uint8Array([4]));
      await vi.advanceTimersByTimeAsync(1100);
    }
    expect(drops).toBe(1);
    expect(c.connected).toBe(false);
  });

  it('close() really leaves it disconnected', async () => {
    const c = new MqttClient('wss://w');
    const p = c.connect('a');
    sockets[0].open();
    sockets[0].connack();
    await p;
    c.close();
    expect(c.connected).toBe(false);
    expect(c.ready).toBe(false);
  });
});

describe('relay across a reconnection', () => {
  it('what is published while the connection is being replaced waits, and goes out on the new one', async () => {
    const r = new MqttRelay(['wss://a']);
    const started = r.start();
    sockets[0].open();
    sockets[0].connack();
    await started;
    r.kick(true); // back after a long absence
    r.publish('t', new Uint8Array([1, 2, 3]));
    expect(sockets[0].publishes()).toBe(0);
    sockets[1].open();
    sockets[1].connack();
    await vi.advanceTimersByTimeAsync(0);
    expect(sockets[1].publishes()).toBe(1);
  });
});

describe('the brokers of a page', () => {
  const urls = ['wss://a', 'wss://b'];

  it('one that is blocked is tried by one attempt at a time, however often the page comes back', async () => {
    const r = new MqttRelay(urls);
    void r.start().catch(() => {});
    await answer(false);
    for (let i = 0; i < 30; i++) {
      r.kick(i % 2 === 0);
      await answer(false);
    }
    const before = sockets.length;
    for (let s = 0; s < 300; s++) {
      await vi.advanceTimersByTimeAsync(1000);
      await answer(false);
    }
    // 1, 2, 4, then every 8 seconds: nobody finds anybody without one
    expect((sockets.length - before) / urls.length).toBeLessThanOrEqual(40);
    expect((sockets.length - before) / urls.length).toBeGreaterThanOrEqual(35);
    r.close();
    const closed = sockets.length;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(sockets.length).toBe(closed);
  });

  it('one that is blocked while another works is tried twice a minute', async () => {
    const r = new MqttRelay(urls);
    const started = r.start();
    await answer(true, urls[0]);
    await started;
    for (let s = 0; s < 300; s++) {
      await answer(false, urls[1]);
      await vi.advanceTimersByTimeAsync(1000);
      sockets[0].pong();
    }
    expect(r.up).toBe(1);
    const tried = sockets.length - 1;
    expect(tried).toBeGreaterThanOrEqual(10);
    expect(tried).toBeLessThanOrEqual(15);
    r.close();
  });

  it('the internet is back: the first broker that answers has the others tried at once', async () => {
    const r = new MqttRelay(urls);
    void r.start().catch(() => {});
    for (let s = 0; s < 100; s++) {
      await answer(false);
      await vi.advanceTimersByTimeAsync(970);
    }
    const waits = (url: string) => sockets.some((s) => s.url === url && s.readyState === 0 && !s.closed);
    await answer(false, urls[1]);
    while (!waits(urls[0])) {
      await vi.advanceTimersByTimeAsync(100);
      await answer(false, urls[1]);
    }
    expect(waits(urls[1])).toBe(false);
    await answer(true, urls[0]);
    expect(waits(urls[1])).toBe(true);
    await answer(true);
    expect(r.up).toBe(2);
    r.close();
  });

  it('back after a long absence, those that look fine are connected again too; after a short one they are not', async () => {
    const r = new MqttRelay(urls);
    const started = r.start();
    await answer(true);
    await started;
    const told: number[] = [];
    r.onChange = () => told.push(r.up);
    r.kick();
    expect(sockets).toHaveLength(2);
    r.kick(true);
    expect(sockets).toHaveLength(4);
    expect(told.at(-1)).toBe(0); // and the page hears that they are not there for a moment
    await answer(true);
    expect(told.at(-1)).toBe(2);
    r.close();
  });

  it('says that nobody can be reached after five seconds without any, and takes it back at once', async () => {
    const r = new MqttRelay(urls);
    const said: boolean[] = [];
    r.unreachable.subscribe((v) => void said.push(v));
    void r.start().catch(() => {});
    await answer(false);
    await vi.advanceTimersByTimeAsync(4900);
    expect(said).toEqual([false]);
    await vi.advanceTimersByTimeAsync(200);
    expect(said).toEqual([false, true]);
    // one of them is enough
    const trying = () => sockets.filter((s) => s.readyState === 0 && !s.closed);
    while (!trying().length) await vi.advanceTimersByTimeAsync(1000);
    const [one] = trying();
    one.open();
    expect(r.unreachable.value).toBe(true); // (connected, and not let in yet)
    one.connack();
    await vi.advanceTimersByTimeAsync(0);
    expect(said).toEqual([false, true, false]);
    r.close();
  });

  it('says so too when a broker lets everyone in and drops them at once, and does not try it every second', async () => {
    const r = new MqttRelay(['wss://a']);
    let said = false;
    r.unreachable.subscribe((v) => void (said ||= v));
    void r.start().catch(() => {});
    const drops = async (after: number) => {
      await answer(true);
      await vi.advanceTimersByTimeAsync(after);
      sockets.at(-1)!.dies();
    };
    await drops(0);
    for (let s = 0; s < 120; s++) {
      await vi.advanceTimersByTimeAsync(1000);
      if (sockets.at(-1)!.readyState === 0) await drops(0);
    }
    expect(said).toBe(true);
    expect(sockets.length).toBeLessThan(20);
    // one that worked for a while is tried again at once
    r.kick();
    const before = sockets.length;
    await drops(12_000);
    expect(sockets.length).toBe(before + 1);
    r.close();
  });

  it('does not say so while the connections are only being renewed', async () => {
    const r = new MqttRelay(urls);
    const started = r.start();
    await answer(true);
    await started;
    const said: boolean[] = [];
    r.unreachable.subscribe((v) => void said.push(v));
    for (let i = 0; i < 5; i++) {
      r.kick(true);
      await vi.advanceTimersByTimeAsync(2000);
      await answer(true);
      await vi.advanceTimersByTimeAsync(3000);
    }
    expect(said).toEqual([false]);
    r.close();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(said).toEqual([false]);
  });
});
