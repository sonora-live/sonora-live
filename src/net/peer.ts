// One direct WebRTC connection to another member of the room.
//
// Media layout (fixed for the life of the connection, so devices, mute, camera off and screen sharing never need
// a renegotiation, only RTCRtpSender.replaceTrack):
//   transceiver 0  audio   instrument / voice
//   transceiver 1  video   camera
//   transceiver 2  video   extra: screen share or a second camera (e.g. pointed at the keys)
//   transceiver 3  audio   the shared screen's sound (a video, a recording played for the others), stereo
// Audio and video use separate MediaStreams on purpose: tracks of one stream are lip-synced, which holds the sound
// back until the (slower) video is decoded. Here the sound is played the moment it arrives.
//
// Data channels (negotiated, so they open together with the connection):
//   0 ctl   reliable, ordered      state, chat, room rules, signaling
//   1 midi  unordered, no resend   MIDI events, which carry their own redundancy (src/midi/wire.ts)
//   2 file  reliable, ordered      files shared in the chat (sheet music, pictures)
//
// The "perfect negotiation" pattern keeps offers from both sides safe (ICE restarts can start on either side), and
// a connection that drops (Wi-Fi change, a laptop waking up) is restarted instead of rebuilt.

import { LatencyGuard } from './guard.ts';
import { HeldUp } from './held-up.ts';
import { sameNetwork, viaOf } from './nearby.ts';
import { hearOpus, readOpus, tuneOpus, type OpusTuning, keepRole, roleOf } from './sdp.ts';

export type Slot = 'audio' | 'video' | 'extra' | 'screenAudio';
export const SLOTS: Slot[] = ['audio', 'video', 'extra', 'screenAudio'];

export type LinkState = 'connecting' | 'connected' | 'reconnecting' | 'closed';

export interface SignalData {
  description?: RTCSessionDescriptionInit;
  /** which of this connection's descriptions it is: one that arrives after a newer one is out of date (they go two ways,
   * and wait where one of them is cut) */
  n?: number;
  candidate?: RTCIceCandidateInit;
  /** the sending connection's id, and (once known) the receiving connection's: a signal meant for an older
   * connection is dropped, an offer from a newer one replaces the old (src/app/participants.ts) */
  cid?: string;
  to?: string;
  /** back from a long sleep: does the connection `to` still exist at your end? (if not, they start a new one) */
  check?: true;
  /** the connection `to` has no other end any more, and no new one follows: they are not in the room for us */
  gone?: true;
}

export interface SendParams {
  audioBitrate: number;
  videoBitrate: number;
  extraBitrate: number;
}

export interface LinkStats {
  at: number;
  rtt: number | null;
  /** the shortest of the last round trips: the way itself, without what a busy moment adds (for what must stay in time) */
  rttLeast: number | null;
  /** the path goes through a TURN relay */
  relayed: boolean;
  /** how the two meet: on the same network, across the internet (also straight to each other's address, where neither
   * has a router in between that changes it: IPv6), or through a relay */
  via: 'local' | 'internet' | 'relay' | null;
  /** transport protocol of the path (UDP, TCP) */
  path: string;
  /** round trip measured on the audio itself (RTCP), ms */
  audioRtt: number | null;
  audioInKbps: number;
  audioOutKbps: number;
  audioOutPps: number;
  audioLossPct: number;
  bufferMs: number;
  audioCodec: string;
  audioChannels: number;
  videoIn: { w: number; h: number; fps: number; kbps: number } | null;
  videoOut: { w: number; h: number; fps: number; kbps: number; limit: string } | null;
  quality: 'good' | 'fair' | 'poor' | 'unknown';
  /** the line has room for the sound only: their picture does not come here for now; ours is not sent */
  theirsPaused: boolean;
  oursPaused: boolean;
}

/** round trips that `rttLeast` is taken from (the browser measures one every 2 or 3 s) */
const TRIPS = 5;
/** the sound's own round trip is reported at most this often, about, ms */
const REPORT_MS = 6000;
/** nothing said of our sound for this long: much of what is said does not come */
const UNSAID_MS = 15_000;
const RESTART_AFTER_MS = 2500;
/** something they are asked for is here by then, if there is a way */
const ANSWERS_MS = 400;
/** nothing has left for this long: it is the network, not a busy moment */
const STUCK_MS = 250;
const GIVE_UP_MS = 45_000;
/** a connection that never opens is given up after this */
const CONNECT_TIMEOUT_MS = 25_000;

/**
 * Through a TURN relay (only when the two browsers cannot reach each other directly), every byte is the relay's,
 * and a relay's free allowance is small: the sound stays exactly as it is, the picture is kept small (the encoder
 * lowers its resolution to fit, keeping its frame rate). Back to full quality as soon as the path is direct.
 */
export const RELAY_VIDEO_BPS = 250_000;
export const RELAY_EXTRA_BPS = 400_000;

/** Testing: relayed paths only, as on networks that block direct ones (?nodirect, or window.sonoraNoDirect). */
function noDirect(): boolean {
  if (typeof location === 'undefined') return false;
  const flag = (globalThis as { sonoraNoDirect?: boolean }).sonoraNoDirect;
  return flag ?? /[?&]nodirect\b/.test(location.search);
}
/**
 * An offer not answered yet is sent again (the relay may lose a message, or be down for a moment). Also when the
 * connection has come back by itself meanwhile: left half done, the negotiation would stay in the way of the next
 * repair, which would offer the paths of this one, long gone.
 */
const RESEND_OFFER_MS = 4000;
/** both sides called at the same moment: ours, which counts, may have reached a connection they have replaced since */
const CROSSED_AGAIN_MS = 500;
/** a relay that is of use here has answered by then (counted from the first answer, or a new search for paths); if none
 * has, those kept in reserve are offered too */
const RESERVE_AFTER_MS = 2000;
/** and also when one has answered, but nothing has come of it */
const RESERVE_ANYWAY_MS = 8000;
/** the browser has found out by then what the line has room for again, now that no file goes any more */
const AFTER_FILE_MS = 10_000;
/** when a part of a file was last on its way, to anybody: they all share what this side can send */
let fileAt = -Infinity;
/** a connection open for this long knows the addresses it will ever know (src/net/nearby.ts) */
const SETTLED_MS = 3000;

