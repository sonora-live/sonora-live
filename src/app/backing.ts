// The backing track: an audio file (MP3, WAV, FLAC…) that everyone in the lesson plays on their own device, in
// time, while they keep talking and playing over the call.
//
// The file itself travels once, over the file channel (src/app/shared-file.ts), so each side plays the original at
// full quality (it never goes through the microphone or the call's codec). What travels after that is only the
// transport (src/app/shared-state.ts): play, pause, position, speed, key, loop, and who plays along. One person plays
// or sings along (the reference); everyone else hears the track later by how long that person's sound takes to reach
// them, so the voice or instrument they hear lands in time with the track (src/media/backing-core.ts).
//
// Each side plays it with Signalsmith Stretch (src/media/stretch.ts): any speed with the pitch kept, any key with
// the speed kept, each change scheduled at an exact time of the audio clock. It plays into the audio engine's
// track bus, which the echo canceller takes as its reference: on speakers, the track is taken out of what the
// microphone sends (src/media/engine.ts). Each person sets their own volume.
//
// Who may change it: musicians. Observers hear it and set their own volume.

import { computed, signal, type ReadonlySignal } from '@preact/signals';
import { keep } from '../media/library.ts';
import { engine } from '../media/engine.ts';
import { NotLoaded, StretchPlayer } from '../media/stretch.ts';
import { lengthOf, MAX_TRACK_MINUTES } from '../media/track-length.ts';
import { ClickVoice } from '../media/clicks.ts';
import { ctxTimeAt, soonest } from '../media/clock.ts';
import { clampBpm } from '../media/metronome-core.ts';
import {
  cleanLoop,
  correction,
  localTarget,
  MAX_SEMITONES,
  past,
  putOff,
  Reports,
  timelinePos,
  type Loop,
  type Timeline,
} from '../media/backing-core.ts';
import { newId } from './chat.ts';
import { sentAgo, SoundDelay, startsWith, wayFrom } from './sync.ts';
import { toast } from './notify.ts';
import { settings, update } from './settings.ts';
import { t } from './i18n.ts';
import { log } from './log.ts';
import type { Metronome } from './metronome.ts';
import { aloneHere, arriving, leaving, MAX_LEAD_MS, SharedState, type Stamp } from './shared-state.ts';
import { shortName } from './files.ts';
import { SharedFile, type FileHost, type FileMeta, type HeldFile } from './shared-file.ts';

/** larger than chat files: a few minutes of WAV */
export const MAX_TRACK_BYTES = 100 * 1024 * 1024;
const AUDIO_EXT = /\.(mp3|wav|wave|flac|ogg|oga|opus|m4a|aac|webm|aif|aiff)$/i;
/** a report this close to where this side already is: in time (ms) */
const FOLLOW_MS = 15;
/** a play command starts this long after it is given, so it starts everywhere at the same moment */
const LEAD_MS = 300;
const TICK_MS = 100;
/** a file that tells nothing of itself for so long is opened anyway: the screen says "Opening…" then */
const LENGTH_WAIT_MS = 1500;
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export type TrackMeta = FileMeta;
/** What the backing track needs of the lesson (the session in the app). */
export type BackingHost = FileHost;

/** The transport everyone agrees on. */
interface Transport {
  /** the track it is about (null: no track) */
  id: string | null;
  /** who loaded it */
  owner: string;
  playing: boolean;
  /** position at `anchor` (seconds) */
  pos: number;
  /** this side's performance.now() when the timeline is at `pos` */
  anchor: number;
  rate: number;
  /** transposition, semitones */
  semis: number;
  loop: Loop | null;
  /** who plays or sings along: the others hear the track in time with them */
  ref: string;
  /** a bar of clicks before the track starts (set by Play, over once it started or was moved) */
  countIn: { beats: number; bpm: number } | null;
}
export type Shared = Transport & Stamp;

/** a track as it was: how it was set up, and its file (null: it was not here) */
interface Kept {
  was: Transport & { id: string };
  file: HeldFile | null;
}

const noTrack = (): Transport => ({
  id: null,
  owner: '',
  playing: false,
  pos: 0,
  anchor: 0,
  rate: 1,
  semis: 0,
  loop: null,
  ref: '',
  countIn: null,
});

