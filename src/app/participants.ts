// The people in the lesson, one state machine each. Everything about one remote person lives in their record:
// the connection to them, its timers, and what to tell this side when it changes (they arrived, they left, the
// connection was lost). The session routes events here; this module decides; a small host does the effects.
//
//            open / offer                link open                    link repairing
//   (new) ─────────────────► connecting ───────────► connected ◄──────────────────► reconnecting
//                             │   ▲                    │ │ │                                │
//         never opened, lost  │   │ a new attempt      │ │ │ replaced (a newer link of      │ lost after it
//                             ▼   │ (hello, offer)     │ │ │ theirs, our return from the    │ had worked
//                         unreachable                  │ │ │ background): reconnecting,     ▼
//                      (forgotten after 2 min)         │ │ └─ same person, new link      (removed: "lost")
//                                                      │ └─ the room says they reloaded: awaiting, their new
//                                                      │    link makes them connected again (15 s, or "lost")
//                                                      └─ bye ───────► (removed: "left")
//
// A connection that our own browser gave up while repairing it counts as replaced too: the new link is ours to make.
//
// Notices of departure wait LEAVE_NOTICE_MS: someone who reloads the page, or opens the link again in a new tab, is back
// before then, and nothing is said.
// A person is announced once, the first time they introduce themselves; replacing their link keeps the record, so
// a reconnection never announces them again. We introduce ourselves once per link: what was said on it before a
// short interruption still arrives (a reliable channel), saying it again would cost the whole chat, the shared track
// and the score at every hiccup of someone's Wi-Fi.
//
// No browser API is used here: links are created by the host, time comes from the host, so the whole lifecycle is
// tested with a fake clock and fake links (tests/unit/participants.test.ts).

import type { InstrumentSound } from '../midi/synth.ts';
import type { SoundMode } from '../media/constraints.ts';
import type { EchoSetting, SoundSetting } from './settings.ts';
import type { PlayOn } from '../midi/hub.ts';
import type { LinkState, LinkStats, SignalData } from '../net/peer.ts';
import { fingerprintOf } from '../net/peer.ts';
import type { MemberInfo } from '../net/room.ts';

/** a departure is announced after this, unless the person is back (a page reload takes a second or two) */
export const LEAVE_NOTICE_MS = 3000;
/** an unreachable person is forgotten after this without a new attempt */
export const FORGET_UNREACHABLE_MS = 120_000;
/** after this long in the background, connections are replaced at once rather than repaired */
export const RECONNECT_AFTER_AWAY_MS = 20_000;
/** an attempt this old was a real one: when it is replaced, it counts as failed */
const ATTEMPT_MS = 15_000;
/** someone the room says reloaded: how long their old place waits for their new connection */
const EXPECT_BACK_MS = 15_000;
/** a member others are connected to and we are not: how long before we connect to them ourselves */
const MISSING_GRACE_MS = 8000;
/** how long someone counts as in the room after another member said they are (each says it every few seconds) */
const VOUCHED_MS = 15_000;

/** What a peer tells us about itself. */
export interface RemoteState {
  mic: boolean;
  cam: boolean;
  extra: 'screen' | 'camera' | null;
  /** their shared screen's sound is on (it plays here only then) */
  screenSound?: boolean;
  sound: SoundMode;
  stereo: boolean;
  /** what it hears is on one side only (one microphone in an interface with two inputs): played in the middle here */
  oneSided?: boolean;
  /** their microphone's settings, which the others can change too (older versions: absent) */
  soundSetting?: SoundSetting;
  echoSetting?: EchoSetting;
  /** the echo of their speakers is cancelled in what they send */
  echo?: boolean;
  /** their output looks like headphones */
  headphones?: boolean;
  /** how long their microphone's sound takes before it leaves (capture, processing, one audio frame), ms */
  sendMs?: number;
  /** how much later than the browser says this side hears its own speakers and captures its microphone (ms),
   * measured by the sound check (Bluetooth headphones: often 150 ms or more) */
  hearExtra?: number;
  /** more of their settings, which the others can see and change */
  musicEcho?: boolean;
  autoLevel?: boolean;
  /** where they play the others' MIDI: their setting, and whether they send theirs */
  midiPlayOn?: PlayOn;
  midiSend?: boolean;
  midi: { device: string; sending: boolean; receiving: boolean; sound?: InstrumentSound };
  /** their page asks for a shared file it misses (older versions wait for someone to send it) */
  asks?: boolean;
  /** shared files (their ids) that are there and do not open: their browser cannot play that sound, or read that score */
  cannotOpen?: string[];
  /** those that wait for a part of the app that could not be downloaded there */
  cannotYet?: string[];
  /** those still on their way there, or being opened */
  awaits?: string[];
  /** their browser wants a tap before it plays any sound: they hear nobody */
  deaf?: boolean;
}

