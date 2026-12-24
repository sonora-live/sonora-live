// Rendezvous: the browsers of a lesson meet under a 6-character room code on a relay (src/net/relay.ts), then
// connect directly with WebRTC (src/net/peer.ts). The relay only carries this handshake, end-to-end encrypted
// with a key derived from the room code: the brokers see random topic names and opaque bytes.
//
// The room is nobody's server: it exists while someone is in it, and the member who has been there longest (the leader)
// answers newcomers, so it survives anyone leaving or reloading. (Its host is another matter: who may change its rules,
// src/net/policy.ts.)
//
// Messages on the room topic (JSON {v, mid, from, t, ...}):
//   hello   {info, joining, alone, opened, onlyTab}
//                                    "let me in" (repeated until answered). Members who are alone repeat it
//                                    slowly too, so two people who opened the same empty room at the same
//                                    moment find each other (the one who came first stays). opened: said by the
//                                    room's host, who lost touch with it or reloaded: when they opened it
//   welcome {to, members, policy, unsure}
//                                    leader -> newcomer: who to connect to, and the room's rules. unsure: the ids
//                                    among them who may not be there (let in a moment ago and not connected yet, or
//                                    out of touch right now): connect to them too, without showing them until it works
//   deny    {to, reason, policy}     leader -> newcomer: 'full' (the room is locked) or 'version'
//   here    {members, policy}        leader -> everyone, four times a minute while with others: who is in the room. Two
//                                    halves of a room that went on without each other find out this way (onHere)
//   sig     {to, data}               WebRTC offer / answer / ICE candidate for one peer
//   bye     {}                       leaving
//
// Where this browser stands (RoomState; every change goes through become()):
//
//   idle ──enter()──► entering ──key ready──► joining ──welcomed, or nobody answers──► in
//    ▲                   │                     │   ▲                                   │ ▲
//    │                   │              refused│   │nobody answers     refused while    │ │welcomed
//    │                   │                     ▼   │any more           alone in there   │ │
//    │                   │                   knocking ◄────────────────────────────────┘ │
//    │                   │                      └────────────────────────────────────────┘
//    │                   └──a code made just now: the room is ours──► in
//    └── leave(), from anywhere
//
// `in` says whether we know the room (`settling`). Not yet: just let in, connected to nobody so far. Not any more: every
// connection was lost, so we ask again before we answer anyone. And back to `joining` when the room turns out to go on
// elsewhere, with no place for us (onHere).
//
// Whatever a state repeats or waits for (hellos, knocks, the wait for an answer) ends with it.

import { signal, type ReadonlySignal } from '@preact/signals';
import { agree, validPolicy, type Policy } from './policy.ts';
import type { Relay } from './relay.ts';

export const ROOM_PROTOCOL = 2;

/** a musician plays and talks; an observer (a parent, a guest) mostly watches */
export type Role = 'player' | 'observer';

export interface MemberInfo {
  /** random per browser tab (kept across reloads of the tab) */
  id: string;
  name: string;
  /** they typed no name: it is only what they are ("Musician"), and so may the next one's be. (Pages of before 2027 do
   * not say) */
  unnamed?: true;
  role: Role;
  /** when it entered the room (its own clock, ms): the earliest member leads */
  since: number;
  /** a mark of their browser, the same in all its tabs (another one in every room). Pages older than this (December
   * 2026), and browsers that keep nothing, say none */
  browser?: string;
  /** a camera of that member (a phone set by their instrument): no sound, shown with them, not counted */
  of?: string;
  /** the mark of that member's browser, by which the phone knows them again in a new tab */
  ofBrowser?: string;
}

/** Is `phone` a camera of `m`? Of that tab, or of another one of their browser. */
export const isCameraOf = (phone: Pick<MemberInfo, 'of' | 'ofBrowser'>, m: MemberInfo): boolean =>
  !!phone.of && !m.of && (m.id === phone.of || (!!phone.ofBrowser && m.browser === phone.ofBrowser));

export type DenyReason = 'full' | 'version';

