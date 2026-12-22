// A lesson in one test process: people whose browsers run the real Room, Participants, PeerLink and MqttRelay, and
// meet through brokers and direct connections in memory (brokers.ts, webrtc.ts), on a clock that only moves when
// told (pages.ts). Hours of a lesson take seconds, and a sequence that went wrong once happens again exactly.
//
//   const l = new Lesson();
//   const ana = await l.enter('Ana', { fresh: true });
//   const ben = await l.enter('Ben');
//   await l.until(() => ana.sees('Ben'));
//   await ben.reload();
//
// Person does for them what src/app/session.ts does in the app, as little as these modules need. Names are ids: a
// reload is the same name on a new page. What someone's screen told them is in `news`.
//
// Without Web Crypto here (its work happens outside this clock) the room's messages are not encrypted; the
// encryption is covered in room.test.ts.

import { vi } from 'vitest';
import { Participants, type PeerView, type RemoteState } from '../../../src/app/participants.ts';
import { PeerLink, type SignalData } from '../../../src/net/peer.ts';
import { MqttRelay } from '../../../src/net/relay.ts';
import { newerPolicy, Room, validInfo, validPolicy, type MemberInfo, type Policy } from '../../../src/net/room.ts';
import { DEFAULT_TUNING } from '../../../src/net/sdp.ts';
import { Brokers } from './brokers.ts';
import { fakeClock, Page, pass, seeded } from './pages.ts';
import { DirectPaths } from './webrtc.ts';

const CODE = 'ABC234';
export const BROKERS = ['wss://one.test', 'wss://two.test', 'wss://three.test'];

const STATE: RemoteState = {
  mic: true,
  cam: true,
  extra: null,
  sound: 'pure',
  stereo: true,
  midi: { device: '', sending: false, receiving: true },
  away: false,
};

export interface EnterOptions {
  /** the code was made on this page just now */
  fresh?: boolean;
  /** the room takes this many people (when they found it); unlimited otherwise */
  limit?: number;
}

export class Person {
  readonly page: Page;
  readonly relay: MqttRelay;
  readonly room: Room;
  readonly parts: Participants<PeerLink>;
  policy: Policy;
  views: PeerView[] = [];
  /** what their screen told them, in order: "Ana joined", "Ana left", "lost Ana", "Cleo knocks" */
  news: string[] = [];
  /** the connections on which they introduced themselves (a shared track and the score go along each time) */
  introductions = 0;
  private since = 0;

  constructor(
    readonly lesson: Lesson,
    readonly name: string,
    private opts: EnterOptions,
  ) {
    this.page = new Page(name);
    this.policy = { locked: !!opts.limit, limit: opts.limit ?? 12, ver: 0, by: name, host: name, controls: false };
    this.relay = this.page.run(() => new MqttRelay(BROKERS));
    this.parts = new Participants<PeerLink>(
      {
        createLink: async (info, initiator) => this.connect(info, initiator),
        acceptOffer: (from) => {
          const others = this.parts.members().filter((m) => m.id !== from).length;
          return !this.policy.locked || others + 1 < this.policy.limit;
        },
        signal: (to, data) => this.signal(to, data),
        onConnected: (link) => {
          this.introductions++;
          this.room.connected(link.id);
          link.sendControl({ t: 'state', info: this.info, state: STATE });
          link.sendControl({ t: 'policy', policy: this.policy });
        },
        onJoined: (v) => this.news.push(`${v.info.name} joined`),
        onLeft: (info, how) => this.news.push(how === 'left' ? `${info.name} left` : `lost ${info.name}`),
        onGone: () => {},
        publish: (views) => (this.views = views),
        now: () => Date.now(),
        setTimer: (fn, ms) => setTimeout(fn, ms),
        clearTimer: (t) => clearTimeout(t as ReturnType<typeof setTimeout>),
        log: (...args) => this.lesson.log(this.name, ...args),
      },
      () => name,
    );
    this.room = new Room(this.relay, this.info, {
      members: () => [this.info, ...this.parts.members()],
      reaches: (id) => this.parts.state(id) === 'connected',
      busy: () => this.parts.busy(),
      policy: () => this.policy,
      onWelcome: (members, policy, unsure) => {
        this.policy = policy;
        for (const m of members) this.parts.remember(m);
        for (const m of members)
          if (m.id !== name && !this.parts.link(m.id)) void this.parts.open(m, true, { quiet: unsure.has(m.id) });
      },
      onDeny: (_reason, policy) => (this.policy = policy),
      onFounded: () => {},
      onAdmitted: (info, again) => {
        this.parts.remember(info);
        if (again) this.parts.expectBack(info.id);
      },
      onKnock: (info) => this.news.push(`${info.name} knocks`),
      onSignal: (from, data) => void this.parts.signal(from, data as SignalData),
      onBye: (from) => this.parts.bye(from),
    });
  }