/** the player could not be downloaded: tried again after this, then after twice as long each time, up to the second */
const LOAD_AGAIN_MS = 4000;
const LOAD_AGAIN_MAX_MS = 60_000;

/** The track is longer than this device can hold in memory. */
export class TooLong extends Error {}

export class BackingTrack {
  private readonly state: SharedState<Transport>;
  private readonly files: SharedFile<StretchPlayer>;
  readonly shared;
  /** the track here (still being decoded, or not playable here, too) */
  readonly track;
  /** a track on its way from someone */
  readonly incoming;
  /** this browser cannot play the file */
  readonly failed;
  readonly unopened;
  readonly awaited;
  /** or for want of the player, which could not be downloaded */
  readonly unloaded;
  /** how long it is (seconds; 0 until it is decoded) */
  readonly duration;
  /** where this side's track is now (seconds), for the screen */
  readonly position = signal(0);
  /** this side is playing it now (the lead-in and the delay included) */
  readonly sounding = signal(false);
  /** this side hears the track this much after the reference (ms) */
  readonly delay;
  /** While it plays: who everybody hears it in time with, and how much later here (null: it is not open here). Whatever
   * else keeps the beat meanwhile goes with it. */
  readonly lead: ReadonlySignal<{ ref: string; delay: number | null } | null>;

  /** which change of the transport the player was last given ('': none) */
  private planned = '';
  private readonly reports = new Reports();
  private timer: ReturnType<typeof setInterval> | null = null;
  /** the count-in's clicks */
  private clicks: ClickVoice | null = null;
  /** the track chosen on this device, in this visit: taken back for everyone if it cannot be played here */
  private loadedHere: string | null = null;
  /** what it took the place of, until it has opened */
  private replaced: Kept | null = null;
  private loads = 0;
  /** a track that came from someone, and is not open yet: whose it is */
  private from: { id: string; name: string } | null = null;
  private readonly later = new SoundDelay();
  /** who was chosen by hand on this side, for whenever this side starts it ('' or itself: whoever starts it) */
  readonly chosen = signal('');

  /** `metronome`: the one everyone sees, for the count-in */
  constructor(
    private host: BackingHost,
    private metronome: () => Pick<Metronome, 'shared' | 'barAfter' | 'leaveOut'>,
  ) {
    this.state = new SharedState<Transport>(host, {
      name: 'bt',
      nothing: noTrack,
      write: (s) => this.write(s),
      read: (msg, from) => this.read(msg, from),
      way: (a, b) => {
        // back at the start: that was no Pause, and whoever presses Play then means it. (Stopped during the count-in, it
        // is there as well: a Pause)
        const back = !b.playing && b.pos === (b.loop?.a ?? 0) && a.anchor <= performance.now();
        return back ? 0 : Number(b.playing) - Number(a.playing);
      },
    });
    this.files = new SharedFile<StretchPlayer>(host, {
      what: 'track',
      open: (f) => this.open(f),
      free: (p) => p.dispose(),
      arrived: (f, from) => this.arrived(f, from),
      opened: () => {
        this.playable();
        this.applyVolume();
        this.timer = setInterval(() => this.reconcile(), TICK_MS);
        this.reconcile();
      },
      closed: () => this.closed(),
      failed: (f, e) => this.cannotPlay(f, e),
    });
    this.shared = this.state.now;
    this.delay = this.later.ms;
    this.lead = computed(() => {
      const { playing, ref } = this.shared.value;
      return playing ? { ref, delay: this.files.doc.value ? this.delay.value : null } : null;
    });
    this.track = this.files.file;
    this.incoming = this.files.incoming;
    this.failed = this.files.failed;
    this.awaited = this.files.awaited;
    const missing = computed(() => this.files.failed.value instanceof NotLoaded);
    this.unopened = computed(() => (missing.value ? null : this.files.unopened.value));
    this.unloaded = computed(() => (missing.value ? this.files.unopened.value : null));
    this.duration = computed(() => this.files.doc.value?.duration ?? 0);
  }

  // =========================================================================================== commands

  /** Can this side change the track (musicians)? */
  get canControl(): boolean {
    return this.state.canControl;
  }

