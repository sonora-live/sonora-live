// A YouTube video everyone watches in time: a performance to listen to together, a lesson to follow along. The
// link is shared, each side plays the video from YouTube itself, and a shared timeline (the backing track's: src/
// media/backing-core.ts) keeps them together; whoever presses Play is the one the others are in time with. Seeking
// and speed are shared. A browser cannot take YouTube's sound into its own audio, so on speakers the microphone
// may pick it up: headphones are best (the panel says so).
//
// YouTube's player takes seconds to start (2.5 on a fast connection, 8 on a slow one), and a seek makes it begin to
// load again from nothing. So the one who pressed Play is not hurried: the timeline stands still while theirs loads
// (the others are told), and nobody misses the beginning. The others are sent where the timeline is once, as far ahead
// as their player needs to get going, and wait there when that was too far.

import { computed, signal } from '@preact/signals';
import { localTarget, timelinePos, type Timeline } from '../media/backing-core.ts';
import { sentAgo, SoundDelay } from './sync.ts';
import { aloneHere, arriving, leaving, SharedState, type Stamp, type ToolHost } from './shared-state.ts';
import { t } from './i18n.ts';

/** The part of YouTube's IFrame player this uses (src: www.youtube.com/iframe_api). */
export interface YtPlayer {
  playVideo(): void;
  pauseVideo(): void;
  seekTo(s: number, allowSeekAhead: boolean): void;
  getCurrentTime(): number;
  getDuration(): number;
  getVideoLoadedFraction?(): number;
  getPlayerState(): number;
  setPlaybackRate(r: number): void;
  mute(): void;
  unMute(): void;
  setVolume(v: number): void;
  destroy(): void;
}

/** YouTube's player states */
const ENDED = 0;
const PLAYING = 1;
const BUFFERING = 3;

/** This side's player:
 *    away     there is none: no video, or it is hidden here. Nobody waits for it
 *    coming   YouTube is loading it. Whoever presses Play meanwhile waits for theirs, and so do the others
 *    ready    it is there. `tap`: the browser starts it only when somebody taps the video itself (Safari, an iPhone saving
 *             power): whoever looks at it is told, and after that one tap it follows everyone by itself
 *    failed   YouTube does not play the video here (`why`): it says so once, and answers nothing after that. The one who
 *             pressed Play may still start and stop it for the others */
export type PlayerState =
  { is: 'away' } | { is: 'coming' } | { is: 'ready'; player: YtPlayer; tap: boolean } | { is: 'failed'; why: WhyNot };

/** its owner lets it be played on YouTube only; it is no longer there; another error; YouTube is out of reach */
export type WhyNot = 'owner' | 'gone' | 'error' | 'unreachable';

/** What this side's player is about, while the video plays for everyone:
 *    there     it plays, where everyone is (or waits where the video is to start)
 *    loading   on its way to `to`, and not playing there yet. It is left alone meanwhile. `again`: it did not get there
 *              in PATIENCE_MS, and nobody waits for it any more
 *    early     further on than everyone: paused, until they are there too
 *    moved     someone went elsewhere in the video: it is to be sent there. `late`: or the player came when the video was
 *              playing for the others, and nobody waits for it */
type WayState =
  | { at: 'there' }
  | { at: 'loading'; to: number; since: number; again: boolean; learn: { by: By; ahead: number } | null }
  | { at: 'early' }
  | { at: 'moved'; late: boolean };
const THERE: WayState = { at: 'there' };
const MOVED: WayState = { at: 'moved', late: false };
const LATE: WayState = { at: 'moved', late: true };

/** How a player gets to where everyone is: a seek to what it has yet to load, one within what it has, or going on after
 * a pause. Each takes its time, which is learned (`ahead`: how much further on than everyone it was sent, in seconds of
 * the clock), so that it arrives in time. */
type By = 'far' | 'near' | 'pause';