/** How much has come from them, by whichever way. (Theirs to us need not be ours to them. Of IPv4 and IPv6, or Wi-Fi and
 * cable, Firefox keeps the one it prefers when Chrome has chosen the other, and nothing at all comes by ours.) */
const cameIn = (all: Map<string, Record<string, unknown>>): number =>
  [...all.values()].reduce((n, v) => (v.type === 'candidate-pair' ? n + Number(v.bytesReceived ?? 0) : n), 0);

/** Which way a path goes: our addresses, at home and seen from outside, and theirs ('': the browser does not say). After a
 * change of network it is another one, after a search on the same network not. */
function wayOf(all: Map<string, Record<string, unknown>>, remote?: Record<string, unknown>) {
  const own = [...all.values()].filter((v) => v.type === 'local-candidate' && v.candidateType !== 'relay');
  const ours = [...new Set(own.map((v) => String(v.address)))].sort().join(' ');
  // (Firefox hides one that it learnt by itself. And behind a relay they may have changed networks, which nobody sees)
  const address = String(remote?.address ?? '');
  return { ours, theirs: address === '(redacted)' ? '' : address };
}

/** what comes from them, while the browser says "connected" (`PeerLink.look`) */
type ComingState = 'coming' | 'asked' | 'silent';

export class PeerLink {
  readonly id: string;
  readonly pc: RTCPeerConnection;
  readonly ctl: RTCDataChannel;
  readonly midi: RTCDataChannel;
  readonly file: RTCDataChannel;
  readonly polite: boolean;
  readonly initiator: boolean;
  state: LinkState = 'connecting';
  /** the data channels opened at least once */
  everConnected = false;
  /** it was open, and our own browser gave it up (they did not close it) */
  broke = false;
  /** this connection's id (random), and the other side's connection's, learnt from its first signal */
  readonly cid: string;
  remoteCid: string | null = null;

  onState: (s: LinkState) => void = () => {};
  onTrack: (slot: Slot, track: MediaStreamTrack) => void = () => {};
  onControl: (msg: Record<string, unknown>) => void = () => {};
  onMidi: (data: ArrayBuffer) => void = () => {};
  onFile: (data: ArrayBuffer | string) => void = () => {};
  onSignal: (data: SignalData) => void = () => {};
  /** nothing comes from them any more: is it our own way out that is gone? */
  onSilent: () => void = () => {};
  /** the connection could not be restored */
  onLost: () => void = () => {};
  /** the MIDI channel opened (the moment to tell the peer which keys and pedals are held) */
  onMidiOpen: () => void = () => {};

  private tx: Partial<Record<Slot, RTCRtpTransceiver>> = {};
  private local: Record<Slot, MediaStreamTrack | null>;
  private streams: Record<Slot, MediaStream>;
  private params: SendParams;
  /** how they are heard (as asked: `setStereo`) */
  private tuning: OpusTuning;
  /** and as our browser was told last, with a description */
  private stereo: boolean;
  /** Firefox plays in stereo whatever is sent in stereo, and says so by itself in its first description: only there are
   * they asked for mono */
  private playsAll: boolean | null = null;
  /** our descriptions, counted, and the newest of theirs that was applied (`SignalData.n`) */
  private said = 0;
  private heard = 0;
  private makingOffer = false;
  private ignoreOffer = false;
  private answeredFirst = false;
  /** a first offer has its answer on this link */
  private negotiated = false;
  /** we wait for their hello of the encryption, they say it (null: not agreed yet). It stays so while the link lives */
  private server: boolean | null = null;
  private pendingCandidates: RTCIceCandidateInit[] = [];
  /** relays not offered yet (src/net/ice.ts); null: there are none, or they are offered */
  private reserve: (() => Promise<RTCIceServer[]>) | null;
  /** a relay has answered, since paths were last looked for */
  private relayFound = false;
  /** paths are to be looked for again, with the next offer */
  private searchAgain = false;
  private reserveTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly config: RTCConfiguration;
  /** what cannot wait for the introductions once it opens */
  private first: string[] = [];
  private restartTimer: ReturnType<typeof setTimeout> | null = null;
  private lostTimer: ReturnType<typeof setTimeout> | null = null;
  private connectTimer: ReturnType<typeof setTimeout> | null = null;
  private resendTimer: ReturnType<typeof setInterval> | null = null;
  private crossedTimer: ReturnType<typeof setTimeout> | null = null;
  private prev: Map<string, { t: number; v: Record<string, number> }> = new Map();
  /** the statistics are being asked for: they will not come (Firefox never answers for a connection closed meanwhile) */
  private noStats: (() => void) | null = null;
  /** keeps video from queuing ahead of sound and MIDI (src/net/guard.ts) */
  readonly guard: LatencyGuard;
  /** measurement counters at the last poll: the guard only takes new measurements */
  private pairResponses = -1;
  /** the last round trips on the path in use */
  private trips = { path: '', ms: [] as number[], same: true, since: -Infinity };
  private readonly heldUp = new HeldUp();
  /** Theirs is a page since the 25th of December 2026: its messages say when they were sent, and it says how much of a file
   * has come (src/app/files.ts). */
  tells = false;
  /** the bytes given to the MIDI channel, how many of them have left, and when that was last seen to change */
  private notes = { given: 0, left: 0, at: 0 };
  /** between which addresses it goes (`wayOf`) */
  private way = { ours: '', theirs: '' };
  /** the path in use goes through a TURN relay (the picture is kept small then) */
  private viaRelay = false;
  /** the path in use goes straight from one device to the other, within one home (undefined: it does not say) */
  private atHome: boolean | undefined = false;
  /** when it opened (0: not yet) */
  private opened = 0;
  private reports = { audio: -1, video: -1 };
  /** the share of our sound that does not arrive, as they last said (0 to 1), and when that was */
  private missing = { share: 0, at: -Infinity };
  /** no picture for now, the line has room for the sound only (src/net/guard.ts): ours, as they were told, and theirs */
  private oursPaused = false;
  private theirsPaused = false;

