// The lesson: one room, the direct connections to everyone in it, this side's camera, microphone and instrument,
// and the chat. The UI reads its signals and calls its methods; everything below it is framework-free.

import { computed, effect, signal, untracked, type ReadonlySignal } from '@preact/signals';
import { AUDIO_QUALITY, VIDEO_QUALITY, type SoundMode } from '../media/constraints.ts';
import { chosenSpeaker, LocalMedia, type Listening } from '../media/local.ts';
import { engine } from '../media/engine.ts';
import { FileReceiver, FileSender, shortName, type FileHead } from './files.ts';
import { musicSafe } from '../media/mic-plan.ts';
import { browser, os, telephoneEcho } from './platform.ts';
import { inPage } from '../media/library.ts';
import { Meter, resumeMeters } from '../media/meter.ts';
import { wakePictures } from '../media/pictures.ts';
import { MidiHub } from '../midi/hub.ts';
import { MidiTape } from '../midi/tape.ts';
import { newRoomCode, normalizeRoomCode } from '../net/code.ts';
import { iceServers } from '../net/ice.ts';
import type { LatencyGuard } from '../net/guard.ts';
import { PeerLink, SLOTS, type SignalData, type Slot } from '../net/peer.ts';
import { createRelay, type Relay } from '../net/relay.ts';
import {
  earlier,
  isCameraOf,
  newPeerId,
  Room,
  validInfo,
  type DenyReason,
  type MemberInfo,
  type Role,
  type RoomPhase,
} from '../net/room.ts';
import { agree, newerPolicy, size, validPolicy, type Policy } from '../net/policy.ts';
import { DEFAULT_TUNING } from '../net/sdp.ts';
import { Chat, inMessages, MAX_FILE_BYTES, MAX_TEXT, newId, type ChatMessage } from './chat.ts';
import { Lesson, validWord } from './lesson.ts';
import { BackingTrack, MAX_TRACK_BYTES, type BackingHost, type TrackMeta } from './backing.ts';
import { Metronome } from './metronome.ts';
import { Recorder, withoutVideo } from './recorder.ts';
import { SharedVideo } from './youtube.ts';
import { MAX_SCORE_BYTES, Score, type ScoreMeta } from './score.ts';
import { NoSound, runSoundCheck, type CheckResult } from '../media/soundcheck.ts';
import { bumpTitle, buzz, chime, say, setTitleRoom, systemNotify, toast, unlockChimes } from './notify.ts';
import {
  instrumentAgain,
  settings,
  browserMark,
  tabId,
  update,
  updateMidi,
  type EchoSetting,
  type Settings,
  type SoundSetting,
} from './settings.ts';
import { besidesNetwork, cleansNoise, heardAfter, keptUnder } from './sync.ts';
import type { PlayOn } from '../midi/hub.ts';

/** what one musician may change of another's sound settings */
export interface TheirSettings {
  sound?: SoundSetting;
  echo?: EchoSetting;
  musicEcho?: boolean;
  autoLevel?: boolean;
  playOn?: PlayOn;
  send?: boolean;
}
import { log } from './log.ts';
import { trackEvent } from './analytics.ts';
import {
  Participants,
  RECONNECT_AFTER_AWAY_MS,
  type Departure,
  type PeerView,
  type RemoteState,
  validState,
} from './participants.ts';
import { t } from './i18n.ts';
import { Voices } from './voices.ts';

const LESSON_KEY = 'sonora.lesson';
/** the code of the room made in this tab, until it is entered (sessionStorage) */
const MADE_KEY = 'sonora.made';
/** the last lesson on this device and whether the microphone was muted there (localStorage) */
const LAST_KEY = 'sonora.last';
/** back in the same lesson within this time: muted again if it was */
const SAME_LESSON_MS = 3 * 3600_000;
/** back within this time: still the same lesson, with its rules as they were */
const LESSON_KEPT_MS = 20 * 60_000;
/** the other tabs of this browser answer within this time, and what they said holds this long */
const TABS_ANSWER_MS = 150;
const TABS_ASKED_MS = 15_000;
/** whose camera a phone is may be gone this long (they reload the page) before it stops sending its picture */
const OWNER_BACK_MS = 10_000;
/** the host's place is kept this long when they drop out (a router that starts anew takes minutes). Not longer: many
 * leave by shutting the laptop, and would walk into the teacher's next lesson when they open it again */
const HOST_KEPT_MS = 5 * 60_000;

export const roleLabel = (r: Role): string => (r === 'observer' ? t('Observer') : t('Musician'));

/** Opened with an observer's link (`?watch`): joins to watch and listen, not to play. */
export const watching = (): boolean => typeof location !== 'undefined' && /[?&]watch\b/.test(location.search);

/** This page is a phone used as someone's camera (?cam=<their id>&of=<their name>&by=<the mark of their browser>). */
function cameraOf(): { owner: string; name: string; browser?: string } | null {
  if (typeof location === 'undefined') return null;
  const q = new URLSearchParams(location.search);
  const owner = q.get('cam');
  if (!owner || owner.length >= 40) return null;
  return { owner, name: (q.get('of') ?? '').slice(0, 40), browser: q.get('by')?.slice(0, 39) };
}

/** In the address of such a phone once it has filmed. A phone's browser puts its tabs away, and loads them again whenever
 * one looks: the camera must not come on then by itself, in a lesson that has nothing to do with it any more. */
const FILMED = '&filmed';

/** Of a lesson one comes back to: when it began, when one was last in touch with someone in it, and when with somebody
 * else than one's own tablet (0: never). */
interface Clock {
  began: number;
  inTouch: number;
  together: number;
}

/** … as it was kept in this browser. */
type KeptClock = { [K in keyof Clock]?: unknown };
/** the lesson left last, as this browser keeps it */
type KeptLesson = {
  code?: string;
  at?: number;
  micOff?: boolean;
  invited?: boolean;
  lesson?: unknown;
  name?: unknown;
} & KeptClock;

/** To this browser's other tabs; null where it lets a page keep nothing (Firefox, cookies blocked: it throws). */
function channel(name: string): BroadcastChannel | null {
  try {
    return new BroadcastChannel(name);
  } catch {
    return null;
  }
}

function clockOf({ began, inTouch, together = inTouch }: KeptClock): Clock {
  const past = (x: unknown) => Math.min(Number(x) || 0, Date.now());
  return { began: past(began), inTouch: past(inTouch), together: past(together) };
}

export type { PeerView, RemoteState } from './participants.ts';

export interface Reaction {
  id: number;
  from: string;
  emoji: string;
}

const STATS_EVERY_MS = 1000;

/** How long the microphone takes until its sound is here (ms). Firefox does not say it: on Linux it was measured, and
 * elsewhere it is taken for short. (What is missing is measured by the sound check, where the microphone hears the
 * speakers.) */
const micMs = (st: MediaTrackSettings & { latency?: number }): number =>
  st.latency !== undefined ? st.latency * 1000 : browser === 'firefox' && os === 'linux' ? 45 : 10;
/** the key of someone's screen sound among the voices (theirs is their id) */
const SCREEN = ':screen';

/** The rules of a room that `selfId` finds empty. */
function initialPolicy(selfId: string): Policy {
  const s = settings.peek();
  return {
    locked: s.lockRooms,
    limit: Math.max(2, s.roomLimit),
    ver: 0,
    by: selfId,
    host: selfId,
    controls: s.holdControls,
    held: 0,
  };
}

/** messages of the music tools, the recording and the chat: not for a phone used as a camera (which would hand the chat
 * to whoever comes next) */
const TOOL_MESSAGES = new Set([
  ...['bt', 'bt-at', 'mt', 'mt-at', 'yt', 'yt-at', 'sc', 'sc-ink', 'need', 'rec'],
  ...['chat', 'typing', 'history'],
]);
/** a knock is shown until this long after the last one (someone waiting outside knocks every few seconds) */
const KNOCK_KEPT_MS = 20_000;
/** someone left outside is not asked about again for this long */
const IGNORE_KNOCK_MS = 5 * 60_000;
/** a place made for someone who knocked is kept this long after they have gone */
const PLACE_KEPT_MS = 5 * 60_000;
/** and this long while the room's host is away: it is theirs, should a laptop have to start again. Not for as long as they
 * are away: the host may be the first student of the afternoon, who opened the link before the teacher did */
const HOST_PLACE_KEPT_MS = 10 * 60_000;
/** changes of what the others are told are gathered for this long */
const STATE_SOON_MS = 60;
/** the microphone's sound leaves in pieces this long */
const FRAME_MS = 10;
/** what someone wrote this long before they were gone is passed on (it takes most of a minute to give up on someone) */
const LAST_WORDS_MS = 2 * 60_000;

/**
 * Where this page is.
 *
 *   lobby ──enter()──► room ──leave()──► left ──toLobby()──► lobby
 *
 * lobby: choosing name and role (also during the first moment of enter()). left: the goodbye page.
 */
export type LessonPhase = 'lobby' | 'room' | 'left';

/** What a link has behind its "#" that is no code, to be read and corrected. */
function instead(hash: string): string {
  let word = hash.slice(1);
  try {
    word = decodeURIComponent(word);
  } catch {
    // as it is
  }
  return /[a-z\d]/i.test(word) ? word.trim().slice(0, 40) : '';
}

function madeHere(): string | null {
  try {
    return sessionStorage.getItem(MADE_KEY);
  } catch {
    return null;
  }
}

/**
 * A phone used as someone's camera: opening the camera, then in its owner's lesson, until stopped here or taken away by
 * its owner (or the camera could not be opened).
 *
 *   opening ──► joined ──► stopped | taken      (stopped, taken: also from opening and failed)
 *      │          ▲
 *      └► failed ─┘ the camera opens after all
 */
export type CameraPhase = 'opening' | 'joined' | 'stopped' | 'taken' | 'failed';

interface Visit {
  /** when the lesson was entered; 0 while still entering */
  enteredAt: number;
  stats: ReturnType<typeof setInterval> | null;
}

export class Session {
  /** this tab's id (kept across reloads; a duplicated tab gets its own, see uniqueTab) */
  private readonly id = signal(tabId(newPeerId));
  private tabs: BroadcastChannel | null = null;
  /** when the other tabs of this browser were last asked whether one is in this room, and when one last said so */
  private asked = { at: -Infinity, yes: -Infinity };
  /** this stay in a lesson, from entering (its first moment) to leaving; null before and after. Entering waits for
   * several things: whoever waited looks here whether this is still their visit. */
  private visit: Visit | null = null;
  readonly media = new LocalMedia();
  /** the audio engine (src/media/engine.ts), for tests and diagnostics */
  readonly engine = engine;
  readonly meter = new Meter();
  readonly midi = new MidiHub();
  readonly chat = new Chat();
  /** what the shared music tools need of the lesson */
  private readonly toolHost: BackingHost = {
    selfId: () => this.selfId,
    observer: () => watching(),
    peers: () => this.peers.peek(),
    send: (msg, to, fleeting) => {
      for (const l of this.parts.links()) if ((!to || l.id === to) && !(fleeting && l.behind)) l.sendControl(msg);
    },
    sendFile: (meta, blob, to) => this.sendShared('track', meta, blob, to),
    askFile: (to, what, id) => {
      const l = this.parts.link(to);
      if (!l?.healthy()) return false;
      l.sendControl({ t: 'need', what, id });
      return true;
    },
    note: (text, shown) => (shown ? this.chat.system(text) : this.tell(text)),
    mayControl: (id) => this.mayControl(id),
    holder: () => this.hostName.peek(),
  };
  /** the backing track everyone plays in time (src/app/backing.ts) */
  readonly backing = new BackingTrack(this.toolHost, () => this.metronome);
  /** the shared metronome (src/app/metronome.ts) */
  readonly metronome = new Metronome(this.toolHost, this.backing);
  /** the shared score with everyone's ink (src/app/score.ts) */
  readonly score = new Score({
    ...this.toolHost,
    sendFile: (meta, blob, to) => this.sendShared('score', meta, blob, to),
  });
  /** a YouTube video watched together (src/app/youtube.ts) */
  readonly video = new SharedVideo(this.toolHost);
  /** recording the lesson on this device (src/app/recorder.ts) */
  readonly recorder = new Recorder({
    selfId: () => this.selfId,
    selfName: () => this.self.peek().name,
    peers: () => this.peers.value,
    camera: () => (this.media.camOn.value ? this.media.sentVideo.value : null),
    extra: () => {
      const x = this.media.extra.value;
      return x.is === 'off' ? null : { track: x.track, kind: x.is };
    },
    mic: () => (this.media.micOn.value ? (this.media.sentAudio.value ?? this.media.audio.value) : null),
    screenSound: () => {
      const sound = this.media.screenAudio.value;
      return this.media.screenThroughEngine ? null : sound;
    },
    oneSided: () => this.meter.oneSided.value,
    context: () => engine.ensure(),
    localSources: () => (engine.trackBus ? [engine.trackBus] : []),
    tape: () => new MidiTape(this.midi, (who) => this.micCarries(who)),
    delays: () => ({ in: this.sendMs() - FRAME_MS, out: this.outMs() }),
    send: (msg) => {
      for (const l of this.parts.links()) l.sendControl(msg);
    },
    note: (text) => this.tell(text),
    allowed: () => this.mayControl(this.selfId),
  });

