// RTCPeerConnection in memory: enough of it, and true enough, for src/net/peer.ts to run unchanged.
//  - Two connections meet once each has the other's description (they recognise each other by the fingerprint in it).
//  - Each data channel opens in a task of its own, as the specification has it: when the first one says "open", the
//    others are still "connecting".
//  - An offer given up for one from the other side leaves its media sections behind, not negotiated: the connection
//    asks to negotiate those, as soon as it may. One that is stopped is never offered, and asked for again each time
//    (Chromium).
//  - A way that breaks is noticed after 5 s of silence ("disconnected") and given up after 30 s ("failed": from then on
//    only a new negotiation helps); when it works again before that, so does the connection, and what was sent on a
//    reliable channel arrives late, not never. A first attempt that finds no way fails after 15 s.
//  - A page that sleeps notices nothing: at wake-up its connections still say "connected".
//  - The descriptions name each page's public address: one for every home (Page.lan), or its own; at once, or as soon as
//    a server has told it (`asked`), which may be after the connection opened, or never. Those of a closed connection
//    cannot be read (Firefox).
//  - The statistics say which path is in use: from device to device within a home, over the internet otherwise; and that
//    something comes, while there is a way; in a lesson where nobody sends sound or picture (`quiet`), only what is said
//    on a channel, and that it has come.
//  - Who starts the encryption is agreed once. Firefox answers "either of us" with "I do" also when it has been the other
//    way round all along, and Chromium refuses such an answer.
// It says nothing about media, codecs or real networks: that is what the browser tests are for.

import { Track } from './browser.ts';
import { outside, thisPage, type Page } from './pages.ts';

const SILENT_MS = 5000;
const FAILED_MS = 30_000;
const NO_WAY_MS = 15_000;
const BEAT_MS = 500;

export class DirectPaths {
  /** pages in Firefox: it says stereo by itself, and plays what it is sent */
  firefox: (page: Page) => boolean = () => false;
  /** one way, ms */
  latency = 15;
  readonly all: FakeConnection[] = [];
  /** how long a server takes to tell a page its public address, ms (Infinity: none answers, as in some schools) */
  asked = 0;
  /** how long a browser takes to tell the statistics of a connection, ms; of one closed meanwhile it never does (Firefox) */
  measuring = 0;
  /** the other end is seen at an address it has not named, and the browser does not say which (Firefox) */
  hides = false;
  /** nobody's microphone or camera sends anything */
  quiet = false;
  /** the others send by another way than the one this page's browser has chosen */
  crosswise: (page: Page) => boolean = () => false;
  /** no direct path between any two people (and no relay) */
  blocked = false;
  readonly RTCPeerConnection: typeof RTCPeerConnection;

  constructor() {
    const net = this;
    class Connection extends FakeConnection {
      constructor() {
        super(net, thisPage());
      }
    }
    this.RTCPeerConnection = Connection as unknown as typeof RTCPeerConnection;
    outside(() => setInterval(() => this.beat(), BEAT_MS));
  }

  beat(): void {
    for (const c of [...this.all]) c.beat();
  }

  /** Connections that are open at `page`, or being made. */
  of(page: Page): FakeConnection[] {
    return this.all.filter((c) => c.page === page && !c.closed);
  }

  private homes = new Map<string, number>();
  /** the address its network has on the internet */
  address(page: Page): string {
    const home = page.lan ? `lan ${page.lan}` : page.name;
    if (!this.homes.has(home)) this.homes.set(home, this.homes.size + 1);
    return `203.0.113.${this.homes.get(home)}`;
  }

  /** The browser of `page` gives up its connection to `other` while it repairs it, and closes its channels (Firefox,
   * asked for new paths twice in a row). The other side hears nothing of it. */
  giveUp(page: Page, other: Page): void {
    for (const c of this.of(page)) if (c.far?.page === other) c.giveUp();
  }

  /** `page` is on another network now: its connections work again only over new paths (an ICE restart). */
  move(page: Page): void {
    for (const c of this.of(page)) for (const x of [c, c.far]) if (x) x.wayLost = true;
  }
}

/** after a break: from one message that waited to the next */
const CATCH_UP_MS = 20;
const sizeOf = (data: unknown) =>
  typeof data === 'string' ? data.length : ((data as { byteLength?: number }).byteLength ?? 0);