export type RoomState =
  /** not in a room */
  | { at: 'idle' }
  /** the room's key is being made: nothing heard, nothing sent yet */
  | { at: 'entering' }
  /** saying hello until someone answers, or nobody does */
  | { at: 'joining' }
  /** refused; `full`: knocking until someone inside lets us in */
  | { at: 'knocking'; reason: DenyReason }
  /** inside. `settling`: we do not know the room, so we let nobody in. `connecting`: let in a moment ago and connected
   * to nobody yet. `asking`: every connection was lost, and the others may well go on without us */
  | { at: 'in'; settling: 'connecting' | 'asking' | null };

export type RoomPhase = RoomState['at'];

export interface RoomHooks {
  /** the members, this one included: everyone connected to this browser, or out of touch for a moment */
  members(): MemberInfo[];
  /** is this member's connection working right now? (one that is not cannot be counted on to answer newcomers) */
  reaches(id: string): boolean;
  /** connections being set up (no beacons while busy) */
  busy(): boolean;
  policy(): Policy;
  /** this browser is the host of the lesson that goes on in this room, opened then, and was in it until a moment ago
   * (undefined: it is not, or left) */
  hosting(): number | undefined;
  /** no other tab of this browser is in this room: they were asked a moment ago, and none answered */
  onlyTab(): boolean;
  /** admitted: adopt the policy and connect to these members (all but `self`); those in `unsure` may not be there
   * any more, or not yet: nothing is shown of them until they connect */
  onWelcome(members: MemberInfo[], policy: Policy, unsure: ReadonlySet<string>): void;
  onDeny(reason: DenyReason, policy: Policy): void;
  /** the leader admitted `info` (seen by every member; `again`: it was already a member, e.g. it reloaded) */
  onAdmitted(info: MemberInfo, again: boolean): void;
  /** someone was refused because the room is full (shown as a knock on the door) */
  onKnock(info: MemberInfo): void;
  /** these are in the room as well, without us: connect to those we miss */
  onOthers(members: MemberInfo[]): void;
  /** the room is full without us: drop every connection (we are at its door from now on) */
  onGiveWay(): void;
  onSignal(from: string, data: unknown): void;
  onBye(from: string): void;
}

const HELLO_EVERY_MS = 900;
const KNOCK_EVERY_MS = 2500;
/** knocks in a row without an answer: nobody is inside any more */
const KNOCKS_UNANSWERED = 3;
const BEACON_EVERY_MS = 3000;
/** with others: how many beacons between two words on who is here */
const HERE_EVERY = 5;
/** how long a newcomer waits for an answer before founding the room itself */
export const JOIN_WAIT_MS = 3200;
/** an admitted newcomer counts toward the limit for this long, until it is connected */
const PENDING_MS = 20_000;

/** Topic of a room: a hash of the code (FNV-1a, 64 bits as two lanes), so brokers never see the code. */
export function roomTopic(code: string): string {
  let a = 0x811c9dc5;
  let b = 0x050c5d1f;
  for (const ch of `sonora-live:${code}`) {
    const c = ch.charCodeAt(0);
    a = Math.imul(a ^ c, 0x01000193) >>> 0;
    b = (Math.imul(b ^ c, 0x01000193) ^ (a >>> 7)) >>> 0;
  }
  return `sonora-live/${ROOM_PROTOCOL}/${a.toString(16).padStart(8, '0')}${b.toString(16).padStart(8, '0')}`;
}

const enc = new TextEncoder();
const dec = new TextDecoder();

async function roomKey(code: string): Promise<CryptoKey | null> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) return null; // plain-http pages other than localhost have no Web Crypto
  const base = await subtle.importKey('raw', enc.encode(code), 'PBKDF2', false, ['deriveKey']);
  return subtle.deriveKey(
    { name: 'PBKDF2', salt: enc.encode('sonora-live-room-v1'), iterations: 20_000, hash: 'SHA-256' },
    base,
    { name: 'AES-GCM', length: 128 },
    false,
    ['encrypt', 'decrypt'],
  );
}

/** a before b: who came first leads (ties broken by id) */
export function earlier(a: Pick<MemberInfo, 'since' | 'id'>, b: Pick<MemberInfo, 'since' | 'id'>): boolean {
  return a.since !== b.since ? a.since < b.since : a.id < b.id;
}

export function leaderOf(members: MemberInfo[]): MemberInfo | undefined {
  let best: MemberInfo | undefined;
  for (const m of members) if (!best || earlier(m, best)) best = m;
  return best;
}

