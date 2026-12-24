// The relay kept in reserve (its allowance is small): when a connection offers it (src/net/peer.ts). How browsers use
// the two is in tests/e2e/network.spec.ts.

import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PeerLink, type SignalData } from '../../src/net/peer.ts';
import { fakeClock, Page, pass } from './support/pages.ts';
import { DirectPaths } from './support/webrtc.ts';

class Channel {
  readyState = 'connecting';
  onopen: (() => void) | null = null;
  close() {}
}
/** As much of a connection as the decision looks at. */
class Connection {
  static last: Connection;
  signalingState = 'have-local-offer';
  connectionState = 'new';
  localDescription = { type: 'offer', sdp: '' };
  onnegotiationneeded: () => void = () => {};
  onicecandidate: (e: { candidate: { toJSON(): { candidate: string } } | null }) => void = () => {};
  onconnectionstatechange: () => void = () => {};
  relays: string[] = [];
  searches = 0;
  constructor(c: RTCConfiguration) {
    Connection.last = this;
    this.setConfiguration(c);
  }
  setConfiguration(c: RTCConfiguration) {
    this.relays = c.iceServers!.map((s) => String(s.urls));
  }
  private asks = false;
  restartIce() {
    this.asks = true;
    this.ask();
  }
  /** (not while an offer has no answer) */
  private ask() {
    if (this.asks && this.signalingState === 'stable') queueMicrotask(() => this.onnegotiationneeded());
  }
  createOffer = async () => ({ type: 'offer', sdp: '' });
  async setLocalDescription() {
    this.signalingState = 'have-local-offer';
    this.searches += Number(this.asks);
    this.asks = false;
  }
  addTransceiver() {
    return { sender: { getParameters: () => ({}) } };
  }
  createDataChannel = () => new Channel();
  getTransceivers = () => [];
  async setRemoteDescription() {
    this.signalingState = 'stable';
    this.ask();
  }
  close() {}
  /** an address was found */
  finds(typ: 'srflx' | 'relay') {
    this.onicecandidate({ candidate: { toJSON: () => ({ candidate: `candidate:1 1 udp 1 1.2.3.4 9 typ ${typ}` }) } });
  }
  is(state: string) {
    this.connectionState = state;
    this.onconnectionstatechange();
  }
}