  /** Load a file from this device and share it with everyone. */
  async load(file: File): Promise<void> {
    if (!this.canControl) return this.state.sayHeld();
    if (file.size > MAX_TRACK_BYTES) {
      toast({ kind: 'warn', title: t('File too large'), body: t('Backing tracks can be up to 100 MB.') });
      return;
    }
    if (!/^audio\//.test(file.type) && !AUDIO_EXT.test(file.name)) {
      toast({ kind: 'warn', title: t('Not an audio file'), body: t('Choose an MP3, WAV, FLAC, M4A or OGG file.') });
      return;
    }
    engine.ensure();
    const load = ++this.loads;
    // before anyone is sent it
    let length: number | null;
    try {
      // (a file kept online, or on another computer, comes slowly: its length is looked at again once it is here)
      length = await Promise.race([lengthOf(file), wait(LENGTH_WAIT_MS).then(() => null)]);
    } catch (e) {
      log('backing track', e);
      // (what was there stays)
      if (load === this.loads) sayUnreadable(file.name);
      return;
    }
    if (tooLong(length)) return sayTooLong();
    // another one was chosen meanwhile, or the lesson is over
    if (load !== this.loads || !this.canControl) return;
    const before = this.asItIs();
    const id = newId();
    // (chosen again while it opens: what was there before the first of them is the way back)
    const opening = before?.was.id === this.loadedHere && !this.files.doc.peek();
    if (!opening) this.replaced = before;
    this.loadedHere = id;
    this.files.give({ id, name: shortName(file.name), size: file.size, mime: file.type, blob: file });
    this.state.change({
      ...noTrack(),
      id,
      owner: this.host.selfId(),
      anchor: performance.now(),
      ref: this.host.selfId(),
    });
    this.files.share();
    // (somebody had set it up: the wrong file chosen must not cost them that)
    if (before && (before.was.rate !== 1 || before.was.semis || before.was.loop)) this.offerBack(before);
  }

  /** Take the track away, for everyone. (With one press, and its speed, key and loop with it: it can be had back as it
   * was, where it was.) */
  remove(): void {
    const before = this.asItIs();
    if (before && this.takeAway()) this.offerBack(before);
  }

  private takeAway(): boolean {
    if (!this.state.change({ ...noTrack(), ref: this.host.selfId() })) return false;
    this.files.want(null);
    return true;
  }

  /** The track as it is here, paused. (With its file, as with a score.) */
  private asItIs(): Kept | null {
    const { ver: _, by: _by, run: _run, ...now } = { ...this.shared.peek(), ...this.here() };
    const { id } = now;
    const file = this.files.file.peek();
    return id ? { was: { ...now, id, playing: false, countIn: null }, file: file?.id === id ? file : null } : null;
  }

  private offerBack(kept: Kept): void {
    this.state.offerBack(kept.was.id, t('The track was removed'), () => {
      // (also when another one was loaded since: somebody may be playing along with that one by now)
      const before = this.asItIs();
      this.bringBack(kept);
      if (before) this.offerBack(before);
    });
  }

  private bringBack({ was, file }: Kept): void {
    if (file) this.files.give(file);
    else this.files.want(was.id);
    this.state.change({ ...was, anchor: performance.now() });
    this.files.shareBack();
  }

  /** The button, and Space: Play, or Pause. */
  toggle(): void {
    if (this.state.pressedAsWell()) return;
    if (this.shared.peek().playing) this.pause();
    else this.play();
  }

  play(): void {
    const s = this.shared.peek();
    // (it is still being opened here: whoever presses Play would join it in the middle, without the count-in)
    if (!s.id || s.playing || !this.canControl || !this.files.doc.peek()) return;
    const dur = this.duration.peek();
    // from the start again once at the end
    const from = dur > 0 && s.pos >= dur - 0.05 ? (s.loop?.a ?? 0) : s.pos;
    // a count-in: one bar at the metronome's tempo, then the track. (While the metronome runs, one of its bars)
    const { beats, bpm } = this.metronome().shared.peek();
    const countIn = settings.peek().metronome.countIn
      ? { beats: Math.max(1, Math.min(12, beats)), bpm: clampBpm(bpm) }
      : null;
    const bar = countIn ? (countIn.beats * 60000) / countIn.bpm : 0;
    // whoever presses Play is about to sing or play along: the others hear the track in time with them (or with whom
    // they chose by hand)
    const first = this.firstMoment() + bar;
    const one = countIn && this.metronome().barAfter(first);
    // (twelve very slow beats: not further ahead than a message can say)
    const anchor = one && one < performance.now() + MAX_LEAD_MS ? one : first;
    this.change({ playing: true, pos: from, anchor, ref: this.leader(), countIn });
  }

