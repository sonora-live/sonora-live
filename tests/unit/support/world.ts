// What every lesson in one test process stands on: the clock that only moves when told, the brokers and the direct
// paths between pages, random numbers that come again, and the people. lesson.ts puts the network modules on it,
// app.ts the whole session.
//
// Without Web Crypto here (its work happens outside this clock) the room's messages are not encrypted; the
// encryption is covered in room.test.ts.

import { vi } from 'vitest';
import { Brokers } from './brokers.ts';
import { fakeClock, pass, seeded, type Page } from './pages.ts';
import { DirectPaths } from './webrtc.ts';

export interface Someone {
  readonly name: string;
  readonly page: Page;
  /** their screen in a few words */
  readonly screen: string;
  /** connected to exactly these people */
  sees(...names: string[]): boolean;
}

export class World<P extends Someone> {
  readonly brokers: Brokers;
  readonly paths: DirectPaths;
  /** everyone whose page is open */
  readonly people = new Map<string, P>();
  private lines: string[] = [];
  private start: number;

  constructor(seed = 1) {
    fakeClock();
    const random = seeded(seed);
    vi.spyOn(Math, 'random').mockImplementation(random);
    vi.stubGlobal('crypto', {
      getRandomValues: (a: Uint8Array) => a.map((_, i) => (a[i] = Math.floor(random() * 256))),
    });
    this.brokers = new Brokers();
    this.paths = new DirectPaths();
    vi.stubGlobal('WebSocket', this.brokers.WebSocket);
    vi.stubGlobal('RTCPeerConnection', this.paths.RTCPeerConnection);
    this.start = Date.now();
  }

  /** Call after each test: the clock and the browser's classes are the real ones again. */
  static over(): void {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }

  /** Time passes until `cond` holds; resolves to how long it took (ms). */
  async until(cond: () => boolean, atMost = 10_000): Promise<number> {
    for (let t = 0; ; t += 100) {
      if (cond()) return t;
      if (t >= atMost) throw new Error(`still not after ${atMost / 1000} s\n${this.describe()}`);
      await pass(100);
    }
  }

  /** Everyone in the room (whose page is open) is connected to everyone else, and to nobody more. */
  whole(): boolean {
    const names = [...this.people.keys()];
    return [...this.people.values()].every((p) => p.sees(...names.filter((n) => n !== p.name)));
  }

  log(...args: unknown[]): void {
    this.lines.push(`${((Date.now() - this.start) / 1000).toFixed(1)} s  ${args.map(String).join(' ')}`);
  }

  /** For a failure: everyone’s screen, and the last things that happened (LINES=400 for more of them). */
  describe(): string {
    const screens = [...this.people.values()].map((p) => `  ${p.name}: ${p.screen}`);
    return [
      ...screens,
      'before that:',
      ...this.lines.slice(-(Number(process.env.LINES) || 40)).map((l) => `  ${l}`),
    ].join('\n');
  }
}
