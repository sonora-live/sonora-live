// The lifecycle of the people in a lesson, with a fake clock and fake connections: every case that broke in real
// lessons (a network with no direct path, a reload, a phone back from the background, a duplicate offer) runs here
// in milliseconds.

import { beforeEach, describe, expect, it } from 'vitest';
import {
  FORGET_UNREACHABLE_MS,
  LEAVE_NOTICE_MS,
  Participants,
  type Departure,
  type LinkLike,
  type PeerView,
  validState,
  type RemoteState,
} from '../../src/app/participants.ts';
import type { SignalData } from '../../src/net/peer.ts';
import type { MemberInfo } from '../../src/net/room.ts';

let cids = 0;
class FakeLink implements LinkLike {
  everConnected = false;
  broke = false;
  remoteFingerprint: string | null = null;
  readonly cid = `c${++cids}`;
  remoteCid: string | null = null;
  yields = false;
  closed = false;
  ok = false;
  restarts = 0;
  received: SignalData[] = [];
  constructor(
    readonly id: string,
    readonly initiator: boolean,
  ) {}
  healthy(): boolean {
    return this.ok && !this.closed;
  }
  async receiveSignal(d: SignalData): Promise<void> {
    this.received.push(d);
    if (d.cid && !this.remoteCid) this.remoteCid = d.cid;
    const fp = d.description?.sdp?.match(/a=fingerprint:(\S+ \S+)/)?.[1];
    if (fp) this.remoteFingerprint = fp;
  }
  restartIce(): void {
    this.restarts++;
  }
  close(): void {
    this.closed = true;
  }
}

const STATE: RemoteState = {
  mic: true,
  cam: true,
  extra: null,
  sound: 'pure',
  stereo: true,
  midi: { device: '', sending: false, receiving: true },
};

const info = (id: string, name = id): MemberInfo => ({ id, name, role: 'player', since: 1 });
const offer = (fp: string, tags: { cid?: string; to?: string } = {}): SignalData => ({
  description: { type: 'offer', sdp: `v=0\r\na=fingerprint:sha-256 ${fp}\r\n` },
  ...tags,
});

/** A lesson as seen from "me", with a clock that only moves when told. */
function world(opts: { accept?: boolean; making?: Promise<void> } = {}) {
  let now = 0;
  let timers: { at: number; fn: () => void; id: number }[] = [];
  let nextTimer = 1;
  const events: string[] = [];
  const links: FakeLink[] = [];
  /** what was sent through the brokers about connections */
  const signals: ({ to: string } & SignalData)[] = [];
  let views: PeerView[] = [];
  const parts = new Participants<FakeLink>(
    {
      createLink: async (i, initiator) => {
        await opts.making;
        const l = new FakeLink(i.id, initiator);
        links.push(l);
        return l;
      },
      acceptOffer: () => opts.accept ?? true,
      signal: (to, d) => signals.push({ to, ...d }),
      onConnected: (l) => events.push(`connected ${l.id}`),
      onJoined: (v) => events.push(`joined ${v.info.name}`),
      onLeft: (i, how: Departure) => events.push(`${how} ${i.name}`),
      onGone: (id) => events.push(`gone ${id}`),
      askAgain: () => events.push('asked who is here'),
      onLost: () => events.push('lost one'),
      publish: (v) => (views = v),
      now: () => now,
      setTimer: (fn, ms) => {
        const t = { at: now + ms, fn, id: nextTimer++ };
        timers.push(t);
        return t.id;
      },
      clearTimer: (id) => (timers = timers.filter((t) => t.id !== id)),
      log: () => {},
    },
    () => 'me',
  );
  const advance = async (ms: number) => {
    const end = now + ms;
    for (;;) {
      const due = timers.filter((t) => t.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!due) break;
      timers = timers.filter((t) => t !== due);
      now = due.at;
      due.fn();
      await Promise.resolve();
    }
    now = end;
    await flush();
  };
  const flush = async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
  };
  /** the link opens, and they introduce themselves */
  const connect = async (l: FakeLink, name = l.id) => {
    // a real link knows the other side's fingerprint once negotiated (from their offer or their answer)
    l.remoteFingerprint ??= `answer-${l.id}`;
    l.everConnected = true;
    l.ok = true;
    parts.linkState(l, 'connected');
    parts.introduced(l, info(l.id, name), STATE);
  };
  return {
    parts,
    events,
    links,
    signals,
    views: () => views,
    advance,
    flush,
    connect,
    last: () => links[links.length - 1],
  };
}