  private get info(): MemberInfo {
    return { id: this.name, name: this.name, role: 'player', since: this.since };
  }

  private connect(info: MemberInfo, initiator: boolean): PeerLink {
    const link = new PeerLink({
      id: info.id,
      selfId: this.name,
      initiator,
      iceServers: [],
      tracks: { audio: null, video: null, extra: null, screenAudio: null },
      streams: {} as PeerLink['streams'],
      params: { audioBitrate: 1, videoBitrate: 1, extraBitrate: 1 },
      tuning: DEFAULT_TUNING,
    });
    link.onSignal = (data) => this.signal(info.id, data);
    link.onState = (s) => {
      this.lesson.log(this.name, '-', info.id, s);
      this.parts.linkState(link, s);
    };
    link.onControl = (msg) => {
      if (this.parts.link(info.id) === link) this.control(link, msg);
    };
    link.onLost = () => this.parts.lost(link);
    return link;
  }

  private signal(to: string, data: SignalData): void {
    const mid = Math.random().toString(36).slice(2, 12);
    this.room.signal(to, data, mid);
    const l = this.parts.link(to);
    if (l?.ctlOpen && l.state === 'connected') l.sendControl({ t: 'sig', data, mid });
  }

  private control(link: PeerLink, msg: Record<string, unknown>): void {
    if (msg.t === 'state' && validInfo(msg.info)) this.parts.introduced(link, msg.info, msg.state as RemoteState);
    else if (msg.t === 'policy') this.policy = newerPolicy(this.policy, validPolicy(msg.policy) ?? this.policy);
    else if (msg.t === 'sig' && this.room.remember(String(msg.mid)))
      void this.parts.signal(link.id, msg.data as SignalData, true);
    else if (msg.t === 'bye') this.parts.bye(link.id);
    else if (msg.t === 'roster') this.parts.roster(msg.members as MemberInfo[]);
  }

  /** Into the room; resolves to whether they did (not when called off meanwhile). */
  enter(): Promise<boolean> {
    return this.page.run(() => {
      this.since = Date.now();
      return this.room.enter(CODE, !!this.opts.fresh, this.since);
    });
  }

  /** What the page does as it opens: the brokers, and who is connected to whom, told every few seconds. */
  open(): void {
    this.page.run(() => {
      void this.relay.start().catch(() => {});
      setInterval(() => {
        const members = this.views.filter((v) => v.link === 'connected' && v.remote).map((v) => v.info);
        for (const l of this.parts.links()) l.sendControl({ t: 'roster', members });
      }, 6000);
    });
  }

  // -------------------------------------------------------------------------------------- what happens to them

  sayBye(): void {
    this.page.run(() => {
      for (const l of this.parts.links()) l.sendControl({ t: 'bye' });
      this.room.leave(true);
    });
  }

  /** The Leave button. */
  leave(): void {
    this.sayBye();
    this.page.run(() => this.parts.clear());
  }

  /** The page is gone at once: a crash, an empty battery, or (`bye`) a tab closed normally. */
  vanish(bye = false): void {
    if (bye) this.sayBye();
    this.page.close();
  }