const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);
let asked = 0;
let offers: RTCIceServer[] = [];
/** We called someone, and they have answered (`before` that, this came). */
async function call(before?: SignalData) {
  const link = new PeerLink({
    id: 'b',
    selfId: 'a',
    initiator: true,
    iceServers: [{ urls: 'turn:main' }],
    reserve: async () => (asked++, offers),
    tracks: { audio: null, video: null, extra: null, screenAudio: null },
    streams: {} as never,
    params: { audioBitrate: 1, videoBitrate: 1, extraBitrate: 1 },
    tuning: { stereo: true, ptime: 10 },
  });
  if (before) await link.receiveSignal(before);
  await link.receiveSignal({ description: { type: 'answer', sdp: '' } });
  return { link, pc: Connection.last };
}
const connects = (link: PeerLink, pc: Connection) => {
  pc.is('connected');
  link.ctl.onopen!(new Event('open'));
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('RTCPeerConnection', Connection);
  asked = 0;
  offers = [{ urls: 'turn:reserve' }];
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('an address of theirs that overtakes their answer is not lost', async () => {
  const given: string[] = [];
  class Strict extends Connection {
    remoteDescription: object | null = null;
    async setRemoteDescription() {
      await super.setRemoteDescription();
      this.remoteDescription = {};
    }
    /** (as browsers do) */
    async addIceCandidate({ candidate }: RTCIceCandidateInit) {
      if (!this.remoteDescription) throw new DOMException('no remote description', 'InvalidStateError');
      given.push(candidate!);
    }
  }
  vi.stubGlobal('RTCPeerConnection', Strict);
  await call({ candidate: { candidate: 'the only one that works' } });
  expect(given).toEqual(['the only one that works']);
});

it('the network lets nobody through to the main relay: the one in reserve is offered two seconds later, once', async () => {
  const { link, pc } = await call();
  pc.finds('srflx');
  await wait(1900);
  expect([asked, pc.relays]).toEqual([0, ['turn:main']]);
  await wait(200);
  expect([asked, pc.relays, pc.searches]).toEqual([1, ['turn:main', 'turn:reserve'], 1]);
  await wait(20_000);
  expect([asked, pc.searches]).toEqual([1, 1]);
  link.close();
});

it('a lesson that starts by itself, or through the main relay, asks for no other, also when the other side is gone for a while', async () => {
  const { link, pc } = await call();
  pc.finds('relay');
  await wait(1000);
  connects(link, pc);
  await wait(60_000);
  // their laptop is closed: ours looks for other ways, and the main relay still answers
  pc.is('disconnected');
  await wait(5000);
  expect(pc.searches).toBe(1);
  pc.finds('relay');
  await wait(10_000);
  // (asked for once more: nobody has answered yet, and the browser waits for that)
  pc.is('failed');
  await wait(20_000);
  expect([asked, pc.relays]).toEqual([0, ['turn:main']]);
  // they are back, and it looks again
  await link.receiveSignal({ description: { type: 'answer', sdp: '' } });
  await wait(1900);
  pc.finds('relay');
  await wait(5000);
  expect([asked, pc.searches]).toEqual([0, 2]);
  link.close();
});

it('the main relay answers, but nothing comes of it: the other one is offered too', async () => {
  const { link, pc } = await call();
  pc.finds('relay');
  await wait(7900);
  expect(asked).toBe(0);
  await wait(200);
  expect(pc.relays).toEqual(['turn:main', 'turn:reserve']);
  link.close();
});

it('changed to a stricter network in the middle of a lesson: the one in reserve is found there', async () => {
  const { link, pc } = await call();
  pc.finds('relay');
  connects(link, pc);
  await wait(60_000);
  // no network at all at first: nobody can be asked
  offers = [];
  pc.is('failed');
  await wait(3000);
  expect([asked, pc.relays]).toEqual([1, ['turn:main']]);
  offers = [{ urls: 'turn:reserve' }];
  link.restartIce(); // (the page heard that it is online)
  await wait(2100);
  expect(pc.relays).toEqual(['turn:main', 'turn:reserve']);
  link.close();
});

it.each([
  ['a', 'b'],
  ['b', 'a'],
])(
  '%s calls %s from behind a strict network, and the first answer is lost: they still meet',
  async (caller, called) => {
    vi.useRealTimers();
    fakeClock();
    vi.stubGlobal('RTCPeerConnection', new DirectPaths().RTCPeerConnection);
    const make = (selfId: string, id: string, initiator: boolean) => {
      const page = new Page(selfId);
      const link = page.run(
        () =>
          new PeerLink({
            id,
            selfId,
            initiator,
            iceServers: [{ urls: 'turn:main' }],
            reserve: async () => offers,
            tracks: { audio: null, video: null, extra: null, screenAudio: null },
            streams: {} as never,
            params: { audioBitrate: 1, videoBitrate: 1, extraBitrate: 1 },
            tuning: { stereo: true, ptime: 10 },
          }),
      );
      return { page, link };
    };
    const [a, b] = [make(caller, called, true), make(called, caller, false)];
    const bring = (d: SignalData, to: typeof a) =>
      setTimeout(() => to.page.run(() => void to.link.receiveSignal(d)), 60);
    let lost = false;
    a.link.onSignal = (d) => bring(d, b);
    b.link.onSignal = (d) => {
      if (d.description?.type === 'answer' && !lost) lost = true;
      else bring(d, a);
    };
    await pass(6000);
    expect([lost, a.link.state, b.link.state]).toEqual([true, 'connected', 'connected']);
    a.link.close();
    b.link.close();
  },
);