/** ms that somebody measured; undefined: it is no number, or no delay anybody has */
const delay = (x: unknown): number | undefined => (typeof x === 'number' && Math.abs(x) < 10_000 ? x : undefined);

/** What someone says of themselves, checked: what is missing or no such thing counts as not said. null: it says nothing. */
export function validState(x: unknown): RemoteState | null {
  if (!x || typeof x !== 'object') return null;
  const s = x as RemoteState;
  const midi: Partial<RemoteState['midi']> = s.midi && typeof s.midi === 'object' ? s.midi : {};
  return {
    ...s,
    sendMs: delay(s.sendMs),
    hearExtra: delay(s.hearExtra),
    cannotOpen: Array.isArray(s.cannotOpen) ? s.cannotOpen.slice(0, 8) : undefined,
    cannotYet: Array.isArray(s.cannotYet) ? s.cannotYet.slice(0, 8) : undefined,
    awaits: Array.isArray(s.awaits) ? s.awaits.slice(0, 8) : undefined,
    deaf: s.deaf === true,
    midi: {
      ...midi,
      device: typeof midi.device === 'string' ? midi.device.slice(0, 80) : '',
      sending: midi.sending === true,
      receiving: midi.receiving === true,
    },
  };
}

/** One person as the interface shows them. */
export interface PeerView {
  id: string;
  info: MemberInfo;
  link: LinkState;
  remote: RemoteState | null;
  audio: MediaStream | null;
  video: MediaStream | null;
  extra: MediaStream | null;
  /** the sound of their shared screen (a video, a recording they play) */
  screenAudio: MediaStream | null;
  stats: LinkStats | null;
  joinedAt: number;
  /** a background repair attempt: not shown until it connects */
  quiet?: boolean;
  /** attempts that never connected (their networks block a direct path): the tile explains and keeps trying */
  failures?: number;
}

/** Their camera's picture comes: they have it on, and the line has room for it. */
export const pictured = (p: PeerView): boolean => !!p.video && p.remote?.cam !== false && !p.stats?.theirsPaused;

/** What this module needs of a connection (PeerLink in the app, a fake in tests). */
export interface LinkLike {
  readonly id: string;
  /** it has opened at least once (one that has not is still an attempt, with its own time limit) */
  readonly everConnected: boolean;
  /** it was not ended by them: our browser gave it up, while it was being repaired */
  readonly broke: boolean;
  readonly remoteFingerprint: string | null;
  /** this connection's id, and the other side's (from its first signal) */
  readonly cid: string;
  readonly remoteCid: string | null;
  /** both sides called at once, and it is the one that gives way to an offer from the other side */
  readonly yields: boolean;
  /** connected and its control channel open */
  healthy(): boolean;
  receiveSignal(d: SignalData): Promise<void>;
  restartIce(): void;
  close(): void;
}

/** awaiting: they reloaded their page; their old connection is closed, their new one on its way */
export type ParticipantState = 'connecting' | 'connected' | 'reconnecting' | 'awaiting' | 'unreachable';
export type Departure = 'left' | 'lost';

type Timer = unknown;