interface Video {
  /** the YouTube id (null: none) */
  id: string | null;
  playing: boolean;
  pos: number;
  anchor: number;
  rate: number;
  ref: string;
}
export type VideoShared = Video & Stamp;

const noVideo = (): Video => ({ id: null, playing: false, pos: 0, anchor: 0, rate: 1, ref: '' });

/** The video id in a YouTube link (watch, youtu.be, shorts, embed, live), or a bare id. */
export function youtubeId(text: string): string | null {
  const s = text.trim();
  if (/^[\w-]{11}$/.test(s)) return s;
  try {
    const u = new URL(s.startsWith('http') ? s : `https://${s}`);
    const host = u.hostname.replace(/^(www\.|m\.|music\.)/, '');
    if (host === 'youtu.be') return valid(u.pathname.slice(1, 12));
    if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
      const v = u.searchParams.get('v');
      if (v) return valid(v);
      const m = /^\/(shorts|embed|live|v)\/([\w-]{11})/.exec(u.pathname);
      if (m) return m[2];
    }
  } catch {
    // not a link
  }
  return null;
}

const valid = (id: string) => (/^[\w-]{11}$/.test(id) ? id : null);

/** Where a link says that the video starts, in seconds: "Start at", under YouTube's Share (?t=83, ?t=1m23s, ?start=83). */
export function youtubeStart(link: string): number {
  const m = /[?&#](?:t|start)=(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?(?:[&#]|$)/.exec(link.trim());
  const [h, min, s] = m ? [m[1], m[2], m[3]].map((n) => Number(n ?? 0)) : [0, 0, 0];
  return Math.min(h * 3600 + min * 60 + s, MAX_LENGTH_S);
}

/** YouTube offers these speeds */
export const YT_RATES = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];

/** longer than any video is */
const MAX_LENGTH_S = 100 * 3600;

const LEAD_MS = 600;
const TICK_MS = 250;
/** further off than this, a seek (YouTube's speeds are too coarse to catch up smoothly) */
const SEEK_ABOVE_S = 0.3;
/** a player further ahead than this is sent back; less, it waits */
const MAX_EARLY_S = 12;
/** the longest a player is taken to need to get going */
const MAX_TOOK_S = 8;
/** a player that halts to be in time again and again is let be off by up to 8 times as much, for this long */
const MAX_TRIES = 3;
const TRIED_MS = 20_000;
/** what a player loads is waited for this long, then it is sent there once more */
const PATIENCE_MS = 20_000;
/** the player is a page of its own, and answers by messages: sent somewhere, it may say for this long that it plays where
 * it was */
const STALE_MS = 1000;
/** a player that has not started is asked this often */
const ASK_MS = 1000;
/** and one that has not even begun to load after this long is taken to wait for a tap (a slow connection needs 8 s) */
const HELD_MS = 10_000;
/** the one the others are in time with said that theirs is loading: true this long (they say it again and again) */
const LOADS_MS = 1500;
/** a report this close to where this side already is: the network's wobble, not a drift */
const FOLLOW_S = 0.05;
/** and the player of the one who leads, from the timeline */
const LEAD_S = 0.1;

export class SharedVideo {
  private readonly state: SharedState<Video>;
  readonly shared;
  /** where this side's player is (s), and how long the video is */
  readonly position = signal(0);
  readonly duration = signal(0);
  readonly player = signal<PlayerState>({ is: 'away' });
  /** how far behind whoever pressed Play this side plays it (ms): their sound's way here */
  readonly delay;
  private timer: ReturnType<typeof setInterval> | null = null;
  private startTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly later = new SoundDelay();
  private way: WayState = THERE;
  /** how long this side's player takes to get going (s) */
  private took: Record<By, number> = { far: 0.5, near: 0.2, pause: 0.1 };
  /** the video was started here (not: ready where it is going to start) */
  private started = false;
  /** how often it was stopped or sent on lately, to be in time, and when: it may be a little further off after each
   * (a video that halts again and again is worse) */
  private tries = 0;
  private triedAt = 0;
  /** the speed the player was given */
  private rate = 1;
  /** when it was last asked to start (a browser may refuse, until someone has clicked here) */
  private askedAt = 0;
  /** the video of the one the others are in time with is loading, until then */
  private refLoads = 0;

