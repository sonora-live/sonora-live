// A new release, and pages brought back by the browser: when the page may load itself again, and when somebody's
// lesson would end by it. With a page made of the few things src/app/update.ts asks of one.

import { signal } from '@preact/signals';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { rejoinWhenRestored } from '../../src/app/platform.ts';

/** what the page is told, by the name of the event */
let heard: Map<string, (e: unknown) => void>;
let reload: ReturnType<typeof vi.fn>;
let stored: Map<string, string>;
/** the build on the server */
let online: string;
/** how long the page takes to be fetched afresh, before it can be loaded again */
let refreshMs: number;

beforeEach(() => {
  vi.useFakeTimers();
  vi.resetModules();
  heard = new Map();
  reload = vi.fn();
  stored = new Map();
  online = 'new';
  refreshMs = 2000;
  const addEventListener = (name: string, fn: (e: unknown) => void) => heard.set(name, fn);
  vi.stubGlobal('window', { addEventListener });
  vi.stubGlobal('document', { hidden: false, addEventListener, querySelector: () => ({ content: 'old' }) });
  vi.stubGlobal('navigator', {});
  vi.stubGlobal('location', { href: 'https://lesson.example/#ABC234', reload });
  vi.stubGlobal('sessionStorage', {
    getItem: (k: string) => stored.get(k) ?? null,
    setItem: (k: string, v: string) => stored.set(k, v),
    removeItem: (k: string) => stored.delete(k),
  });
  vi.stubGlobal('fetch', async (url: string) => {
    if (url.includes('version.json')) return Response.json({ build: online });
    await new Promise((r) => setTimeout(r, refreshMs));
    return new Response('');
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** The page opens, with the person at `phase`. */
async function open(phase: 'lobby' | 'room') {
  const where = signal<'lobby' | 'room' | 'left'>(phase);
  const { watchForUpdates } = await import('../../src/app/update.ts');
  watchForUpdates(() => where.value);
  await vi.advanceTimersByTimeAsync(0);
  return where;
}

describe('a new release', () => {
  it('is loaded as the page opens, before anything else', async () => {
    await open('lobby');
    await vi.advanceTimersByTimeAsync(refreshMs);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('never throws out someone who entered a lesson while it was being fetched; it comes when they leave', async () => {
    const where = await open('lobby');
    await vi.advanceTimersByTimeAsync(refreshMs / 2);
    where.value = 'room'; // quick to press Join
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(reload).not.toHaveBeenCalled();
    where.value = 'lobby';
    await vi.advanceTimersByTimeAsync(30_000);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('waits in the lobby while another tab is in a lesson: it would take files from under that one', async () => {
    /** the lessons in this browser */
    const held: { name: string }[] = [];
    const locks = {
      query: async () => ({ held }),
      request: async (name: string, _: unknown, during: () => Promise<void>) => {
        const lock = { name };
        held.push(lock);
        await during();
        held.splice(held.indexOf(lock), 1);
      },
    };
    vi.stubGlobal('navigator', { locks });
    online = 'old';
    // (two pages of the site: each has its own copy of the code)
    const lesson = await open('room');
    vi.resetModules();
    await open('lobby');
    online = 'new';
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(reload).not.toHaveBeenCalled();
    // (it is over: the goodbye page may stay open for days)
    lesson.value = 'left';
    await vi.advanceTimersByTimeAsync(60_000 + refreshMs);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(held).toEqual([]);
  });

  it('that comes during a lesson waits for its end, and for a hand that has left the page', async () => {
    online = 'old';
    const where = await open('room');
    online = 'new';
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    heard.get('pointerdown')!({});
    where.value = 'lobby';
    await vi.advanceTimersByTimeAsync(10_000);
    expect(reload).not.toHaveBeenCalled();
    // back in for another one before it was time
    where.value = 'room';
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(reload).not.toHaveBeenCalled();
    where.value = 'lobby';
    await vi.advanceTimersByTimeAsync(refreshMs + 100);
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

describe('the offline copy', () => {
  it('is not renewed during a lesson: it would throw away files the lesson has not loaded yet', async () => {
    const update = vi.fn(async () => {});
    const registration = { update };
    const serviceWorker = { register: async () => registration, getRegistration: async () => registration };
    vi.stubGlobal('navigator', { serviceWorker });
    online = 'old';
    const where = await open('lobby');
    where.value = 'room';
    online = 'new';
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(update).not.toHaveBeenCalled();
    // nor on the way to a lesson: the page about to be loaded again looks for it by itself
    where.value = 'lobby';
    await vi.advanceTimersByTimeAsync(refreshMs / 2);
    where.value = 'room';
    await vi.advanceTimersByTimeAsync(60_000);
    expect([update.mock.calls.length, reload.mock.calls.length]).toEqual([0, 0]);
  });
});

describe('a lesson the browser brings back (a swipe back to it)', () => {
  const back = (persisted: boolean) => heard.get('pageshow')!({ persisted });

  it('is loaded again: it would look like the lesson, with nobody in it', () => {
    rejoinWhenRestored(() => true);
    back(false); // the page opening the first time says so too
    expect(reload).not.toHaveBeenCalled();
    back(true);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('the lobby stays as it was', () => {
    rejoinWhenRestored(() => false);
    back(true);
    expect(reload).not.toHaveBeenCalled();
  });
});