  constructor(opts: {
    id: string;
    selfId: string;
    initiator: boolean;
    iceServers: RTCIceServer[];
    reserve?: () => Promise<RTCIceServer[]>;
    tracks: Record<Slot, MediaStreamTrack | null>;
    streams: Record<Slot, MediaStream>;
    params: SendParams;
    tuning: OpusTuning;
    /** it takes the place of one that gave way (`yields`): the other side knows it by this id */
    cid?: string;
    /** what held the connection back that it takes the place of */
    guard?: LatencyGuard;
  }) {
    this.id = opts.id;
    this.guard = new LatencyGuard(opts.guard);
    this.cid = opts.cid ?? Math.random().toString(36).slice(2, 12);
    this.initiator = opts.initiator;
    this.polite = opts.selfId < opts.id;
    this.local = { ...opts.tracks };
    this.streams = opts.streams;
    this.params = opts.params;
    this.tuning = opts.tuning;
    this.stereo = opts.tuning.stereo;
    this.reserve = opts.reserve ?? null;
    this.config = {
      iceServers: opts.iceServers,
      iceTransportPolicy: noDirect() ? 'relay' : 'all',
      bundlePolicy: 'max-bundle',
      rtcpMuxPolicy: 'require',
      iceCandidatePoolSize: 1,
    };
    const pc = new RTCPeerConnection(this.config);
    this.pc = pc;

    if (this.initiator) {
      // the offer carries the four media sections in a fixed order
      this.tx.audio = pc.addTransceiver(this.local.audio ?? 'audio', {
        direction: 'sendrecv',
        streams: [this.streams.audio],
      });
      this.tx.video = pc.addTransceiver(this.local.video ?? 'video', {
        direction: 'sendrecv',
        streams: [this.streams.video],
      });
      this.tx.extra = pc.addTransceiver(this.local.extra ?? 'video', {
        direction: 'sendrecv',
        streams: [this.streams.extra],
      });
      this.tx.screenAudio = pc.addTransceiver(this.local.screenAudio ?? 'audio', {
        direction: 'sendrecv',
        streams: [this.streams.screenAudio],
      });
    }
    // MIDI goes first on the shared connection; files only fill what is left (priority: browsers that support it)
    const dc = (label: string, init: RTCDataChannelInit & { priority?: RTCPriorityType }) =>
      pc.createDataChannel(label, init);
    this.ctl = dc('ctl', { negotiated: true, id: 0, ordered: true, priority: 'medium' });
    this.midi = dc('midi', { negotiated: true, id: 1, ordered: false, maxRetransmits: 0, priority: 'high' });
    this.file = dc('file', { negotiated: true, id: 2, ordered: true, priority: 'very-low' });
    this.midi.binaryType = 'arraybuffer';
    this.file.binaryType = 'arraybuffer';
    this.file.bufferedAmountLowThreshold = 64 * 1024;

    pc.onnegotiationneeded = () => void this.negotiate();
    pc.onicecandidate = (e) => {
      if (!e.candidate) return;
      const candidate = e.candidate.toJSON();
      if (candidate.candidate?.includes(' typ relay')) this.relayFound = true;
      this.signalOut({ candidate });
    };
    pc.ontrack = (e) => {
      // video frames are shown as soon as they are decoded, without the smoothing buffer: hands on the keys
      // seen at once matter more than perfectly even motion (Chromium; other browsers ignore it)
      if (e.track.kind === 'video') {
        try {
          (e.receiver as RTCRtpReceiver & { playoutDelayHint?: number }).playoutDelayHint = 0;
        } catch {
          // not supported
        }
      }
      // by the order of the media sections both sides agree on (the offer's)
      const order = midsOf(pc.remoteDescription?.sdp);
      const at = e.transceiver.mid ? order.indexOf(e.transceiver.mid) : -1;
      const slot = SLOTS[at >= 0 ? at : pc.getTransceivers().indexOf(e.transceiver)];
      if (slot) this.onTrack(slot, e.track);
    };
    pc.onconnectionstatechange = () => this.onConnectionState();
    pc.onsignalingstatechange = () => {
      if (pc.signalingState !== 'stable') return;
      void this.applyParams();
      this.retune();
    };

    this.ctl.onopen = () => {
      this.everConnected = true;
      this.opened = performance.now();
      if (this.connectTimer) clearTimeout(this.connectTimer);
      this.connectTimer = null;
      for (const m of this.first.splice(0)) this.ctl.send(m);
      if (this.oursPaused) this.sendControl({ t: 'picture', paused: true });
      this.setState('connected');
    };
    this.midi.onopen = () => this.onMidiOpen();
    this.connectTimer = setTimeout(() => {
      this.connectTimer = null;
      if (!this.everConnected) this.lost();
    }, CONNECT_TIMEOUT_MS);
    this.resendTimer = setInterval(() => this.offerAgain(), RESEND_OFFER_MS);
    this.ctl.onmessage = (e) => {
      try {
        const msg = JSON.parse(String(e.data));
        if (!msg || typeof msg !== 'object') return;
        // (what it says of a moment is that much older: `sentAgo` in src/app/sync.ts)
        this.tells ||= Number.isFinite(msg.sent);
        msg.heldUp = Number.isFinite(msg.sent) ? this.heldUp.of(msg.sent, Date.now()) : 0;
        msg.later = this.heldUp.later;
        if (msg.t === 'picture') this.theirsPaused = msg.paused === true;
        else this.onControl(msg);
      } catch {
        // malformed: ignore
      }
    };
    this.ctl.onclose = () => {
      if (this.closed) return;
      // (when they close it, ours still says "connected")
      this.broke = this.everConnected && this.pc.connectionState === 'failed';
      this.lost();
    };
    this.midi.onmessage = (e) => this.onMidi(e.data as ArrayBuffer);
    this.file.onmessage = (e) => this.onFile(e.data as ArrayBuffer | string);
  }

  // ------------------------------------------------------------------------------------------- negotiation

  private async negotiate(): Promise<void> {
    if (this.closed) return;
    // the answerer's first negotiation-needed (its data channels) is covered by the offer it answers
    if (!this.initiator && !this.answeredFirst) return;
    if (this.searchAgain) {
      // (only now: while an offer has no answer, the browser puts the search off)
      this.searchAgain = false;
      this.relayFound = false;
      if (this.reserveTimer) clearTimeout(this.reserveTimer);
      this.reserveTimer = null;
      this.awaitRelay();
    }
    try {
      this.makingOffer = true;
      await this.describe('offer');
      this.sendDescription();
    } catch (e) {
      console.warn('[sonora] offer failed', e);
    } finally {
      this.makingOffer = false;
    }
  }