  private readonly at = signal<LessonPhase>('lobby');
  /** where this page is (changed by enter(), leave() and toLobby() only) */
  readonly phase: ReadonlySignal<LessonPhase> = this.at;
  readonly code = signal('');
  /** what the link had in the place of a code, and is none (cut short on its way, a letter misread): the lobby says so,
   * instead of a new room that nobody else will ever come to */
  readonly noCode = signal('');
  /** the code of a room made here that was not entered from here yet (the page may be loaded again before it is) */
  private readonly made = signal(madeHere());
  /** the room a new one was asked for instead of: the way back, for whoever pressed the wrong button */
  readonly otherRoom = signal<string | null>(null);
  /** the room is one's own, and new: not an invitation */
  readonly fresh = computed(() => this.code.value === this.made.value);
  /** in the lesson: this side came by a link or a code (the room was not made here) */
  readonly invited = signal(false);
  /** where this browser stands with the room, for the screen (until the room is being entered: a new one is ours) */
  readonly roomPhase = computed<RoomPhase>(() => {
    const { at } = this.room.state.value;
    if (at !== 'idle' && at !== 'entering') return at;
    if (this.phase.value !== 'room') return 'idle';
    return this.fresh.value ? 'in' : 'joining';
  });
  readonly denied = computed<DenyReason | null>(() => {
    const s = this.room.state.value;
    return s.at === 'knocking' ? s.reason : null;
  });
  readonly policy = signal<Policy>(initialPolicy(this.selfId));
  /** when the lesson began here: the first moment someone else was connected (0: not yet). For the timer: a reload
   * in the middle of a lesson finds it again. */
  private readonly began = signal(0);
  readonly startedAt: ReadonlySignal<number> = this.began;
  readonly peers = signal<PeerView[]>([]);
  /** how many people are here, oneself included (not who cannot be reached, nor a phone used as a camera) */
  /** Nobody to be seen yet. (Someone who tried to connect, and of whom nothing was said; the phone of somebody who has
   * gone, which films for nobody and waits for them.) */
  readonly alone = computed(() => this.peers.value.every((p) => p.quiet || this.waits(p)));
  readonly headcount = computed(() => 1 + this.peers.value.filter((p) => p.link !== 'closed' && !p.info.of).length);
  readonly knocks = signal<MemberInfo[]>([]);
  readonly reactions = signal<Reaction[]>([]);
  readonly relayUp = signal(0);
  readonly relayTotal = signal(0);
  /** nobody new can find us: no broker reachable for a while */
  readonly relayFailed: ReadonlySignal<boolean>;
  /** what is heard of the others: an audio element for each (src/app/voices.ts) */
  readonly voices = new Voices({
    output: () => {
      void this.media.outputs.value;
      return this.media.output.value;
    },
    cleans: (key) => this.cleansNoise(key),
  });
  /** sound waits for a tap (autoplay rules, or a call that is over) */
  readonly needsTap = this.voices.needsTap;
  /** an observer chose to send its playing too (MIDI sheet) */
  readonly observerPlays = signal(false);
  /** this page is a phone used as someone's camera: whose */
  readonly camOf = computed(() => (this.lentBy ? { ...this.lentBy, owner: this.ownerId.value! } : null));
  /** who showed the code this phone's page was opened from */
  private readonly lentBy = cameraOf();
  /** whose camera it is: theirs, in the tab that showed the code or, when that one is closed, in a new one of the same
   * browser. (To the room they are somebody else there. Their name does not say it: Anna is taught by Anna.) */
  private readonly ownerId = computed(() => {
    const lent = this.lentBy;
    const here = this.peers.value;
    if (!lent || here.some((p) => p.id === lent.owner)) return lent?.owner;
    const phone = { of: lent.owner, ofBrowser: lent.browser };
    return here.find((p) => p.link === 'connected' && isCameraOf(phone, p.info))?.id ?? lent.owner;
  });
  /** what this phone does as a camera */
  private readonly cam = signal<CameraPhase>('opening');
  /** its picture is sent: whose camera it is, is in the lesson (always so for whoever is no such phone) */
  private readonly films = signal(!this.lentBy);
  /** the same, as it shows it: live once connected to its owner */
  readonly camState = computed<Exclude<CameraPhase, 'opening' | 'joined'> | 'connecting' | 'live'>(() => {
    const st = this.cam.value;
    const camera = this.media.cam.value;
    if (st === 'failed' && camera.is === 'opening') return 'connecting';
    // (taken by another app in the middle of the lesson, or asked for again since; not one camera after the other)
    if (st === 'joined' && camera.is === 'lost') return 'failed';
    if (st === 'joined' && camera.is === 'opening' && !camera.was) return 'connecting';
    if (st !== 'opening' && st !== 'joined') return st;
    const owner = this.camOf.value?.owner;
    const up = st === 'joined' && this.peers.value.some((p) => p.id === owner && p.link === 'connected');
    return up ? 'live' : 'connecting';
  });
  readonly self = computed<MemberInfo>(() => {
    const cam = this.camOf.value;
    if (cam) {
      const { owner: of, name, browser: ofBrowser } = cam;
      return { id: this.id.value, name, role: 'observer', since: this.since, of, ofBrowser };
    }
    const name = settings.value.name.trim();
    return {
      id: this.id.value,
      browser: browserMark(this.code.value, newPeerId),
      name: name || roleLabel(watching() ? 'observer' : 'player'),
      // (said either way: Room.setSelf keeps what it is not told)
      unnamed: name ? undefined : true,
      role: watching() ? 'observer' : 'player',
      since: this.since,
    };
  });

  /** this side's instrument reaches someone over MIDI: the microphone only needs to carry speech. (A phone lent as a
   * camera listens to nothing, whatever a page of last week says) */
  readonly midiCarriesInstrument = computed(
    () =>
      this.midi.devices.connected.value &&
      this.midi.sending.value &&
      this.peers.value.some(
        (p) => (p.link === 'connected' || p.link === 'reconnecting') && p.remote?.midi.receiving && !p.info.of,
      ),
  );
  readonly soundMode = computed<SoundMode>(() => {
    const s = settings.value.sound;
    if (s === 'pure' || s === 'voice') return s;
    return this.midiCarriesInstrument.value ? 'voice' : 'pure';
  });
  /** someone's microphone ('local': the one here) brings their instrument: it is on, and nothing is taken out of it. (Who
   * plays the keys on the screen has no instrument, and a microphone does not hear them) */
  private micCarries(who: string): boolean {
    if (who === 'local')
      return this.media.micOn.peek() && !!this.media.audio.peek() && this.media.mode.peek() === 'pure';
    const r = this.peers.peek().find((p) => p.id === who)?.remote;
    return !!r?.mic && r.sound === 'pure' && r.midi.sending;
  }
  /** cancel the speakers' echo in pure sound: on unless headphones are in use (voice mode always does) */
  readonly pureEcho = computed(() => {
    const e = settings.value.echo;
    return e === 'on' || (e === 'auto' && !this.media.headphones.value);
  });
  /** the music-safe echo canceller is the one chosen, by hand or by default here (`telephoneEcho`) */
  readonly musicSafe = computed(() => musicSafe(settings.value.canceller, telephoneEcho));
  /** how this side listens, as the control bar shows it (detected by the output's name until chosen) */
  readonly listening = computed<Listening>(() => (this.pureEcho.value ? 'speakers' : 'headphones'));

  /**
   * The one choice most people need. Headphones: studio sound, nothing processed (no echo cancelling, no automatic
   * level; noise suppression and automatic gain are never on for music). Speakers: the others' sound is taken out
   * of the microphone, and a quiet laptop microphone is brought up. Either leaves voice-only mode. Remembered for
   * the output in use, by its name (browsers do not tell headphones from speakers): plugging in or out switches by
   * itself. Without a name it holds for this visit (src/media/output-name.ts).
   */
  setListening(m: Listening): void {
    // (in this order: at no moment the contrary)
    this.media.sayOutput(m);
    update({ echo: 'auto', sound: instrumentAgain() });
  }

  private relay: Relay;
  private room: Room;
  /** everyone else in the lesson: one state machine each, with their connection (src/app/participants.ts) */
  private parts: Participants<PeerLink>;
  private since = Date.now();
  /** what a lesson that this side hosts counts from: the same, or the end of an absence so long that it was over (null:
   * just back from one, and nobody has said yet what holds here: the rules may have changed meanwhile) */
  private hostSince: number | null = this.since;
  /** when we last heard from someone in the lesson (they say something every few seconds): how long we have been out of
   * it. Not a state: it is looked at when we come back */
  private inTouch = 0;
  /** … and when with somebody else: our own tablet is in the room all afternoon (for the lesson's clock) */
  private together = 0;
  /** which lesson this is, for the chat and the clock (src/app/lesson.ts): the one before, or the next student's? */
  private readonly lesson = new Lesson<PeerLink>({
    self: () => this.selfId,
    newId: newPeerId,
    now: () => Date.now(),
    links: () => this.parts.links().filter((l) => !this.isPhone(l.id)),
    name: () => settings.peek().name.trim().slice(0, 40),
    present: (id) => this.peers.peek().some((p) => p.id === id),
    inReach: (id) => this.parts.state(id) !== 'reconnecting',
    nearby: (id) => this.parts.link(id)?.nearby,
    say: (to, word) => to.sendControl({ t: 'lesson', ...word, name: settings.peek().name.trim() }),
    begins: (name, from, clock) => {
      const line = t('What was written above is not shown to those who join now.');
      this.chat.begins(name, line, this.connectedAt.get(from));
      if (!clock) this.began.value = 0;
      this.markInLesson(true);
    },
    handOver: (link) => {
      this.arrived();
      for (const messages of this.chat.history()) link.sendControl(this.history(messages));
      this.markInLesson(true);
    },
  });
  private wakeLock: { release(): Promise<void> } | null = null;
  private reactionId = 1;
  /** files to and from the others (src/app/files.ts) */
  private readonly filesOut = new FileSender();
  private readonly filesIn = new FileReceiver(
    { file: MAX_FILE_BYTES, track: MAX_TRACK_BYTES, score: MAX_SCORE_BYTES },
    {
      got: (from, id, n) => this.parts.link(from)?.sendControl({ t: 'got', id, n, at: Math.round(performance.now()) }),
      start: (from, head) => this.fileStarts(from, head),
      progress: (from, head, p) => {
        if (head.t === 'file') this.chat.updateFile(head.id, { progress: p });
        else this.sharedFile(head).progress(from, p);
      },
      end: (from, head, blob) => {
        if (head.t !== 'file') this.sharedFile(head).received(from, head, blob);
        else if (blob) this.chat.updateFile(head.id, { state: 'done', url: URL.createObjectURL(blob) });
        else this.chat.updateFile(head.id, { state: 'failed' });
      },
    },
  );
  /** chat files chosen while nobody was here, for whoever comes first (`had`: our own devices that have them already) */
  private waitingFiles: { head: FileHead; file: Blob; had: Set<string> }[] = [];
  /** when each connection opened */
  private connectedAt = new WeakMap<PeerLink, number>();
  /** the connections on which the other side has said who they are */
  private heardOn = new WeakSet<PeerLink>();
  /** and those on which they have said which lesson they are in (a page of before December 2026 never does) */
  private speaksOfLessons = new WeakSet<PeerLink>();
  private typingSentAt = 0;

  constructor() {
    this.relay = createRelay();
    this.relayTotal.value = this.relay.total;
    this.relay.onChange = () => {
      const none = !this.relayUp.peek();
      this.relayUp.value = this.relay.up;
      // (an offer that went out while no broker was there may be lost)
      if (none && this.relay.up) for (const l of this.parts.links()) l.offerAgain();
    };
    this.relayFailed = this.relay.unreachable;
    this.parts = new Participants<PeerLink>(
      {
        createLink: (info, initiator, cid) => this.connect(info, initiator, cid),
        acceptOffer: (from) => {
          // in for one of us is in for all
          if (this.room.expects(from) || this.parts.vouchedFor(from)) return true;
          const p = this.policy.peek();
          const all = this.memberList();
          // someone's phone used as a camera takes no place in the room
          const info = this.parts.knownInfo(from);
          if (info && all.some((m) => isCameraOf(info, m))) return true;
          const others = all.filter((m) => m.id !== from && m.id !== this.selfId && !m.of).length;
          // (nor does this one, when it is the phone: it would keep the last person out of its picture)
          return !p.locked || others + (this.camOf.peek() ? 0 : 1) < p.limit;
        },
        signal: (to, data) => this.sendSignal(to, data),
        onConnected: (link) => this.onConnected(link),
        onJoined: (view) => this.announceJoin(view),
        onLeft: (info, how) => this.announceLeave(info, how),
        onGone: (id) => this.releasePeer(id),
        askAgain: () => this.room.announce(),
        onLost: () => this.room.lost(),
        publish: (views) => (this.peers.value = views),
        now: () => Date.now(),
        setTimer: (fn, ms) => setTimeout(fn, ms),
        clearTimer: (t) => clearTimeout(t as ReturnType<typeof setTimeout>),
        log,
      },
      () => this.selfId,
    );
    this.room = new Room(this.relay, this.self.peek(), {
      members: () => this.memberList(),
      reaches: (id) => this.parts.state(id) === 'connected',
      busy: () => this.parts.busy(),
      policy: () => (this.nobodyHere() ? { ...this.policy.peek(), stale: true } : this.policy.peek()),
      hosting: () => (this.isHost.peek() && this.away() < HOST_KEPT_MS ? this.policy.peek().opened : undefined),
      onlyTab: () => this.onlyTab(),
      onWelcome: (members, policy, unsure) => this.onWelcome(members, policy, unsure),
      onDeny: (reason, policy) => {
        log('denied', reason, policy);
        // (the rules of those inside, to be shown: at the door nobody has a say, whoever opened the room once)
        this.policy.value = { ...policy, opened: undefined };
      },
      onAdmitted: (info, again) => {
        log('admitted', info.name, again ? '(again)' : '');
        this.parts.remember(info);
        // it reloaded its page: its old connection is dead, its new one on its way
        if (again) this.parts.expectBack(info.id);
      },
      onKnock: (info) => this.onKnock(info),
      onOthers: (members) => this.parts.roster(members, 0),
      onGiveWay: () => this.parts.clear(),
      onSignal: (from, data) => void this.parts.signal(from, data as SignalData),
      onBye: (from) => {
        // (at the door, and gave up: letting them in now would keep a place open for whoever comes next)
        this.endKnock(from);
        this.parts.bye(from);
      },
    });
    this.midi.broadcast = (p) => {
      for (const l of this.parts.links()) if (!this.isPhone(l.id)) l.sendMidi(p);
    };
    this.media.onTrack = (slot, track) => this.sendTrack(slot, track);
    this.media.knownOutput = (name) => settings.peek().outputs[name];
    this.media.rememberOutput = (name, is) => update({ outputs: { ...settings.peek().outputs, [name]: is } });
  }