export interface ParticipantsHost<L extends LinkLike> {
  /** a new connection to `info` (wired to call linkState / lost / introduced on this module); `cid`: known to them by
   * this id, that of the one whose place it takes */
  createLink(info: MemberInfo, initiator: boolean, cid?: string): Promise<L>;
  /** an offer from someone with no connection yet: may they come in (room rules)? */
  acceptOffer(from: string): boolean;
  /** tell someone something about our connection to them, through the brokers (it may not work, or not exist) */
  signal(to: string, d: SignalData): void;
  /** a connection opened for the first time: introduce ourselves on it */
  onConnected(link: L): void;
  /** someone introduced themselves for the first time */
  onJoined(view: PeerView): void;
  /** someone is gone for good (announced LEAVE_NOTICE_MS after they went, unless they came back) */
  onLeft(info: MemberInfo, how: Departure): void;
  /** release what this side held for them (their sound, notes they were holding) */
  onGone(id: string): void;
  /** someone is here who thinks they are connected to us, and we took the room for empty: ask who is in it */
  askAgain(): void;
  /** the connection to a member was lost for good (they did not say goodbye) */
  onLost(): void;
  /** the list the interface shows changed */
  publish(views: PeerView[]): void;
  now(): number;
  setTimer(fn: () => void, ms: number): Timer;
  clearTimer(t: Timer): void;
  log(...args: unknown[]): void;
}

interface Participant<L> {
  id: string;
  info: MemberInfo;
  state: ParticipantState;
  link: L | null;
  /** when the link was made */
  linkAt: number;
  /** the link on which we introduced ourselves */
  greeted: L | null;
  /** a connection being created (offers and signals arriving meanwhile wait for it) */
  creating: Promise<L | null> | null;
  /** they introduced themselves (and were announced) */
  introduced: boolean;
  quiet: boolean;
  failures: number;
  joinedAt: number;
  remote: RemoteState | null;
  audio: MediaStream | null;
  video: MediaStream | null;
  extra: MediaStream | null;
  /** the sound of their shared screen (a video, a recording they play) */
  screenAudio: MediaStream | null;
  stats: LinkStats | null;
  /** the unreachable record is forgotten / the reloaded person's place given up */
  timer: Timer | null;
}

/** Someone who closed their tab (or whose browser crashed), and the one who comes in from another tab of that browser. */
const sameInNewTab = (left: MemberInfo, came: MemberInfo): boolean =>
  !!left.browser && left.browser === came.browser && left.name === came.name && !left.of && !came.of;

export class Participants<L extends LinkLike> {
  private people = new Map<string, Participant<L>>();
  /** who the room let in, so an offer from them shows their name */
  private known = new Map<string, MemberInfo>();
  /** departures not announced yet */
  private leaving = new Map<string, { info: MemberInfo; timer: Timer }>();
  /** members others are connected to and we are not: first noticed, and last heard of */
  private missing = new Map<string, { since: number; said: number }>();
  /** back from the background: the look at every connection to come, and when the page went away (one at a time: a
   * phone waking up a page says so twice, and each used to replace the other's new connections) */
  private checking: { timer: Timer; wentAt: number } | null = null;

  constructor(
    private host: ParticipantsHost<L>,
    private selfId: () => string,
  ) {}

  // ----------------------------------------------------------------------------------------------- reading

  /** The current connections. */
  links(): L[] {
    const out: L[] = [];
    for (const p of this.people.values()) if (p.link) out.push(p.link);
    return out;
  }

  link(id: string): L | null {
    return this.people.get(id)?.link ?? null;
  }

  state(id: string): ParticipantState | null {
    return this.people.get(id)?.state ?? null;
  }

  /** People who introduced themselves and are connected (or repairing, or reloading): they are in the room. */
  members(): MemberInfo[] {
    const out: MemberInfo[] = [];
    for (const p of this.people.values()) {
      if (p.introduced && p.state !== 'connecting' && p.state !== 'unreachable') out.push(p.info);
    }
    return out;
  }

  /** A first connection is being set up (the room holds back its beacons meanwhile), to its end: they have said who
   * they are. (Until then they are no member, and a lesson of two would look empty for that moment.) */
  busy(): boolean {
    const now = this.host.now();
    for (const p of this.people.values()) {
      if (p.state === 'connecting' && (p.link || p.creating)) return true;
      // (one who never says it does not keep the room waiting)
      if (p.state === 'connected' && !p.introduced && now - p.linkAt < 2 * ATTEMPT_MS) return true;
    }
    return false;
  }