export function newPeerId(): string {
  const r = new Uint8Array(9);
  crypto.getRandomValues(r);
  return Array.from(r, (b) => b.toString(36).padStart(2, '0'))
    .join('')
    .slice(0, 14);
}

type Msg = Record<string, unknown> & { t: string; from: string; mid: string; v: number };

/** The room's place on the relay, from entering to leaving. */
interface Place {
  topic: string;
  /** null: a page without Web Crypto (plain http) */
  key: CryptoKey | null;
  unsubscribe: () => void;
}

export class Room {
  self: MemberInfo;
  private readonly current = signal<RoomState>({ at: 'idle' });
  /** where this browser stands with the room: what the page shows derives from it */
  readonly state: ReadonlySignal<RoomState> = this.current;
  private relay: Relay;
  private hooks: RoomHooks;
  private place: Place | null = null;
  /** messages are sealed, and opened, one after another: each takes a moment, and a connection's details must not
   * overtake the offer they belong to, nor an arrival the goodbye before it */
  private sent = Promise.resolve();
  private heard = Promise.resolve();
  private seen = new Set<string>();
  private seenOrder: string[] = [];
  /** what the current state repeats or waits for */
  private timers: ReturnType<typeof setTimeout>[] = [];
  /** admitted newcomers not connected yet */
  private pending = new Map<string, { info: MemberInfo | null; at: number }>();
  private lastKnock = new Map<string, number>();
  /** the half of the room we left for the other one, until we are in: a page of an older version, alone there now,
   * would let us in again at once */
  private leftBehind = new Set<string>();

  constructor(relay: Relay, self: MemberInfo, hooks: RoomHooks) {
    this.relay = relay;
    this.self = self;
    this.hooks = hooks;
  }

  /** The state's name, for whoever only looks now and then. */
  get phase(): RoomPhase {
    return this.current.peek().at;
  }

  /** The one place where the state changes: what the state before had scheduled ends with it. */
  private become(s: RoomState): void {
    for (const t of this.timers) {
      clearInterval(t);
      clearTimeout(t);
    }
    this.timers = [];
    this.current.value = s;
  }

  /**
   * Enter room `code`. `fresh`: the code was just generated here, nobody can be inside, so this browser founds it
   * at once (it still announces itself, in case). `since`: when we arrived (the session's clock).
   * Resolves to false when it was called off meanwhile (left, or entered again): then nothing is left of it.
   */
  async enter(code: string, fresh: boolean, since = Date.now()): Promise<boolean> {
    this.leave(false);
    const entering: RoomState = { at: 'entering' };
    this.become(entering);
    const key = await roomKey(code);
    // someone who left while the key was made must not appear in the lesson
    if (this.current.peek() !== entering) return false;
    // the one arrival time everyone sees for us (hello, welcome, state messages): it decides who leads, and a
    // different one means a reload
    this.self = { ...this.self, since };
    const topic = roomTopic(code);
    const hear = (d: Uint8Array) => {
      this.heard = this.heard.then(() => this.receive(place, d)).catch((e) => console.error('[sonora] room', e));
    };
    const place: Place = { topic, key, unsubscribe: this.relay.subscribe(topic, hear) };
    this.place = place;
    if (fresh) this.found();
    else this.join();
    return true;
  }

  /** Ask to come in, until someone answers; nobody does: the room is empty, and ours. */
  private join(): void {
    this.become({ at: 'joining' });
    this.hello();
    this.every(HELLO_EVERY_MS, () => this.hello());
    this.after(JOIN_WAIT_MS, () => this.found());
  }

  private found(): void {
    this.inside(null);
    this.hello();
  }

  /** In the room; while alone there, say so now and then. */
  private inside(settling: 'connecting' | null): void {
    this.leftBehind.clear();
    this.become({ at: 'in', settling });
    this.every(BEACON_EVERY_MS, () => this.beacon());
  }

  private beacons = 0;