  /** the video that YouTube does not play here (its id): the others are told */
  readonly unplayed = computed(() => (this.player.value.is === 'failed' ? this.shared.value.id : null));

  constructor(private host: ToolHost) {
    this.state = new SharedState<Video>(host, {
      name: 'yt',
      nothing: noVideo,
      write: (s) => ({
        id: s.id,
        playing: s.playing,
        ...leaving(this.timeline(s)),
        rate: s.rate,
        ref: s.ref,
        len: this.duration.peek() || undefined,
      }),
      read: (msg, from) => this.read(msg, from),
      way: (a, b) => (a.id === b.id ? Number(b.playing) - Number(a.playing) : 0),
    });
    this.shared = this.state.now;
    this.delay = this.later.ms;
  }

  get canControl(): boolean {
    return this.state.canControl;
  }

  /** Open a YouTube link for everyone (false: not a YouTube link). */
  open(link: string): boolean {
    const id = youtubeId(link);
    if (!id || !this.canControl) return false;
    this.change({ ...noVideo(), id, pos: youtubeStart(link), anchor: performance.now(), ref: this.host.selfId() });
    this.host.note(t('You shared a YouTube video'));
    return true;
  }

  /** Close it, for everyone. (It can be had back, where it was.) */
  close(): void {
    const before = this.asItIs();
    if (!before || !this.canControl) return;
    this.change({ id: null, playing: false, pos: 0 });
    this.offerBack(before);
  }

  /** The video as it is here, paused. */
  private asItIs() {
    const s = this.shared.peek();
    const pos = Math.max(0, timelinePos(this.timeline(s), performance.now()));
    return s.id ? { id: s.id, rate: s.rate, ref: s.ref, pos, playing: false } : null;
  }

  private offerBack(was: NonNullable<ReturnType<SharedVideo['asItIs']>>): void {
    this.state.offerBack(was.id, t('The video was closed'), () => {
      // (also when the other one has opened another since)
      const before = this.asItIs();
      this.change({ ...was, anchor: performance.now() });
      if (before) this.offerBack(before);
    });
  }

  /** The button: Play, or Pause. */
  toggle(): void {
    if (this.state.pressedAsWell()) return;
    if (this.shared.peek().playing) this.pause();
    else this.play();
  }

  play(): void {
    const s = this.shared.peek();
    if (!s.id || s.playing) return;
    const dur = this.duration.peek();
    const from = dur > 0 && s.pos >= dur - 0.5 ? 0 : s.pos;
    this.change({ playing: true, pos: from, anchor: performance.now() + LEAD_MS, ref: this.host.selfId() });
  }

  pause(): void {
    const s = this.shared.peek();
    if (!s.playing) return;
    const now = performance.now();
    this.change({ playing: false, pos: Math.max(0, timelinePos(this.timeline(s), now)), anchor: now });
  }

  seek(pos: number): void {
    const s = this.shared.peek();
    if (!s.id) return;
    this.change({ pos: Math.max(0, pos), anchor: performance.now() + (s.playing ? LEAD_MS : 0) });
  }

  setRate(rate: number): void {
    const s = this.shared.peek();
    if (!s.id || !YT_RATES.includes(rate)) return;
    const now = performance.now();
    // still to start: it starts when it was going to
    if (s.playing && s.anchor > now) return this.change({ rate });
    this.change({ rate, pos: Math.max(0, timelinePos(this.timeline(s), now)), anchor: now });
  }

  private change(patch: Partial<Video>): void {
    const was = this.shared.peek();
    if (this.state.change(patch)) this.follow(was);
  }