  /** The page is reloaded: the same person, back in the same room. */
  async reload(bye = true): Promise<Person> {
    this.vanish(bye);
    await pass(300);
    return this.lesson.enter(this.name, { limit: this.opts.limit });
  }

  /** The laptop sleeps, or the phone is put away. */
  sleep(): void {
    this.page.sleep();
  }

  /** `events`: how often the browser says so (a phone waking up a frozen page does twice). */
  wake(events = 1): void {
    const away = this.page.wake();
    for (let i = 0; i < events; i++) this.back(away);
  }

  /** The page is in front again after `away` ms. */
  back(away: number): void {
    this.page.run(() => {
      this.relay.kick(away >= 20_000);
      this.room.announce();
      this.parts.resume(away);
    });
  }

  // ------------------------------------------------------------------------------------------ what they see

  /** Connected to exactly these people. */
  sees(...names: string[]): boolean {
    const here = this.views.filter((v) => v.link === 'connected' && v.remote).map((v) => v.id);
    return this.views.length === names.length && names.every((n) => here.includes(n));
  }

  /** Their screen in a few words: "in: Ben connected, Cleo connecting". */
  get screen(): string {
    const tiles = this.views.filter((v) => !v.quiet).map((v) => `${v.info.name} ${v.link}`);
    return `${this.room.phase}: ${tiles.join(', ') || 'nobody'}`;
  }
}

export class Lesson {
  readonly brokers: Brokers;
  readonly paths: DirectPaths;
  /** everyone whose page is open */
  readonly people = new Map<string, Person>();
  private lines: string[] = [];
  private start: number;

  constructor(seed = 1) {
    fakeClock();
    const random = seeded(seed);
    vi.spyOn(Math, 'random').mockImplementation(random);
    vi.stubGlobal('crypto', {
      getRandomValues: (a: Uint8Array) => a.map((_, i) => (a[i] = Math.floor(random() * 256))),
    });
    this.brokers = new Brokers();
    this.paths = new DirectPaths();
    vi.stubGlobal('WebSocket', this.brokers.WebSocket);
    vi.stubGlobal('RTCPeerConnection', this.paths.RTCPeerConnection);
    this.start = Date.now();
  }

  /** Call after each test: the clock and the browser's classes are the real ones again. */
  static over(): void {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }

  /** Someone opens the page (their brokers connect), without entering yet. */
  arrive(name: string, opts: EnterOptions = {}): Person {
    const p = new Person(this, name, opts);
    this.people.set(name, p);
    p.open();
    return p;
  }

  /** Someone opens the page and enters. */
  async enter(name: string, opts: EnterOptions = {}): Promise<Person> {
    const p = this.arrive(name, opts);
    await pass(200);
    await p.enter();
    return p;
  }

  /** Time passes until `cond` holds; resolves to how long it took (ms). */
  async until(cond: () => boolean, atMost = 10_000): Promise<number> {
    for (let t = 0; ; t += 100) {
      if (cond()) return t;
      if (t >= atMost) throw new Error(`still not after ${atMost / 1000} s\n${this.describe()}`);
      await pass(100);
    }
  }

  /** Everyone in the room (whose page is open) is connected to everyone else, and to nobody more. */
  whole(): boolean {
    const names = [...this.people.keys()];
    return [...this.people.values()].every((p) => p.sees(...names.filter((n) => n !== p.name)));
  }

  log(...args: unknown[]): void {
    this.lines.push(`${((Date.now() - this.start) / 1000).toFixed(1)} s  ${args.map(String).join(' ')}`);
  }

  /** For a failure: everyone's screen, and the last things that happened. */
  describe(): string {
    const screens = [...this.people.values()].map((p) => `  ${p.name}: ${p.screen}`);
    return [...screens, 'before that:', ...this.lines.slice(-40).map((l) => `  ${l}`)].join('\n');
  }
}