class FakeChannel {
  readyState: RTCDataChannelState = 'connecting';
  /** what waits for a way to them. (An unreliable channel keeps it as well: it only does not send anything twice) */
  bufferedAmount = 0;
  bufferedAmountLowThreshold = 0;
  binaryType = '';
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onmessage: ((e: { data: unknown }) => void) | null = null;
  /** everything sent on it */
  readonly sent: unknown[] = [];

  constructor(
    private owner: FakeConnection,
    readonly label: string,
    readonly reliable: boolean,
  ) {}

  // (who sends a file waits here for room: it does not come)
  addEventListener(): void {}
  removeEventListener(): void {}

  send(data: unknown): void {
    if (this.readyState !== 'open') throw new DOMException('not open', 'InvalidStateError');
    this.sent.push(data);
    this.owner.carry(this, data);
  }
}

interface FakeTransceiver {
  mid: string | null;
  /** both sides know it */
  agreed: boolean;
  stopped: boolean;
  direction: string;
  stop(): void;
  receiver: { track: Track; getSynchronizationSources(): [] };
  sender: {
    track: { kind: string } | null;
    replaceTrack(t: { kind: string } | null): Promise<void>;
    setStreams(): void;
    getParameters(): { encodings: object[] };
    setParameters(): Promise<void>;
  };
}

let made = 0;

/** what a browser says of Opus by itself (and `channels` as the app adds it) */
const opus = (channels: number): string =>
  `a=rtpmap:111 opus/48000/2\r\na=fmtp:111 minptime=10;useinbandfec=1${channels > 1 ? ';stereo=1' : ''}\r\n`;

export class FakeConnection {
  readonly fingerprint = `F${++made}`;
  signalingState: RTCSignalingState = 'stable';
  connectionState: RTCPeerConnectionState = 'new';
  private ours: RTCSessionDescriptionInit | null = null;
  private theirs: RTCSessionDescriptionInit | null = null;
  onnegotiationneeded: (() => void) | null = null;
  onicecandidate: ((e: { candidate: { toJSON(): RTCIceCandidateInit } | null }) => void) | null = null;
  /** its public address, once it is known */
  private address = '';
  ontrack: ((e: unknown) => void) | null = null;
  onconnectionstatechange: (() => void) | null = null;
  onsignalingstatechange: (() => void) | null = null;
  readonly channels: FakeChannel[] = [];
  closed = false;
  /** the connection at the other end, once they met */
  far: FakeConnection | null = null;
  /** the network path is gone for good: only a new negotiation finds another */
  wayLost = false;
  private media: FakeTransceiver[] = [];
  private needed = false;
  private restart = false;
  private heardAt = 0;
  /** what a reliable channel still has to deliver */
  private late: { ch: FakeChannel; data: unknown; n: number }[] = [];
  private counted = 0;
  private catchingUp = false;
  /** how many times paths were looked for, and the search of theirs that was answered */
  private search = 0;
  private answered = '';
  /** who of the two started the encryption, once agreed */
  private role: 'active' | 'passive' | null = null;

  constructor(
    private net: DirectPaths,
    readonly page: Page,
  ) {
    net.all.push(this);
  }

  // ------------------------------------------------------------------------------------------ negotiation

  private negotiationNeeded(): void {
    if (this.needed) return;
    this.needed = true;
    setTimeout(() => {
      this.needed = false;
      const asks = this.restart || !this.ours || this.media.some((t) => t.mid === null);
      if (!this.closed && asks && this.signalingState === 'stable') this.onnegotiationneeded?.();
    }, 0);
  }

  addTransceiver(what: string | { kind: string }): FakeTransceiver {
    const t = this.section(typeof what === 'string' ? what : what.kind, null);
    if (typeof what !== 'string') t.sender.track = what;
    this.negotiationNeeded();
    return t;
  }

  private section(kind: string, mid: string | null): FakeTransceiver {
    const t: FakeTransceiver = {
      mid,
      agreed: false,
      stopped: false,
      direction: 'sendrecv',
      stop: () => {
        t.stopped = true;
        this.negotiationNeeded();
      },
      receiver: { track: new Track(kind), getSynchronizationSources: () => [] },
      sender: {
        track: null,
        replaceTrack: async (track) => void (t.sender.track = track),
        setStreams() {},
        getParameters: () => ({ encodings: [{}] }),
        setParameters: async () => {},
      },
    };
    this.media.push(t);
    return t;
  }

  createDataChannel(label: string, init: RTCDataChannelInit = {}): FakeChannel {
    const c = new FakeChannel(this, label, init.maxRetransmits !== 0);
    this.channels.push(c);
    this.negotiationNeeded();
    return c;
  }