  /**
   * Our own description: as the browser makes it, and with how they are heard (src/net/sdp.ts). It is made and set in two
   * steps then, and something of theirs can come in between: of an offer nothing is left when theirs came first (it has
   * its answer, and the browser asks again for what is still to be negotiated).
   */
  private async describe(type: 'offer' | 'answer'): Promise<void> {
    const pc = this.pc;
    const made = type === 'offer' ? await pc.createOffer() : await pc.createAnswer();
    this.playsAll ??= readOpus(made.sdp ?? '')?.fmtp.stereo === '1';
    this.stereo = this.tuning.stereo;
    try {
      await pc.setLocalDescription({ type, sdp: hearOpus(made.sdp ?? '', this.stereo) });
    } catch (e) {
      if (pc.signalingState !== (type === 'offer' ? 'stable' : 'have-remote-offer')) throw e;
      // a browser that takes nothing but its own words: mono rather than no lesson
      console.warn('[sonora] stereo', e);
      await pc.setLocalDescription(made);
    }
    if (type === 'answer') this.server ??= roleOf(pc.localDescription?.sdp) === 'passive';
    this.said++;
  }

  /** Hear them in stereo, or in mono: said to them and to our own browser with a new description, once it is open. */
  setStereo(on: boolean): void {
    this.tuning = { ...this.tuning, stereo: on };
    this.retune();
  }

  /** (Also when a negotiation is over: it may have begun before the last word on it.) */
  private retune(): void {
    if (this.closed || !this.everConnected || this.makingOffer || this.pc.signalingState !== 'stable') return;
    if (this.stereo !== this.tuning.stereo) void this.negotiate();
  }

  /** The same offer once more, while it has no answer. */
  offerAgain(): void {
    if (this.pc.signalingState === 'have-local-offer' && !this.makingOffer) this.sendDescription();
  }

  /** Both sides offered, and ours counts: it is said once more in a moment, if they have not answered it by then. */
  private crossed(): void {
    this.crossedTimer ??= setTimeout(() => {
      this.crossedTimer = null;
      this.offerAgain();
    }, CROSSED_AGAIN_MS);
  }

  /**
   * Both sides called at the same moment, and of two first offers the one of the greater id counts. True: this is the
   * other one, and gives way to an offer from them. Whoever holds it puts a connection in its place that only answers
   * (src/app/participants.ts). Not this one with its offer taken back: its four media sections would be left over, and
   * a browser goes on asking to negotiate those (Chromium: also once they are stopped), an offer every few
   * milliseconds for the rest of the lesson.
   */
  get yields(): boolean {
    return this.polite && this.initiator && !this.negotiated;
  }

  private sendDescription(): void {
    const d = this.pc.localDescription;
    if (!d) return;
    const stereo = this.stereo || !this.playsAll;
    // (whose role is whose stays: a page of a day ago, in Firefox, would choose the other one in its answer)
    const said = keepRole(d.sdp, this.server === null ? null : !this.server);
    this.signalOut({ description: { type: d.type, sdp: tuneOpus(said, { ...this.tuning, stereo }) }, n: this.said });
  }

  /** Signals leave tagged with this connection's id and, once known, the other side's. */
  private signalOut(data: SignalData): void {
    this.onSignal({ ...data, cid: this.cid, ...(this.remoteCid ? { to: this.remoteCid } : {}) });
  }

  async receiveSignal(data: SignalData): Promise<void> {
    if (this.closed) return;
    if (typeof data.cid === 'string' && !this.remoteCid) this.remoteCid = data.cid;
    const pc = this.pc;
    try {
      if (data.description) {
        const d = data.description;
        if (d.type === 'offer' && this.initiator && !this.negotiated) {
          // both called at once: ours counts, theirs gives way (`yields`)
          this.crossed();
          return;
        }
        const collision = d.type === 'offer' && (this.makingOffer || pc.signalingState !== 'stable');
        // (the offer we answered, once more: our answer was lost, and nothing goes on before they have one)
        const lost = !this.initiator && !this.everConnected && sameSearch(d.sdp, pc.remoteDescription?.sdp);
        this.ignoreOffer = !this.polite && collision && !lost;
        if (this.ignoreOffer) {
          // (theirs waits for ours, which was lost with the network: once more now, not at the next RESEND_OFFER_MS)
          this.crossed();
          return;
        }
        if (typeof data.n === 'number') {
          if (data.n < this.heard) return;
          this.heard = data.n;
        }
        if (d.type === 'offer') {
          await pc.setRemoteDescription({ type: d.type, sdp: keepRole(d.sdp ?? '', this.server) });
          // the first negotiation of this link comes from their offer: its media sections are the ones to send on
          if (!this.negotiated) await this.adoptTransceivers(d.sdp);
          await this.describe('answer');
          this.answeredFirst = true;
          this.sendDescription();
        } else {
          // (from now on, not once it is applied: an offer that comes meanwhile is their next one)
          const before = this.negotiated;
          this.negotiated = true;
          this.server ??= roleOf(d.sdp) === 'active';
          await pc.setRemoteDescription(d).catch((e) => {
            this.negotiated = before;
            throw e;
          });
        }
        this.negotiated = true;
        if (!this.everConnected) this.awaitRelay();
        for (const c of this.pendingCandidates.splice(0)) await pc.addIceCandidate(c).catch(() => {});
      } else if (data.candidate) {
        if (!pc.remoteDescription) {
          this.pendingCandidates.push(data.candidate);
          return;
        }
        try {
          await pc.addIceCandidate(data.candidate);
        } catch (e) {
          if (!this.ignoreOffer) console.warn('[sonora] candidate', e);
        }
      }
    } catch (e) {
      console.warn('[sonora] signaling', e);
    }
  }

  /** Take over the media sections of their first offer (in its order) and send on them too. */
  private async adoptTransceivers(sdp?: string): Promise<void> {
    const all = this.pc.getTransceivers();
    const mids = midsOf(sdp);
    for (let i = 0; i < SLOTS.length; i++) {
      const slot = SLOTS[i];
      const t = all.find((x) => x.mid !== null && x.mid === mids[i]) ?? (mids.length ? undefined : all[i]);
      if (!t) continue;
      this.tx[slot] = t;
      t.direction = 'sendrecv';
      await t.sender.replaceTrack(this.local[slot]).catch(() => {});
      try {
        t.sender.setStreams?.(this.streams[slot]);
      } catch {
        // the connection was closed meanwhile
      }
    }
  }