  /** When a start given now begins: in time for everyone, and for this side's own ears (headphones that play late would
   * miss the first notes). */
  private firstMoment(): number {
    return Math.max(performance.now() + LEAD_MS, (this.files.doc.peek()?.earliest() ?? 0) + 20);
  }

  pause(): void {
    const s = this.shared.peek();
    if (!s.playing) return;
    const now = performance.now();
    this.change({ playing: false, pos: Math.max(0, timelinePos(this.timeline(s), now)), anchor: now });
  }

  /** Pause and back to the start (of the loop, when there is one). */
  stop(): void {
    this.change({ playing: false, pos: this.shared.peek().loop?.a ?? 0, anchor: performance.now() });
  }

  seek(pos: number): void {
    const s = this.shared.peek();
    const dur = this.duration.peek();
    const p = Math.max(0, dur > 0 ? Math.min(pos, dur) : pos);
    this.change({ pos: p, anchor: s.playing ? this.firstMoment() : performance.now() });
  }

  setRate(rate: number): void {
    if (rate > 0.2 && rate <= 4) this.change({ ...this.here(), rate });
  }

  setSemitones(semis: number): void {
    this.change({ ...this.here(), semis: clampSemis(semis) });
  }

  setLoop(loop: Loop | null): void {
    this.change({ ...this.here(), loop: cleanLoop(loop, this.duration.peek()) });
  }

  /** Who plays or sings along (the others hear the track in time with them): now, and whenever this side starts it. */
  setReference(id: string): void {
    if (!this.canControl) return;
    this.chosen.value = id;
    if (this.shared.peek().playing) this.change({ ...this.here(), ref: id });
  }

  private leader(): string {
    return startsWith(this.chosen.peek(), this.host.peers(), this.host.selfId());
  }

  /** This side's volume (not shared). */
  setVolume(v: number): void {
    const vol = Math.max(0, Math.min(1, v));
    update({ backingVolume: vol });
    this.applyVolume();
  }

  /** The position now, as the base of a change that keeps playing from there (or keeps waiting to start). */
  private here(): Partial<Transport> {
    const s = this.shared.peek();
    const now = performance.now();
    if (s.playing && s.anchor > now) return { pos: s.pos, anchor: s.anchor, countIn: s.countIn };
    return { pos: timelinePos(this.timeline(s), now), anchor: now };
  }

  private change(patch: Partial<Transport>): void {
    if (!this.shared.peek().id) return;
    // a count-in belongs to the Play that asked for it: what stops or moves the track ends it
    if (this.state.change({ countIn: null, ...patch })) this.reconcile();
  }

  // =========================================================================================== messages

  private write(s: Shared): Record<string, unknown> {
    const { id, owner, playing, rate, semis, loop, ref, countIn } = s;
    return {
      id,
      owner,
      playing,
      ...leaving(this.timeline(s)),
      rate,
      semis,
      loop,
      ref,
      countIn,
      // whoever has not got it asks someone who has
      has: this.files.has(id),
    };
  }

  private read(msg: Record<string, unknown>, from: string): Transport | null {
    const id = msg.id === null ? null : typeof msg.id === 'string' ? msg.id.slice(0, 40) : undefined;
    if (id === undefined) return null;
    const rate = Number(msg.rate);
    const pos = Number(msg.pos);
    const loop = msg.loop as Loop | null;
    return {
      id,
      owner: typeof msg.owner === 'string' ? msg.owner : from,
      playing: msg.playing === true,
      pos: Number.isFinite(pos) && pos >= 0 ? pos : 0,
      anchor: arriving(msg.lead, sentAgo(this.host.peers(), from, msg)),
      rate: rate > 0.2 && rate <= 4 ? rate : 1,
      semis: clampSemis(Number(msg.semis)),
      loop: loop && typeof loop === 'object' ? cleanLoop({ a: Number(loop.a), b: Number(loop.b) }, 0) : null,
      ref: typeof msg.ref === 'string' ? msg.ref : String(msg.by),
      countIn: validCountIn(msg.countIn),
    };
  }