  views(): PeerView[] {
    return [...this.people.values()].map((p) => ({
      id: p.id,
      info: p.info,
      link: p.state === 'unreachable' ? 'closed' : p.state === 'awaiting' ? 'reconnecting' : p.state,
      remote: p.remote,
      audio: p.audio,
      video: p.video,
      extra: p.extra,
      screenAudio: p.screenAudio,
      stats: p.stats,
      joinedAt: p.joinedAt,
      quiet: p.quiet || undefined,
      failures: p.failures || undefined,
    }));
  }

  private publish(): void {
    this.host.publish(this.views());
  }

  // ----------------------------------------------------------------------------------------------- room

  /** The room introduced someone (welcome, or admitting them): remember who they are. */
  remember(info: MemberInfo): void {
    if (info.id === this.selfId()) return;
    this.known.set(info.id, info);
    const p = this.people.get(info.id);
    if (p && p.info.name === '…') {
      p.info = info;
      this.publish();
    }
  }

  /** What the room said about `id` (admitted, maybe not connected yet). */
  knownInfo(id: string): MemberInfo | undefined {
    return this.known.get(id) ?? this.people.get(id)?.info;
  }

  private stranger(id: string): MemberInfo {
    return this.known.get(id) ?? { id, name: '…', role: 'player', since: 0 };
  }

  /**
   * Connect to `info` (once: a connection there or being made is reused). Resolves to the link, or null when it could
   * not be created (a bad relay setting, for one).
   */
  open(info: MemberInfo, initiator: boolean, opts: { quiet?: boolean; cid?: string } = {}): Promise<L | null> {
    let p = this.people.get(info.id);
    if (p?.link) return Promise.resolve(p.link);
    if (p?.creating) return p.creating;
    if (!p) {
      p = {
        id: info.id,
        info,
        state: 'connecting',
        link: null,
        linkAt: 0,
        greeted: null,
        creating: null,
        introduced: false,
        quiet: !!opts.quiet,
        failures: 0,
        joinedAt: this.host.now(),
        remote: null,
        audio: null,
        video: null,
        extra: null,
        screenAudio: null,
        stats: null,
        timer: null,
      };
      this.people.set(info.id, p);
    } else {
      if (info.name !== '…') p.info = info;
      this.clearTimer(p);
      p.state = p.introduced ? 'reconnecting' : 'connecting';
    }
    this.missing.delete(info.id);
    const record = p;
    const creating: Promise<L | null> = this.host.createLink(record.info, initiator, opts.cid).then(
      (link) => {
        // given up meanwhile (they left, we left): this connection is not wanted any more
        if (this.people.get(record.id) !== record || record.creating !== creating) {
          link.close();
          return null;
        }
        record.link = link;
        record.linkAt = this.host.now();
        record.creating = null;
        this.publish();
        return link;
      },
      (e: unknown) => {
        // the connection could not even be made: an attempt that failed, like one that never opened
        this.host.log('connection to', record.id.slice(0, 4), 'could not be created', e);
        if (this.people.get(record.id) === record && record.creating === creating) {
          record.creating = null;
          this.failed(record);
        }
        return null;
      },
    );
    record.creating = creating;
    this.publish();
    return creating;
  }