  // ------------------------------------------------------------------------------------------- media

  /** Send `track` on `slot` (null: nothing), without renegotiation. */
  async setTrack(slot: Slot, track: MediaStreamTrack | null): Promise<void> {
    if (this.local[slot] === track) return;
    this.local[slot] = track;
    const t = this.tx[slot];
    if (!t) return; // answerer before the first offer: adopted then
    try {
      await t.sender.replaceTrack(track);
    } catch (e) {
      console.warn('[sonora] replaceTrack', slot, e);
    }
  }

  setParams(p: SendParams): void {
    this.params = p;
    void this.applyParams();
  }

  private async applyParams(): Promise<void> {
    const set = async (
      slot: Slot,
      f: (e: RTCRtpEncodingParameters) => void,
      degradation?: RTCDegradationPreference,
    ) => {
      const s = this.tx[slot]?.sender;
      if (!s) return;
      for (const withDegradation of degradation ? [true, false] : [false]) {
        try {
          const p = s.getParameters();
          if (!p.encodings?.length) return;
          for (const e of p.encodings) f(e);
          if (withDegradation)
            (p as RTCRtpSendParameters & { degradationPreference?: string }).degradationPreference = degradation;
          await s.setParameters(p);
          return;
        } catch {
          // not negotiated yet, or a browser without that parameter: try the essentials
        }
      }
    };
    if (this.guard.soundOnly !== this.oursPaused) {
      this.oursPaused = !this.oursPaused;
      this.sendControl({ t: 'picture', paused: this.oursPaused });
    }
    await set('audio', (e) => {
      e.maxBitrate = this.guard.soundOf(this.params.audioBitrate);
      e.priority = 'high';
      e.networkPriority = 'high';
    });
    await set(
      'video',
      (e) => {
        // (said only where it matters: not every browser knows it)
        if (this.oursPaused || e.active === false) e.active = !this.oursPaused;
        e.maxBitrate = Math.min(this.videoAsked, this.guard.cap);
        e.maxFramerate = 30;
        e.priority = 'medium';
        e.networkPriority = 'medium';
      },
      'maintain-framerate',
    );
    await set(
      'extra',
      (e) => {
        e.maxBitrate = Math.min(this.params.extraBitrate, this.viaRelay ? RELAY_EXTRA_BPS : Infinity);
        e.priority = 'low';
      },
      // (a second camera too: held to 400 kbit/s, one sees which key it is, 1280×720 at 22 pictures a second. Keeping
      // the motion instead, it was 640×360 at 30)
      'maintain-resolution',
    );
    await set('screenAudio', (e) => {
      e.maxBitrate = 160_000;
      e.priority = 'medium';
    });
  }

  // ------------------------------------------------------------------------------------------- data

  /**
   * Say something to them. Not while the connection is still being made: whatever holds once it opens is said then, all
   * of it, and what is said now would arrive before that, out of date (the metronome's beat of seven seconds ago).
   * `evenThen`: it waits, and is the first thing they hear.
   */
  sendControl(msg: Record<string, unknown>, evenThen = false): void {
    const text = JSON.stringify({ ...msg, sent: Date.now() });
    if (this.ctl.readyState === 'open') {
      try {
        this.ctl.send(text);
      } catch {
        // it is closing, or full: after either, whatever holds is said again
      }
    } else if (evenThen && this.ctl.readyState === 'connecting') this.first.push(text);
  }

  /** What was said last has not left yet: what holds only at this moment (a stroke as far as it is drawn) is not worth
   * saying now. It would wait, once for each moment, and keep all else waiting. */
  get behind(): boolean {
    return this.ctl.bufferedAmount > 0;
  }

  /**
   * Not while nothing leaves any more (the network is gone): the browser would keep each note, and play them to them all at
   * once when it is back. `state`: which keys are held as things stand, said whatever happens.
   */
  sendMidi(data: Uint8Array, state = false): void {
    if (this.midi.readyState !== 'open') return;
    const waits = this.midi.bufferedAmount;
    const now = performance.now();
    if (!waits || this.notes.given - waits !== this.notes.left)
      this.notes = { ...this.notes, left: this.notes.given - waits, at: now };
    else if (!state && now - this.notes.at > STUCK_MS) return;
    try {
      this.midi.send(data as Uint8Array<ArrayBuffer>);
      this.notes.given += data.byteLength;
    } catch {
      // buffer full: the next packet repeats these events
    }
  }

  /** How loud their sound is now (0..1, from the last packets; no stats round trip). `screen`: the sound of their shared
   * screen as well. (The page waits for the browser's audio thread at each of these questions: none for nothing.) */
  audioLevel(screen: boolean): number {
    let level = 0;
    for (const t of [this.tx.audio, screen ? this.tx.screenAudio : undefined])
      for (const s of t?.receiver.getSynchronizationSources?.() ?? []) level = Math.max(level, s.audioLevel ?? 0);
    return level;
  }

  /**
   * Connected, as far as this side can tell, with its control channel open.
   *
   * After a sleep that is not the whole truth: the browser says "connected" until several checks in a row went
   * unanswered (about 5 s), while the other side may have given up on us long ago. Whether it has is not guessed from
   * this connection's counters: an idle one (microphones muted, no video, both pages hidden) is as silent as a dead
   * one in most of them.
   *  - bytesReceived and lastPacketReceivedTimestamp leave out connectivity checks by definition; with nothing sent
   *    they move with RTCP reports only, seconds apart, or not at all;
   *  - responsesReceived does count the answers to the checks, but a quiet connection is checked every 2.5 s (Chrome,
   *    Safari) to 6 s (RFC 7675: every 5 s, varied by 20 %): telling silence from death would take as long as the
   *    browser itself takes. Firefox has it since version 142 only; before, nothing at all moves there on a quiet
   *    connection;
   *  - requestsReceived (their checks) is missing in Firefox altogether.
   * So the other side is asked, through the brokers (SignalData.check): it knows.
   */
  healthy(): boolean {
    return this.pc.connectionState === 'connected' && this.ctlOpen;
  }

  get ctlOpen(): boolean {
    return this.ctl.readyState === 'open';
  }

  /** The DTLS fingerprint of the other side's connection (a new one means it made a new connection). */
  get remoteFingerprint(): string | null {
    return fingerprintOf(this.pc.remoteDescription?.sdp);
  }