  /** A transport message from someone. */
  onControl(from: string, msg: Record<string, unknown>): void {
    if (msg.t === 'bt-at') return this.onReport(from, msg);
    const was = this.state.receive(from, msg);
    const s = this.shared.peek();
    if (was) {
      // (nothing to say of one that never got here)
      if (this.files.has(was.id) && !s.id) {
        const name = this.state.nameOf(s.by) || this.state.nameOf(from);
        this.host.note(t('{name} removed the backing track', { name }));
      }
      this.files.want(s.id);
    }
    this.files.told(from, typeof msg.id === 'string' ? msg.id : null, msg.has === true);
    if (was) return this.reconcile();
    const theirs = this.state.theirs(from, msg);
    // It does not open here (or is still on its way): this side cannot know when it ends. The others say so (of the same
    // version: pressing Pause makes another one). Without that it would play here for ever, and the metronome with it.
    if (s.playing && !this.files.doc.peek() && theirs && !theirs.playing)
      return this.state.settle({ playing: false, pos: theirs.pos, anchor: performance.now() });
    if (!aloneHere(this.timeline(s), theirs)) return;
    this.state.settle({ playing: false, pos: this.duration.peek(), anchor: performance.now() });
    this.reconcile();
  }

  /** The reference says where its track is: the timeline follows it (its track is the one in time). */
  private onReport(from: string, msg: Record<string, unknown>): void {
    const s = this.shared.peek();
    if (!s.playing || s.ref !== from || msg.id !== s.id || !this.state.isCurrent(msg)) return;
    const pos = Number(msg.pos);
    const way = wayFrom(this.host.peers(), from);
    if (!Number.isFinite(pos) || pos < 0 || way === null) return;
    const now = performance.now();
    const tl = this.timeline(s);
    const ahead = (past(timelinePos(tl, now), pos, s.loop) / s.rate) * 1000;
    const off = this.reports.take(this.state.which, ahead, way, FOLLOW_MS, Number(msg.later) || 0);
    if (off) this.state.settle(putOff(tl, off, pos + (way / 1000) * s.rate, now));
  }

  /** Someone joined, or connected again: they get where the track is (and ask for the file, if they lack it). */
  onConnected(id: string): void {
    this.files.connected(id);
    this.state.tell(id);
  }

  /** They said who they are, on a new connection. */
  introduced(id: string): void {
    this.files.introduced(id);
  }

  /** Said again, to everyone (see shared-state.ts). */
  tell(): void {
    this.state.tell();
  }

  // =========================================================================================== the file

  onNeed(from: string, id: string): void {
    this.files.asked(from, id);
  }

  receiving(from: string, meta: TrackMeta): void {
    this.files.receiving(from, meta);
  }

  progress(from: string, progress: number): void {
    this.files.progress(from, progress);
  }

  /** A track arrived complete (or not: null). */
  received(from: string, meta: TrackMeta, blob: Blob | null): void {
    this.files.received(from, meta, blob);
  }

  peerGone(id: string): void {
    this.files.peerGone(id);
  }

  private arrived(f: HeldFile, from: string): void {
    // the others know that this side has it too
    this.state.tell();
    // said once, by the name of who chose it (whoever happened to send it to someone who joined later)
    const { owner } = this.shared.peek();
    const name = this.state.nameOf(owner || from);
    if (!name) return;
    // (once it opened, or did not, a message says that it is there)
    this.host.note(t('{name} shared a backing track: {file}', { name, file: f.name }), true);
    this.from = { id: f.id, name };
  }

  /** It opened: kept in this device's library, for the next time, and said to whoever was sent it. */
  private playable(): void {
    this.missed = 0;
    this.replaced = null;
    const f = this.files.file.peek()!;
    void keep('track', f.name, f.blob);
    const name = this.from?.id === f.id && this.from.name;
    this.from = null;
    if (!name) return;
    toast({
      kind: 'info',
      title: t('Backing track from {name}', { name }),
      body: t('{file} plays here in time with the lesson. Set your own volume in the player.', { file: f.name }),
    });
  }