  /** A signal (offer, answer, candidate) from `from`, through the brokers or (viaLink) the direct channel. */
  async signal(from: string, d: SignalData, viaLink = false): Promise<void> {
    if (!d || typeof d !== 'object' || from === this.selfId()) return;
    const p = this.people.get(from);
    let link = p?.link ?? (p?.creating ? await p.creating : null);
    // meant for a connection of ours that is not the current one (their old link still talking to one we replaced,
    // or to a page of ours that was reloaded): a fresh connection's first offer never names a receiver
    if (typeof d.to === 'string' && d.to !== link?.cid) {
      this.host.log('signal for an old connection dropped', from.slice(0, 4));
      // we have none at all: we gave up on them (they slept, say), and they are still there, repairing a connection
      // that has no other end. Ours to begin again: our new offer replaces what they have. (Not when they reloaded:
      // then this was their old page, and the new one is on its way.) Shown once it works.
      const alive = d.check || d.description;
      // (We have nobody at all, and never heard of them: we came in again while they were out of reach, and took the
      // room for empty. They have been here all along, it is their room and their rules: we ask to come in.)
      if (!link && alive && !this.people.size && !this.known.has(from)) return this.host.askAgain();
      if (link || !alive || p?.state === 'awaiting') return;
      if (this.host.acceptOffer(from)) void this.open(p?.info ?? this.stranger(from), true, { quiet: !p });
      // (Their place was taken meanwhile. They are told, and ask to come in: the host is let in, whoever has it.)
      else if (d.cid) this.host.signal(from, { gone: true, to: d.cid });
      return;
    }
    if (d.gone) return link && d.to ? this.lost(link) : undefined;
    if (d.check) return; // it exists, and repairs itself if it has to
    // an offer from a new connection of theirs (they reloaded, or gave up on the old one): the old one is dead
    if (link && p && d.description?.type === 'offer') {
      const fp = fingerprintOf(d.description.sdp);
      const newer =
        (typeof d.cid === 'string' && !!link.remoteCid && d.cid !== link.remoteCid) ||
        (!!fp && !!link.remoteFingerprint && fp !== link.remoteFingerprint);
      if (newer) {
        this.host.log('new connection from', from.slice(0, 4), '(old one replaced)');
        // (they gave up on an attempt before we did: it failed, and the tile goes on explaining why)
        if (!link.everConnected && this.host.now() - p.linkAt > ATTEMPT_MS) p.failures++;
        this.drop(p);
        link = await this.open(p.info, false);
        if (!link) return; // (they have gone meanwhile)
      } else if (link.yields) {
        // both called at the same moment, and theirs counts: one that only answers takes the place of ours
        this.host.log('both called: theirs counts', from.slice(0, 4));
        this.drop(p);
        link = await this.open(p.info, false, { cid: link.cid });
        if (!link) return;
      }
    }
    if (!link) {
      // a newcomer's offer, if the room has room for them
      if (!d.description || d.description.type !== 'offer' || viaLink) return;
      if (!p || !p.introduced) {
        if (!this.host.acceptOffer(from)) {
          this.host.log('offer refused (room full)', from.slice(0, 4));
          return;
        }
      }
      link = await this.open(p?.info ?? this.stranger(from), false);
    }
    if (link) await link.receiveSignal(d);
  }

  /** Close a person's link, for a new one: they stay who they are, and nothing is said (the caller goes on). */
  private drop(p: Participant<L>): void {
    const old = p.link;
    p.link = null;
    p.creating = null;
    old?.close();
    this.host.onGone(p.id);
    p.audio = p.video = p.extra = p.screenAudio = null;
    p.stats = null;
    p.state = p.introduced ? 'reconnecting' : 'connecting';
  }

  // ----------------------------------------------------------------------------------------------- links

  /** A link's state changed (events of a link that was replaced are ignored). */
  linkState(link: L, s: LinkState): void {
    const p = this.people.get(link.id);
    if (!p || p.link !== link) return;
    if (s === 'connected') {
      p.state = 'connected';
      p.failures = 0;
      p.quiet = false;
      this.clearTimer(p);
      this.publish();
      if (p.greeted === link) return;
      p.greeted = link;
      this.host.onConnected(link);
    } else if (s === 'reconnecting') {
      // still the first attempt: it keeps saying "connecting"
      if (!link.everConnected) return;
      p.state = 'reconnecting';
      this.publish();
    }
  }

  /** A link gave up (it never opened in time, or it was lost for good). */
  lost(link: L): void {
    const p = this.people.get(link.id);
    if (!p || p.link !== link) return;
    link.close();
    if (link.broke) {
      // (Firefox does that when it is asked for new paths twice in a row, as after some seconds without a network.) They
      // are still there, and may not have noticed: a new connection, at once
      this.host.log('connection to', p.id.slice(0, 4), 'broke: a new one');
      this.drop(p);
      void this.open(p.info, true);
      return;
    }
    p.link = null;
    if (link.everConnected || p.introduced) {
      this.remove(p, 'lost');
      return;
    }
    this.failed(p);
  }