  /** Alone: hello. With others: every quarter of a minute, the one who answers newcomers says who is here. */
  private beacon(): void {
    if (this.alone()) {
      if (!this.hooks.busy()) this.hello();
    } else if (++this.beacons % HERE_EVERY === 0 && this.isLeader) {
      const members = this.hooks.members().filter((m) => m.id === this.self.id || this.hooks.reaches(m.id));
      // (out of touch with all of them: it is we who are gone, and will ask)
      if (members.length > 1) this.post({ t: 'here', members, policy: this.hooks.policy() });
    }
  }

  /**
   * A connection was lost for good. When it was the last one, the lesson may be over, or go on without us (we slept,
   * and they gave up on us; our place may even be taken). So we ask, before we answer anyone as if the room were
   * ours: someone waiting at its door would come in to us, and wait here for a teacher who is in the other half.
   */
  lost(): void {
    if (this.phase !== 'in' || !this.alone()) return;
    this.become({ at: 'in', settling: 'asking' });
    this.beacon();
    this.every(HELLO_EVERY_MS, () => this.beacon());
    this.unanswered();
  }

  /** Nobody answered in time: the room is ours. (Unless nobody could hear us ask.) */
  private unanswered(): void {
    this.after(JOIN_WAIT_MS, () => (this.relay.up && !this.hooks.busy() ? this.inside(null) : this.unanswered()));
  }

  /** Refused. The members see us knock, and can let us in. */
  private knock(reason: DenyReason): void {
    this.become({ at: 'knocking', reason });
    if (reason !== 'full') return;
    let unanswered = 0;
    this.every(KNOCK_EVERY_MS, () => {
      // (each answer starts this count anew) everyone inside left meanwhile: the room is free
      if (unanswered++ < KNOCKS_UNANSWERED) this.hello();
      else this.join();
    });
  }

  /** We do not know the room yet, or not any more. */
  private settling(): boolean {
    const s = this.current.peek();
    if (s.at !== 'in' || !s.settling) return false;
    if (this.alone() && (s.settling === 'asking' || this.hooks.busy())) return true;
    this.settled(); // no attempt left under way
    return false;
  }

  private settled(): void {
    const s = this.current.peek();
    if (s.at === 'in' && s.settling) this.inside(null);
  }

  /** Nobody else is here. (One's own phone, lent as a camera, is no company: with it alone, one is out of the lesson.) */
  private alone(): boolean {
    return !this.hooks.members().some((m) => m.id !== this.self.id && !m.of);
  }

  private hello(): void {
    const joining = this.phase !== 'in';
    const alone = joining || this.alone();
    const onlyTab = this.hooks.onlyTab();
    this.post({ t: 'hello', info: this.self, joining, alone, opened: this.hooks.hosting(), onlyTab });
  }

  /** Say hello again now (back from the background: the others may have given up on us). */
  announce(): void {
    if (this.phase === 'in') this.hello();
  }

  /** Update what this browser tells others about itself (name / role changes before joining). */
  setSelf(info: Partial<MemberInfo>): void {
    this.self = { ...this.self, ...info };
  }

  /** WebRTC signaling for peer `to` (through the relay). */
  signal(to: string, data: unknown, mid?: string): void {
    this.post({ t: 'sig', to, data }, mid);
  }

  /** `id` is one of the members from now on. (Until they are, they count as on their way in: a room for two is full.) */
  joined(id: string): void {
    this.pending.delete(id);
    // (someone refused by one half of the room, and connected to someone of the other: they are in)
    if (this.phase === 'knocking' || this.phase === 'joining') this.inside(null);
    else this.settled();
  }

  /** Leave the room (the others are told when `sayBye`). The relay connection stays open. */
  leave(sayBye = true): void {
    if (this.place && sayBye) this.post({ t: 'bye' });
    this.place?.unsubscribe();
    this.place = null;
    this.pending.clear();
    this.leftBehind.clear();
    if (this.phase !== 'idle') this.become({ at: 'idle' });
  }

  get isLeader(): boolean {
    return this.leader(this.hooks.members())?.id === this.self.id;
  }

  /**
   * Who answers newcomers: the longest here among those whose connection works. One who is out of touch (their
   * laptop's battery ran out, their page crashed) stays a member for most of a minute, during which nobody would
   * answer: whoever arrives, that same person from their phone for one, would find an empty room. When only our side
   * lost sight of them, two of us answer: the newcomer takes the first answer, and both say the same.
   */
  private leader(members: MemberInfo[]): MemberInfo | undefined {
    return leaderOf(members.filter((m) => m.id === this.self.id || this.hooks.reaches(m.id)));
  }