  get selfId(): string {
    return this.id.peek();
  }

  // =========================================================================================== start / room

  /** Connect to the rendezvous now (it takes a second) and pick the room from the address. */
  boot(): void {
    // (with its "#": what stands behind a whole code is left out)
    const { hash } = location;
    const fromUrl = normalizeRoomCode(hash);
    if (fromUrl) {
      this.code.value = fromUrl;
      setTitleRoom(fromUrl);
    } else {
      this.newRoom();
      this.noCode.value = instead(hash);
    }
    // (it goes on trying: relayFailed says when it takes too long)
    void this.relay.start().catch(() => {});
    window.addEventListener('hashchange', () => {
      const c = normalizeRoomCode(location.hash);
      if (c === this.code.peek()) return;
      // (the code of another lesson, scanned with a phone that is a camera already)
      if (c && this.lentBy) return this.filmAgain();
      if (this.phase.peek() !== 'room') {
        if (!c) return void (this.noCode.value = instead(location.hash));
        // (not "You left the lesson" any more: that was another one)
        if (this.phase.peek() === 'left') return this.toLobby(c);
        this.useCode(c);
      } else if (c && !this.peers.peek().some((p) => !p.info.of) && !this.onlyHere.peek()) {
        // (alone, as one is who had the wrong link, and nothing would be lost)
        this.toLobby(c);
      } else {
        // nobody is taken out of a lesson by an address: it says again where we are
        history.replaceState(null, '', `#${this.code.peek()}`);
        if (c) toast({ kind: 'info', title: t('To go to another room, leave this one first.') });
      }
    });
    effect(() => {
      if (this.cam.value !== 'failed' || this.media.cam.value.is !== 'open') return;
      this.cam.value = 'joined';
      void this.enter();
    });
    this.followOwner();
    effect(() => {
      if (this.phase.value !== 'room' || this.began.value) return;
      if (this.peers.value.some((p) => p.link === 'connected' && !p.info.of)) this.startClock();
    });
    // the moment a page may be closed or frozen: remember the lesson is still going; and when it comes back
    // (a phone switching apps), reconnect at once rather than waiting for the old connections to time out
    let hiddenAt = 0;
    document.addEventListener('visibilitychange', () => {
      if (this.phase.peek() !== 'room') return;
      if (document.hidden) {
        hiddenAt = Date.now();
        this.markInLesson(true);
      } else if (hiddenAt) {
        this.resume(Date.now() - hiddenAt);
        hiddenAt = 0;
      }
    });
    // Chrome's page lifecycle: a frozen page thawed
    document.addEventListener('resume', () => {
      if (this.phase.peek() === 'room') this.resume(RECONNECT_AFTER_AWAY_MS);
    });
    window.addEventListener('pagehide', () => {
      if (this.phase.peek() === 'room') this.markInLesson(true);
    });
    window.addEventListener('online', () => {
      // (all of them: a socket from the network before looks open, and carries nothing)
      this.relay.kick(true);
      for (const l of this.parts.links()) l.restartIce();
      // those the browser still calls connected: does anything come from them on this network? (`look` in peer.ts)
      void this.pollStats().then(() => setTimeout(() => void this.pollStats(), 500));
    });
    window.addEventListener('pagehide', () => {
      this.sayBye();
      this.midi.goodbye();
    });
    document.addEventListener('visibilitychange', () => {
      // at once: a page that goes to the background may not get to it later
      this.tellState();
      if (document.hidden || this.phase.peek() !== 'room') return;
      // a phone gives the sound back after a call, but does not always start it again
      this.wake();
    });
    void iceServers(settings.peek().turn);
    // recordings kept on this device (one interrupted by a closed tab is offered back)
    void this.recorder.refresh();
    // any tap may be the one a browser waits for: to start audio processing (Safari), or to play what stopped. (A
    // finger counts as a tap once it is lifted. Asked before that, the browser refuses, and the button under the
    // finger would be drawn anew meanwhile: its tap lost.)
    const unlock = () => this.media.unlockAudio();
    const wake = () => this.wake();
    window.addEventListener('pointerdown', unlock, { capture: true, passive: true });
    for (const tap of ['mousedown', 'touchend', 'keydown'])
      window.addEventListener(tap, wake, { capture: true, passive: true });
    this.startEffects();
    // a duplicated tab inherits this tab's id: tell it so it takes its own
    this.tabs = channel('sonora-live-tabs');
    if (this.tabs) {
      this.tabs.onmessage = (e) => {
        const { who, room, inside } = e.data ?? {};
        if (who === this.selfId && this.phase.peek() === 'room') this.tabs?.postMessage({ mine: this.selfId });
        const code = this.code.peek();
        // (at its door is not inside; and a phone's page, opened here to try it, is not a person)
        if (room === code && this.room.phase === 'in' && !this.camOf.peek()) this.tabs?.postMessage({ inside: code });
        if (inside === code) this.asked.yes = Date.now();
      };
    }
  }

  private askTabs(): void {
    this.asked.at = Date.now();
    this.tabs?.postMessage({ room: this.code.peek() });
  }

  /**
   * No other tab of this browser is in this room. One that crashed says nothing; one that has only lost its connection
   * does. They are asked each time this is wanted (for every hello, seconds apart), and what is known is their answer to
   * the time before, so nothing waits here. Not known, or not to be asked: no.
   */
  private onlyTab(): boolean {
    const { at, yes } = this.asked;
    const ago = Date.now() - at;
    this.askTabs();
    return !!this.tabs && yes < at && ago >= TABS_ANSWER_MS && ago < TABS_ASKED_MS;
  }

  /** Another tab of this browser already uses our id (the tab was duplicated): take a new one. */
  private async uniqueTab(): Promise<void> {
    const bc = this.tabs;
    if (!bc) return;
    this.askTabs();
    const taken = await new Promise<boolean>((resolve) => {
      const done = (v: boolean) => {
        clearTimeout(timer);
        bc.removeEventListener('message', on);
        resolve(v);
      };
      const on = (e: MessageEvent) => {
        if (e.data?.mine === this.selfId) done(true);
      };
      const timer = setTimeout(() => done(false), TABS_ANSWER_MS);
      bc.addEventListener('message', on);
      bc.postMessage({ who: this.selfId });
    });
    if (!taken) return;
    const id = newPeerId();
    this.id.value = id;
    try {
      sessionStorage.setItem('sonora.tab', id);
    } catch {
      // private mode: this visit only
    }
    log('duplicated tab: new id', id);
  }

  /** Use another room code (typed, or from a link). */
  useCode(code: string): void {
    // (the microphone is as that lesson was left, unless it was pressed since)
    const muted = !!this.lastLesson()?.micOff;
    if (code !== this.code.peek()) this.otherRoom.value = null;
    this.code.value = code;
    this.noCode.value = '';
    const now = !!this.lastLesson()?.micOff;
    if (now !== muted && this.media.micOn.peek() === !muted) void this.media.setMicOn(!now);
    history.replaceState(null, '', `#${code}`);
    setTitleRoom(code);
  }

  /** Not the lesson of the link: a room of one's own (the one made for a link without a code is new still). */
  newInstead(): void {
    if (this.noCode.peek() && this.fresh.peek()) this.noCode.value = '';
    else this.newRoom();
  }

  /** A brand-new room. */
  newRoom(): void {
    const before = this.code.peek();
    const code = newRoomCode();
    this.keepMade(code);
    this.useCode(code);
    this.otherRoom.value = before || null;
  }

  private keepMade(code: string | null): void {
    this.made.value = code;
    try {
      if (code) sessionStorage.setItem(MADE_KEY, code);
      else sessionStorage.removeItem(MADE_KEY);
    } catch {
      // private mode: until the page is loaded again
    }
  }

  /**
   * Back after `away` ms in the background: the brokers' sockets, which a sleeping phone often loses without
   * noticing, reopened first (all of them after a long absence), the room greeted, then each connection
   * repaired or replaced (src/app/participants.ts).
   */
  private resume(away: number): void {
    if (away < 3000) return;
    log('back after', Math.round(away / 1000), 's');
    this.relay.kick(away >= RECONNECT_AFTER_AWAY_MS);
    this.room.announce();
    this.parts.resume(away);
  }

  /** This tab was in this room's lesson a moment ago (a reload, or the phone closed the tab in the background). */
  wasInLesson(): boolean {
    return !!this.lessonBefore();
  }

  /** That lesson, with the room's rules as they were: whoever comes back to an empty room keeps them (its limit, and
   * who its host is: someone reloading while the host is out of touch would be the host otherwise). */
  private lessonBefore(): { policy: Policy | null; clock: Clock; invited: boolean } | null {
    try {
      const v = JSON.parse(sessionStorage.getItem(LESSON_KEY) ?? 'null') as
        ({ code?: string; at?: number; policy?: unknown; invited?: boolean } & KeptClock) | null;
      if (!v || v.code !== this.code.peek() || Date.now() - (v.at ?? 0) >= LESSON_KEPT_MS) return null;
      return { policy: validPolicy(v.policy), clock: clockOf(v), invited: v.invited === true };
    } catch {
      return null;
    }
  }

  /** Remember this lesson and the microphone's state in it (a rejoin finds it muted again if it was). */
  private noteLesson(): void {
    if (this.camOf.peek()) return; // (a phone lent as a camera: always muted, whatever its owner does in a lesson)
    try {
      const v = {
        code: this.code.peek(),
        micOff: !this.media.micOn.peek(),
        invited: this.invited.peek(),
        at: Date.now(),
        lesson: this.lesson.kept,
        began: this.began.peek(),
        inTouch: this.inTouch,
        together: this.together,
        name: settings.peek().name.trim(),
      };
      localStorage.setItem(LAST_KEY, JSON.stringify(v));
    } catch {
      // private mode
    }
  }

  /** The lesson left last in this browser, in this room, a few hours ago at most (`lesson`: by the same person; `clock`:
   * a moment ago). */
  private lastLesson(): { micOff: boolean; invited?: boolean; lesson?: string; clock?: Clock } | null {
    try {
      const v = JSON.parse(localStorage.getItem(LAST_KEY) ?? 'null') as KeptLesson | null;
      if (!v || v.code !== this.code.peek() || Date.now() - (v.at ?? 0) >= SAME_LESSON_MS) return null;
      // (a brother or sister on the family's laptop is somebody else)
      const same = v.name === settings.peek().name.trim();
      const lesson = same ? validWord({ id: v.lesson, is: 'over' })?.id : undefined;
      const clock = lesson && Date.now() - (v.at ?? 0) < LESSON_KEPT_MS ? clockOf(v) : undefined;
      return { micOff: v.micOff === true, invited: v.invited, lesson, clock };
    } catch {
      return null;
    }
  }

  /**
   * In the lobby: back to the lesson left last (within a few hours), the microphone is as it was then (muted
   * stays muted); any other lesson starts unmuted, so no one starts a new lesson talking unheard.
   */
  restoreMute(): void {
    void this.media.setMicOn(!this.lastLesson()?.micOff);
  }

  private markInLesson(on: boolean): void {
    if (this.phase.peek() === 'room') this.noteLesson();
    try {
      const lesson = {
        code: this.code.peek(),
        at: Date.now(),
        policy: this.policy.peek(),
        invited: this.invited.peek(),
        began: this.began.peek(),
        inTouch: this.inTouch,
        together: this.together,
      };
      if (on) sessionStorage.setItem(LESSON_KEY, JSON.stringify(lesson));
      else sessionStorage.removeItem(LESSON_KEY);
    } catch {
      // private mode: no automatic rejoin
    }
  }

  /** Enter the lesson (from the lobby's button: this click also unlocks sound). */
  async enter(): Promise<void> {
    // pressed twice, or Enter held down
    if (this.visit) return;
    const visit: Visit = { enteredAt: 0, stats: null };
    this.visit = visit;
    /** left meanwhile (the button is there from the first moment) */
    const over = () => this.visit !== visit;
    const before = this.lessonBefore();
    const last = this.lastLesson();
    // (after a reload; or from a new tab, or after pressing Leave by mistake: it is the same lesson, and so is its time)
    const clock = before?.clock ?? last?.clock;
    this.began.value = clock?.began ?? 0;
    this.inTouch = clock?.inTouch ?? 0;
    this.together = clock?.together ?? 0;
    // (left by mistake and back: whoever made the room is not its guest now)
    this.invited.value = before?.invited ?? last?.invited ?? !this.fresh.peek();
    this.lesson.start(last?.lesson);
    this.chat.begins(this.lesson.name);
    this.markInLesson(true);
    unlockChimes();
    resumeMeters();
    this.midi.piano.context();
    this.setAudioSession('play-and-record');
    // the audio engine, started from this click (echo cancelling, noise reduction: it needs one)
    engine.ensure();
    await this.uniqueTab();
    if (over()) return;
    this.since = this.hostSince = Date.now();
    this.room.setSelf(this.self.peek());
    this.policy.value = before?.policy ?? initialPolicy(this.selfId);
    // a code made here is new, unless it was shared already: then someone may be waiting inside
    const fresh = this.fresh.peek();
    this.at.value = 'room';
    // the built-in piano, ready before anyone plays (after the call has had a few seconds to connect)
    setTimeout(() => {
      if (!over() && !this.camOf.peek()) this.midi.piano.preload();
    }, 3000);
    void this.lockScreen();
    await this.relayReady(12_000);
    if (over()) return;
    visit.enteredAt = Date.now();
    trackEvent(fresh ? 'room_created' : 'room_joined', {
      role: this.self.peek().role,
      has_video: this.media.camOn.peek(),
      has_audio: this.media.micOn.peek(),
    });
    if (!(await this.room.enter(this.code.peek(), fresh, this.since))) return;
    if (fresh) this.keepMade(null);
    let tick = 0;
    visit.stats = setInterval(() => {
      void this.pollStats();
      this.giveBackPlace();
      if (++tick % 6 === 0) {
        this.sendRoster();
        // (what everyone shares, once more: it was said when it changed, to those who were in reach then)
        for (const l of this.parts.links()) this.tellRules(l);
        if (!this.camOf.peek()) for (const l of this.parts.links()) if (!this.isPhone(l.id)) this.lesson.tell(l);
        for (const tool of [this.backing, this.score, this.video, this.metronome]) tool.tell();
        // (how long ago one was last in it, should this page crash)
        this.markInLesson(true);
      }
    }, STATS_EVERY_MS);
  }