  private async open(f: HeldFile): Promise<StretchPlayer> {
    const ctx = engine.ensure();
    if (!ctx || !engine.trackBus) throw new Error('no audio engine');
    if (tooLong(await lengthOf(f.blob))) throw new TooLong();
    return StretchPlayer.create(ctx, await f.blob.arrayBuffer(), engine.trackBus);
  }

  /** how often in a row the player could not be downloaded */
  private missed = 0;

  /** It could not be opened for want of the player: once more, now. */
  retry(): void {
    if (this.failed.peek() instanceof NotLoaded) this.files.retry();
  }

  private cannotPlay(f: HeldFile, e: unknown): void {
    if (e instanceof NotLoaded) {
      log('backing track', e);
      setTimeout(() => this.retry(), Math.min(LOAD_AGAIN_MAX_MS, LOAD_AGAIN_MS * 2 ** this.missed));
      if (!this.missed++)
        toast({
          kind: 'warn',
          title: t('{file} cannot be opened yet', { file: f.name }),
          body: t('A part of the app could not be downloaded. Check the internet connection, or reload the page.'),
        });
      return;
    }
    if (e instanceof TooLong) sayTooLong();
    else if (isUnreadable(e)) sayUnreadable(f.name);
    else {
      console.warn('[sonora] backing track', e);
      toast({
        kind: 'warn',
        title: t('This browser cannot play {file}', { file: f.name }),
        body: t('Try an MP3 or WAV file.'),
      });
    }
    // Nobody plays along with a track that whoever chose it cannot hear: the one that was there is there again. (A slow
    // stick, and it is known only now that the file is an hour long, or cannot be read.)
    if (this.loadedHere !== f.id || this.shared.peek().id !== f.id) return;
    const { replaced } = this;
    this.replaced = null;
    if (replaced && this.canControl) this.bringBack(replaced);
    else this.takeAway();
  }