  private read(msg: Record<string, unknown>, from: string): Video | null {
    const id = msg.id === null ? null : typeof msg.id === 'string' ? valid(msg.id) : undefined;
    if (id === undefined) return null;
    const pos = Number(msg.pos);
    const rate = Number(msg.rate);
    return {
      id,
      playing: msg.playing === true,
      pos: Number.isFinite(pos) && pos >= 0 ? pos : 0,
      anchor: arriving(msg.lead, sentAgo(this.host.peers(), from, msg)),
      rate: YT_RATES.includes(rate) ? rate : 1,
      ref: typeof msg.ref === 'string' ? msg.ref : String(msg.by),
    };
  }

  onControl(from: string, msg: Record<string, unknown>): void {
    if (msg.t === 'yt-at') return this.onReport(from, msg);
    const was = this.state.receive(from, msg);
    if (was) this.changed(was, from);
    // how long it is, only a player says: where there is none, one of the others
    const len = Number(msg.len);
    if (this.player.peek().is !== 'ready' && msg.id === this.shared.peek().id && len > 0 && len < MAX_LENGTH_S)
      this.duration.value = len;
    if (was || !aloneHere(this.timeline(this.shared.peek()), this.state.theirs(from, msg))) return;
    this.state.settle({ playing: false, pos: this.duration.peek(), anchor: performance.now() });
    this.reconcile();
  }

  /** Someone changed what plays. */
  private changed(was: VideoShared, from: string): void {
    const s = this.shared.peek();
    if (s.id !== was.id && s.by !== this.host.selfId()) {
      const name = this.state.nameOf(s.by) || this.state.nameOf(from);
      this.host.note(s.id ? t('{name} shared a YouTube video', { name }) : t('{name} closed the video', { name }));
    }
    this.follow(was);
  }

  /** The one the others are in time with says where it is: the timeline follows (clocks drift, and the first guess of
   * the network's delay may be off). */
  private onReport(from: string, msg: Record<string, unknown>): void {
    const s = this.shared.peek();
    if (!s.playing || s.ref !== from || msg.id !== s.id || !this.state.isCurrent(msg)) return;
    const pos = Number(msg.pos);
    if (!Number.isFinite(pos) || pos < 0) return;
    const now = performance.now();
    const next = { pos, anchor: now - sentAgo(this.host.peers(), from, msg) };
    this.refLoads = msg.loads === true ? now + LOADS_MS : 0;
    if (Math.abs(timelinePos(this.timeline({ ...s, ...next }), now) - timelinePos(this.timeline(s), now)) > FOLLOW_S)
      this.state.settle(next);
    this.reconcile();
  }

  onConnected(id: string): void {
    this.state.tell(id);
  }

  /** Said again, to everyone (see shared-state.ts). */
  tell(): void {
    this.state.tell();
  }

  clear(): void {
    const was = this.shared.peek();
    this.state.clear();
    this.follow(was);
  }

  /** The state changed. */
  private follow(was: Video): void {
    const s = this.shared.peek();
    const now = performance.now();
    this.refLoads = 0;
    if (s.id !== was.id) {
      // nothing is known of another video until the view gives its player
      this.become({ is: 'away' });
      if (this.timer) clearInterval(this.timer);
      this.timer = s.id ? setInterval(() => this.reconcile(), TICK_MS) : null;
      this.duration.value = 0;
      this.position.value = 0;
    } else if (Math.abs(timelinePos(this.timeline(s), now) - timelinePos(this.timeline(was), now)) > SEEK_ABOVE_S) {
      this.way = MOVED;
      this.started = false;
      this.tries = 0;
    }
    this.reconcile();
  }

  // ------------------------------------------------------------------------------------------- the player

  /** The player says that it plays, or loads, or stands still. */
  stateChanged(): void {
    this.reconcile();
  }

  /** Where this side's player is right now (s), or null without one. */
  currentTime(): number | null {
    const here = this.player.peek();
    try {
      return here.is === 'ready' ? here.player.getCurrentTime() : null;
    } catch {
      return null;
    }
  }

