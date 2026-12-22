// Several browser pages in one test process, on one clock that only moves when told. Every timer, socket and
// connection belongs to the page whose code made it, so a page can do what real ones do to a lesson:
//   close()   the tab is closed or reloaded, or the browser crashed: its code never runs again, nobody is told
//   sleep()   a laptop's lid, a phone in a pocket: timers and network stand still until wake()
//   slow      hidden for five minutes: its timers run once a minute (Chrome)
//   online    false: nothing gets out of it or into it, and nothing tells it so
//   lan       the network of a house or a school: those on the same one reach each other without the internet
//
// Code run inside page.run() belongs to that page, with everything it starts later (AsyncLocalStorage follows it
// through promises; timers and network events are put back into their page here).

import { AsyncLocalStorage } from 'node:async_hooks';
import { vi } from 'vitest';

const current = new AsyncLocalStorage<Page>();

export class Page {
  state: 'running' | 'asleep' | 'closed' = 'running';
  slow = false;
  online = true;
  lan = '';
  /** what came due while asleep: it runs at wake-up */
  readonly due = new Map<unknown, () => void>();
  private sleptAt = 0;

  constructor(readonly name: string) {}

  run<T>(fn: () => T): T {
    return current.run(this, fn);
  }

  /** Something happens to this page (a message arrives, a connection closes): lost once it is closed, and while it
   * sleeps, unless it is `kept` until it wakes up. */
  event(fn: () => void, kept = false): void {
    if (this.state === 'running') this.run(fn);
    else if (this.state === 'asleep' && kept) this.due.set(fn, () => this.run(fn));
  }

  /** Can it send and receive right now? */
  get reachable(): boolean {
    return this.state === 'running' && this.online;
  }

  close(): void {
    this.state = 'closed';
    this.due.clear();
  }

  sleep(): void {
    this.state = 'asleep';
    this.sleptAt = Date.now();
  }

  /** Back; resolves to how long it slept (ms). */
  wake(): number {
    this.state = 'running';
    const due = [...this.due.values()];
    this.due.clear();
    for (const fn of due) fn();
    return Date.now() - this.sleptAt;
  }
}

/** The page whose code is running, if any. */
export const pageHere = (): Page | undefined => current.getStore();

/** The page whose code is running. */
export function thisPage(): Page {
  const p = current.getStore();
  if (!p) throw new Error('not inside page.run()');
  return p;
}

/** Run something that belongs to no page (the network's own timers go on while a page sleeps). */
export function outside<T>(fn: () => T): T {
  return current.exit(fn);
}

type Fn = (...args: unknown[]) => void;

/** The clock stands still from here on (useRealTimers() ends it), and timers belong to their page. The same time of
 * day in every run, so that everything happens again exactly. */
export function fakeClock(): void {
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'performance'],
    now: Date.UTC(2026, 0, 1),
  });
  const { setTimeout: later, clearTimeout: cancel, setInterval: every } = globalThis;
  const g = globalThis as unknown as Record<string, unknown>;
  type Make = (fn: () => void, ms: number) => unknown;
  const nextMinute = (ms: number) => 60_000 * Math.ceil((Date.now() + ms) / 60_000) - Date.now();
  const owned =
    (make: Make, whenSlow: (ms: number) => number) =>
    (fn: Fn, ms = 0, ...args: unknown[]) => {
      const page = current.getStore();
      if (!page) return make(() => fn(...args), ms);
      const run = () => page.run(() => fn(...args));
      const timer: unknown = make(
        () => {
          if (page.state === 'running') run();
          else if (page.state === 'asleep') page.due.set(timer, run);
        },
        page.slow ? whenSlow(ms) : ms,
      );
      return timer;
    };
  const cancelled = (timer: unknown) => {
    current.getStore()?.due.delete(timer);
    cancel(timer as Parameters<typeof cancel>[0]);
  };
  g.setTimeout = owned(later as unknown as Make, nextMinute);
  g.setInterval = owned(every as unknown as Make, (ms) => Math.max(ms, 60_000));
  g.clearTimeout = cancelled;
  g.clearInterval = cancelled;
}

/** Time passes (and everything that is due happens). */
export async function pass(ms: number): Promise<void> {
  await vi.advanceTimersByTimeAsync(ms);
}

/** Random numbers that are the same for the same seed (mulberry32). */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