  private closed(): void {
    this.noCountIn();
    this.planned = '';
    this.position.value = 0;
    this.sounding.value = false;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Leaving the lesson: nothing is kept. */
  clear(): void {
    this.loads++;
    this.replaced = null;
    this.files.clear();
    this.state.clear();
  }

  // =========================================================================================== playing

  private timeline(s: Transport): Timeline {
    return {
      playing: s.playing,
      pos: s.pos,
      anchor: s.anchor,
      rate: s.rate,
      loop: s.loop,
      duration: this.duration.peek(),
    };
  }

  /** Bring this side's track to where it should be now. */
  private reconcile(): void {
    const p = this.files.doc.peek();
    const s = this.shared.peek();
    if (!p || !this.files.has(s.id)) return;
    const now = performance.now();
    // how long the reference's sound takes to reach this side's ears (src/app/sync.ts)
    const isRef = s.ref === this.host.selfId();
    const delay = isRef || s.playing ? this.later.follow(this.host.peers(), this.host.selfId(), s.ref) : 0;
    const target = localTarget(this.timeline(s), now, delay);

    if (!s.playing || target.ended) {
      p.stop();
      this.noCountIn();
      this.planned = '';
      this.sounding.value = false;
      this.position.value = target.pos;
      // at the end: everyone stops by themselves, at the start of the next play
      if (target.ended && s.playing) this.state.settle({ playing: false, pos: target.pos, anchor: now });
      return;
    }
    const heard = p.positionAt(now);
    const cur = p.current;
    // a command (play, seek, speed, key, loop): scheduled as soon as the player can, on the timeline
    if (!cur || heard === null || this.planned !== this.state.which) {
      this.position.value = target.pos;
      return this.plan(p, s, delay);
    }
    this.position.value = heard;
    this.sounding.value = p.playing;
    // not heard yet (scheduled a moment ahead, as the player needs): nothing to correct, nothing to report
    // (reporting the waiting position as playing would put the others' tracks late)
    if (target.wait > 0 || p.toPerf(cur.at) > now) return;
    const c = correction(past(target.pos, heard, s.loop), s.rate);
    if (c.seek) return this.plan(p, s, delay);
    // a little faster or slower for a moment (or back to the speed), from where it is
    if (Math.abs(c.rate - cur.rate) > 1e-4) {
      const at = p.earliest();
      p.play(at, p.positionAt(at) ?? target.pos, c.rate, s.semis, s.loop);
    }
    // the reference: where its track is heard, to everyone
    if (isRef) this.state.report({ id: s.id, pos: heard });
  }

  /** Schedule the track on the timeline: heard from the first moment the player can, or when it starts here. */
  private plan(p: StretchPlayer, s: Shared, delay: number): void {
    const tl = this.timeline(s);
    const now = performance.now();
    const at = Math.max(p.earliest(), now + localTarget(tl, now, delay).wait);
    p.play(at, localTarget(tl, at, delay).pos, s.rate, s.semis, s.loop);
    this.planned = this.state.which;
    this.sounding.value = true;
    this.noCountIn();
    // (whoever comes in the middle of the piece has nothing to count in)
    if (s.countIn && localTarget(tl, now, delay).wait > 0) this.countIn(s.countIn, at);
  }

  private noCountIn(): void {
    this.clicks?.cancel();
    this.metronome().leaveOut();
  }

  /** The count-in's clicks, heard here before the track starts at `at` (those still ahead). */
  private countIn(c: { beats: number; bpm: number }, at: number): void {
    const ctx = engine.ctx;
    // (sound asleep until a tap: they would all come then, late)
    if (!ctx || !engine.trackBus || ctx.state !== 'running') return;
    if (!this.clicks) this.clicks = new ClickVoice(ctx, engine.trackBus);
    const v = settings.peek().metronome.volume;
    this.clicks.setVolume(v * v);
    const beat = 60000 / c.bpm;
    this.metronome().leaveOut(at - c.beats * beat, at);
    // (what the audio thread has made is on its way to the ears, and not given again)
    const from = soonest(ctx);
    for (let k = c.beats; k >= 1; k--) {
      const when = at - k * beat;
      if (when < from) continue;
      this.clicks.play(k === c.beats ? 'bar' : 'beat', ctxTimeAt(ctx, when));
    }
  }

  private applyVolume(): void {
    const v = settings.peek().backingVolume;
    // a perceived volume: the slider's middle is about −12 dB
    this.files.doc.peek()?.setVolume(v * v);
  }

  /** For tests: where this side's track is heard at a moment of the shared wall clock (ms since 1970), or null. */
  heardAt(epochMs: number): number | null {
    return this.files.doc.peek()?.positionAt(epochMs - performance.timeOrigin) ?? null;
  }
}

const clampSemis = (v: number): number =>
  Number.isFinite(v) ? Math.max(-MAX_SEMITONES, Math.min(MAX_SEMITONES, Math.round(v))) : 0;

/** The file itself is not there any more, or not on this device: nothing is wrong with what is in it. */
const isUnreadable = (e: unknown): boolean =>
  e instanceof DOMException && (e.name === 'NotReadableError' || e.name === 'NotFoundError');

const sayUnreadable = (name: string): void =>
  void toast({
    kind: 'warn',
    title: t('{file} cannot be read', { file: shortName(name) }),
    body: t(
      'Is it still where it was? A file kept online (iCloud, OneDrive, Google Drive) has to be downloaded to this device first.',
    ),
  });

const tooLong = (seconds: number | null): boolean => seconds !== null && seconds > MAX_TRACK_MINUTES * 60;

function sayTooLong(): void {
  toast({
    kind: 'warn',
    title: t('This track is too long'),
    body: tooLongText(),
  });
}
export const tooLongText = () =>
  t('It plays from memory: on this device, a track can be up to {n} minutes.', { n: MAX_TRACK_MINUTES });

/** A count-in from a message: a bar of 1 to 12 beats at a sensible tempo, or none. */
function validCountIn(v: unknown): { beats: number; bpm: number } | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as { beats?: unknown; bpm?: unknown };
  const beats = Math.round(Number(o.beats));
  const bpm = Number(o.bpm);
  if (!(beats >= 1 && beats <= 12) || !Number.isFinite(bpm)) return null;
  return { beats, bpm: clampBpm(bpm) };
}