  /** The lesson begins now: the first time by itself, again from the timer's menu (and `at` before, by its Undo). */
  startClock(at = Date.now()): void {
    if (this.phase.peek() !== 'room') return;
    this.began.value = at;
    this.markInLesson(true);
  }

  /** Leaving would lose something: writing on the score, what waits in the chat for whoever comes, or what the others
   * left in it (the homework, when the teacher was the first to go). */
  readonly onlyHere = computed(() => this.score.unsaved.value || this.chat.waits.value || this.chat.received.value);

  /** A broker is reachable (true), or none is within `ms` (false). */
  private relayReady(ms: number): Promise<boolean> {
    return new Promise((resolve) => {
      let stop = () => {};
      const done = (ok: boolean) => {
        clearTimeout(timer);
        stop();
        resolve(ok);
      };
      const timer = setTimeout(() => done(false), ms);
      // (looked at in a task of its own: an effect must not end itself while it is being set up)
      stop = effect(() => {
        if (this.relayUp.value > 0) queueMicrotask(() => done(true));
      });
    });
  }

  /** Leave the lesson (camera and microphone are released). */
  leave(): void {
    const visit = this.visit;
    this.visit = null;
    if (visit?.stats) clearInterval(visit.stats);
    if (visit?.enteredAt) {
      const durationSec = Math.round((Date.now() - visit.enteredAt) / 1000);
      trackEvent('lesson_ended', { role: this.self.peek().role }, durationSec);
    }
    this.noteLesson();
    this.markInLesson(false);
    // (our phones film for nobody once we have gone)
    for (const l of this.parts.links())
      if (this.parts.knownInfo(l.id)?.of === this.selfId) l.sendControl({ t: 'cam-stop', left: true }, true);
    // a recording in progress is closed and saved (quietly: the chat is over)
    void this.recorder.end();
    this.sayBye();
    this.parts.clear();
    this.room.leave(false);
    this.at.value = 'left';
    this.began.value = 0;
    this.media.stopAll();
    this.meter.detach();
    this.waitingFiles = [];
    this.chat.clear();
    this.backing.clear();
    this.score.clear();
    this.video.clear();
    this.metronome.clear();
    this.knocks.value = [];
    this.ignored.clear();
    this.guards.clear();
    this.spare = 0;
    this.reactions.value = [];
    // (what was allowed, or refused, in this lesson)
    this.observerPlays.value = false;
    this.recorder.error.value = null;
    void this.wakeLock?.release().catch(() => {});
    this.wakeLock = null;
    this.setAudioSession('auto');
  }

  /** To the lobby: from the goodbye page, or from the door of a full room. For the room `code`, or a new one (null). */
  toLobby(code: string | null): void {
    if (this.phase.peek() === 'room') this.leave();
    if (code) this.useCode(code);
    else this.newRoom();
    this.at.value = 'lobby';
  }

  private sayBye(): void {
    for (const l of this.parts.links()) l.sendControl({ t: 'bye' });
    if (this.phase.peek() === 'room') this.room.leave(true);
  }

  /** How long we have been out of touch with everyone in the lesson. */
  private away(): number {
    return Date.now() - this.inTouch;
  }

  /**
   * In touch with someone in the lesson. After a long absence (a page that slept since yesterday) the lesson we knew is
   * over, and the one that goes on here is another: whoever hosted ours has opened nothing before today's host, and says
   * nothing until one of the others has said what holds here.
   */
  private heard(from?: string): void {
    const rules = this.policy.peek();
    const away = this.away();
    this.inTouch = Date.now();
    if (away >= LESSON_KEPT_MS && rules.opened) {
      this.policy.value = { ...rules, opened: undefined };
      this.hostSince = null;
    }
    if (!from) return;
    this.lesson.heard(from);
    this.arrived();
  }

  /** Is someone in the lesson with us now? Then what was waiting for them is theirs. Our own tablet gets it as well, but
   * does not take it. (Whether it is ours may be known only a moment after it came: this is asked again and again.) */
  private arrived(): void {
    const { company } = this.lesson;
    if (company) {
      // after a long time without anybody else it is another lesson, with its own clock (also for whoever came back to
      // the room early, and waited: the clock came with them)
      if (Date.now() - this.together >= LESSON_KEPT_MS) this.began.value = 0;
      this.together = Date.now();
      this.chat.heard();
    }
    for (const f of this.waitingFiles) {
      const links = this.fileLinks().filter((l) => !f.had.has(l.id) && (company || this.lesson.has(l.id)));
      for (const l of links) f.had.add(l.id);
      if (links.length) this.sendChatFile(links, f.head, f.file);
    }
    if (company) this.waitingFiles = [];
  }

  /** Someone's phone, lent to them as a camera: it is nobody. */
  private isPhone(id: string): boolean {
    return !!this.parts.knownInfo(id)?.of;
  }

  /** With someone here, the lesson of a host has begun. (A phone lent as a camera opens none.) */
  private openLesson(): void {
    const rules = this.policy.peek();
    if (!this.isHost.peek() || rules.opened || this.hostSince === null || this.camOf.peek()) return;
    this.policy.value = { ...rules, opened: this.hostSince };
    this.markInLesson(true);
  }

  /** Who is in the room as far as this browser knows: itself and the peers that introduced themselves. */
  private memberList(): MemberInfo[] {
    return [{ ...this.self.peek(), since: this.since }, ...this.parts.members()];
  }

  /** The ids of those in the lesson who came before us, the first one first. */
  before(): string[] {
    const us = { id: this.id.value, since: this.since };
    const others = this.peers.value.map((p) => p.info).filter((x) => !x.of && earlier(x, us));
    return others.sort((a, b) => (earlier(a, b) ? -1 : 1)).map((x) => x.id);
  }

  /** We are a phone lent as a camera, and nobody is with us (but `id`): the rules we know are of people who have left. */
  private nobodyHere(id?: string): boolean {
    return !!this.lentBy && !this.peers.peek().some((x) => x.id !== id && x.link === 'connected' && !x.info.of);
  }

  private tellRules(link: PeerLink): void {
    if (!this.nobodyHere(link.id)) link.sendControl({ t: 'policy', policy: this.policy.peek() });
  }

  private onWelcome(members: MemberInfo[], policy: Policy, unsure: ReadonlySet<string>): void {
    log(
      'welcome',
      members.map((m) => `${m.name}#${m.id.slice(0, 4)}`),
      policy,
    );
    // the room's rules, not our own defaults. But whoever knows this lesson (back after a dropout or a reload) may know
    // better: what they changed while alone, or that they are its host, when someone found the room empty meanwhile
    this.heard();
    const mine = this.policy.peek();
    const isHost = mine.host === this.selfId;
    // (an older phone does not say that nobody else is there, but takes itself for the host)
    const nobodys = policy.stale || !policy.host || members.some((m) => m.id === policy.host && m.of);
    if (nobodys) log('only a phone was there');
    else if (!mine.opened || (!isHost && mine.host !== policy.host)) this.policy.value = policy;
    else {
      const theirs = policy.host !== this.selfId && members.some((m) => m.id === policy.host);
      const next = agree(mine, policy, { mine: isHost, theirs });
      // (an older page knows of no openings, and goes by the version)
      this.policy.value =
        next === mine && mine.host !== policy.host
          ? { ...mine, ver: Math.max(mine.ver, policy.ver) + 1, by: this.selfId }
          : next;
    }
    for (const m of members) this.parts.remember(m);
    for (const m of members) {
      if (m.id === this.selfId || this.parts.link(m.id)) continue;
      void this.parts.open(m, true, { quiet: unsure.has(m.id) });
    }
  }

  /** when each knock is forgotten unless they knock again (they do every few seconds, as long as they wait) */
  private knockTimers = new Map<string, ReturnType<typeof setTimeout>>();
  /** who was told to wait outside, and until when that holds */
  private ignored = new Map<string, number>();

  private onKnock(info: MemberInfo): void {
    // (nobody opens the door from a phone lent as a camera)
    if (this.camOf.peek()) return;
    // while the host holds the shared controls, the door is theirs
    if (!this.mayControl(this.selfId) || (this.ignored.get(info.id) ?? 0) > Date.now()) return;
    const known = this.knocks.peek().some((k) => k.id === info.id);
    clearTimeout(this.knockTimers.get(info.id));
    this.knockTimers.set(
      info.id,
      setTimeout(() => this.endKnock(info.id), KNOCK_KEPT_MS),
    );
    if (known) return;
    this.knocks.value = [...this.knocks.peek(), info];
    chime('knock');
    buzz([60, 80, 60]);
    systemNotify(
      t('Someone is knocking'),
      t('{name} ({role}) wants to join your lesson.', { name: info.name, role: roleLabel(info.role) }),
      'knock',
    );
    bumpTitle();
  }

  private endKnock(id: string): void {
    clearTimeout(this.knockTimers.get(id));
    this.knockTimers.delete(id);
    if (this.knocks.peek().some((k) => k.id === id)) this.knocks.value = this.knocks.peek().filter((k) => k.id !== id);
  }

  /** Let a knocking person in: the room grows by one, for as long as it takes (phones used as cameras take no place). */
  letIn(info: Pick<MemberInfo, 'id'>): void {
    const p = this.policy.peek();
    const limit = Math.max(p.limit, this.room.taken(info.id) + 1);
    if (!this.change({ limit, chosen: p.chosen ?? p.limit }, { guest: info.id })) return;
    this.lastIn = { id: info.id, rules: this.policy.peek() };
    this.expect(info.id);
  }
  /** whom this side let in last, and the room's rules as that made them */
  private lastIn: { id: string; rules: Policy } | null = null;

  /** They were let in, by someone here: the place is theirs, whoever else is at the door. */
  private expect(id: string): void {
    this.room.invite(id);
    this.endKnock(id);
  }

  /** since when the room has had an empty place that was made for someone who knocked (0: it has none) */
  private spare = 0;

  /**
   * A place made for someone who knocked goes with them. (A teacher has one room for the afternoon: a student who was
   * early is let in, and from then on whoever is early would walk into the lesson before theirs, unasked.) Not at once:
   * whoever closed the tab by mistake, or whose laptop went flat, is back in a minute. Looked at every second.
   */
  private giveBackPlace(): void {
    const { limit, chosen, host } = this.policy.peek();
    const need = chosen && Math.max(chosen, this.room.taken('') || 1);
    const kept = this.memberList().some((m) => m.id === host) ? PLACE_KEPT_MS : HOST_PLACE_KEPT_MS;
    if (!need || need >= limit || this.roomPhase.peek() !== 'in' || this.knocks.peek().length) this.spare = 0;
    else if (!this.spare) this.spare = Date.now();
    else if (Date.now() - this.spare > kept && !this.camOf.peek()) this.change({ limit: need, chosen }, { gone: true });
  }

  /** Leave them outside: not asked again for a while. (Its ✕ is beside "Let in", and they are told nothing: whoever
   * pressed the wrong one can still open.) */
  dismissKnock(info: MemberInfo): void {
    this.ignored.set(info.id, Date.now() + IGNORE_KNOCK_MS);
    this.endKnock(info.id);
    toast({
      kind: 'knock',
      title: t('{name} stays outside', { name: info.name }),
      action: { label: t('Let in'), run: () => this.phase.peek() === 'room' && this.letIn(info) },
    });
  }

  /** Who opened the room: the one who may hold the shared controls. */
  readonly isHost = computed(() => this.policy.value.host === this.id.value);
  /** The host holds the shared controls and is here: this side may only change its own things. */
  readonly controlsHeld = computed(() => {
    const p = this.policy.value;
    return p.controls && p.host !== this.id.value && this.peers.value.some((x) => x.id === p.host);
  });
  /** May this side change the shared tools (the track, the score…)? For what is drawn: it follows the host. */
  readonly mayChange = computed(() => !watching() && !this.controlsHeld.value);
  /** The host's name, while here. */
  readonly hostName = computed(() => {
    const p = this.policy.value;
    if (p.host === this.id.value) return this.self.value.name;
    return this.peers.value.find((x) => x.id === p.host)?.info.name ?? null;
  });

  /**
   * May `id` change the shared tools (the backing track, the metronome, recording, someone else's sound)? Anyone,
   * unless the host holds the controls: then only the host, while present (it is released when they leave).
   */
  mayControl(id: string): boolean {
    const p = this.policy.peek();
    if (!p.controls || id === p.host) return true;
    const hostHere = p.host === this.selfId || this.peers.peek().some((x) => x.id === p.host);
    return !hostHere;
  }

  /** Somebody changes the room's rules; false: not from here (the host holds the shared controls). */
  setPolicy(p: { locked?: boolean; limit?: number; controls?: boolean }): boolean {
    return this.change(p.limit === undefined ? p : { ...p, chosen: undefined });
  }