  /** Is this newcomer let in (by one of us), and on their way? Then everyone here takes their connection. */
  expects(id: string): boolean {
    this.forgetPending();
    return this.pending.has(id);
  }

  /** Someone here let `id` in, who is at the door: their place is kept until they come, and nobody else at the door
   * takes it. */
  invite(id: string): void {
    if (this.phase === 'in') this.pending.set(id, { info: null, at: Date.now() });
  }

  /** How many places are taken by others than `id`: members, admitted newcomers still connecting, and whoever was let
   * in a moment ago. */
  taken(id: string): number {
    this.forgetPending();
    // a person's extra cameras are theirs: they take no place in the room
    const ids = new Set(
      this.hooks
        .members()
        .filter((m) => !m.of)
        .map((m) => m.id),
    );
    for (const [id, p] of this.pending) if (!p.info?.of) ids.add(id);
    ids.delete(id);
    return ids.size;
  }

  /**
   * They had a tab in here that is out of reach, and their browser says that it is gone (it crashed, and they opened the
   * link again): it has left, and its place is theirs. (Out of reach alone is not enough: a tab whose Wi-Fi stutters is
   * back in a moment, and they would be here twice.)
   */
  private crashed({ id, browser }: MemberInfo, onlyTab: unknown): void {
    if (onlyTab !== true || !browser) return;
    for (const m of this.hooks.members())
      if (m.browser === browser && !m.of && m.id !== id && m.id !== this.self.id && !this.hooks.reaches(m.id))
        this.hooks.onBye(m.id);
  }

  /** Newcomers who never connected no longer count. */
  private forgetPending(): void {
    const now = Date.now();
    for (const [id, p] of this.pending) if (now - p.at > PENDING_MS) this.pending.delete(id);
  }

  // ----------------------------------------------------------------------------------------------- receive

  private async receive(place: Place, d: Uint8Array): Promise<void> {
    const m = await this.open(d, place.key);
    // (left while it was being opened: it is not for us any more)
    if (!m || this.place !== place) return;
    const from = m.from;
    if (!from || from === this.self.id || !this.remember(m.mid)) return;
    const toMe = m.to === this.self.id;
    switch (m.t) {
      case 'hello':
        this.onHello(m);
        break;
      case 'welcome': {
        const to = String(m.to ?? '');
        const members = Array.isArray(m.members) ? (m.members as MemberInfo[]).filter(validInfo) : [];
        const policy = validPolicy(m.policy);
        if (toMe) {
          // admitted (or, while alone in a room, merged into an existing group)
          if (!policy || this.leftBehind.has(from)) return;
          // (several may answer, and several hellos: only the first welcome counts)
          if (this.waiting()) {
            const unsure = new Set(Array.isArray(m.unsure) ? m.unsure.map(String) : []);
            this.inside('connecting');
            this.hooks.onWelcome(members, policy, unsure);
          }
        } else if (to) {
          // (those in the half that stays: also who had left ours for it)
          if (!this.leftBehind.has(from)) for (const x of members) this.leftBehind.delete(x.id);
          // another newcomer was let in: count it, and accept its connection
          const info = members.find((x) => x.id === to) ?? null;
          // (by one of us: another half of the room lets people in too, and they are not in here)
          if (this.alone() || this.hooks.members().some((x) => x.id === from))
            this.pending.set(to, { info, at: Date.now() });
          if (info && this.phase === 'in') this.hooks.onAdmitted(info, this.reloaded(info));
        }
        break;
      }
      case 'here': {
        const members = Array.isArray(m.members) ? (m.members as MemberInfo[]).filter(validInfo) : [];
        const policy = validPolicy(m.policy);
        if (policy && members.some((x) => x.id === from)) this.onHere(from, members, policy);
        break;
      }
      case 'deny':
        if (toMe && this.waiting()) {
          const policy = validPolicy(m.policy);
          const reason: DenyReason = m.reason === 'version' ? 'version' : 'full';
          this.knock(reason);
          if (policy) this.hooks.onDeny(reason, policy);
        }
        break;
      case 'sig':
        if (toMe) this.hooks.onSignal(from, m.data);
        break;
      case 'bye':
        this.pending.delete(from);
        this.lastKnock.delete(from);
        this.hooks.onBye(from);
        break;
    }
  }