  // ------------------------------------------------------------------------------------------- recovery

  private onConnectionState(): void {
    const s = this.pc.connectionState;
    if (s === 'connected') {
      this.clearRecovery();
      if (this.ctl.readyState === 'open') this.setState('connected');
    } else if (s === 'disconnected' || s === 'failed') {
      if (!this.everConnected) {
        // never connected: give it the same grace, then give up
        this.armLost();
      }
      this.setState('reconnecting');
      this.onSilent();
      if (!this.restartTimer) {
        const wait = s === 'failed' ? 0 : RESTART_AFTER_MS + (this.polite ? 1500 : 0);
        this.restartTimer = setTimeout(() => {
          this.restartTimer = null;
          this.restartIce();
        }, wait);
      }
      this.armLost();
    } else if (s === 'closed') {
      this.lost();
    }
  }

  private armLost(): void {
    if (this.lostTimer) return;
    this.lostTimer = setTimeout(() => {
      this.lostTimer = null;
      if (this.pc.connectionState !== 'connected') this.lost();
    }, GIVE_UP_MS);
  }

  /** Ask for new network paths (after a network change or a dropped connection). */
  restartIce(): void {
    if (this.closed || (this.pc.connectionState === 'connected' && this.coming.is !== 'silent')) return;
    try {
      this.searchAgain = true;
      this.pc.restartIce();
      this.awaitRelay();
    } catch {
      // closed
    }
  }

  /** The relays in reserve: offered when the others are of no use here. (Not when the other side is merely gone: then
   * ours has answered.) */
  private awaitRelay(): void {
    if (!this.reserve || this.reserveTimer) return;
    const since = performance.now();
    const look = () => {
      this.reserveTimer = null;
      if (this.closed || this.pc.connectionState === 'connected') return;
      const waited = performance.now() - since;
      if (!this.relayFound || (waited >= RESERVE_ANYWAY_MS && !this.everConnected)) void this.offerReserve();
      else if (!this.everConnected) this.reserveTimer = setTimeout(look, RESERVE_ANYWAY_MS - waited);
    };
    this.reserveTimer = setTimeout(look, RESERVE_AFTER_MS);
  }

  private async offerReserve(): Promise<void> {
    const ask = this.reserve;
    if (!ask) return;
    const more = await ask();
    // (none: no network at all, it may be; asked again at the next search)
    if (this.closed || !this.reserve || !more.length || this.pc.connectionState === 'connected') return;
    this.reserve = null;
    try {
      this.pc.setConfiguration({ ...this.config, iceServers: [...(this.config.iceServers ?? []), ...more] });
      this.restartIce();
    } catch (e) {
      console.warn('[sonora] relays in reserve', e);
    }
  }

  /**
   * Does anything come from them? The browser says "connected" for six seconds and more after the way is gone (an iPhone
   * that leaves the Wi-Fi: no page is told of that), and searches for another only then. Here it is seen at the second
   * look in a row (`stats`, once a second) at which nothing had come, though we asked at the first:
   *
   *            nothing new               still nothing: new paths
   *   coming ──────────────► asked ──────────────────────────────► silent
   *     ▲                      │                                     │
   *     └──────────────────────┴────── something came ───────────────┘
   *
   * While something comes the paths are left alone: Firefox may hear nothing for two or three seconds after a search.
   * `mark`: the way, and how much came (`cameIn`).
   */
  private coming: { is: ComingState; mark: string; at: number } = { is: 'coming', mark: '', at: 0 };

  private look(mark: string, now: number): void {
    const { is, at } = this.coming;
    if (mark !== this.coming.mark) this.coming = { is: 'coming', mark, at: now };
    else if (this.pc.connectionState !== 'connected') return;
    else if (is === 'coming') {
      this.coming = { is: 'asked', mark, at: now };
      // (their browser says that it has got this, whatever their page is busy with; the page takes no notice)
      this.sendControl({ t: 'there' });
      this.onSilent();
    } else if (is === 'asked' && now - at > ANSWERS_MS) {
      this.coming = { is: 'silent', mark, at: now };
      this.restartIce();
    }
  }

  private clearRecovery(): void {
    if (this.restartTimer) clearTimeout(this.restartTimer);
    if (this.lostTimer) clearTimeout(this.lostTimer);
    this.restartTimer = null;
    this.lostTimer = null;
  }

  private clearTimers(): void {
    this.clearRecovery();
    if (this.connectTimer) clearTimeout(this.connectTimer);
    if (this.resendTimer) clearInterval(this.resendTimer);
    if (this.crossedTimer) clearTimeout(this.crossedTimer);
    if (this.reserveTimer) clearTimeout(this.reserveTimer);
    this.reserveTimer = null;
    this.connectTimer = null;
    this.resendTimer = null;
  }

  private get closed(): boolean {
    return this.state === 'closed';
  }

  private lost(): void {
    if (this.closed) return;
    this.close();
    this.onLost();
  }

  private setState(s: LinkState): void {
    if (this.state === s || this.state === 'closed') return;
    this.state = s;
    this.onState(s);
  }

  // ------------------------------------------------------------------------------------------- stats