  get localDescription(): RTCSessionDescriptionInit | null {
    this.mayNegotiate();
    return this.ours;
  }

  get remoteDescription(): RTCSessionDescriptionInit | null {
    this.mayNegotiate();
    return this.theirs;
  }

  getTransceivers(): FakeTransceiver[] {
    return this.media;
  }

  getReceivers(): FakeTransceiver['receiver'][] {
    return this.media.map((t) => t.receiver);
  }

  private bytesReceived = 0;
  private answers = 0;
  async getStats(): Promise<Map<string, unknown>> {
    if (this.net.measuring) {
      await new Promise((r) => setTimeout(r, this.net.measuring));
      if (this.closed) return new Promise(() => {});
    }
    if (this.connectionState !== 'connected') return new Map();
    const candidateType = this.page.lan && this.page.lan === this.far?.page.lan ? 'host' : 'srflx';
    // (sound comes all the time, while there is a way)
    if (this.reaches && !this.net.quiet) this.bytesReceived = Date.now();
    const { bytesReceived } = this;
    const crosswise = this.net.crosswise(this.page);
    const pair = {
      type: 'candidate-pair',
      id: 'pair',
      localCandidateId: 'here',
      remoteCandidateId: 'there',
      bytesReceived: crosswise ? 0 : bytesReceived,
      currentRoundTripTime: (2 * this.net.latency) / 1000,
      responsesReceived: ++this.answers,
    };
    // (Firefox before version 153 marks the pair in use. The other way, IPv6, is nominated as well)
    const theirs = crosswise ? bytesReceived : 0;
    const other = { ...pair, id: 'other', bytesReceived: theirs, nominated: true, state: 'succeeded', selected: false };
    return new Map<string, unknown>([
      ...(this.net.firefox(this.page)
        ? [
            ['pair', { ...pair, nominated: true, state: 'succeeded', selected: true }] as const,
            ['other', other] as const,
          ]
        : [
            ['way', { type: 'transport', id: 'way', selectedCandidatePairId: 'pair' }] as const,
            ['pair', pair] as const,
            ['other', other] as const,
          ]),
      ['here', { type: 'local-candidate', id: 'here', candidateType }],
      ['there', { type: 'remote-candidate', id: 'there', ...this.there(candidateType) }],
    ]);
  }

  private there(candidateType: string) {
    return this.net.hides ? { candidateType: 'prflx', address: '(redacted)' } : { candidateType };
  }

  async addIceCandidate(c: RTCIceCandidateInit): Promise<void> {
    if (this.theirs) this.theirs = { ...this.theirs, sdp: `${this.theirs.sdp}a=${c.candidate}\r\n` };
  }

  /** Its public address is known: in its description from now on, and told to the other side. */
  private learnAddress(): void {
    if (this.address || this.closed) return;
    this.address = `candidate:1 1 udp 1 ${this.net.address(this.page)} 9 typ srflx raddr 0.0.0.0 rport 0`;
    if (!this.ours) return;
    this.ours = { ...this.ours, sdp: `${this.ours.sdp}a=${this.address}\r\n` };
    const candidate = this.address;
    this.onicecandidate?.({ candidate: { toJSON: () => ({ candidate }) } });
  }

  /** Our part in the encryption, as our description says it. */
  private setup(): string {
    if (this.signalingState !== 'have-remote-offer') return 'actpass';
    const theirs = /a=setup:(\w+)/.exec(this.theirs?.sdp ?? '')?.[1];
    const ours = theirs === 'active' ? 'passive' : theirs === 'actpass' && !this.firefox ? this.role : null;
    return (this.role = ours ?? 'active');
  }

  private describe(): string {
    const sections = this.media.filter((t) => t.mid !== null);
    const { asked } = this.net;
    if (!asked) this.learnAddress();
    else if (asked < Infinity) setTimeout(() => this.learnAddress(), asked);
    return (
      `v=0\r\na=ice-ufrag:${this.fingerprint}/${this.search}\r\na=fingerprint:sha-256 ${this.fingerprint}\r\n` +
      `a=setup:${this.setup()}\r\n` +
      (this.address ? `a=${this.address}\r\n` : '') +
      sections
        .map((t) => {
          const { kind } = t.receiver.track;
          return (
            `m=${kind} 9 UDP/TLS/RTP/SAVPF 111\r\na=mid:${t.mid}\r\n` +
            (kind === 'audio' ? opus(this.firefox ? 2 : this.decodes) : '')
          );
        })
        .join('')
    );
  }