  /** The same, also by itself. `why`: to let this guest in; or a guest has gone. */
  private change(
    p: Partial<Pick<Policy, 'locked' | 'limit' | 'chosen' | 'controls'>>,
    why: { guest?: string; gone?: true } = {},
  ): boolean {
    const cur = this.policy.peek();
    // the room's rules are the host's while they hold the controls; holding them is theirs alone
    if (!this.mayControl(this.selfId)) return false;
    const controls = this.isHost.peek() && p.controls !== undefined ? p.controls : cur.controls;
    const limit = size(p.limit ?? cur.limit);
    const chosen = 'chosen' in p ? p.chosen : cur.chosen;
    const next: Policy = {
      locked: p.locked ?? cur.locked,
      limit,
      chosen: chosen && chosen < limit ? chosen : undefined,
      ver: cur.ver + 1,
      by: this.selfId,
      host: cur.host,
      controls,
      opened: cur.opened,
      held: (cur.held ?? 0) + (controls === cur.controls ? 0 : 1),
    };
    this.policy.value = next;
    for (const l of this.parts.links()) l.sendControl({ t: 'policy', policy: next, ...why });
    return true;
  }

  // =========================================================================================== links

  /** what holds back what is sent to each of them: a new connection over a narrow line begins where the last one was */
  private guards = new Map<string, LatencyGuard>();

  /** A new WebRTC link to `info`, its events routed to the participant (src/app/participants.ts). */
  private async connect(info: MemberInfo, initiator: boolean, cid?: string): Promise<PeerLink> {
    const ice = await iceServers(settings.peek().turn);
    log('link', initiator ? 'to' : 'from', `${info.name}#${info.id.slice(0, 4)}`);
    const link = new PeerLink({
      id: info.id,
      guard: this.guards.get(info.id),
      selfId: this.selfId,
      initiator,
      cid,
      iceServers: ice.servers,
      reserve: ice.reserve,
      tracks: this.tracksFor(info),
      streams: {
        audio: new MediaStream(),
        video: new MediaStream(),
        extra: new MediaStream(),
        screenAudio: new MediaStream(),
      },
      params: this.sendParams(),
      tuning: { ...DEFAULT_TUNING, stereo: this.inStereo(info.id) },
    });
    this.guards.set(info.id, link.guard);
    // events of a link that was replaced meanwhile are ignored
    const current = () => this.parts.link(info.id) === link;
    link.onSignal = (data) => this.sendSignal(info.id, data);
    link.onState = (s) => {
      log('link', info.id.slice(0, 4), s);
      this.parts.linkState(link, s);
      // (back after a break: what was released meanwhile never reached them, and nothing on this channel is sent again)
      if (s === 'connected') link.sendMidi(this.midi.helloPacket(), true);
      // (out of reach: their voice is silent, and so is what their fingers and their foot held. Back, the pedal is as they
      // have it; a key is heard again when it is struck)
      else if (s === 'reconnecting' && current()) this.midi.peerGone(info.id);
    };
    link.onTrack = (slot, track) => {
      if (current()) this.onRemoteTrack(info.id, slot, track);
    };
    link.onControl = (msg) => {
      if (current()) this.onControl(link, msg);
    };
    link.onMidi = (data) => {
      if (current()) this.midi.fromPeer(info.id, data);
    };
    link.onFile = (data) => {
      if (current()) this.filesIn.data(info.id, data);
    };
    // (what is to repair it goes through the brokers: they are asked now, not once the offer has got no answer)
    link.onSilent = () => this.relay.check();
    link.onLost = () => this.parts.lost(link);
    link.onMidiOpen = () => link.sendMidi(this.midi.helloPacket(), true);
    return link;
  }

  /** What we send to them now. (A phone lent as a camera shows and plays nobody: everyone would make their picture once
   * more for it, and it would receive them all, on its battery.) */
  private tracksFor(info: MemberInfo): Record<Slot, MediaStreamTrack | null> {
    if (info.of) return { audio: null, video: null, extra: null, screenAudio: null };
    return {
      audio: this.media.sentAudio.peek() ?? this.media.audio.peek(),
      video: this.films.peek() ? this.media.sentVideo.peek() : null,
      extra: this.media.extraTrack.peek(),
      screenAudio: this.media.screenAudio.peek(),
    };
  }

  private sendSignal(to: string, data: SignalData): void {
    const mid = Math.random().toString(36).slice(2, 12);
    this.room.signal(to, data, mid);
    // the direct channel is faster when it works (and does not depend on the brokers)
    const l = this.parts.link(to);
    if (l && l.ctlOpen && l.state === 'connected') l.sendControl({ t: 'sig', data, mid });
  }

  /** A link just opened: introduce ourselves on it. */
  private onConnected(link: PeerLink): void {
    // (told to this one alone: the next broadcast must not be taken for a repetition)
    this.stateSent = '';
    this.connectedAt.set(link, Date.now());
    if (!this.isPhone(link.id)) this.heard(link.id);
    this.openLesson();
    if (!this.camOf.peek()) this.lesson.connected(link);
    link.sendControl(this.stateMessage());
    this.tellRules(link);
    link.setParams(this.sendParams());
    link.setStereo(this.inStereo(link.id));
    this.sendRoster();
    this.endKnock(link.id);
    if (!this.camOf.peek()) this.lesson.introduced(link);
    this.backing.onConnected(link.id);
    this.score.onConnected(link.id);
    this.video.onConnected(link.id);
    this.metronome.onConnected(link.id);
    this.recorder.onConnected((m) => link.sendControl(m));
  }

  /** A line in the chat, said as well: the chat may be closed. (What a toast says has its line there and no more.) */
  private tell(text: string): void {
    this.chat.system(text);
    say(text);
  }

  /** The other side introduced itself for the first time: now we can say who joined. */
  private announceJoin(peer: PeerView): void {
    // a phone someone set up as their camera: said once, quietly
    if (peer.info.of) {
      const owner = peer.info.of === this.selfId ? null : peer.info.name;
      this.tell(owner ? t('{name} added a camera', { name: owner }) : t('Your phone is connected as a camera'));
      return;
    }
    // (a phone lent as a camera films: no bell beside the instrument, and nothing that makes it shake)
    if (this.camOf.peek()) return;
    const name = peer.info.name;
    const role = roleLabel(peer.info.role);
    trackEvent('peer_joined', { role: peer.info.role });
    if (settings.peek().joinSound) chime('join');
    buzz(40);
    toast({ kind: 'join', title: t('{name} joined', { name }), body: role });
    this.chat.system(t('{name} ({role}) joined the lesson', { name, role }));
    if (settings.peek().notifyJoin)
      systemNotify(t('{name} joined your lesson', { name }), `${role} · Sonora Live`, 'join');
    bumpTitle();
  }

  /** Someone left (or their connection was lost for good), a moment ago and not back since. */
  private announceLeave(info: MemberInfo, how: Departure): void {
    if (this.phase.peek() !== 'room' || info.of || this.camOf.peek()) return;
    const name = info.name;
    const bye = how === 'left';
    if (settings.peek().joinSound) chime('leave');
    toast({
      kind: 'leave',
      title: bye ? t('{name} left', { name }) : t('Lost connection to {name}', { name }),
      body: bye ? undefined : t('They can rejoin with the same link; it reconnects by itself.'),
    });
    this.chat.system(bye ? t('{name} left the lesson', { name }) : t('Connection to {name} was lost', { name }));
  }

  /** Release what this side held for someone whose connection is gone (their sound, their notes, a file). */
  private releasePeer(id: string): void {
    this.passOnLastWords(id);
    this.midi.peerGone(id);
    // a file they were sending will not finish
    this.filesIn.gone(id);
    this.backing.peerGone(id);
    this.score.peerGone(id);
    this.recorder.peerGone(id);
    this.voices.stop(id);
    this.voices.stop(`${id}${SCREEN}`);
  }

  // =========================================================================================== media

  private sendParams() {
    const s = settings.peek();
    return {
      audioBitrate: AUDIO_QUALITY[s.audioQuality].bitrate,
      videoBitrate: VIDEO_QUALITY[s.videoQuality].bitrate,
      extraBitrate: 1_500_000,
    };
  }

  /** Is this person heard in stereo? Not while the canceller here knows one sound for both speakers, nor what is on one
   * side only over there. */
  private inStereo(id: string): boolean {
    return !this.media.mono.peek() && !this.peers.peek().find((p) => p.id === id)?.remote?.oneSided;
  }

  private sendTrack(slot: Slot, track: MediaStreamTrack | null): void {
    if (slot === 'video' && !this.films.peek()) track = null;
    for (const l of this.parts.links()) if (!this.isPhone(l.id)) void l.setTrack(slot, track);
    // the meter shows the microphone itself (before any noise reduction)
    if (slot === 'audio') this.meter.attach(this.media.audio.peek());
    this.broadcastState();
  }

  private onRemoteTrack(id: string, slot: Slot, track: MediaStreamTrack): void {
    const stream = new MediaStream([track]);
    this.parts.patch(id, { [slot]: stream });
    if (slot === 'audio') this.hear(id, stream);
    // their screen's sound: a voice of its own
    if (slot === 'screenAudio') this.screenSound(id);
  }

  private hear(key: string, stream: MediaStream): void {
    // a phone used as a camera plays nothing (its owner's microphone is next to it)
    if (!this.camOf.peek()) this.voices.play(key, stream);
  }

  /** `p` is a phone whose owner has gone: it films for nobody, and waits for them. */
  waits(p: PeerView): boolean {
    const { of } = p.info;
    return !!of && of !== this.selfId && p.remote?.cam === false && !this.peers.value.some((x) => x.id === of);
  }

  /** This listener reduces the steady background noise in `id`'s sound. */
  cleansNoise(id: string): boolean {
    const info = this.peers.peek().find((p) => p.id === id)?.info;
    return !!info && cleansNoise(info);
  }

  /** Reduce (or not) the steady background noise in `id`'s sound, for this listener only. Remembered by name. */
  setCleanNoise(id: string, on: boolean): void {
    const info = this.peers.peek().find((p) => p.id === id)?.info;
    if (!info) return;
    engine.ensure();
    const kept = keptUnder(info);
    const list = settings.peek().cleanNoise.filter((n) => n !== kept);
    update({ cleanNoise: on ? [...list, kept].slice(-50) : list });
  }

  /** Someone's screen sound plays while they share it (their state says so), and stops with it. */
  private screenSound(id: string): void {
    const p = this.peers.peek().find((x) => x.id === id);
    const key = `${id}${SCREEN}`;
    if (p?.remote?.screenSound && p.screenAudio) this.hear(key, p.screenAudio);
    else this.voices.stop(key);
  }

  // =========================================================================================== phone cameras

  /** The link a phone opens to be a camera of this person. */
  phoneCamLink(): string {
    const { id, name, browser } = this.self.peek();
    const q = new URLSearchParams({ cam: id, of: name, ...(browser && { by: browser }) });
    return `${location.origin}${location.pathname}?${q}#${this.code.peek()}`;
  }

  /** The phone joins as its owner's camera: the back camera, no microphone, nothing played. (One that could not be opened
   * joins as soon as it is: it is tried again from the phone's button, when the page is looked at again, and when the
   * browser allows it after all.) By itself only when the code was scanned, or in the middle of a lesson (the page
   * crashed, or was put away for a moment). */
  async enterAsCamera(): Promise<void> {
    if (location.search.includes(FILMED) && !this.wasInLesson()) {
      this.cam.value = 'stopped';
      return;
    }
    const ok = await this.media.startCameraOnly(settings.peek().videoQuality);
    // stopped while the browser was asking
    if (this.cam.peek() !== 'opening') return;
    this.cam.value = ok ? 'joined' : 'failed';
    if (ok) await this.enter();
  }

  /** The button of a stopped phone, for the next student: a page loaded anew, as if the code had been scanned again. */
  filmAgain(): void {
    history.replaceState(null, '', location.search.replace(FILMED, '') + location.hash);
    location.reload();
  }

  /**
   * A phone films for the lesson its owner is in: from when it has met them there. When they have gone without a word to
   * it (the page closed, the laptop shut), its picture is sent to nobody, until they are back; after the time a lesson is
   * kept, the camera is off.
   */
  private followOwner(): void {
    if (!this.lentBy) return;
    const joined = computed(() => this.cam.value === 'joined');
    const here = computed(() => this.peers.value.some((p) => p.id === this.ownerId.value));
    let timer: ReturnType<typeof setTimeout> | undefined;
    const set = (films: boolean) => {
      if (this.films.peek() === films) return;
      this.films.value = films;
      this.sendTrack('video', this.media.sentVideo.peek());
    };
    const look = () => {
      // (it is only we who do not reach them)
      const there = this.parts.vouchedFor(this.ownerId.peek()!);
      set(there);
      if (there) return void (timer = setTimeout(look, OWNER_BACK_MS));
      timer = setTimeout(() => this.leaveCamera(), LESSON_KEPT_MS);
    };
    effect(() => {
      clearTimeout(timer);
      if (!joined.value) return;
      this.noteFilmed();
      if (here.value) set(true);
      else timer = setTimeout(look, OWNER_BACK_MS);
    });
  }

  private noteFilmed(): void {
    if (!location.search.includes(FILMED)) history.replaceState(null, '', location.search + FILMED + location.hash);
  }

  /** Stopped on the phone, or (`taken`) by its owner. */
  leaveCamera(taken = false): void {
    this.noteFilmed();
    this.cam.value = taken ? 'taken' : 'stopped';
    this.leave();
  }

  /** Take one of this person's phone cameras away. */
  stopPhoneCam(id: string): void {
    const p = this.peers.peek().find((x) => x.id === id);
    if (p?.info.of !== this.selfId) return;
    this.parts.link(id)?.sendControl({ t: 'cam-stop' }, true);
  }

  /** Sound and pictures again, wherever they stopped, and the screen kept on. From any tap, and back on the page. */
  private wake(): void {
    this.media.unlockAudio();
    engine.wake();
    resumeMeters();
    this.voices.replay();
    wakePictures();
    this.media.lookAtOutput();
    // (Safari on an iPhone, before version 17, allows this only from a tap)
    void this.lockScreen();
  }