  async stats(): Promise<LinkStats | null> {
    if (this.closed) return null;
    const report = await new Promise<RTCStatsReport | null>((answer) => {
      this.noStats = () => answer(null);
      this.pc.getStats().then(answer, this.noStats);
    });
    this.noStats = null;
    if (!report || this.closed) return null;
    const now = performance.now();
    const all = new Map<string, Record<string, unknown>>();
    report.forEach((v) => all.set((v as { id: string }).id, v as Record<string, unknown>));
    const out: LinkStats = {
      at: Date.now(),
      rtt: null,
      rttLeast: null,
      relayed: false,
      via: null,
      path: '',
      audioRtt: null,
      audioInKbps: 0,
      audioOutKbps: 0,
      audioOutPps: 0,
      audioLossPct: 0,
      bufferMs: 0,
      audioCodec: '',
      audioChannels: 0,
      videoIn: null,
      videoOut: null,
      quality: 'unknown',
      theirsPaused: this.theirsPaused,
      oursPaused: this.oursPaused,
    };
    // the candidate pair in use
    /** round trips measured since the last poll (for the latency guard) */
    const fresh: number[] = [];
    let pair: Record<string, unknown> | undefined;
    for (const v of all.values()) {
      if (v.type === 'transport' && v.selectedCandidatePairId) pair = all.get(String(v.selectedCandidatePairId));
    }
    if (!pair) {
      // (Firefox before version 153 says which one it is in this way. Of two ways, IPv4 and IPv6, both are nominated)
      const pairs = [...all.values()].filter((v) => v.type === 'candidate-pair');
      pair = pairs.find((v) => v.selected) ?? pairs.findLast((v) => v.nominated && v.state === 'succeeded');
    }
    if (pair) {
      if (typeof pair.currentRoundTripTime === 'number') out.rtt = Math.round(pair.currentRoundTripTime * 1000);
      // a new measurement only when the pair received a new answer to its checks
      const responses = Number(pair.responsesReceived ?? 0);
      const path = String(pair.id);
      const lc = all.get(String(pair.localCandidateId));
      const rc = all.get(String(pair.remoteCandidateId));
      const way = wayOf(all, rc);
      if (path !== this.trips.path) {
        // (the same way found again, by a search on a line so full that the browser took it for gone: still as narrow. Where
        // theirs is not known, a line that was too narrow is taken for the same one: Firefox searched every few seconds on
        // one of 200 kbit/s, and began with everything again each time. Another one shows by itself that it has room)
        const unknown = !way.theirs || !this.way.theirs;
        const like = way.ours === this.way.ours && (unknown ? this.guard.held : way.theirs === this.way.theirs);
        const same = !this.trips.path || like;
        if (this.guard.anew(same)) void this.applyParams();
        this.trips = { path, ms: [], same, since: this.trips.path ? now : -Infinity };
        this.pairResponses = -1;
      }
      this.way = way;
      if (responses !== this.pairResponses && out.rtt !== null) fresh.push(out.rtt);
      // (a browser that does not count the answers: each look is one)
      const another = responses !== this.pairResponses || pair.responsesReceived === undefined;
      if (out.rtt !== null && (another || !this.trips.ms.length))
        this.trips.ms = [...this.trips.ms.slice(1 - TRIPS), out.rtt];
      if (out.rtt !== null) out.rttLeast = Math.min(...this.trips.ms);
      this.pairResponses = responses;
      out.via = viaOf(lc, rc, this.sameNetwork);
      this.atHome = out.via ? out.via === 'local' : undefined;
      out.relayed = out.via === 'relay';
      out.path = String(lc?.protocol ?? 'udp').toUpperCase();
      if (typeof pair.bytesReceived === 'number') this.look(`${path} ${cameIn(all)}`, now);
    }
    // the person's sound and picture (not those of their shared screen or second camera): their media sections only.
    // (Safari says which one it is since version 17. Before that: the one that carries something)
    const sound = String(this.tx.audio?.mid ?? '0');
    const picture = String(this.tx.video?.mid ?? '1');
    const other = (v: Record<string, unknown>, section: string) => {
      const mid = String(v.mid ?? (v.localId ? (all.get(String(v.localId))?.mid ?? '') : ''));
      return mid ? mid !== section : Number(v.packetsReceived ?? v.packetsSent ?? 1) === 0;
    };
    // the round trip of the audio's own reports (RTCP), and of the picture's where the browser does not say what the line
    // has room for (Firefox). Half of its other measurements are lost on a line that is full, these come every second or two
    for (const v of all.values()) {
      if (v.type !== 'remote-inbound-rtp' || typeof v.roundTripTime !== 'number' || v.roundTripTime <= 0) continue;
      const kind = v.kind === 'audio' ? 'audio' : 'video';
      if (other(v, kind === 'audio' ? sound : picture)) continue;
      const ms = Math.round(v.roundTripTime * 1000);
      if (kind === 'audio') out.audioRtt = ms;
      else if (pair?.availableOutgoingBitrate !== undefined) continue;
      // a new measurement when its count moves. Just after a change of path it may still be that of the one before; if
      // that was over the same line, a long one is a queue all the same
      const n = Number(v.roundTripTimeMeasurements ?? 0);
      const old = now - this.trips.since < REPORT_MS && !(this.trips.same && ms > (out.rtt ?? 0));
      if (n !== this.reports[kind] && !old) fresh.push(ms);
      if (n !== this.reports[kind] && kind === 'audio') this.missing = { share: Number(v.fractionLost) || 0, at: now };
      this.reports[kind] = n;
    }
    const delta = (key: string, v: Record<string, number>) => {
      const p = this.prev.get(key);
      this.prev.set(key, { t: now, v });
      if (!p) return null;
      const dt = (now - p.t) / 1000;
      if (dt <= 0) return null;
      const d: Record<string, number> = { dt };
      for (const k of Object.keys(v)) d[k] = (v[k] ?? 0) - (p.v[k] ?? 0);
      // (Firefox begins to count anew when the picture changes its size: nothing can be said of this second)
      return d.bytes < 0 ? null : d;
    };
    let fileBytes = 0;
    for (const v of all.values()) {
      if (v.type === 'data-channel' && v.label === this.file.label) fileBytes = Number(v.bytesSent ?? 0);
      if ((v.type === 'inbound-rtp' || v.type === 'outbound-rtp') && v.kind === 'audio' && other(v, sound)) continue;
      if (v.type === 'inbound-rtp' && v.kind === 'audio') {
        const d = delta('ain', {
          bytes: Number(v.bytesReceived ?? 0),
          lost: Number(v.packetsLost ?? 0),
          recv: Number(v.packetsReceived ?? 0),
          jbd: Number(v.jitterBufferDelay ?? 0),
          jbe: Number(v.jitterBufferEmittedCount ?? 0),
        });
        const codec = all.get(String(v.codecId));
        if (codec) {
          out.audioCodec = String(codec.mimeType ?? '').replace('audio/', '');
          // (two for every Opus line; how many are heard is in its parameters)
          const mono = 'sdpFmtpLine' in codec && !/(^|[; ])stereo=1/.test(String(codec.sdpFmtpLine));
          out.audioChannels = mono ? 1 : Number(codec.channels ?? 0);
        }
        if (d) {
          out.audioInKbps = Math.round((d.bytes * 8) / d.dt / 1000);
          const total = d.lost + d.recv;
          // (nothing at all comes: all of it is lost)
          const none = this.coming.is === 'silent' ? 100 : 0;
          out.audioLossPct = total > 0 ? Math.max(0, (d.lost / total) * 100) : none;
        }
        // (nothing came since the last look, a Wi-Fi gone for three seconds: the wait is what it was, not none, or the
        // clicks and the notes that follow it would jump, and jump back. At the first look: of all that came)
        const heard = d ?? { jbd: Number(v.jitterBufferDelay ?? 0), jbe: Number(v.jitterBufferEmittedCount ?? 0) };
        if (heard.jbe > 0) this.bufferMs = Math.round((heard.jbd / heard.jbe) * 1000);
        out.bufferMs = this.bufferMs;
      } else if (v.type === 'outbound-rtp' && v.kind === 'audio') {
        const d = delta('aout', { bytes: Number(v.bytesSent ?? 0), pk: Number(v.packetsSent ?? 0) });
        if (d) {
          out.audioOutKbps = Math.round((d.bytes * 8) / d.dt / 1000);
          out.audioOutPps = Math.round(d.pk / d.dt);
        }
      } else if (v.type === 'inbound-rtp' && v.kind === 'video') {
        if (other(v, picture)) continue;
        const d = delta('vin', { bytes: Number(v.bytesReceived ?? 0) });
        out.videoIn = {
          w: Number(v.frameWidth ?? 0),
          h: Number(v.frameHeight ?? 0),
          fps: Math.round(Number(v.framesPerSecond ?? 0)),
          kbps: d ? Math.round((d.bytes * 8) / d.dt / 1000) : 0,
        };
      } else if (v.type === 'outbound-rtp' && v.kind === 'video') {
        if (other(v, picture)) continue;
        const d = delta('vout', { bytes: Number(v.bytesSent ?? 0) });
        out.videoOut = {
          w: Number(v.frameWidth ?? 0),
          h: Number(v.frameHeight ?? 0),
          fps: Math.round(Number(v.framesPerSecond ?? 0)),
          kbps: d ? Math.round((d.bytes * 8) / d.dt / 1000) : 0,
          limit: String(v.qualityLimitationReason ?? 'none'),
        };
      }
    }
    // through a relay: the picture kept small (see RELAY_VIDEO_BPS); direct again: full quality
    if (pair && out.relayed !== this.viaRelay) {
      this.viaRelay = out.relayed;
      void this.applyParams();
    }
    // the guard takes each new measurement once (a value read again at the next poll is not a new sample). What the line
    // has room for the browser only finds out by sending a picture; and while a file goes, it says what that one leaves
    if (delta('file', { bytes: fileBytes })?.bytes) fileAt = now;
    const tells = out.videoOut?.kbps && now - fileAt > AFTER_FILE_MS;
    const room = tells ? pair?.availableOutgoingBitrate : undefined;
    if (this.guard.look(typeof room === 'number' ? room : undefined)) void this.applyParams();
    for (const rtt of fresh) this.guardLatency(rtt, out.audioLossPct / 100);
    if (out.rtt !== null) {
      // capture (~10 ms) + one 10 ms frame + network (half the round trip) + jitter buffer + playout (~10 ms). (What is
      // shown counts the devices at both ends as they are: `heardAfter` in src/app/sync.ts)
      const usual = 10 + this.tuning.ptime + out.rtt / 2 + out.bufferMs + 10;
      // (a delay as long as this is no good connection either, wherever in it that comes from)
      const within = (rtt: number, loss: number, delay: number) =>
        out.rtt! < rtt && out.audioLossPct < loss && usual < delay;
      out.quality = within(160, 2, 300) ? 'good' : within(320, 6, 600) ? 'fair' : 'poor';
    }
    return out;
  }