  /**
   * Would an answer from the room's members concern us? Until we are in, and also while alone in a room of our own:
   * their answer was late, or everyone else met without us, and we took the room for empty.
   */
  private waiting(): boolean {
    const at = this.phase;
    return at === 'joining' || at === 'knocking' || (at === 'in' && this.alone() && !this.hooks.busy());
  }

  private onHello(m: Msg): void {
    if (this.phase !== 'in') return;
    // those who let us in answer (someone who founded the room answers even while connecting to its first newcomer:
    // who, seeing nothing happen, may well have reloaded the page)
    if (this.settling()) return;
    const info = m.info as MemberInfo;
    if (!validInfo(info) || info.id !== m.from) return;
    if (!info.of) this.crashed(info, m.onlyTab);
    const members = this.hooks.members();
    const isMember = members.some((x) => x.id === info.id);
    const reloaded = this.reloaded(info);
    const policy = this.hooks.policy();
    const ownerHere = members.some((x) => isCameraOf(info, x));
    // the host who dropped out is not shut out of their own lesson: someone at the door may have taken their place
    // meanwhile, or someone who found nobody here may have become the host. (Only while their page says that it is still
    // in that lesson: whoever pressed Leave is a guest like any other, in the teacher's next lesson for one)
    const hosts = typeof m.opened === 'number' && (info.id === policy.host || m.opened < (policy.opened ?? Infinity));
    // (someone who was let in, left on the way and comes again has no right to a place that was given to another)
    const full = policy.locked && !isMember && !ownerHere && !hosts && this.taken(info.id) >= policy.limit;
    // a member that reloaded is not the leader any more (its old connection may still look alive here)
    const leader = this.leader(reloaded ? members.filter((x) => x.id !== info.id) : members);
    if (leader?.id !== this.self.id) {
      if (full) this.heardKnock(info);
      return;
    }
    if (m.v !== ROOM_PROTOCOL) {
      this.post({ t: 'deny', to: info.id, reason: 'version', policy });
      return;
    }
    // two people alone in the same room: the one who came first welcomes the other
    if (!isMember && !m.joining && m.alone && this.alone() && earlier(info, this.self)) return;
    if (full) {
      this.post({ t: 'deny', to: info.id, reason: 'full', policy });
      this.heardKnock(info);
      return;
    }
    // everyone they should connect to: also those on their way in (two people arriving together would not know of each
    // other), and those out of touch right now (they may be back any moment)
    this.forgetPending();
    const list = members.map((x) => (x.id === this.self.id ? this.self : x)).filter((x) => x.id !== info.id);
    const coming: MemberInfo[] = [];
    for (const [id, p] of this.pending)
      if (p.info && id !== info.id && !list.some((x) => x.id === id)) coming.push(p.info);
    const unsure = [...list.filter((x) => x.id !== this.self.id && !this.hooks.reaches(x.id)), ...coming];
    this.pending.set(info.id, { info, at: Date.now() });
    this.post({
      t: 'welcome',
      to: info.id,
      members: [...list, ...coming, info],
      policy,
      ...(unsure.length ? { unsure: unsure.map((x) => x.id) } : {}),
    });
    this.hooks.onAdmitted(info, reloaded);
  }

  /**
   * Others are in this room, with someone we are not connected to at the head: it is in two halves. (Two play at one
   * school and two at another, and the internet between them was gone for a minute: each pair went on by itself, and
   * nobody is alone and says hello.) They become one again. Where the room has no place for both, one half goes to
   * the door: not the host's, or else not the one of who came first.
   */
  private onHere(from: string, theirs: MemberInfo[], policy: Policy): void {
    if (this.phase !== 'in' || this.settling()) return;
    const ours = this.hooks.members();
    if (ours.some((m) => m.id === from)) return;
    if (this.alone()) {
      if (!this.hooks.busy()) this.hello();
      return;
    }
    const has = (list: MemberInfo[], id: string) => list.some((m) => m.id === id);
    const mine = this.hooks.policy();
    const rules = agree(mine, policy, { mine: has(ours, mine.host), theirs: has(theirs, policy.host) });
    const all = new Set([...ours, ...theirs].filter((m) => !m.of).map((m) => m.id));
    // (someone is in both halves: only a few connections are missing)
    if (theirs.some((m) => has(ours, m.id)) || !rules.locked || all.size <= rules.limit) {
      this.hooks.onOthers(theirs);
      return;
    }
    // (one person is no half of a room: back from a shut laptop, they do not know yet that the others gave up on them)
    if (theirs.filter((m) => !m.of).length < 2) return;
    const hosted = has(ours, rules.host);
    if (hosted !== has(theirs, rules.host) ? hosted : earlier(leaderOf(ours)!, leaderOf(theirs)!)) return;
    for (const m of ours) this.leftBehind.add(m.id);
    this.hooks.onGiveWay();
    this.join();
  }