  /** The view asks YouTube for a player. */
  coming(): void {
    this.become({ is: 'coming' });
    // (the video plays already: nobody is stopped for a player that comes later)
    if (this.leading()) this.way = LATE;
    this.reconcile();
  }

  /** The view's player is ready (or gone: null). */
  attach(p: YtPlayer | null): void {
    const { is } = this.player.peek();
    const way = this.way;
    this.become(p ? { is: 'ready', player: p, tap: false } : { is: 'away' });
    // the others waited: it begins where it was to begin. Or they did not (any more): it goes where they are
    if (is === 'coming' && way.at === 'loading') this.lead(way.to, 'loading');
    else if ((is === 'coming' || is === 'failed') && this.leading()) this.way = LATE;
    this.reconcile();
  }

  /** The browser did not let it start (YouTube's player says so, or nothing has come of it for long): it waits for a tap. */
  needsTap(tap = true): void {
    const here = this.player.peek();
    if (here.is === 'ready' && here.tap !== tap && (!tap || this.shared.peek().playing))
      this.player.value = { ...here, tap };
  }

  /** YouTube does not play the video here: the others do not wait for it. */
  failed(why: WhyNot): void {
    const waited = this.way.at === 'loading';
    this.become({ is: 'failed', why });
    if (waited && this.leading())
      this.lead(timelinePos(this.timeline(this.shared.peek()), performance.now()), 'started');
  }

  /** The video plays, and this is where Play was pressed: the others are in time with this side. */
  private leading(): boolean {
    const s = this.shared.peek();
    return s.playing && s.ref === this.host.selfId();
  }

  /** Another player, or none: nothing is known of what it does. */
  private become(here: PlayerState): void {
    if (this.startTimer) clearTimeout(this.startTimer);
    this.startTimer = null;
    this.way = THERE;
    this.started = false;
    this.rate = 1;
    this.player.value = here;
  }

  private timeline(s: Video): Timeline {
    return {
      playing: s.playing,
      pos: s.pos,
      anchor: s.anchor,
      rate: s.rate,
      loop: null,
      duration: this.duration.peek(),
    };
  }

  private start(p: YtPlayer): void {
    this.askedAt = performance.now();
    p.playVideo();
  }

  /** Look again in `ms`, when that is before the next tick. */
  private soon(ms: number): void {
    if (ms >= TICK_MS + 50 || this.waits()) return;
    if (this.startTimer) clearTimeout(this.startTimer);
    this.startTimer = setTimeout(() => {
      this.startTimer = null;
      this.reconcile();
    }, ms);
  }

  /** There is no player here, or not yet. */
  private without(coming: boolean): void {
    const now = performance.now();
    if (!coming || !this.leading()) this.way = THERE;
    else if (this.way.at !== 'loading' && this.way !== LATE)
      this.way = { at: 'loading', to: this.shared.peek().pos, since: now, again: false, learn: null };
    if (this.way.at === 'loading') {
      if (now - this.way.since < PATIENCE_MS) this.lead(this.way.to, 'loading');
      else this.way = LATE;
    }
    // the controls show where the others are
    const { pos, ended } = localTarget(this.timeline(this.shared.peek()), now, this.delay.peek());
    this.position.value = pos;
    if (ended && this.shared.peek().playing) this.state.settle({ playing: false, pos, anchor: now });
  }