  /** An attempt that never connected. */
  private failed(p: Participant<L>): void {
    if (p.introduced) {
      this.remove(p, 'lost');
      return;
    }
    if (p.quiet) {
      // a background repair attempt that did not work: nothing to show
      this.remove(p, null);
      return;
    }
    // (back already, in a new tab: their browser crashed while we were trying)
    if ([...this.people.values()].some((q) => q.introduced && sameInNewTab(p.info, q.info))) {
      this.remove(p, null);
      return;
    }
    // their network and ours found no direct path. The person stays on screen with an explanation; the room
    // keeps trying (each side says hello again while alone), and the next attempt continues this record rather
    // than flashing back to a plain spinner.
    p.failures++;
    p.state = 'unreachable';
    this.host.log('no direct path to', p.id.slice(0, 4), `(attempt ${p.failures})`);
    this.setTimer(p, FORGET_UNREACHABLE_MS, () => {
      if (!p.link && !p.creating) this.remove(p, null);
    });
    this.publish();
  }

  /** They introduced themselves on their link (their name, role and what they send). */
  introduced(link: L, info: MemberInfo, remote: RemoteState): { first: boolean; before: RemoteState | null } {
    const p = this.people.get(link.id);
    if (!p || p.link !== link) return { first: false, before: null };
    const before = p.remote;
    const first = !p.introduced;
    p.info = info;
    p.remote = remote;
    p.introduced = true;
    this.known.set(info.id, info);
    this.publish();
    if (first) {
      // (who could not be reached a moment ago, their browser was just crashing: not beside themselves)
      for (const q of [...this.people.values()])
        if (q.state === 'unreachable' && !q.link && sameInNewTab(q.info, info)) this.remove(q, null);
      const back = [...this.leaving.values()].find((x) => x.info.id === p.id || sameInNewTab(x.info, info));
      if (back) {
        // the same person, back from a reload: as if nothing happened
        this.host.clearTimer(back.timer);
        this.leaving.delete(back.info.id);
      } else {
        this.host.onJoined(this.views().find((v) => v.id === p.id)!);
      }
    }
    return { first, before };
  }

  /** Media, stats or other details of a person changed. */
  patch(id: string, data: Partial<Pick<PeerView, 'audio' | 'video' | 'extra' | 'stats'>>): void {
    const p = this.people.get(id);
    if (!p) return;
    Object.assign(p, data);
    this.publish();
  }

  /** Several stats at once (one change for the interface). */
  patchStats(updates: [string, LinkStats | null][]): void {
    let changed = false;
    for (const [id, st] of updates) {
      const p = this.people.get(id);
      if (p && st) {
        p.stats = st;
        changed = true;
      }
    }
    if (changed) this.publish();
  }

  // ----------------------------------------------------------------------------------------------- departures

  /** They said goodbye. */
  bye(id: string): void {
    const p = this.people.get(id);
    if (p) this.remove(p, 'left');
  }

  /** The room says they reloaded their page: their old connection is dead, their new one is on its way. */
  expectBack(id: string): void {
    const p = this.people.get(id);
    // (heard again, from someone slower to answer them: what we have by now is the new connection being made)
    if (!p?.link?.everConnected) return;
    // they are the newest here now, and the room must not take the same arrival for another reload
    const back = this.known.get(id);
    if (back) p.info = { ...p.info, since: back.since };
    this.drop(p);
    if (p.introduced) p.state = 'awaiting';
    this.setTimer(p, EXPECT_BACK_MS, () => {
      if (!p.link && !p.creating) this.remove(p, p.introduced ? 'lost' : null);
    });
    this.publish();
  }