  /** `info` is a member that entered again: its page reloaded (same tab id, a later arrival time). An earlier one is
   * old news: whoever was out of reach for a while answers the hello of a page that is not there any more. */
  private reloaded(info: MemberInfo): boolean {
    const m = this.hooks.members().find((x) => x.id === info.id);
    return !!m && m.since < info.since;
  }

  private heardKnock(info: MemberInfo): void {
    const now = Date.now();
    if (now - (this.lastKnock.get(info.id) ?? 0) < 8000) return;
    this.lastKnock.set(info.id, now);
    this.hooks.onKnock(info);
  }

  // ----------------------------------------------------------------------------------------------- transport

  private post(m: Record<string, unknown>, mid = Math.random().toString(36).slice(2, 12)): void {
    const place = this.place;
    if (!place) return;
    this.remember(mid);
    const { topic, key } = place;
    const body = enc.encode(JSON.stringify({ v: ROOM_PROTOCOL, mid, from: this.self.id, ...m }));
    const seal = async () => {
      let out: Uint8Array;
      if (key) {
        const iv = crypto.getRandomValues(new Uint8Array(12));
        const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, body));
        out = new Uint8Array(1 + 12 + ct.length);
        out[0] = 1;
        out.set(iv, 1);
        out.set(ct, 13);
      } else {
        out = new Uint8Array(1 + body.length);
        out[0] = 0;
        out.set(body, 1);
      }
      this.relay.publish(topic, out);
    };
    this.sent = this.sent.then(seal).catch((e) => console.error('[sonora] room', e));
  }

  private async open(d: Uint8Array, key: CryptoKey | null): Promise<Msg | null> {
    let text: string;
    try {
      if (d[0] === 1) {
        if (!key) return null;
        const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: d.slice(1, 13) }, key, d.slice(13));
        text = dec.decode(plain);
      } else if (d[0] === 0 && !key) {
        text = dec.decode(d.subarray(1));
      } else {
        return null;
      }
      const m = JSON.parse(text);
      if (!m || typeof m !== 'object' || typeof m.t !== 'string' || typeof m.mid !== 'string') return null;
      m.from = String(m.from ?? '');
      if (m.to !== undefined) m.to = String(m.to);
      return m as Msg;
    } catch {
      return null; // another room's message on a colliding topic, or garbage
    }
  }

  /** Remember a message id (the same message arrives once per broker); false if already seen. */
  remember(mid: string): boolean {
    if (this.seen.has(mid)) return false;
    this.seen.add(mid);
    this.seenOrder.push(mid);
    if (this.seenOrder.length > 4000) this.seen.delete(this.seenOrder.shift()!);
    return true;
  }

  private every(ms: number, fn: () => void): void {
    this.timers.push(setInterval(fn, ms));
  }

  private after(ms: number, fn: () => void): void {
    this.timers.push(setTimeout(fn, ms));
  }
}

const ROLES = new Set(['player', 'observer']);

export function validInfo(x: unknown): x is MemberInfo {
  const m = x as MemberInfo;
  return (
    !!m &&
    typeof m.id === 'string' &&
    m.id.length > 0 &&
    m.id.length < 40 &&
    typeof m.name === 'string' &&
    ROLES.has(m.role) &&
    typeof m.since === 'number' &&
    [m.of, m.browser, m.ofBrowser].every((x) => x === undefined || (typeof x === 'string' && x.length < 40))
  );
}
