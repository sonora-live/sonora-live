// A YouTube video everyone watches in time: a performance to listen to together, a lesson to follow along. The
// link is shared, each side plays the video from YouTube itself, and a shared timeline (the backing track's: src/
// media/backing-core.ts) keeps them together; whoever presses Play is the one the others are in time with. Seeking
// and speed are shared. A browser cannot take YouTube's sound into its own audio, so on speakers the microphone
// may pick it up: headphones are best (the panel says so).

import { signal } from '@preact/signals';
import { localTarget, timelinePos, type Timeline } from '../media/backing-core.ts';
import { oneWay, SoundDelay } from './sync.ts';
import { arriving, leaving, SharedState, type Stamp, type ToolHost } from './shared-state.ts';
import { t } from './i18n.ts';

/** The part of YouTube's IFrame player this uses (src: www.youtube.com/iframe_api). */
export interface YtPlayer {
  playVideo(): void;
  pauseVideo(): void;
  seekTo(s: number, allowSeekAhead: boolean): void;
  getCurrentTime(): number;
  getDuration(): number;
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

/** YouTube offers these speeds */
export const YT_RATES = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];

const LEAD_MS = 600;
const TICK_MS = 250;
/** further off than this, a seek (YouTube's speeds are too coarse to catch up smoothly) */
const SEEK_ABOVE_S = 0.3;
/** a report this close to where this side already is: the network's wobble, not a drift */
const FOLLOW_S = 0.05;

export class SharedVideo {
  private readonly state: SharedState<Video>;
  readonly shared;
  /** where this side's player is (s), and how long the video is */
  readonly position = signal(0);
  readonly duration = signal(0);
  /** the player is ready here */
  readonly ready = signal(false);
  /** how far behind whoever pressed Play this side plays it (ms): their sound's way here */
  readonly delay;
  private player: YtPlayer | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private startTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly later = new SoundDelay();

