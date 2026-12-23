// The relay kept in reserve (its allowance is small): when a connection offers it (src/net/peer.ts). How browsers use
// the two is in tests/e2e/network.spec.ts.

import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PeerLink } from '../../src/net/peer.ts';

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
  restartIce() {
    this.searches++;
  }
  addTransceiver() {
    return { sender: { getParameters: () => ({}) } };
  }
  createDataChannel = () => new Channel();
  getTransceivers = () => [];
  async setRemoteDescription() {}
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
/** We called someone, and they have answered. */
async function call() {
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
  pc.is('failed');
  await wait(100);
  expect(pc.searches).toBe(1);
  pc.finds('relay');
  await wait(40_000);
  expect([asked, pc.relays]).toEqual([0, ['turn:main']]);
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