  private mayNegotiate(): void {
    if (this.closed) throw new DOMException('closed', 'InvalidStateError');
  }

  private signaling(s: RTCSignalingState): void {
    this.signalingState = s;
    this.onsignalingstatechange?.();
  }

  private decodes = 1;
  private get firefox(): boolean {
    return this.net.firefox(this.page);
  }
  /** how many channels it plays of what arrives: as its own description says, as in Chromium; or as many as it is sent */
  get plays(): number {
    return this.firefox ? this.far!.encodes : this.decodes;
  }
  /** and how many it sends: as theirs says */
  get encodes(): number {
    return /[; ]stereo=1/.test(this.theirs?.sdp ?? '') ? 2 : 1;
  }

  async createOffer(): Promise<RTCSessionDescriptionInit> {
    this.mayNegotiate();
    if (this.signalingState === 'have-remote-offer') throw new DOMException('theirs first', 'InvalidStateError');
    return { type: 'offer', sdp: `m=audio 9 UDP/TLS/RTP/SAVPF 111\r\n${opus(this.firefox ? 2 : 1)}` };
  }

  async createAnswer(): Promise<RTCSessionDescriptionInit> {
    this.mayNegotiate();
    if (this.signalingState !== 'have-remote-offer') throw new DOMException('nothing to answer', 'InvalidStateError');
    return { type: 'answer', sdp: `m=audio 9 UDP/TLS/RTP/SAVPF 111\r\n${opus(this.firefox ? 2 : 1)}` };
  }

  async setLocalDescription(d?: RTCSessionDescriptionInit): Promise<void> {
    this.mayNegotiate();
    const answering = this.signalingState === 'have-remote-offer';
    if (d && answering !== (d.type === 'answer')) throw new DOMException('not now', 'InvalidStateError');
    this.decodes = /[; ]stereo=1/.test(d?.sdp ?? '') ? 2 : 1;
    // (paths are looked for with the first description, and again when either side asks for it)
    const asked = /ice-ufrag:(\S+)/.exec(this.theirs?.sdp ?? '')?.[1] ?? '';
    if (!this.search || (answering ? asked !== this.answered : this.restart)) this.search++;
    if (answering) this.answered = asked;
    else this.restart = false;
    let n = this.media.filter((t) => t.mid !== null).length;
    if (!answering) for (const t of this.media) if (!t.stopped) t.mid ??= String(n++);
    this.ours = { type: answering ? 'answer' : 'offer', sdp: this.describe() };
    this.signaling(answering ? 'stable' : 'have-local-offer');
    if (answering) this.settled();
    this.meet();
  }

  async setRemoteDescription(d: RTCSessionDescriptionInit): Promise<void> {
    this.mayNegotiate();
    if (d.type === 'answer' && this.signalingState !== 'have-local-offer')
      throw new DOMException('no offer to answer', 'InvalidStateError');
    if (d.type === 'answer') {
      const role = /a=setup:active/.test(d.sdp ?? '') ? 'passive' : 'active';
      if (this.role && this.role !== role && !this.firefox)
        throw new DOMException('Failed to set SSL role for the transport', 'InvalidAccessError');
      this.role = role;
    }
    const first = !this.theirs;
    this.theirs = d;
    // (our own offer is taken back)
    if (d.type === 'offer' && this.signalingState === 'have-local-offer')
      for (const t of this.media) if (!t.agreed) t.mid = null;
    if (d.type === 'offer')
      for (const [, kind, mid] of String(d.sdp).matchAll(/m=(\w+)[^\r]*\r\na=mid:(\S+)/g))
        if (!this.media.some((t) => t.mid === mid)) this.section(kind, mid);
    this.signaling(d.type === 'offer' ? 'have-remote-offer' : 'stable');
    if (first)
      for (const t of this.media)
        if (t.mid !== null) this.ontrack?.({ track: t.receiver.track, transceiver: t, receiver: t.receiver });
    if (d.type === 'answer') this.settled();
    this.meet();
  }

  /** An offer has its answer. */
  private settled(): void {
    for (const t of this.media) t.agreed = t.mid !== null;
    this.negotiationNeeded();
  }

  setConfiguration(): void {}

  restartIce(): void {
    this.restart = true;
    this.negotiationNeeded();
  }

  // ------------------------------------------------------------------------------------------- connection