  /** The button that starts every sound the browser held back. */
  resumeSound(): void {
    engine.ensure();
    unlockChimes();
    this.midi.piano.context();
    this.wake();
  }

  /** Let the Web Audio and WebRTC sound mix with the microphone on iOS (Safari 17+). */
  private setAudioSession(type: 'play-and-record' | 'auto'): void {
    const s = (navigator as Navigator & { audioSession?: { type: string } }).audioSession;
    if (s) {
      try {
        s.type = type;
      } catch {
        // not allowed now
      }
    }
  }

  private async lockScreen(): Promise<void> {
    const visit = this.visit;
    if (this.wakeLock || !visit || document.hidden) return;
    try {
      const wl = (
        navigator as Navigator & {
          wakeLock?: {
            request(
              t: 'screen',
            ): Promise<{ release(): Promise<void>; addEventListener(t: string, f: () => void): void }>;
          };
        }
      ).wakeLock;
      if (!wl) return;
      const lock = await wl.request('screen');
      // left while the browser was asked, or asked twice
      if (this.visit !== visit || this.wakeLock) return void lock.release().catch(() => {});
      this.wakeLock = lock;
      lock.addEventListener('release', () => {
        if (this.wakeLock === lock) this.wakeLock = null;
      });
    } catch {
      // not allowed (battery saver) or unsupported
    }
  }

  // =========================================================================================== state messages

  private stateMessage(): Record<string, unknown> {
    const m = this.media;
    const d = this.midi.devices;
    const extra = m.extra.peek().is;
    const ids = (...of: ReadonlySignal<string | null>[]) => of.map((x) => x.peek()).filter((id) => id !== null);
    const state: RemoteState = {
      mic: m.micOn.peek() && !!m.audio.peek() && !m.micHeld.peek(),
      cam: m.camOn.peek() && !!m.video.peek() && !m.camHeld.peek() && this.films.peek(),
      extra: extra === 'off' ? null : extra,
      screenSound: !!m.screenAudio.peek(),
      sound: m.mode.peek(),
      stereo: (m.channels.peek() ?? 1) >= 2,
      oneSided: this.meter.oneSided.peek(),
      soundSetting: settings.peek().sound,
      echoSetting: settings.peek().echo,
      echo: m.echo.peek(),
      headphones: m.headphones.peek(),
      sendMs: this.sendMs(),
      hearExtra: this.hearExtra(),
      musicEcho: this.musicSafe.peek(),
      autoLevel: settings.peek().autoLevel,
      midiPlayOn: settings.peek().midi.playOn,
      midiSend: watching() ? this.observerPlays.peek() : settings.peek().midi.send,
      midi: {
        device: d.connected.peek() ? d.currentName.peek() : '',
        sending: d.connected.peek() && this.midi.sending.peek(),
        receiving: this.soundsMidi(),
        sound: settings.peek().midi.sound,
      },
      asks: true,
      cannotOpen: ids(this.backing.unopened, this.score.unopened, this.video.unplayed),
      cannotYet: ids(this.backing.unloaded),
      awaits: ids(this.backing.awaited, this.score.awaited),
      deaf: this.needsTap.peek(),
    };
    return { t: 'state', info: { ...this.self.peek(), since: this.since }, state };
  }

  /** The others' notes are heard here (on an instrument, or the built-in piano unless its volume is at zero): their
   * microphones need not carry their piano as well. */
  private soundsMidi(): boolean {
    const { playOn, playsOn } = this.midi;
    return playOn.peek() !== 'off' && !(playsOn.peek() === 'piano' && settings.peek().midi.pianoVolume === 0);
  }

  /**
   * How long this side's microphone sound takes before it leaves: the capture (as the browser says), the
   * processing (the browser's echo cancelling, the app's level on frames or in the audio context), one 10 ms frame.
   */
  private sendMs(): number {
    const t = this.media.audio.peek();
    const st = t?.getSettings() ?? {};
    let ms = micMs(st) + FRAME_MS;
    const ec = st.echoCancellation as boolean | string | undefined;
    if (ec !== undefined && ec !== false) ms += 10;
    const path = engine.path.peek();
    if (path === 'frames') ms += 2;
    else if (path === 'context') ms += (engine.ctx?.baseLatency ?? 0.01) * 1000 + 10;
    return Math.round(ms);
  }

  private stateTimer: ReturnType<typeof setTimeout> | null = null;
  private stateSent = '';

  /**
   * Tell everyone what this side shows of itself: soon (a slider moves many times a second: one message for all of
   * it), and only when it differs from what they were told. At once while nobody looks at the page: a phone that goes to
   * another app may not get to it later.
   */
  broadcastState(): void {
    if (document.hidden) untracked(() => this.tellState());
    else this.stateTimer ??= setTimeout(() => this.tellState(), STATE_SOON_MS);
  }

  private tellState(): void {
    if (this.stateTimer) clearTimeout(this.stateTimer);
    this.stateTimer = null;
    const links = this.parts.links();
    if (!links.length) return;
    const msg = this.stateMessage();
    const text = JSON.stringify(msg);
    if (text === this.stateSent) return;
    this.stateSent = text;
    for (const l of links) l.sendControl(msg);
  }

  private startEffects(): void {
    // (one field of the settings: any other change of them, and a slider makes many a second, does not concern it)
    const field = <T>(read: (s: Settings) => T) => computed(() => read(settings.value));
    // (the room's rules are remembered as they are now: a page that crashes has no time for it)
    effect(() => {
      if (this.phase.value === 'room' && this.policy.value) this.markInLesson(true);
    });
    const echo = field((s) => s.echo);
    const sound = field((s) => s.sound);
    const autoLevel = field((s) => s.autoLevel);
    const midi = field((s) => s.midi);
    const calibration = field((s) => s.calibration);
    const cleanNoise = field((s) => s.cleanNoise);
    const midiSync = field((s) => s.midiSync);
    const canceller = field((s) => s.canceller);
    const audioQuality = field((s) => s.audioQuality);
    const videoQuality = field((s) => s.videoQuality);
    const blur = field((s) => s.blur);
    /** who is here and by what name (`peers` changes every second, with their statistics) */
    const names = computed(() => this.peers.value.map((p) => `${p.id} ${p.info.name}`).join('\n'));
    const oneSided = computed(() => this.peers.value.map((p) => (p.remote?.oneSided ? p.id : '')).join('\n'));
    /** a shared screen has a sound, anybody's */
    const screenSounds = computed(
      () => !!this.media.screenAudio.value || this.peers.value.some((p) => p.remote?.screenSound),
    );
    // on speakers, a round trip never measured for this output and microphone: measured once, by itself, a few
    // seconds into the lesson (two short sweeps). Whoever the others play in time with must be measured: what the
    // browser reports misses much of it on some devices (Safari reports little of its output's and microphone's
    // delay, which a laptop's echo cancelling can make several times longer than assumed)
    /** (in this lesson: the next one asks again) */
    const tried = new Set<string>();
    let pending: ReturnType<typeof setTimeout> | null = null;
    effect(() => {
      const ready =
        this.phase.value === 'room' &&
        engine.running.value &&
        this.listening.value === 'speakers' &&
        !!this.media.audio.value &&
        this.media.micOn.value &&
        this.self.value.role !== 'observer' &&
        // never over music: the sweeps would be heard over it (and disturb the track's echo canceller)
        !this.backing.sounding.value &&
        !this.metronome.shared.value.running &&
        !this.video.shared.value.playing &&
        !screenSounds.value;
      void calibration.value;
      void this.media.outputLabel.value;
      if (pending) clearTimeout(pending);
      pending = null;
      if (this.phase.value !== 'room') tried.clear();
      if (!ready) return;
      const key = this.deviceKey();
      if (key in settings.peek().calibration || tried.has(key)) return;
      pending = setTimeout(() => {
        pending = null;
        tried.add(key);
        void this.measureSpeakers();
      }, 4000);
    });
    // tell the others whenever something they show changes
    effect(() => {
      void this.media.micOn.value;
      void this.media.micHeld.value;
      void this.media.camHeld.value;
      void this.media.camOn.value;
      void this.media.extra.value;
      void this.media.screenAudio.value;
      void this.media.mode.value;
      void this.meter.oneSided.value;
      void this.media.echo.value;
      void this.media.headphones.value;
      void sound.value;
      void echo.value;
      void this.musicSafe.value;
      void autoLevel.value;
      void midi.value;
      void engine.path.value;
      void calibration.value;
      void this.media.outputLabel.value;
      void this.midi.devices.connected.value;
      void this.midi.devices.currentName.value;
      void this.midi.sending.value;
      void this.midi.playOn.value;
      void this.midi.playsOn.value;
      void this.self.value;
      void this.backing.unopened.value;
      void this.backing.unloaded.value;
      void this.backing.awaited.value;
      void this.score.unopened.value;
      void this.score.awaited.value;
      void this.video.unplayed.value;
      void this.needsTap.value;
      this.room.setSelf({ ...this.self.peek(), since: this.since });
      this.broadcastState();
    });
    // sound mode follows the setting and MIDI (auto)
    let modeTimer: ReturnType<typeof setTimeout> | null = null;
    let last: { mode: SoundMode; setting: SoundSetting } | null = null;
    effect(() => {
      const was = last;
      last = { mode: this.soundMode.value, setting: sound.value };
      const { mode, setting } = last;
      if (!was || mode === was.mode) return;
      if (modeTimer) clearTimeout(modeTimer);
      // back to pure only once MIDI has really stopped (not on a short dropout of the instrument or the link); chosen
      // by hand, at once
      const chosen = setting !== was.setting;
      const wait = mode === 'pure' && setting === 'auto' && !chosen ? 5000 : 400;
      modeTimer = setTimeout(() => {
        // it had not changed yet, and is as it was (a loose cable, in again at once): nothing to do, nothing to tell
        if (mode === this.media.modeAsked) return;
        void this.media.setSoundMode(mode);
        // (everyone has left: there is nobody to send anything to)
        const alone = !this.peers.peek().some((p) => !p.info.of);
        if (alone && mode === 'pure') return;
        if (this.media.audio.peek() && settings.peek().sound === 'auto' && !(chosen && mode === 'pure')) {
          toast({
            kind: 'info',
            title: mode === 'voice' ? t('Microphone: voice only') : t('Microphone: instrument and voice'),
            body:
              mode === 'voice'
                ? t(
                    'Your piano now reaches the others as MIDI, so your microphone is set for talking. If you also sing or play another instrument, long notes would fade.',
                  )
                : t(
                    'Your playing no longer reaches the others as MIDI, so your microphone sends your instrument again.',
                  ),
            // (for good: the switch in the MIDI panel and in the settings)
            ...(mode === 'voice' && {
              action: { label: t('Instrument and voice'), run: () => update({ sound: 'pure' }) },
            }),
          });
        }
      }, wait);
    });
    // the microphone's mute is remembered for this lesson; the camera side (front, back) for every lesson
    effect(() => {
      void this.media.micOn.value;
      if (this.phase.value === 'room') this.noteLesson();
    });
    this.media.facing.value = settings.peek().facing;
    effect(() => {
      const f = this.media.facing.value;
      // (a phone lent as a camera films with its back one: that is not its owner's choice for their own lessons)
      if (f !== settings.peek().facing && !this.camOf.peek()) update({ facing: f });
    });
    // the others' sound through the audio engine while this listener reduces their noise, from plain elements
    // otherwise
    effect(() => {
      void engine.running.value;
      void engine.loaded.value;
      void cleanNoise.value;
      void names.value;
      this.voices.route();
    });
    // the others' MIDI in time with their sound, at once when switched
    effect(() => {
      void midiSync.value;
      void this.midi.playsOn.value;
      this.syncMidi();
    });
    // which echo canceller, and the automatic level, follow their settings
    effect(() => void this.media.setCanceller(canceller.value));
    // the automatic level runs on speakers only: with headphones, nothing is processed
    const levels = computed(() => autoLevel.value && this.listening.value === 'speakers');
    effect(() => void this.media.setAutoLevel(levels.value));
    // a backing track loaded here, or the metronome running: on speakers, its echo is cancelled
    effect(() => void this.media.setPlaysHere(!!this.backing.track.value || this.metronome.shared.value.running));
    // echo cancelling in pure sound follows its setting and the output (headphones or not)
    effect(() => void this.media.setSpeakers(this.pureEcho.value));
    // the chosen output for everything: the others' voices and the engine (the built-in piano, chimes, the track),
    // from the start, not only once changed (where the browser can move all of it: src/media/local.ts
    // canPickSpeaker). Which outputs there are is known once the microphone is open, and looked at again when the
    // devices change: LocalMedia says which one is in use, the voices and the engine follow (voices.ts)
    const speakerId = computed(() => chosenSpeaker(settings.value.speakerId));
    const hasMic = computed(() => !!this.media.audio.value);
    effect(() => {
      void hasMic.value;
      void this.media.setSpeaker(speakerId.value);
    });
    // the others playing (their sound, from the last packets): the automatic level holds meanwhile, so it never
    // brings up what is left of their echo
    let farUntil = 0;
    setInterval(() => {
      if (this.phase.peek() !== 'room' || !levels.peek()) return;
      const now = performance.now();
      // −34 dB and above: someone is playing or talking
      const plays = (id: string) => !!this.peers.peek().find((p) => p.id === id)?.remote?.screenSound;
      if (this.parts.links().some((l) => l.audioLevel(plays(l.id)) > 0.02)) farUntil = now + 500;
      engine.setFar(now < farUntil);
    }, 200);
    const outputs = () => void this.media.checkOutput();
    navigator.mediaDevices?.addEventListener?.('devicechange', outputs);
    // quality changes apply at once
    effect(() => {
      void audioQuality.value;
      void videoQuality.value;
      const p = this.sendParams();
      for (const l of this.parts.links()) l.setParams(p);
    });
    // (headphones plugged in, or out; a microphone of theirs in one of two inputs)
    effect(() => {
      void this.media.mono.value;
      void oneSided.value;
      for (const l of this.parts.links()) l.setStereo(this.inStereo(l.id));
    });
    // MIDI preferences
    effect(() => {
      const m = midi.value;
      // (a phone lent as a camera plays nothing: it lies beside the instrument)
      this.midi.playOn.value = this.camOf.value ? 'off' : m.playOn;
      this.midi.setOutChannel(m.outChannel);
      this.midi.piano.setVolume(m.pianoVolume);
      this.midi.piano.setReverb(m.reverb);
      this.midi.piano.setSound('local', m.sound);
    });
    // the background blur follows its setting (a phone used as a camera never blurs)
    effect(() => {
      this.media.setBlur(blur.value && !this.camOf.peek());
    });
    // Turned off by itself (the device could not keep up): the setting says so too, and it is not tried again. It
    // could not start: the next lesson tries again. Either is said aloud: the others see the room
    effect(() => {
      const blurring = this.media.blur.value;
      if ((blurring !== 'slow' && blurring !== 'failed') || !settings.peek().blur) return;
      if (blurring === 'slow') update({ blur: false });
      // (said once: not again when another language is chosen)
      untracked(() =>
        toast({
          kind: 'warn',
          title: t('Your background is not blurred'),
          body:
            blurring === 'slow'
              ? t('This device could not keep up, and the lesson comes first.')
              : t('The blur could not start: check the connection, or try an up-to-date Chrome, Edge or Firefox.'),
        }),
      );
    });
    // what the others play sounds as they chose it (a grand, an electric piano, an organ, strings)
    effect(() => {
      for (const p of this.peers.value) this.midi.piano.setSound(p.id, p.remote?.midi.sound ?? 'grand');
    });
    effect(() => {
      // an observer does not send what it plays unless it says so (its own switch, not the saved one)
      const send = watching() ? this.observerPlays.value : midi.value.send;
      if (send !== this.midi.sending.peek()) this.midi.setSending(send);
    });
    // remember the instrument
    effect(() => {
      const key = this.midi.devices.chosen.value;
      if (key && key !== settings.peek().midi.instrument) updateMidi({ instrument: key });
    });
    // load the piano sound as soon as someone may send notes that play here, or in the recording
    effect(() => {
      const someoneSends = this.peers.value.some((p) => p.remote?.midi.sending);
      const recorded = this.recorder.state.value !== 'idle' && (someoneSends || this.midi.devices.connected.value);
      if (recorded || (someoneSends && this.midi.target === 'piano')) void this.midi.piano.load();
    });
    // a video opened while this side records is not in it: said while there is still something to be done about it (the
    // menu says so to whoever begins with one open)
    let was = { recording: false, video: false };
    effect(() => {
      const now = { recording: this.recorder.state.value === 'recording', video: !!this.video.shared.value.id };
      if (was.recording && now.recording && now.video && !was.video)
        untracked(() => toast({ kind: 'warn', title: withoutVideo(), timeout: 15_000 }));
      was = now;
    });
    this.midi.devices.onPresence = (present, name) => {
      if (present) trackEvent('midi_device_connected', { name });
      toast({
        kind: present ? 'success' : 'warn',
        title: present ? t('{name} connected', { name }) : t('{name} disconnected', { name }),
        body: present ? undefined : t('It reconnects by itself when it comes back.'),
      });
    };
  }