  /** how long their sound last waited in the jitter buffer (ms; 0: nothing has come yet) */
  private bufferMs = 0;

  /** `lost`: the share of their sound that did not come */
  private guardLatency(rtt: number, lost: number): void {
    const now = performance.now();
    // (on a full line the reports are lost as well)
    const unsaid = this.local.audio && now - this.missing.at > UNSAID_MS;
    const missing = unsaid ? 1 : this.missing.share;
    if (this.guard.sample(rtt, now, this.videoAsked, Math.max(missing, lost))) void this.applyParams();
  }

  /** the picture's bitrate where nothing is in its way */
  private get videoAsked(): number {
    return Math.min(this.params.videoBitrate, this.viaRelay ? RELAY_VIDEO_BPS : Infinity);
  }

  private get sameNetwork(): boolean | undefined {
    // (Firefox: a closed connection has no descriptions, it throws)
    if (this.closed) return undefined;
    const { localDescription, remoteDescription } = this.pc;
    return sameNetwork(localDescription?.sdp ?? '', remoteDescription?.sdp ?? '');
  }

  /**
   * Is their device on our network? undefined: that cannot be told yet. (The addresses that say so come one by one, our
   * public one only once a server has answered. In a school that lets none answer they never do: but two devices there
   * meet directly, as far as the browser lets us see that.)
   */
  get nearby(): boolean | undefined {
    if (this.sameNetwork || this.atHome) return true;
    const settled = !this.closed && this.opened && performance.now() - this.opened > SETTLED_MS;
    return settled && this.atHome !== undefined ? false : undefined;
  }

  close(): void {
    if (this.closed) return;
    this.noStats?.();
    this.clearTimers();
    this.setState('closed');
    try {
      this.pc.close();
    } catch {
      // ignore
    }
  }
}

/** Two descriptions from one search for paths: the same one sent twice, perhaps with addresses found meanwhile. */
function sameSearch(a?: string, b?: string): boolean {
  const mark = (sdp?: string) => /^a=ice-ufrag:(\S+)/m.exec(sdp ?? '')?.[1];
  return !!mark(a) && mark(a) === mark(b);
}

/** The `a=mid:` of each media section of a session description, in order. */
export function midsOf(sdp: string | undefined): string[] {
  if (!sdp) return [];
  const out: string[] = [];
  for (const line of sdp.split(/\r?\n/)) if (line.startsWith('a=mid:')) out.push(line.slice(6).trim());
  return out;
}

/** `a=fingerprint:` of a session description (one per connection: a new value is a new connection). */
export function fingerprintOf(sdp: string | undefined): string | null {
  if (!sdp) return null;
  return /a=fingerprint:([^\r\n]+)/.exec(sdp)?.[1]?.trim() ?? null;
}
