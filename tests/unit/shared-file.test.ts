// The file behind the track or the score on one side of a lesson: from being heard of to being open.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CLOSED_KEPT_MS, SharedFile, type FileHost, type HeldFile } from '../../src/app/shared-file.ts';

const meta = (id: string) => ({ id, name: `${id}.pdf`, size: 3, mime: 'application/pdf' });
const blob = new Blob(['abc']);
const held = (id: string): HeldFile => ({ ...meta(id), blob });

function side(people: string[] = ['ana', 'ben']) {
  const log: string[] = [];
  let broken = false;
  const host = {
    selfId: () => 'me',
    observer: () => false,
    peers: () => people.map((id) => ({ id, link: 'connected', info: { id, name: id, role: 'player' } })) as never,
    send() {},
    note() {},
    mayControl: () => true,
    askFile: (to: string, _what: string, id: string) => people.includes(to) && !!log.push(`ask ${to} ${id}`),
    sendFile: (m: { id: string }, _b: Blob, to?: string) => {
      log.push(`send ${m.id} to ${to}`);
      return () => void log.push(`stop ${m.id} to ${to}`);
    },
  } satisfies FileHost;
  const f = new SharedFile<{ of: string }>(host, {
    what: 'score',
    open: async (x) => {
      if (broken) throw new Error('no network for the reader');
      return { of: x.id };
    },
    free: (d) => void log.push(`free ${d.of}`),
    arrived: (x, from) => void log.push(`arrived ${x.id} from ${from}`),
    opened: () => void log.push('opened'),
    closed: () => void log.push('closed'),
    failed: (x) => void log.push(`failed ${x.id}`),
  });
  return { f, log, people, at: () => f.state.value.at, breakIt: (b: boolean) => (broken = b) };
}
const wait = (ms = 0) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe('a file the lesson is about', () => {
  it('is wanted, arrives, opens; and is closed when the lesson moves on', async () => {
    const { f, log, at } = side();
    f.want('a');
    expect(at()).toBe('wanted');
    f.receiving('ana', meta('a'));
    expect(at()).toBe('arriving');
    f.progress('ana', 0.5);
    expect(f.incoming.value).toEqual({ name: 'a.pdf', progress: 0.5, from: 'ana' });
    f.received('ana', meta('a'), blob);
    expect(at()).toBe('opening');
    expect(f.has('a')).toBe(true);
    await wait();
    expect(f.doc.value).toEqual({ of: 'a' });
    f.want(null);
    expect(at()).toBe('none');
    expect(log).toEqual(['arrived a from ana', 'opened', 'closed', 'free a']);
  });

  it('is asked of those who have it, one after the other, until it comes', async () => {
    const { f, log } = side();
    f.want('a');
    await wait(20_000);
    expect(log).toEqual([]);
    f.told('ana', 'a', true);
    f.told('ben', 'a', true);
    f.told('cat', 'b', true);
    await wait(9000);
    expect(log).toEqual(['ask ana a', 'ask ana a', 'ask ben a']);
    f.receiving('ana', meta('a'));
    await wait(20_000);
    expect(log).toHaveLength(3);
    f.received('ana', meta('a'), null);
    // cut off: again, at once
    expect(log.slice(3)).toEqual(['ask ana a']);
  });

  it('whoever was asked has gone: the next one is asked at once', async () => {
    const { f, log, people } = side();
    f.want('a');
    f.told('ana', 'a', true);
    f.told('ben', 'a', true);
    await wait(300);
    expect(log).toEqual(['ask ana a']);
    people.splice(0, 1);
    f.peerGone('ana');
    await wait(300);
    expect(log).toEqual(['ask ana a', 'ask ben a']);
  });

  it('someone who has it but cannot be reached is asked as soon as they can be', async () => {
    const { f, log, people } = side([]);
    f.want('a');
    f.told('ana', 'a', true);
    await wait(5000);
    expect(log).toEqual([]);
    people.push('ana');
    await wait(1000);
    expect(log).toEqual(['ask ana a']);
  });

  it('a small file that comes before the word about it is not lost', async () => {
    const { f, log } = side();
    f.receiving('ana', meta('a'));
    f.received('ana', meta('a'), blob);
    f.want('a');
    await wait();
    expect(f.doc.value).toEqual({ of: 'a' });
    expect(log).toEqual(['arrived a from ana', 'opened']);
  });

  it('one that was still coming when the lesson moved on is not opened, nor kept', async () => {
    const { f, at } = side();
    f.want('a');
    f.receiving('ana', meta('a'));
    f.want('b');
    f.received('ana', meta('a'), blob);
    await wait();
    expect(at()).toBe('wanted');
    f.want('a');
    expect(at()).toBe('wanted');
  });

  it('a second copy from someone else is ignored', async () => {
    const { f, log } = side();
    f.want('a');
    f.receiving('ana', meta('a'));
    f.receiving('ben', meta('a'));
    f.progress('ben', 0.9);
    expect(f.incoming.value?.from).toBe('ana');
    f.received('ben', meta('a'), blob);
    f.received('ana', meta('a'), blob);
    await wait();
    expect(log.filter((x) => x.startsWith('arrived'))).toEqual(['arrived a from ben']);
  });

  it('one that does not open can be tried again', async () => {
    const s = side();
    s.breakIt(true);
    s.f.give(held('a'));
    await wait();
    expect(s.at()).toBe('failed');
    expect(s.f.failed.value).toBeInstanceOf(Error);
    s.breakIt(false);
    s.f.retry();
    await wait();
    expect(s.at()).toBe('ready');
    expect(s.f.failed.value).toBeNull();
  });

  it('replaced while it opens: the first never shows', async () => {
    const { f, log } = side();
    f.give(held('a'));
    f.give(held('b'));
    await wait();
    expect(f.doc.value).toEqual({ of: 'b' });
    expect(log).toEqual(['free a', 'opened']);
  });

  it('closed, it is kept for a moment, then let go', async () => {
    const { f, at } = side();
    f.give(held('a'));
    f.want(null);
    f.want('a');
    expect(at()).toBe('opening');
    f.want(null);
    await wait(CLOSED_KEPT_MS + 1);
    f.want('a');
    expect(at()).toBe('wanted');
  });
});

describe('sending it', () => {
  it('to everyone when it is chosen, and never twice at once to someone who asks', async () => {
    const { f, log } = side();
    f.give(held('a'));
    f.share();
    expect(log).toEqual(['send a to ana', 'send a to ben']);
    f.asked('ana', 'a');
    f.asked('ana', 'other');
    f.asked('stranger', 'a');
    expect(log).toHaveLength(2);
    // still nothing there after a while: what was on its way is stopped, and it goes again
    await wait(11_000);
    f.asked('ana', 'a');
    expect(log.slice(2)).toContain('stop a to ana');
    expect(log.filter((x) => x === 'send a to ana')).toHaveLength(2);
  });

  it('at once again after their connection was replaced', async () => {
    const { f, log } = side();
    f.give(held('a'));
    f.share();
    f.connected('ana');
    f.asked('ana', 'a');
    expect(log.filter((x) => x === 'send a to ana')).toHaveLength(2);
  });

  it('stops when they have it from someone else, when they leave, when it is replaced', () => {
    const { f, log } = side(['ana', 'ben', 'cat']);
    f.give(held('a'));
    f.share();
    f.told('ana', 'a', true);
    f.peerGone('ben');
    expect(log.slice(3)).toEqual(['stop a to ana', 'stop a to ben']);
    f.give(held('b'));
    expect(log.slice(5)).toEqual(['stop a to cat']);
  });
});