  private remove(p: Participant<L>, how: Departure | null): void {
    if (this.people.get(p.id) !== p) return;
    this.clearTimer(p);
    p.link?.close();
    p.link = null;
    p.creating = null;
    this.people.delete(p.id);
    this.host.onGone(p.id);
    this.publish();
    if (how === 'lost') this.host.onLost();
    if (how && p.introduced && !p.quiet) {
      const info = p.info;
      const prev = this.leaving.get(p.id);
      if (prev) this.host.clearTimer(prev.timer);
      const timer = this.host.setTimer(() => {
        this.leaving.delete(p.id);
        this.host.onLeft(info, how);
      }, LEAVE_NOTICE_MS);
      this.leaving.set(p.id, { info, timer });
    }
  }

  // ----------------------------------------------------------------------------------------------- repairs

  /**
   * Back after `away` ms in the background. A short absence recovers by itself (ICE restart). After a long one,
   * the others may have given up on our old connections and would not take them back: each person whose link is not
   * healthy gets a new one (at once after a long absence, after a few seconds otherwise), as the same person. A link
   * that looks healthy may still have no other end: the other side is asked, and says so if that is the case.
   */
  resume(away: number): void {
    if (away < 3000) return;
    const now = this.host.now();
    let wentAt = now - away;
    if (this.checking) {
      this.host.clearTimer(this.checking.timer);
      wentAt = Math.min(wentAt, this.checking.wentAt);
    }
    const long = now - wentAt >= RECONNECT_AFTER_AWAY_MS;
    for (const p of this.people.values()) {
      if (!p.link) continue;
      p.link.restartIce();
      if (long && p.link.healthy() && p.link.remoteCid)
        this.host.signal(p.id, { check: true, cid: p.link.cid, to: p.link.remoteCid });
    }
    const timer = this.host.setTimer(
      () => {
        this.checking = null;
        for (const p of [...this.people.values()]) {
          if (!p.link || p.link.healthy()) continue;
          // still an attempt: it goes on, unless it was made before the page slept
          if (!p.link.everConnected && !(long && p.linkAt < wentAt)) continue;
          this.host.log('fresh connection to', p.id.slice(0, 4), 'after the background');
          this.drop(p);
          void this.open(p.info, true);
        }
      },
      long ? 300 : 4000,
    );
    this.checking = { timer, wentAt };
  }

  /** Another member is connected to them right now: they are in the room, however full it is, and may connect to us. */
  vouchedFor(id: string): boolean {
    const m = this.missing.get(id);
    return !!m && this.host.now() - m.said < VOUCHED_MS;
  }

  /** Someone else's list of who they are connected to: connect to members we miss (the smaller id starts). */
  roster(list: MemberInfo[], grace = MISSING_GRACE_MS): void {
    const now = this.host.now();
    for (const m of list.slice(0, 16)) {
      if (m.id === this.selfId()) continue;
      // someone we never heard of (they came in while the relays were out of our reach): a phone used as a camera
      // must be known as one when it calls, it takes no place in the room
      if (!this.known.has(m.id)) this.remember(m);
      const p = this.people.get(m.id);
      if (p && (p.link || p.creating)) {
        this.missing.delete(m.id);
        continue;
      }
      // a newcomer connects to everyone itself: only step in when that clearly did not happen
      const since = this.missing.get(m.id)?.since ?? now;
      this.missing.set(m.id, { since, said: now });
      if (now - since < grace || this.selfId() > m.id) continue;
      this.missing.delete(m.id);
      void this.open(m, true, { quiet: !p });
    }
  }

  /** Leave: every connection closed, nothing announced. */
  clear(): void {
    for (const p of this.people.values()) {
      this.clearTimer(p);
      p.link?.close();
      this.host.onGone(p.id);
    }
    this.people.clear();
    for (const x of this.leaving.values()) this.host.clearTimer(x.timer);
    this.leaving.clear();
    this.missing.clear();
    this.known.clear();
    if (this.checking) this.host.clearTimer(this.checking.timer);
    this.checking = null;
    this.publish();
  }

  private setTimer(p: Participant<L>, ms: number, fn: () => void): void {
    this.clearTimer(p);
    p.timer = this.host.setTimer(() => {
      p.timer = null;
      fn();
    }, ms);
  }

  private clearTimer(p: Participant<L>): void {
    if (p.timer !== null) this.host.clearTimer(p.timer);
    p.timer = null;
  }
}