  constructor(private host: ToolHost) {
    this.state = new SharedState<Video>(host, {
      name: 'yt',
      nothing: noVideo,
      write: (s) => ({ id: s.id, playing: s.playing, ...leaving(this.timeline(s)), rate: s.rate, ref: s.ref }),
      read: (msg, from) => this.read(msg, from),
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
    this.change({ ...noVideo(), id, anchor: performance.now(), ref: this.host.selfId() });
    this.host.note(t('You shared a YouTube video'));
    return true;
  }

  close(): void {
    if (!this.shared.peek().id) return;
    this.change({ id: null, playing: false, pos: 0 });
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
    const was = this.shared.peek().id;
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
      anchor: arriving(msg.lead, oneWay(this.host.peers(), from)),
      rate: YT_RATES.includes(rate) ? rate : 1,
      ref: typeof msg.ref === 'string' ? msg.ref : String(msg.by),
    };
  }

  onControl(from: string, msg: Record<string, unknown>): void {
    if (msg.t === 'yt-at') return this.onReport(from, msg);
    const was = this.state.receive(from, msg);
    if (!was) return;
    const s = this.shared.peek();
    if (s.id && s.id !== was.id && s.by !== this.host.selfId()) {
      const name = this.state.nameOf(s.by) || this.state.nameOf(from);
      this.host.note(t('{name} shared a YouTube video', { name }));
    }
    this.follow(was.id);
  }

  /** The one the others are in time with says where it is: the timeline follows (clocks drift, and the first guess of
   * the network's delay may be off). */
  private onReport(from: string, msg: Record<string, unknown>): void {
    const s = this.shared.peek();
    if (!s.playing || s.ref !== from || msg.id !== s.id || !this.state.isCurrent(msg)) return;
    const pos = Number(msg.pos);
    if (!Number.isFinite(pos) || pos < 0) return;
    const now = performance.now();
    const next = { pos, anchor: now - oneWay(this.host.peers(), from) };
    if (Math.abs(timelinePos(this.timeline({ ...s, ...next }), now) - timelinePos(this.timeline(s), now)) > FOLLOW_S)
      this.state.settle(next);
  }

  onConnected(id: string): void {
    this.state.tell(id);
  }

  /** Said again, to everyone (see shared-state.ts). */
  tell(): void {
    this.state.tell();
  }

  clear(): void {
    const was = this.shared.peek().id;
    this.state.clear();
    this.follow(was);
  }

  /** The state changed (the video was `was`). */
  private follow(was: string | null): void {
    if (this.shared.peek().id !== was) {
      // nothing is known of another video until the view gives its player
      this.detach();
      this.duration.value = 0;
      this.position.value = 0;
    }
    this.reconcile();
  }

  // ------------------------------------------------------------------------------------------- the player

  /** Where this side's player is right now (s), or null without one. */
  currentTime(): number | null {
    try {
      return this.player ? this.player.getCurrentTime() : null;
    } catch {
      return null;
    }
  }

  /** The view's player is ready (or gone: null). */
  attach(p: YtPlayer | null): void {
    this.player = p;
    this.ready.value = !!p;
    if (p) {
      if (!this.timer) this.timer = setInterval(() => this.reconcile(), TICK_MS);
      this.reconcile();
    } else this.detach();
  }

  private detach(): void {
    if (this.timer) clearInterval(this.timer);
    if (this.startTimer) clearTimeout(this.startTimer);
    this.timer = null;
    this.startTimer = null;
    this.player = null;
    this.ready.value = false;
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

  /** Bring the player to where the shared timeline says it is now, here. */
  private reconcile(): void {
    const p = this.player;
    const s = this.shared.peek();
    if (!p || !s.id) return;
    try {
      const dur = p.getDuration();
      if (dur > 0) this.duration.value = dur;
      const cur = p.getCurrentTime();
      const at = p.getPlayerState();
      const now = performance.now();
      // in time with whoever pressed Play, as they hear it (their sound reaches here later)
      const isRef = s.ref === this.host.selfId();
      const delay = this.later.follow(this.host.peers(), this.host.selfId(), s.ref);
      const target = localTarget(this.timeline(s), now, delay);
      const playing = at === PLAYING;
      p.setPlaybackRate(s.rate);
      // (the player may reach its end a moment before the length it gives)
      const ended = target.ended || (s.playing && at === ENDED && dur > 0 && target.pos > dur - 1);
      if (!s.playing || ended || target.wait > 0) {
        // paused; at its end; or the lead-in: ready at the start position
        const pos = ended ? dur : target.pos;
        this.position.value = pos;
        if (playing) p.pauseVideo();
        // (a seek starts a player that has reached its end)
        const atEnd = at === ENDED && dur > 0 && pos > dur - 1;
        if (!atEnd && Math.abs(cur - pos) > 0.05) p.seekTo(pos, true);
        // at the end everyone stops by themselves, and the next Play starts it again
        if (ended && s.playing) this.state.settle({ playing: false, pos, anchor: now });
        // started at the lead-in's very end (not at the next tick)
        if (s.playing && !ended && target.wait < TICK_MS + 50) {
          if (this.startTimer) clearTimeout(this.startTimer);
          this.startTimer = setTimeout(() => {
            this.startTimer = null;
            this.reconcile();
          }, target.wait);
        }
        return;
      }
      // starting: exactly where the timeline is now
      const seek = Math.abs(target.pos - cur) > (playing ? SEEK_ABOVE_S : 0.03);
      if (seek) p.seekTo(target.pos, true);
      if (!playing) p.playVideo();
      this.position.value = seek ? target.pos : cur;
      if (isRef) this.state.report({ id: s.id, pos: timelinePos(this.timeline(s), now) });
    } catch {
      // the player is still loading
    }
  }
}

/** YouTube's IFrame API, loaded once (it calls a global when ready). */
let api: Promise<unknown> | null = null;
export function loadYouTube(): Promise<unknown> {
  const w = window as unknown as { YT?: { Player?: unknown }; onYouTubeIframeAPIReady?: () => void };
  if (w.YT?.Player) return Promise.resolve(w.YT);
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