  private meet(): void {
    const theirs = /fingerprint:sha-256 (\S+)/.exec(this.theirs?.sdp ?? '')?.[1];
    const far = this.net.all.find((c) => c.fingerprint === theirs);
    if (!far || far.closed || this.signalingState !== 'stable' || far.signalingState !== 'stable') return;
    if (!far.theirs?.sdp?.includes(` ${this.fingerprint}\r`)) return;
    for (const [c, other] of [[this, far] as const, [far, this] as const]) {
      c.far = other;
      c.wayLost = false;
      c.heardAt = Date.now();
      if (c.connectionState === 'failed' || c.connectionState === 'new') c.become('connecting');
    }
    outside(() => setTimeout(() => this.net.beat(), 2 * this.net.latency));
  }

  get reaches(): boolean {
    const far = this.far;
    if (!far || far.closed || this.wayLost || this.net.blocked) return false;
    if (far.connectionState === 'failed') return false; // it does not answer any more
    if (this.page.lan && this.page.lan === far.page.lan)
      return this.page.state === 'running' && far.page.state === 'running';
    return this.page.reachable && far.page.reachable;
  }

  /** What the browser's checks find out, twice a second. */
  beat(): void {
    if (this.closed || !this.far || this.page.state === 'closed') return;
    const now = Date.now();
    if (this.page.state === 'asleep') {
      this.heardAt = now;
      return;
    }
    if (this.reaches) {
      this.heardAt = now;
      if (this.late.length && !this.catchingUp) this.catchUp();
      if (this.connectionState === 'connected' || this.connectionState === 'failed') return;
      this.become('connected');
      for (const c of this.channels)
        if (c.readyState === 'connecting')
          this.page.run(() =>
            setTimeout(() => {
              if (c.readyState !== 'connecting') return;
              c.readyState = 'open';
              c.onopen?.();
            }, 0),
          );
      return;
    }
    const silent = now - this.heardAt;
    if (this.connectionState === 'connected' && silent >= SILENT_MS) this.become('disconnected');
    else if (this.connectionState === 'disconnected' && silent >= FAILED_MS) this.become('failed');
    else if (this.connectionState === 'connecting' && silent >= NO_WAY_MS) this.become('failed');
  }

  private become(s: RTCPeerConnectionState): void {
    this.connectionState = s;
    this.page.event(() => this.onconnectionstatechange?.());
  }

  giveUp(): void {
    this.become('failed');
    for (const c of this.channels) {
      c.readyState = 'closed';
      this.page.event(() => c.onclose?.());
    }
  }

  /** What waited goes out, one after the other: a browser begins slowly after a break. */
  private catchUp(): void {
    this.catchingUp = this.reaches && this.late.length > 0;
    if (!this.catchingUp) return;
    const { ch, data, n } = this.late.shift()!;
    ch.bufferedAmount -= sizeOf(data);
    this.carry(ch, data, true, n);
    outside(() => setTimeout(() => this.catchUp(), CATCH_UP_MS));
  }

  carry(ch: FakeChannel, data: unknown, itsTurn = false, n = ++this.counted): void {
    const far = this.far;
    if (!far) return;
    const waits = () => {
      ch.bufferedAmount += sizeOf(data);
      // (what was on its way when the way broke goes before what was sent after it: a channel keeps the order)
      const at = this.late.findIndex((x) => x.n > n);
      this.late.splice(at < 0 ? this.late.length : at, 0, { ch, data, n });
    };
    const arrives = () => {
      if (this.far === far && this.reaches) {
        this.bytesReceived++;
        far.bytesReceived++;
        far.page.event(() => {
          const there = far.channels.find((c) => c.label === ch.label);
          if (there?.readyState === 'open') there.onmessage?.({ data });
        });
      } else if (ch.reliable) waits();
    };
    // (what waits goes first: the channels keep the order)
    if (this.reaches && (itsTurn || !this.late.some((x) => x.ch === ch)))
      outside(() => setTimeout(arrives, this.net.latency));
    else waits();
  }

  close(): void {
    if (this.closed) return;
    const { far, reaches } = this;
    this.closed = true;
    this.signalingState = 'closed';
    this.connectionState = 'closed';
    for (const c of this.channels) c.readyState = 'closed';
    for (const t of this.media) t.receiver.track.stop();
    if (!far || !reaches) return;
    outside(() =>
      setTimeout(() => {
        if (far.closed || far.far !== this) return;
        for (const c of far.channels) {
          if (c.readyState !== 'open') continue;
          c.readyState = 'closed';
          far.page.event(() => c.onclose?.());
        }
      }, this.net.latency),
    );
  }
}