  /** Bring the player to where the shared timeline says it is now, here. */
  private reconcile(): void {
    const here = this.player.peek();
    const s = this.shared.peek();
    if (!s.id) return;
    if (here.is !== 'ready') return this.without(here.is === 'coming');
    const p = here.player;
    try {
      const dur = p.getDuration();
      if (dur > 0) this.duration.value = dur;
      const cur = p.getCurrentTime();
      const at = p.getPlayerState();
      const now = performance.now();
      if (at === PLAYING || !s.playing) this.needsTap(false);
      // in time with whoever pressed Play, as they hear it (their sound reaches here later)
      const delay = this.later.follow(this.host.peers(), this.host.selfId(), s.ref);
      const target = localTarget(this.timeline(s), now, delay);
      if (s.rate !== this.rate) p.setPlaybackRate((this.rate = s.rate));
      // (the player may reach its end a moment before the length it gives)
      const ended = target.ended || (s.playing && at === ENDED && dur > 0 && target.pos > dur - 1);
      if (s.playing && !ended && (target.wait <= 0 || this.started)) {
        // (what it was only to load, it is to play now)
        if (!this.started && this.way.at === 'loading') {
          this.way = { ...this.way, since: now };
          this.start(p);
        }
        this.started = true;
        return this.keepUp(p, s, target.pos - (target.wait / 1000) * s.rate, { cur, at, now });
      }
      this.started = false;
      // paused; at its end; or the lead-in: ready at the start position
      const pos = ended ? dur : target.pos;
      this.position.value = pos;
      if (at === PLAYING || at === BUFFERING) p.pauseVideo();
      const way = this.way.at === 'loading' ? this.way : null;
      // (a seek starts a player that has reached its end)
      const there = Math.abs(cur - pos) <= 0.05 || (at === ENDED && dur > 0 && pos > dur - 1);
      // (sent there, it may say for a moment more that it is where it was)
      const sent = way?.to === pos && (there || now - way.since < PATIENCE_MS);
      if (there && !sent) this.way = THERE;
      else if (!sent) {
        p.seekTo(pos, true);
        this.way = { at: 'loading', to: pos, since: now, again: false, learn: null };
      }
      // at the end everyone stops by themselves, and the next Play starts it again
      if (ended && s.playing) this.state.settle({ playing: false, pos, anchor: now });
      // started at the lead-in's very end (not at the next tick)
      if (s.playing && !ended) this.soon(target.wait);
    } catch {
      // the player is still loading
    }
  }

  /** The video plays, for everyone, and is at `target` here: the player (at `cur`, in state `at`) too. */
  private keepUp(p: YtPlayer, s: VideoShared, target: number, is: { cur: number; at: number; now: number }): void {
    const { cur, now } = is;
    const at = is.at === PLAYING && this.leaving(cur, s.rate, now) ? BUFFERING : is.at;
    // (it ran dry in the middle: it goes on by itself)
    if (at === BUFFERING && this.way.at === 'there')
      this.way = { at: 'loading', to: cur, since: now, again: false, learn: null };
    const way = this.way;
    const moved = way.at === 'moved';
    const isRef = s.ref === this.host.selfId();
    /** nobody waits for this player (any more) */
    const alone =
      (way.at === 'loading' && way.again) || (way.at === 'moved' && way.late) || (isRef && way.at === 'early');
    // whoever pressed Play is not sent after the others: they wait for them
    const leads = isRef && !alone;
    /** (in seconds of the clock) */
    const late = (target - cur) / s.rate;
    const early = -late > SEEK_ABOVE_S && -late < MAX_EARLY_S;
    if (now - this.triedAt > TRIED_MS) this.tries = 0;
    const inTime = Math.abs(late) <= SEEK_ABOVE_S * 2 ** this.tries;
    this.position.value = cur;

    if (at !== PLAYING && way.at === 'loading' && now - way.since < PATIENCE_MS) {
      if (at !== BUFFERING && now - this.askedAt > ASK_MS) this.start(p);
      if (at !== BUFFERING && now - way.since > HELD_MS) this.needsTap();
      if (leads) this.lead(way.to, 'loading');
      else if (isRef) this.lead(target, 'playing');
      return;
    }
    if (at === PLAYING && way.at === 'loading' && way.learn)
      this.took[way.learn.by] = Math.max(0, Math.min(MAX_TOOK_S, way.learn.ahead + late));

    if (at === PLAYING && leads && !moved) {
      this.way = THERE;
      return this.lead(cur, way.at === 'there' ? 'playing' : 'started');
    }
    if (isRef && !leads) this.lead(target, 'playing');

    if (at === PLAYING && !moved && !this.waits() && inTime) {
      this.way = THERE;
    } else if (at === PLAYING && !moved && (early || this.waits())) {
      p.pauseVideo();
      if (!this.waits()) this.tried(now);
      this.way = { at: 'early' };
      this.soon((-late - this.took.pause) * 1000);
    } else if (at !== PLAYING && way.at === 'early' && (this.waits() || (early && -late > this.took.pause + 0.02))) {
      this.soon((-late - this.took.pause) * 1000);
    } else {
      // sent there; or started, where it waits
      const send = moved || Math.abs(late) > SEEK_ABOVE_S;
      const loaded = (p.getVideoLoadedFraction?.() ?? 0) * this.duration.peek();
      const by: By = !send ? 'pause' : late >= 0 && target + 1 < loaded ? 'near' : 'far';
      const ahead = !send ? -late : leads ? 0 : this.took[by];
      const to = send ? target + ahead * s.rate : cur;
      if (send) p.seekTo(to, true);
      if (at === PLAYING) this.tried(now);
      else this.start(p);
      if (send) this.position.value = target;
      const again = alone || (way.at === 'loading' && at !== PLAYING);
      // (how long the very first start takes says nothing about the next)
      const learn = send || way.at === 'early' ? { by, ahead } : null;
      this.way = { at: 'loading', to, since: now, again, learn };
    }
  }