describe('the people in a lesson', () => {
  let w: ReturnType<typeof world>;
  beforeEach(() => {
    w = world();
  });

  it('connects, announces once, and says goodbye once, a moment later', async () => {
    await w.parts.open(info('leo', 'Leo'), true);
    expect(w.views()[0].link).toBe('connecting');
    await w.connect(w.last(), 'Leo');
    expect(w.views()[0].link).toBe('connected');
    expect(w.events.filter((e) => e.startsWith('joined'))).toEqual(['joined Leo']);
    // introducing again (a state update) is not a new arrival
    w.parts.introduced(w.last(), info('leo', 'Leo'), STATE);
    expect(w.events.filter((e) => e.startsWith('joined'))).toHaveLength(1);
    w.parts.bye('leo');
    expect(w.views()).toEqual([]);
    expect(w.events).not.toContain('left Leo');
    await w.advance(LEAVE_NOTICE_MS);
    expect(w.events.filter((e) => e === 'left Leo')).toHaveLength(1);
  });

  it('opens one connection, however many offers and opens arrive while it is being made', async () => {
    const a = w.parts.open(info('leo'), false);
    const b = w.parts.signal('leo', offer('AA'));
    const c = w.parts.open(info('leo'), true);
    await Promise.all([a, b, c]);
    expect(w.links).toHaveLength(1);
    expect(w.last().received).toHaveLength(1);
  });

  it('a network with no direct path: a steady "unreachable" person, kept through retries, then connected', async () => {
    await w.parts.open(info('leo', 'Leo'), true);
    const first = w.last();
    w.parts.lost(first);
    expect(w.views()[0]).toMatchObject({ link: 'closed', failures: 1 });
    expect(w.events.some((e) => e.startsWith('lost') || e.startsWith('left'))).toBe(false);
    // the room tries again (their hello, their offer): same person, still explained
    await w.parts.signal('leo', offer('BB'));
    expect(w.links).toHaveLength(2);
    expect(w.views()[0]).toMatchObject({ link: 'connecting', failures: 1 });
    w.parts.lost(w.last());
    expect(w.views()[0].failures).toBe(2);
    // the network allows it now
    await w.parts.signal('leo', offer('CC'));
    await w.connect(w.last(), 'Leo');
    expect(w.views()[0]).toMatchObject({ link: 'connected' });
    expect(w.views()[0].failures).toBeUndefined();
    expect(w.events.filter((e) => e.startsWith('joined'))).toEqual(['joined Leo']);
  });

  it('who could not be reached while their browser crashed, and is back in a new tab, is not there twice', async () => {
    await w.parts.open({ ...info('leo', 'Leo'), browser: 'b1' }, true);
    w.parts.lost(w.last());
    expect(w.views()[0]).toMatchObject({ link: 'closed', failures: 1 });
    const back = { ...info('leo2', 'Leo'), browser: 'b1' };
    await w.parts.open(back, true);
    w.last().everConnected = true;
    w.parts.linkState(w.last(), 'connected');
    w.parts.introduced(w.last(), back, STATE);
    expect(w.views().map((v) => v.id)).toEqual(['leo2']);
    expect(w.events).toEqual(['connected leo2', 'gone leo', 'joined Leo']);
  });

  it('nor when it crashed while we were still trying to reach them', async () => {
    await w.parts.open({ ...info('leo', 'Leo'), browser: 'b1' }, true);
    const first = w.last();
    const back = { ...info('leo2', 'Leo'), browser: 'b1' };
    await w.parts.open(back, true);
    w.last().everConnected = true;
    w.parts.linkState(w.last(), 'connected');
    w.parts.introduced(w.last(), back, STATE);
    w.parts.lost(first);
    expect(w.views().map((v) => v.id)).toEqual(['leo2']);
  });

  it('forgets an unreachable person after a while without attempts, silently', async () => {
    await w.parts.open(info('leo', 'Leo'), true);
    w.parts.lost(w.last());
    await w.advance(FORGET_UNREACHABLE_MS - 1);
    expect(w.views()).toHaveLength(1);
    await w.advance(1);
    expect(w.views()).toHaveLength(0);
    expect(w.events.some((e) => e.startsWith('lost') || e.startsWith('left'))).toBe(false);
  });

  it('a reload (goodbye, then a new connection within seconds) says nothing at all', async () => {
    await w.parts.open(info('leo', 'Leo'), true);
    await w.connect(w.last(), 'Leo');
    w.events.length = 0;
    w.parts.bye('leo');
    await w.advance(1600);
    await w.parts.signal('leo', offer('NEW'));
    await w.connect(w.last(), 'Leo');
    await w.advance(LEAVE_NOTICE_MS * 2);
    expect(w.events.filter((e) => /^(joined|left|lost)/.test(e))).toEqual([]);
  });

  it('their new connection (a new fingerprint) replaces the old one: same person, no notice', async () => {
    await w.parts.signal('leo', offer('OLD'));
    const old = w.last();
    await w.connect(old, 'Leo');
    w.events.length = 0;
    await w.parts.signal('leo', offer('NEW'));
    expect(old.closed).toBe(true);
    expect(w.links).toHaveLength(2);
    expect(w.views()[0].link).toBe('reconnecting');
    await w.connect(w.last(), 'Leo');
    expect(w.views()).toHaveLength(1);
    expect(w.events.filter((e) => /^(joined|left|lost)/.test(e))).toEqual([]);
    // the old link's late events change nothing
    w.parts.lost(old);
    w.parts.linkState(old, 'reconnecting');
    expect(w.views()[0].link).toBe('connected');
  });

  it('the same offer again (a duplicate through both paths) does not replace anything', async () => {
    await w.parts.signal('leo', offer('SAME'));
    await w.connect(w.last());
    await w.parts.signal('leo', offer('SAME'));
    expect(w.links).toHaveLength(1);
  });

  it('back from a long time in the background: dead connections replaced at once, as the same people', async () => {
    await w.parts.open(info('leo', 'Leo'), true);
    const old = w.last();
    await w.connect(old, 'Leo');
    w.events.length = 0;
    old.ok = false; // it died while the phone slept
    w.parts.resume(90_000);
    expect(old.restarts).toBe(1);
    await w.advance(300);
    expect(old.closed).toBe(true);
    const fresh = w.last();
    expect(fresh).not.toBe(old);
    expect(fresh.initiator).toBe(true);
    await w.connect(fresh, 'Leo');
    expect(w.events.filter((e) => /^(joined|left|lost)/.test(e))).toEqual([]);
  });

  it('back from the background, a stale offer from their old connection is dropped, not applied to the new one', async () => {
    await w.parts.signal('leo', offer('THEIRS', { cid: 'theirs-1' }));
    const old = w.last();
    await w.connect(old, 'Leo');
    old.ok = false;
    w.parts.resume(90_000);
    await w.advance(300);
    const fresh = w.last();
    expect(fresh).not.toBe(old);
    // their old link, still repairing, resends its offer to our old connection
    await w.parts.signal('leo', offer('THEIRS', { cid: 'theirs-1', to: old.cid }));
    expect(fresh.received).toHaveLength(0);
    // their answer to our new offer goes through
    await w.parts.signal('leo', { description: { type: 'answer', sdp: 'v=0' }, cid: 'theirs-2', to: fresh.cid });
    expect(fresh.received).toHaveLength(1);
    expect(w.links).toHaveLength(2);
  });

  it('an offer from a newer connection of theirs (a new connection id) replaces the old one', async () => {
    await w.parts.signal('leo', offer('SAME', { cid: 'old' }));
    await w.connect(w.last(), 'Leo');
    await w.parts.signal('leo', offer('SAME', { cid: 'new' }));
    expect(w.links).toHaveLength(2);
    expect(w.links[0].closed).toBe(true);
  });

  it('back after a long sleep, a connection that looks healthy is asked about, not replaced', async () => {
    await w.parts.signal('leo', offer('THEIRS', { cid: 'theirs-1' }));
    await w.connect(w.last(), 'Leo');
    w.parts.resume(90_000);
    expect(w.signals).toEqual([{ to: 'theirs-1', check: true, cid: w.last().cid }]);
    await w.advance(10_000);
    expect(w.links).toHaveLength(1);
    expect(w.last().closed).toBe(false);
    // asked the same ourselves, about a connection we still have: nothing to do
    await w.parts.signal('leo', { check: true, cid: 'theirs-1', to: w.last().cid });
    expect(w.links).toHaveLength(1);
    expect(w.last().received).toHaveLength(1);
  });

  it('someone whose place was given to another meanwhile is told so, and does not wait for a dead connection', async () => {
    // (at the end of who has no place for them)
    const room = { accept: true };
    const full = world(room);
    await full.parts.signal('mia', offer('MIA', { cid: 'mia-1' }));
    await full.connect(full.last(), 'Mia');
    room.accept = false;
    await full.parts.signal('leo', { check: true, cid: 'theirs-1', to: 'mine-1' });
    expect(full.links).toHaveLength(1);
    expect(full.signals).toEqual([{ to: 'theirs-1', gone: true }]);
    // (at theirs) about an older connection of ours: nothing changes; about this one: it is over
    await w.parts.signal('leo', offer('THEIRS', { cid: 'theirs-1' }));
    await w.connect(w.last(), 'Leo');
    await w.parts.signal('leo', { gone: true, to: 'an older one' });
    expect(w.last().closed).toBe(false);
    await w.parts.signal('leo', { gone: true, to: w.last().cid });
    expect(w.last().closed).toBe(true);
    expect(w.events).toContain('lost one');
    // (we are not in touch with them at all: nothing)
    await w.parts.signal('mia', { gone: true, to: 'x' });
    expect(w.links).toHaveLength(1);
  });

  it('someone we had given up on, back and still using the old connection, gets a new one from us', async () => {
    await w.parts.signal('mia', offer('MIA', { cid: 'mia-1' }));
    await w.connect(w.last(), 'Mia');
    await w.parts.signal('leo', offer('THEIRS', { cid: 'theirs-1' }));
    const old = w.last();
    await w.connect(old, 'Leo');
    w.parts.lost(old);
    await w.advance(LEAVE_NOTICE_MS);
    // (how they ask: back from a long sleep, or, an older version of the page, by repairing)
    for (const ask of [
      { check: true as const, cid: 'theirs-1', to: old.cid },
      offer('X', { cid: 'theirs-1', to: old.cid }),
    ])
      await w.parts.signal('leo', ask);
    await w.flush();
    expect(w.links).toHaveLength(3);
    expect(w.last().initiator).toBe(true);
    // on screen once it works
    expect(w.views()[1].quiet).toBe(true);
    await w.connect(w.last(), 'Leo');
    expect(w.views()[1]).toMatchObject({ link: 'connected', info: { name: 'Leo' } });
    expect(w.views()[1].quiet).toBeUndefined();
    expect(w.events).not.toContain('asked who is here');
  });

  it('with nobody else here, it is their room that goes on: we ask to come in, and get its rules', async () => {
    await w.parts.signal('leo', offer('OLD', { cid: 'theirs-1', to: 'our-old-page' }));
    await w.flush();
    expect(w.links).toHaveLength(0);
    expect(w.events).toEqual(['asked who is here']);
    // (their answer brings our offer; theirs, should it come first, is taken)
    await w.parts.signal('leo', offer('NEW', { cid: 'theirs-2' }));
    expect(w.links).toHaveLength(1);
  });

  it('nobody is called back into a room that is full by now, nor when they said goodbye to an old page of ours', async () => {
    const full = world({ accept: false });
    await full.parts.signal('leo', offer('X', { cid: 'theirs-1', to: 'our-old-connection' }));
    await full.flush();
    expect(full.links).toHaveLength(0);
    // details of a connection alone (its offer is on the way, or never came) are no reason either
    await w.parts.signal('leo', { candidate: {}, cid: 'theirs-1', to: 'our-old-connection' });
    await w.flush();
    expect(w.links).toHaveLength(0);
  });

  it('we introduce ourselves once on each connection: not again after an interruption, but again on a new one', async () => {
    await w.parts.open(info('leo', 'Leo'), true);
    const first = w.last();
    await w.connect(first, 'Leo');
    for (let i = 0; i < 3; i++) {
      w.parts.linkState(first, 'reconnecting');
      w.parts.linkState(first, 'connected');
    }
    expect(w.events.filter((e) => e === 'connected leo')).toHaveLength(1);
    expect(w.parts.state('leo')).toBe('connected');
    await w.parts.signal('leo', offer('NEW'));
    await w.connect(w.last(), 'Leo');
    expect(w.events.filter((e) => e === 'connected leo')).toHaveLength(2);
  });

  it('back twice in a row (a phone says so twice): one look at the connections, one new one', async () => {
    await w.parts.open(info('leo', 'Leo'), true);
    await w.connect(w.last(), 'Leo');
    w.last().ok = false;
    w.parts.resume(20_000);
    w.parts.resume(90_000);
    await w.advance(300);
    expect(w.links).toHaveLength(2);
    // and once more while the new one is being made: it is not made again
    w.parts.resume(90_000);
    await w.advance(5000);
    expect(w.links).toHaveLength(2);
  });

  it('a short look at another app does not start a connection over that is still being made; a long sleep does', async () => {
    await w.parts.open(info('leo', 'Leo'), true);
    await w.advance(10_000);
    w.parts.resume(5000);
    await w.advance(5000);
    expect(w.links).toHaveLength(1);
    await w.advance(5000);
    w.parts.resume(19_000 + 3000);
    await w.advance(300);
    expect(w.links).toHaveLength(1); // made while the page was away
    w.parts.resume(1000_000);
    await w.advance(300);
    expect(w.links).toHaveLength(1);
    await w.advance(60_000);
    w.parts.resume(30_000);
    await w.advance(300);
    expect(w.links).toHaveLength(2);
  });

  it('after leaving, nothing is looked at any more', async () => {
    await w.parts.open(info('leo', 'Leo'), true);
    await w.connect(w.last(), 'Leo');
    w.last().ok = false;
    w.parts.resume(90_000);
    w.parts.clear();
    await w.parts.open(info('mia', 'Mia'), true);
    await w.connect(w.last(), 'Mia');
    w.last().ok = false;
    await w.advance(10_000);
    expect(w.links).toHaveLength(2);
  });

  it('back after a short absence: a healthy connection is left alone', async () => {
    await w.parts.open(info('leo'), true);
    await w.connect(w.last());
    w.parts.resume(5000);
    await w.advance(5000);
    expect(w.links).toHaveLength(1);
  });

  it('a connection that worked and is then lost for good is announced as lost, once', async () => {
    await w.parts.open(info('leo', 'Leo'), true);
    await w.connect(w.last(), 'Leo');
    w.parts.linkState(w.last(), 'reconnecting');
    expect(w.views()[0].link).toBe('reconnecting');
    w.parts.lost(w.last());
    expect(w.views()).toHaveLength(0);
    await w.advance(LEAVE_NOTICE_MS);
    expect(w.events.filter((e) => e === 'lost Leo')).toHaveLength(1);
  });

  it('a connection our own browser gave up is made anew at once: the same person, and nothing is said', async () => {
    const w = world();
    await w.parts.open(info('leo', 'Leo'), false);
    await w.connect(w.last(), 'Leo');
    await w.advance(5000);
    w.events.length = 0;
    w.last().broke = true;
    w.parts.lost(w.last());
    await w.flush();
    expect(w.links.map((l) => [l.closed, l.initiator])).toEqual([
      [true, false],
      [false, true],
    ]);
    expect(w.views().map((v) => `${v.info.name} ${v.link}`)).toEqual(['Leo reconnecting']);
    await w.connect(w.last(), 'Leo');
    await w.advance(10_000);
    expect(w.events).toEqual(['gone leo', 'connected leo']);
    // (and when that one never opens, they are gone)
    w.last().broke = true;
    w.parts.lost(w.last());
    await w.flush();
    w.parts.lost(w.last());
    await w.advance(10_000);
    expect(w.views()).toEqual([]);
    expect(w.events.slice(2)).toEqual(['gone leo', 'gone leo', 'lost one', 'lost Leo']);
  });

  it('someone who leaves while the connection to their reloaded page is being made is gone', async () => {
    const opts: { making?: Promise<void> } = {};
    const w = world(opts);
    await w.parts.open(info('leo', 'Leo'), true);
    w.last().remoteCid = 'before';
    await w.connect(w.last(), 'Leo');
    // (the relay's addresses are asked for, now and then: src/net/ice.ts)
    let made = () => {};
    opts.making = new Promise((r) => (made = r));
    void w.parts.signal('leo', offer('BB:02', { cid: 'after' }));
    await w.flush();
    w.parts.bye('leo');
    made();
    await w.advance(10_000);
    expect(w.views()).toEqual([]);
    expect(w.links.map((l) => l.closed)).toEqual([true, true]);
  });

  it('the first attempt repairing itself still reads "connecting", not "reconnecting"', async () => {
    await w.parts.open(info('leo'), true);
    w.parts.linkState(w.last(), 'reconnecting');
    expect(w.views()[0].link).toBe('connecting');
  });

  it('a full room refuses a stranger’s offer, but not one from someone already in', async () => {
    const full = world({ accept: false });
    await full.parts.signal('stranger', offer('X'));
    expect(full.links).toHaveLength(0);
    await full.parts.open(info('leo'), true);
    await full.connect(full.last());
    await full.parts.signal('leo', offer('NEW'));
    expect(full.links).toHaveLength(2);
  });

  it('a page reload the room detects: the old place waits for the new connection, then gives up', async () => {
    await w.parts.open(info('leo', 'Leo'), true);
    await w.connect(w.last(), 'Leo');
    w.events.length = 0;
    w.parts.expectBack('leo');
    expect(w.views()[0].link).toBe('reconnecting');
    await w.advance(15_000);
    expect(w.views()).toHaveLength(0);
    await w.advance(LEAVE_NOTICE_MS);
    expect(w.events.filter((e) => e === 'lost Leo')).toHaveLength(1);
  });

  it('told of the same reload again, once their new connection is there: it stays', async () => {
    const arrival = (since: number) => ({ ...info('leo', 'Leo'), since });
    await w.parts.open(arrival(1), true);
    await w.connect(w.last(), 'Leo');
    w.parts.remember(arrival(2000));
    w.parts.expectBack('leo');
    expect(w.parts.state('leo')).toBe('awaiting');
    expect(w.views()[0].link).toBe('reconnecting');
    // the room sees the arrival it told of, and takes it for no other reload
    expect(w.parts.members()).toEqual([arrival(2000)]);
    await w.parts.signal('leo', offer('NEW', { cid: 'new' }));
    const fresh = w.last();
    w.parts.expectBack('leo');
    expect(fresh.closed).toBe(false);
    await w.connect(fresh, 'Leo');
    await w.advance(20_000);
    expect(w.views()[0].link).toBe('connected');
    expect(w.links).toHaveLength(2);
  });

  it('a new connection starts without their old screen, its sound included', async () => {
    await w.parts.open(info('leo', 'Leo'), true);
    await w.connect(w.last(), 'Leo');
    const stream = {} as MediaStream;
    w.parts.patch('leo', { video: stream, ...{ screenAudio: stream } });
    expect(w.views()[0].screenAudio).toBe(stream);
    await w.parts.signal('leo', offer('NEW'));
    expect(w.views()[0]).toMatchObject({ video: null, screenAudio: null });
  });

  it('roster repair: a member we miss is connected quietly, after a grace period, by the smaller id only', async () => {
    w.parts.roster([info('zed')]);
    expect(w.links).toHaveLength(0);
    await w.advance(8000);
    w.parts.roster([info('zed')]);
    await w.flush();
    expect(w.links).toHaveLength(1); // 'me' < 'zed': we start
    expect(w.views()[0].quiet).toBe(true);
    // a quiet attempt that fails leaves nothing behind
    w.parts.lost(w.last());
    expect(w.views()).toHaveLength(0);
    // the other way round, they start
    w.parts.roster([info('abe')]);
    await w.advance(8000);
    w.parts.roster([info('abe')]);
    await w.flush();
    expect(w.links).toHaveLength(1);
  });

  it('after our page was reloaded, someone still repairing the connection to the old one is called back', async () => {
    await w.parts.signal('mia', offer('MIA', { cid: 'mia-1' }));
    await w.connect(w.last(), 'Mia');
    await w.parts.signal('leo', offer('OLD', { cid: 'theirs-1', to: 'our-old-page' }));
    await w.flush();
    // their old offer goes nowhere; ours makes them replace that connection
    expect(w.links).toHaveLength(2);
    expect(w.last()).toMatchObject({ initiator: true, received: [] });
    // their fresh offer (no receiver named), should it cross ours, is for the same connection
    await w.parts.signal('leo', offer('NEW', { cid: 'theirs-2' }));
    expect(w.links).toHaveLength(2);
    expect(w.last().received).toHaveLength(1);
  });

  it('a connection that cannot even be created counts as a failed attempt, and the next attempt is made', async () => {
    let fail = true;
    const made: FakeLink[] = [];
    const host = {
      createLink: async (i: MemberInfo) => {
        if (fail) throw new Error('InvalidAccessError');
        const l = new FakeLink(i.id, true);
        made.push(l);
        return l;
      },
      acceptOffer: () => true,
      signal: () => {},
      onConnected: () => {},
      onJoined: () => {},
      onLeft: () => {},
      onGone: () => {},
      askAgain: () => {},
      onLost: () => {},
      publish: (v: PeerView[]) => (views = v),
      now: () => 0,
      setTimer: () => 0,
      clearTimer: () => {},
      log: () => {},
    };
    let views: PeerView[] = [];
    const parts = new Participants<FakeLink>(host, () => 'me');
    expect(await parts.open(info('leo', 'Leo'), true)).toBeNull();
    expect(views[0]).toMatchObject({ link: 'closed', failures: 1 });
    expect(parts.busy()).toBe(false);
    fail = false;
    expect(await parts.open(info('leo', 'Leo'), true)).toBe(made[0]);
    expect(views[0].link).toBe('connecting');
  });

  it('leaving closes everything and announces nothing, even what was pending', async () => {
    await w.parts.open(info('leo', 'Leo'), true);
    await w.connect(w.last(), 'Leo');
    await w.parts.open(info('mia', 'Mia'), true);
    w.parts.bye('mia');
    w.parts.clear();
    await w.advance(LEAVE_NOTICE_MS * 2);
    expect(w.links.every((l) => l.closed)).toBe(true);
    expect(w.views()).toEqual([]);
    expect(w.events.filter((e) => /^(left|lost)/.test(e))).toEqual([]);
  });

  it('a connection that arrives after the person was given up is closed at once', async () => {
    let resolve!: (l: FakeLink) => void;
    const slow = new Participants<FakeLink>(
      {
        createLink: () => new Promise((r) => (resolve = r)),
        acceptOffer: () => true,
        signal: () => {},
        onConnected: () => {},
        onJoined: () => {},
        onLeft: () => {},
        onGone: () => {},
        askAgain: () => {},
        onLost: () => {},
        publish: () => {},
        now: () => 0,
        setTimer: () => 0,
        clearTimer: () => {},
        log: () => {},
      },
      () => 'me',
    );
    const p = slow.open(info('leo'), true);
    slow.clear();
    const l = new FakeLink('leo', true);
    resolve(l);
    await p;
    expect(l.closed).toBe(true);
    expect(slow.links()).toEqual([]);
  });
});

describe('what someone says of themselves', () => {
  it('is checked before anything is made of it', () => {
    expect(validState(undefined)).toBeNull();
    expect(validState('here')).toBeNull();
    expect(validState({ ...STATE })).toMatchObject(STATE);
    // (a page that says nothing of its instrument, or nonsense)
    for (const midi of [undefined, null, 'piano', { device: { a: 1 }, sending: 'yes' }])
      expect(validState({ ...STATE, midi })!.midi).toMatchObject({ device: '', sending: false });
    const odd = validState({
      ...STATE,
      sendMs: 1e300,
      hearExtra: '40',
      cannotOpen: 'all',
      cannotYet: { 0: 'song' },
      midi: { device: 'x'.repeat(1e5) },
    })!;
    for (const x of [odd.sendMs, odd.hearExtra, odd.cannotOpen, odd.cannotYet]) expect(x).toBeUndefined();
    expect(odd.midi.device.length).toBeLessThan(100);
  });
});