  // =========================================================================================== control channel

  private onControl(link: PeerLink, msg: Record<string, unknown>): void {
    const id = link.id;
    if (!this.isPhone(id)) this.heard(id);
    // a phone used as a camera plays nothing and shows nothing: the music tools are not for it
    if (this.camOf.peek() && TOOL_MESSAGES.has(String(msg.t))) return;
    switch (msg.t) {
      case 'state': {
        const info = msg.info;
        const st = validState(msg.state);
        if (!validInfo(info) || info.id !== id || !st) return;
        const name = info.name.slice(0, 40) || t('Guest');
        const { first, before } = this.parts.introduced(link, { ...info, name }, st);
        if (!this.heardOn.has(link)) {
          this.heardOn.add(link);
          this.room.joined(id);
          for (const tool of [this.backing, this.score]) tool.introduced(id);
          // (the link may be older than the word that they are a phone; or that they are one no more: the lesson opened as
          // a person on the phone that filmed, the laptop's battery being empty)
          const tracks = this.tracksFor(info);
          for (const slot of SLOTS) void link.setTrack(slot, tracks[slot]);
        }
        const prevMidi = before?.midi;
        // (not when they send it again after a pause: it was connected all along. One without a name cannot be told)
        const news = !st.midi?.device || st.midi.device !== prevMidi?.device;
        if (!first && prevMidi && !prevMidi.sending && st.midi?.sending && news) {
          toast({
            kind: 'info',
            title: st.midi.device
              ? t('{name} connected {device}', { name, device: st.midi.device })
              : t('{name} connected an instrument', { name }),
            ...(this.midi.playOn.peek() === 'off' ? {} : { body: t('Their playing now reaches you as MIDI.') }),
          });
        }
        if (prevMidi?.sending && !st.midi?.sending) this.midi.peerGone(id);
        this.screenSound(id);
        break;
      }
      case 'policy': {
        const p = validPolicy(msg.policy);
        if (!p) return;
        const cur = this.policy.peek();
        // (a closed tab is still listed for a while: who is out of reach says it again when they are back. A phone lent as
        // a camera is no host)
        const here = (host: string) =>
          host === this.selfId
            ? !this.lentBy
            : !this.isPhone(host) &&
              (host === id || this.peers.peek().some((x) => x.id === host && x.link === 'connected'));
        let next = agree(cur, p, { mine: here(cur.host), theirs: here(p.host) });
        // (an older page knows of no openings, and goes by the version: the host's own is made the newest)
        const outdone = next === cur && cur.host === this.selfId && p.host !== cur.host && newerPolicy(cur, p) === p;
        if (outdone) {
          next = { ...cur, ver: p.ver + 1, by: this.selfId };
          for (const l of this.parts.links()) l.sendControl({ t: 'policy', policy: next });
        }
        if (next !== cur && typeof msg.guest === 'string' && next.by === id) this.expect(msg.guest);
        this.policy.value = next;
        if (!this.isPhone(id)) this.hostSince ??= Date.now();
        this.openLesson();
        if (next === cur) return;
        if (next.controls !== cur.controls) {
          toast({
            kind: 'info',
            title: next.controls
              ? t('{name} holds the shared controls', { name: this.hostName.peek() ?? t('The host') })
              : t('Everyone can use the shared controls again'),
            body: next.controls ? t('The track, the metronome and recording.') : undefined,
          });
        }
        // (nobody has changed anything where a place that had been made for someone went with them)
        if ((next.locked !== cur.locked || next.limit !== cur.limit) && msg.gone !== true) {
          const who = this.peers.peek().find((x) => x.id === next.by)?.info.name ?? t('Someone');
          toast({
            kind: 'info',
            title: next.locked ? t('Room limited to {n} people', { n: next.limit }) : t('Room unlocked'),
            body: t('Changed by {name}', { name: who }),
          });
        }
        // the host's word is the one that counts: when they learn from someone what they had set themselves (they left
        // and came back), the others may have heard something else from them a moment ago
        if (next.controls !== cur.controls && this.isHost.peek())
          for (const l of this.parts.links()) l.sendControl({ t: 'policy', policy: next });
        // two people let someone in at the same moment, each making room for one more: only one of the two changes counts,
        // and whose does not makes theirs again
        const mine = this.lastIn;
        const crossed = cur === mine?.rules && next.ver === cur.ver && next.by === id;
        if (crossed && typeof msg.guest === 'string' && msg.guest !== mine.id) this.letIn(mine);
        break;
      }
      case 'chat': {
        const peer = this.peers.peek().find((p) => p.id === id);
        if (typeof msg.text !== 'string' || typeof msg.id !== 'string') return;
        const m: ChatMessage = {
          id: msg.id,
          from: id,
          name: peer?.info.name ?? t('Guest'),
          role: peer?.info.role ?? null,
          // in the order it arrives here (their clock may be minutes off ours)
          ts: Date.now(),
          kind: 'text',
          text: msg.text.slice(0, MAX_TEXT),
          mine: false,
          waiting: msg.waiting === true,
        };
        if (this.chat.add(m)) this.onIncomingChat(m);
        break;
      }
      case 'typing': {
        const peer = this.peers.peek().find((p) => p.id === id);
        if (peer) this.chat.setTyping(id, peer.info.name);
        break;
      }
      case 'lesson': {
        const word = validWord(msg);
        if (!word || this.camOf.peek() || this.isPhone(id)) return;
        this.speaksOfLessons.add(link);
        this.lesson.hear(link, word);
        break;
      }
      case 'history': {
        // (yesterday's page on a phone lent as a camera still keeps the chat, of everyone)
        if (this.isPhone(id)) return;
        // (such a page says this before the rest: which lesson it is about comes first)
        if (!this.speaksOfLessons.has(link) && !this.camOf.peek()) this.lesson.hearOld(link);
        const news = this.chat.merge(msg.messages, this.selfId, msg.now, this.visit?.enteredAt || Infinity);
        if (news.length) this.onIncomingChat(news.at(-1)!);
        break;
      }
      case 'react':
        if (typeof msg.emoji === 'string' && msg.emoji.length <= 16) this.addReaction(id, msg.emoji);
        break;
      case 'got':
        this.filesOut.got(link.file, msg.id, msg.n, msg.at);
        break;
      case 'sig':
        if (typeof msg.mid === 'string' && !this.room.remember(msg.mid)) return;
        void this.parts.signal(id, msg.data as SignalData, true);
        break;
      case 'bye':
        this.parts.bye(id);
        break;
      case 'roster':
        this.onRoster(link, msg.members);
        break;
      case 'sound':
        this.onSoundChange(id, msg);
        break;
      case 'bt':
      case 'bt-at':
        this.backing.onControl(id, msg);
        break;
      case 'mt':
      case 'mt-at':
        this.metronome.onControl(id, msg);
        break;
      case 'rec':
        this.recorder.onControl(id, msg);
        break;
      case 'cam-stop':
        // the owner took this phone away, or left the lesson
        if (this.camOf.peek()?.owner === id) this.leaveCamera(msg.left !== true);
        break;
      case 'yt':
      case 'yt-at':
        this.video.onControl(id, msg);
        break;
      case 'sc':
      case 'sc-ink':
        this.score.onControl(id, msg);
        break;
      case 'need':
        if (typeof msg.id !== 'string') break;
        if (msg.what === 'track') this.backing.onNeed(id, msg.id);
        else if (msg.what === 'score') this.score.onNeed(id, msg.id);
        break;
    }
  }

  /**
   * Change someone else's sound settings (what this side hears from them, or how their side plays the others'
   * MIDI): applied on their device, which shows who changed what. Musicians only (an observer only listens).
   */
  setTheirSound(id: string, patch: TheirSettings): void {
    if (watching() || !this.mayControl(this.selfId)) return;
    const link = this.parts.link(id);
    if (!link) return;
    link.sendControl({ t: 'sound', ...patch });
  }

  /** Someone changed this side's sound settings. */
  private onSoundChange(id: string, msg: Record<string, unknown>): void {
    const by = this.peers.peek().find((p) => p.id === id);
    if (!by || by.info.role === 'observer' || !this.mayControl(id)) return;
    const cur = settings.peek();
    const name = by.info.name;
    const said: string[] = [];
    const patch: Partial<typeof cur> = {};
    if ((msg.sound === 'auto' || msg.sound === 'pure' || msg.sound === 'voice') && msg.sound !== cur.sound) {
      // (from "voice only" there is one way back, "instrument and voice": to what it was before)
      const sound = msg.sound === 'auto' && cur.sound === 'voice' ? instrumentAgain() : msg.sound;
      patch.sound = sound;
      said.push(
        sound === 'voice'
          ? t('{name} set your microphone to voice only', { name })
          : sound === 'auto'
            ? t('{name} set your microphone to voice only while your piano plays through MIDI', { name })
            : t('{name} set your microphone to instrument and voice', { name }),
      );
    }
    if ((msg.echo === 'auto' || msg.echo === 'on' || msg.echo === 'off') && msg.echo !== cur.echo) {
      patch.echo = msg.echo;
      said.push(
        msg.echo === 'off'
          ? t('{name} turned off echo cancelling on your microphone', { name })
          : msg.echo === 'on'
            ? t('{name} turned on echo cancelling on your microphone', { name })
            : t('{name} set echo cancelling on your microphone to automatic', { name }),
      );
    }
    if (typeof msg.musicEcho === 'boolean' && msg.musicEcho !== this.musicSafe.peek()) {
      patch.canceller = msg.musicEcho ? 'music' : 'browser';
      said.push(
        msg.musicEcho
          ? t('{name} turned on music-safe echo cancelling on your microphone', { name })
          : t('{name} turned off music-safe echo cancelling on your microphone', { name }),
      );
    }
    if (typeof msg.autoLevel === 'boolean' && msg.autoLevel !== cur.autoLevel) {
      patch.autoLevel = msg.autoLevel;
      said.push(
        msg.autoLevel
          ? t('{name} turned on the automatic level of your microphone', { name })
          : t('{name} turned off the automatic level of your microphone', { name }),
      );
    }
    const midi: Partial<typeof cur.midi> = {};
    if (
      (msg.playOn === 'auto' || msg.playOn === 'instrument' || msg.playOn === 'piano' || msg.playOn === 'off') &&
      msg.playOn !== cur.midi.playOn
    ) {
      midi.playOn = msg.playOn;
      said.push(
        msg.playOn === 'off'
          ? t('{name} turned off the others’ MIDI notes on your side', { name })
          : cur.midi.playOn === 'off'
            ? t('{name} turned on the others’ MIDI notes on your side', { name })
            : t('{name} chose where the others’ MIDI notes sound on your side', { name }),
      );
    }
    if (typeof msg.send === 'boolean' && msg.send !== cur.midi.send) {
      midi.send = msg.send;
      said.push(
        msg.send
          ? t('{name} turned on sending your MIDI', { name })
          : t('{name} turned off sending your MIDI', { name }),
      );
    }
    if (!said.length) return;
    if (Object.keys(patch).length) update(patch);
    if (Object.keys(midi).length) updateMidi(midi);
    toast({ kind: 'info', title: said.join(' · '), body: t('You can change it back in the Sound tab.') });
  }