  /** The player was sent elsewhere, and what it says is still from before. (Taken for where it has got to, it would be
   * sent on once more, too far.) */
  private leaving(cur: number, rate: number, now: number): boolean {
    if (this.way.at !== 'loading') return false;
    const { to, since } = this.way;
    const on = cur - to;
    return now - since < STALE_MS && (on < -0.1 || on > ((now - since) / 1000) * rate + 0.1);
  }

  private tried(now: number): void {
    this.tries = Math.min(MAX_TRIES, this.tries + 1);
    this.triedAt = now;
  }

  /** The one the others are in time with is still loading. */
  private waits(): boolean {
    return performance.now() < this.refLoads;
  }

  /** The others are in time with this side: the timeline is at `pos` now, for them too. */
  private lead(pos: number, is: 'loading' | 'started' | 'playing'): void {
    const now = performance.now();
    const s = this.shared.peek();
    if (is !== 'playing' || Math.abs(timelinePos(this.timeline(s), now) - pos) > LEAD_S)
      this.state.settle({ pos, anchor: now });
    const where = { id: s.id, pos: timelinePos(this.timeline(this.shared.peek()), now) };
    this.state.report(is === 'loading' ? { ...where, loads: true } : where, is !== 'playing');
  }
}

/** YouTube's IFrame API, loaded once (it calls a global when ready). `again`: it did not come, ask anew. (Its script
 * loads another one: when that one is lost nobody is told, and the first does nothing more as long as `YT` is there.) */
let api: Promise<unknown> | null = null;
export function loadYouTube(again = false): Promise<unknown> {
  const w = window as unknown as { YT?: { Player?: unknown }; onYouTubeIframeAPIReady?: () => void };
  if (w.YT?.Player) return Promise.resolve(w.YT);
  if (again) {
    api = null;
    w.YT = undefined;
  }
  if (!api) {
    api = new Promise((resolve, reject) => {
      const prev = w.onYouTubeIframeAPIReady;
      w.onYouTubeIframeAPIReady = () => {
        prev?.();
        resolve(w.YT);
      };
      const s = document.createElement('script');
      s.src = 'https://www.youtube.com/iframe_api';
      s.onerror = () => {
        api = null;
        reject(new Error('YouTube could not load'));
      };
      document.head.appendChild(s);
    });
  }
  return api;
}