  /** Front / back camera on phones and tablets: from then on that side, not a camera chosen by its name before. */
  flipCamera(): void {
    if (!this.camOf.peek()) update({ camId: '' });
    void this.media.flipCamera();
  }

  /** The preview is shown as in a mirror (not the back camera's: what it films would be the wrong way round). */
  readonly mirrored = computed(() => settings.value.mirror && this.media.facing.value === 'user');

  /** The sound check's key for this output and microphone. (An output without a name is the loudspeaker, or headphones:
   * what was measured with these is not to delay the other.) */
  private deviceKey(on: Listening = this.listening.peek()): string {
    const out = this.media.outputLabel.peek() || (on === 'headphones' ? on : '');
    return `${out}|${this.media.audio.peek()?.label ?? ''}`;
  }

  /** How much later than the browser says this side hears and captures (ms), as the sound check measured. */
  private hearExtra(): number {
    return settings.peek().calibration[this.deviceKey()] ?? 0;
  }

  /** From this page to the ears here (ms). */
  private outMs(): number {
    return engine.outputLatencyMs + this.hearExtra();
  }

  /** How long after they played it their sound is heard here (ms; null: not known yet). */
  heardAfter(p: PeerView): number | null {
    return heardAfter(p, this.outMs());
  }

  /**
   * The sound check: sweeps from the speakers, heard or not by the microphone. `detect`: heard means speakers,
   * not heard headphones (remembered for this output, as if answered), unless it could not tell (`unsure`). `headphones`: headphones held against the
   * microphone, to measure their delay (Bluetooth). When heard, the delay beyond what the browser reports is
   * remembered for this output and microphone, and told to the others: what they play in time with this side
   * waits for it.
   */
  async soundCheck(mode: 'detect' | 'headphones' | 'measure'): Promise<CheckResult & { extraMs: number | null }> {
    // one at a time (the one started by itself waits for nobody: it is skipped when another runs)
    while (this.checking) {
      if (mode === 'measure') throw new Error('a sound check is running');
      await this.checking.catch(() => {});
    }
    const run = this.runCheck(mode);
    this.checking = run;
    try {
      return await run;
    } finally {
      if (this.checking === run) this.checking = null;
    }
  }

  private checking: Promise<unknown> | null = null;

  private async runCheck(mode: 'detect' | 'headphones' | 'measure'): Promise<CheckResult & { extraMs: number | null }> {
    const ctx = engine.ensure();
    const out = engine.out;
    if (!ctx || !out) throw new NoSound('no audio context');
    const micId = this.media.audio.peek()?.getSettings().deviceId || settings.peek().micId || undefined;
    // (of what it is measured on: headphones may be plugged in before it is over)
    const key = this.deviceKey(mode === 'headphones' ? mode : 'speakers');
    const r = await this.media.apart(() => runSoundCheck(ctx, out, micId));
    let extraMs: number | null = null;
    if (r.heard && r.roundTripMs !== null) {
      const st = this.media.audio.peek()?.getSettings() ?? {};
      const said = engine.outputLatencyMs + micMs(st);
      extraMs = Math.max(0, Math.round(r.roundTripMs - said));
      update({ calibration: { ...settings.peek().calibration, [key]: extraMs } });
    }
    if (mode === 'detect' && !r.unsure) this.setListening(r.heard ? 'speakers' : 'headphones');
    else if (mode === 'headphones' && r.heard) this.setListening('headphones');
    // `measure` (on speakers, by itself): the delay only; not heard (the volume down) changes nothing
    return { ...r, extraMs };
  }

  /** The speakers' round trip, measured by itself (see startEffects): told quietly, kept for this output. */
  private async measureSpeakers(): Promise<void> {
    toast({
      kind: 'info',
      title: t('Measuring your speakers’ delay'),
      body: t('Two short sounds, once: so the others hear you in time with the track and the metronome.'),
    });
    try {
      await this.soundCheck('measure');
    } catch {
      // no microphone for it now: asked again next time
    }
  }

  /** Tell everyone who this browser is connected to. */
  private sendRoster(): void {
    const members = this.peers
      .peek()
      .filter((p) => p.link === 'connected' && p.remote)
      .map((p) => p.info);
    // (those we have not introduced ourselves to are told then)
    for (const l of this.parts.links()) if (this.connectedAt.has(l)) l.sendControl({ t: 'roster', members });
  }

  /**
   * Another member is connected to someone we are not (our connection to them dropped, or the welcome missed
   * them): connect. Only the smaller id starts, so both sides do not start at once.
   */
  private onRoster(from: PeerLink, list: unknown): void {
    if (!Array.isArray(list) || this.phase.peek() !== 'room') return;
    const members = list.slice(0, 16).filter((m): m is MemberInfo => validInfo(m));
    if (!this.speaksOfLessons.has(from) && !this.isPhone(from.id) && !this.camOf.peek()) this.lesson.hearOld(from);
    this.parts.roster(members);
  }

  private onIncomingChat(m: ChatMessage): void {
    if (this.camOf.peek()) return;
    if (!this.chat.visible || document.hidden) {
      if (settings.peek().joinSound) chime('message');
      bumpTitle();
      systemNotify(m.name, m.kind === 'file' ? t('Sent {file}', { file: m.file?.name ?? '' }) : (m.text ?? ''), 'chat');
    }
  }

  // =========================================================================================== chat

  /** (what it says of time is by this browser's clock: `now` tells the others how far it is from theirs) */
  private history(messages: unknown[]) {
    return { t: 'history', messages, now: Date.now() };
  }

  /**
   * Someone's connection is gone: what they wrote just before may have missed one of the others, who was out of reach
   * for a few seconds. Everyone passes it on (it waits in the connection for whoever is still out of reach).
   */
  private passOnLastWords(id: string): void {
    if (!this.visit) return;
    const since = Date.now() - LAST_WORDS_MS;
    for (const messages of this.chat.history((m) => m.from === id && m.ts > since))
      for (const l of this.parts.links()) if (this.lesson.has(l.id)) l.sendControl(this.history(messages));
  }

  sendChat(text: string): void {
    for (const t of inMessages(text)) this.sendWords(t);
  }

  private sendWords(t: string): void {
    const me = this.self.peek();
    const m: ChatMessage = {
      id: newId(),
      from: this.selfId,
      name: me.name,
      role: me.role,
      ts: Date.now(),
      kind: 'text',
      text: t,
      mine: true,
    };
    const waiting = !this.lesson.company;
    this.chat.add(waiting ? { ...m, lesson: '' } : m);
    for (const l of this.parts.links())
      if (!this.isPhone(l.id)) l.sendControl({ t: 'chat', id: m.id, text: t, ts: m.ts, waiting });
    this.typingSentAt = 0;
  }

  typing(): void {
    const now = Date.now();
    if (now - this.typingSentAt < 2500) return;
    this.typingSentAt = now;
    for (const l of this.parts.links()) l.sendControl({ t: 'typing' });
  }

  react(emoji: string): void {
    this.addReaction(this.selfId, emoji);
    for (const l of this.parts.links()) l.sendControl({ t: 'react', emoji });
  }

  private addReaction(from: string, emoji: string): void {
    const r: Reaction = { id: this.reactionId++, from, emoji };
    this.reactions.value = [...this.reactions.peek(), r].slice(-24);
    setTimeout(() => {
      this.reactions.value = this.reactions.peek().filter((x) => x.id !== r.id);
    }, 3200);
  }

  /** Share a file with everyone; alone (or with our own tablet, which gets it too), it waits for whoever comes first. */
  sendFile(file: File): void {
    if (file.size > MAX_FILE_BYTES) {
      toast({ kind: 'warn', title: t('File too large'), body: t('Files up to 50 MB can be shared in the chat.') });
      return;
    }
    const me = this.self.peek();
    const id = newId();
    const name = shortName(file.name);
    const mime = file.type || 'application/octet-stream';
    const head: FileHead = { t: 'file', id, name, size: file.size, mime };
    const url = URL.createObjectURL(file);
    const links = this.fileLinks();
    const { company } = this.lesson;
    this.chat.add({
      id,
      from: this.selfId,
      name: me.name,
      role: me.role,
      ts: Date.now(),
      kind: 'file',
      file: { id, name, size: file.size, mime, url, state: 'waiting', progress: 0 },
      mine: true,
      ...(company ? {} : { lesson: '' }),
    });
    if (links.length) this.sendChatFile(links, head, file);
    if (company && links.length) return;
    const waits = { head, file: file as Blob, had: new Set(links.map((l) => l.id)) };
    this.waitingFiles.push(waits);
    // (it may be changed or moved on the disk before they come)
    inPage(file).then(
      (b) => (waits.file = b),
      () => {},
    );
  }

  /** each file of the chat that is on its way, by its id: to those who were here, and to whoever came meanwhile */
  private sending = new Map<string, { stop(): void; progress: number; is: 'moving' | 'done' | 'failed' }[]>();

  /** The wrong file was chosen: whoever has not got all of it does not get it. */
  stopFile(id: string): void {
    const waits = this.waitingFiles.some((f) => f.head.id === id);
    this.waitingFiles = this.waitingFiles.filter((f) => f.head.id !== id);
    for (const s of this.sending.get(id) ?? []) s.stop();
    if (waits) this.chat.removeFile(id);
  }

  private sendChatFile(links: PeerLink[], head: FileHead, file: Blob): void {
    const people = this.peers.peek();
    const names = links.map((l) => people.find((p) => p.id === l.id)?.info.name ?? t('Guest'));
    const all = this.sending.get(head.id) ?? [];
    this.sending.set(head.id, all);
    const one: (typeof all)[number] = { stop: () => {}, progress: 0, is: 'moving' };
    all.push(one);
    /** as far as the slowest is; and over when the last one is */
    const show = () => {
      const moving = all.filter((s) => s.is === 'moving');
      if (moving.length)
        return this.chat.updateFile(head.id, { state: 'moving', progress: Math.min(...moving.map((s) => s.progress)) });
      this.sending.delete(head.id);
      this.chat.updateFile(head.id, { state: all.some((s) => s.is === 'failed') ? 'failed' : 'done' });
    };
    show();
    one.stop = this.filesOut.send(
      links,
      head,
      file,
      (progress) => {
        one.progress = progress;
        show();
      },
      (arrived, missed) => {
        one.is = arrived ? 'done' : 'failed';
        show();
        // (nobody: it says so itself; and not in the chat of the next lesson)
        const here = this.chat.messages.peek().some((m) => m.id === head.id);
        if (arrived && missed.length && here)
          this.tell(
            t('“{file}” did not reach {names}.', { file: head.name, names: missed.map((i) => names[i]).join(', ') }),
          );
      },
    );
  }

  /** Who files are sent to: everyone connected (or one of them), but no phone used as a camera. */
  private fileLinks(to?: string): PeerLink[] {
    return this.parts.links().filter((l) => (!to || l.id === to) && !this.isPhone(l.id));
  }

  /** The backing track's or the score's file, to everyone or to one person; returns what gives it up. */
  private sendShared(t: 'track' | 'score', meta: TrackMeta | ScoreMeta, blob: Blob, to?: string): () => void {
    const { id, name, size, mime } = meta;
    return this.filesOut.send(this.fileLinks(to), { t, id, name, size, mime }, blob);
  }

  private sharedFile(head: FileHead): BackingTrack | Score {
    return head.t === 'track' ? this.backing : this.score;
  }

  /** Someone starts sending a file. */
  private fileStarts(from: string, head: FileHead): void {
    if (head.t !== 'file') return this.sharedFile(head).receiving(from, head);
    const info = this.peers.peek().find((p) => p.id === from)?.info;
    const { id, name, size, mime } = head;
    const m: ChatMessage = {
      id,
      from,
      name: info?.name ?? t('Guest'),
      role: info?.role ?? null,
      // in the order it arrives here (their clock may be minutes off ours)
      ts: Date.now(),
      kind: 'file',
      file: { id, name, size, mime, url: null, state: 'moving', progress: 0 },
      mine: false,
    };
    this.chat.add(m);
    this.onIncomingChat(m);
  }

  // =========================================================================================== stats

  private polling = false;

  private async pollStats(): Promise<void> {
    const links = this.parts.links();
    // (a browser busy with something else may take longer than the interval)
    if (!links.length || this.polling) return;
    this.polling = true;
    try {
      const updates = await Promise.all(
        links.map(async (l) => [l.id, await l.stats()] as [string, Awaited<ReturnType<PeerLink['stats']>>]),
      );
      this.parts.patchStats(updates);
      this.syncMidi();
    } finally {
      this.polling = false;
    }
  }

  /**
   * Each peer's MIDI waits for their sound: their send time plus this side's jitter buffer for them (the network
   * part is the same for both). And where an instrument here plays their notes, for the way to the ears as well: their
   * voice still has that before it, the instrument sounds at once. (The built-in piano goes the same way as the voice.)
   * Changed only when it moves by more than a few ms (no wobble).
   */
  private syncMidi(): void {
    const on = settings.peek().midiSync;
    const instrument = this.midi.playsOn.peek() === 'instrument';
    for (const p of this.peers.peek()) {
      const want = on && p.remote && p.stats ? besidesNetwork(p) + (instrument ? this.outMs() : 0) : 0;
      if (Math.abs(want - this.midi.delayOf(p.id)) > 8 || (want === 0 && this.midi.delayOf(p.id) !== 0))
        this.midi.setDelay(p.id, want);
    }
  }
}

export const session = new Session();
