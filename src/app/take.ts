// One recording of the lesson while it is made: the picture drawn as the lesson looks (src/media/compositor.ts), the
// sound of everything this device hears mixed with its own microphone (the others, the built-in piano, the backing
// track and the metronome), and, when chosen, each person's sound on its own. MediaRecorder encodes them; each second
// goes straight into this browser's storage (src/media/recstore.ts). Who starts and stops it, and what happens to the
// files: src/app/recorder.ts.

import { effect } from '@preact/signals';
import { Compositor, type CompSource } from '../media/compositor.ts';
import { holdLive, newLessonId, RecWriter, within, type RecMeta } from '../media/recstore.ts';
import type { PeerView } from './participants.ts';
import { t } from './i18n.ts';
import { log } from './log.ts';

/** What a recording is made of (the session in the app). */
export interface TakeHost {
  selfId(): string;
  selfName(): string;
  peers(): PeerView[];
  /** this side's camera, its second picture (a shared screen or a second camera), and the sound it sends */
  camera(): MediaStreamTrack | null;
  extra(): { track: MediaStreamTrack; kind: 'screen' | 'camera' } | null;
  mic(): MediaStreamTrack | null;
  /** this side's shared screen's sound, when it does not already play through the engine */
  screenSound(): MediaStreamTrack | null;
  /** the audio context and what it plays besides the others' sound (the piano; the track and metronome) */
  context(): AudioContext | null;
  localSources(): AudioNode[];
}

export const QUALITY = {
  '720p': { w: 1280, h: 720, video: 2_500_000 },
  '1080p': { w: 1920, h: 1080, video: 5_000_000 },
} as const;
const AUDIO_BPS = 160_000;
const VOICE_BPS = 128_000;
const FPS = 30;
export const SLICE_MS = 1000;
/** an encoder that has not given its last piece after this will not */
const LAST_PIECE_MS = 5000;

/**
 * The best format this browser records in. MP4 with H.264 and Opus first (H.264 plays everywhere; Opus is the
 * sound encoder every browser has, the same as in WebM); WebM next; MP4 with AAC last (Safari's only one: the AAC
 * path of other browsers once wrote files without their sound).
 */
export function pickMime(audioOnly = false): string {
  const can = (m: string) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(m);
  const list = audioOnly
    ? ['audio/webm;codecs=opus', 'audio/mp4;codecs=opus', 'audio/mp4;codecs=mp4a.40.2', 'audio/mp4', 'audio/webm']
    : [
        'video/mp4;codecs=avc1.640028,opus',
        'video/mp4;codecs=avc1,opus',
        'video/webm;codecs=vp9,opus',
        'video/webm;codecs=vp8,opus',
        'video/webm',
        'video/mp4;codecs=avc1.640028,mp4a.40.2',
        'video/mp4;codecs=avc1,mp4a.40.2',
        'video/mp4',
      ];
  return list.find(can) ?? '';
}

export interface TakeOptions {
  quality: keyof typeof QUALITY;
  /** each person's sound in a file of its own too */
  voices: boolean;
  /** a large picture besides the cameras (the shared score) */
  sheet(): HTMLCanvasElement | null;
  /** the disk is full: does anything else go? */
  room(): Promise<boolean>;
  /** it cannot go on: the storage is full, or the encoder stopped by itself */
  onend(why: 'full' | 'died'): void;
}

/** One file being recorded. */
interface Track {
  rec: MediaRecorder;
  writer: RecWriter;
  /** performance.now() when it began, and how long it is (ms), once stopped */
  begun: number;
  length: number | null;
  stopped: Promise<void>;
}

interface Person {
  id: string;
  name: string;
}

export class Take {
  readonly started = Date.now();
  readonly id = newLessonId(this.started);
  /** other tabs know that it is being made */
  private readonly letGo = holdLive(this.id);
  private readonly writers: RecWriter[] = [];
  private main: Track | null = null;
  /** each person's own (null: this browser could not) */
  private voices = new Map<string, { into: AudioNode; track: Track } | null>();
  private comp: Compositor | null = null;
  private ctx: AudioContext | null = null;
  private mix: MediaStreamAudioDestinationNode | null = null;
  /** silence, into every file: a person's own goes on while they are muted or away, and stays in time */
  private silence: ConstantSourceNode | null = null;
  private feeds = new Map<string, { node: AudioNode; into: AudioNode[]; key: unknown }>();
  private videos = new Map<MediaStream | MediaStreamTrack, HTMLVideoElement>();
  private videoHost: HTMLElement | null = null;
  private unfollow: (() => void) | null = null;
  private ending = false;
  /** why it cannot go on (null: it does) */
  over: 'full' | 'died' | null = null;

  private constructor(
    private host: TakeHost,
    private o: TakeOptions,
  ) {}

  /** Start one (it fails, leaving nothing behind, when this browser or its storage cannot). */
  static async start(host: TakeHost, o: TakeOptions): Promise<Take> {
    const take = new Take(host, o);
    try {
      await take.begin();
      return take;
    } catch (e) {
      await take.discard();
      throw e;
    }
  }

  private async begin(): Promise<void> {
    const ctx = this.host.context();
    const mime = pickMime();
    if (!ctx || !mime) throw new Error('this browser cannot record');
    const q = QUALITY[this.o.quality];
    this.ctx = ctx;
    this.mix = ctx.createMediaStreamDestination();
    this.mix.channelCount = 2;
    this.silence = ctx.createConstantSource();
    this.silence.offset.value = 0;
    this.silence.connect(this.mix);
    this.silence.start();
    const writer = this.file({ id: this.id, started: this.started, mime, kind: 'lesson', done: false });
    writer.onfail = () => this.cannotGoOn('full');
    await writer.open();
    // the picture's own frame rate, whatever the tab does: started before the recorder takes its first frame
    this.comp = new Compositor(q.w, q.h, FPS, () => this.pictures());
    this.comp.start();
    this.main = this.record(
      new MediaStream([...this.comp.stream.getVideoTracks(), ...this.mix.stream.getAudioTracks()]),
      writer,
      {
        videoBitsPerSecond: q.video,
        audioBitsPerSecond: AUDIO_BPS,
        // a keyframe every second: an MP4 is written a keyframe at a time, and an interruption loses at most that
        videoKeyFrameIntervalDuration: 1000,
      } as MediaRecorderOptions,
    );
    void this.main.stopped.then(() => this.cannotGoOn('died'));
    // the others come and go, the microphone changes: the mix and the voices follow
    this.unfollow = effect(() => this.wireSound());
  }

  /** How long so far (ms), and how much is stored. */
  get elapsed(): number {
    return this.main ? performance.now() - this.main.begun : 0;
  }
  get bytes(): number {
    return this.tracks().reduce((n, x) => n + x.writer.bytes, 0);
  }

  /** Note the length so far: what an interrupted recording is known to last. */
  note(): void {
    const now = performance.now();
    for (const x of this.tracks()) x.writer.note(Math.round(x.length ?? now - x.begun));
  }

  /** Stop it, for good: the files, the video first. Never fails, nor waits for ever. */
  async close(): Promise<RecWriter[]> {
    this.ending = true;
    const tracks = this.tracks();
    for (const x of tracks) halt(x);
    this.unfollow?.();
    this.unfollow = null;
    await Promise.all(tracks.map((x) => within(LAST_PIECE_MS, x.stopped)));
    this.dismantle();
    await Promise.all(tracks.map((x) => x.writer.close(Math.round(x.length!))));
    return tracks.map((x) => x.writer);
  }

  /** It is over and its files are saved, or kept as interrupted: the other tabs may see it. */
  release(): void {
    this.letGo();
  }

  /** It came to nothing: no trace of it. */
  async discard(): Promise<void> {
    this.ending = true;
    for (const x of this.tracks()) halt(x);
    this.dismantle();
    await Promise.all(this.writers.map((w) => w.discard()));
    this.letGo();
  }

  private file(meta: RecMeta): RecWriter {
    const w = new RecWriter(meta, () => this.o.room());
    this.writers.push(w);
    return w;
  }

  private tracks(): Track[] {
    const voices = [...this.voices.values()].flatMap((v) => (v ? [v.track] : []));
    return this.main ? [this.main, ...voices] : voices;
  }

  private cannotGoOn(why: 'full' | 'died'): void {
    if (this.ending || this.over) return;
    this.over = why;
    this.o.onend(why);
  }

  private record(stream: MediaStream, writer: RecWriter, opts: MediaRecorderOptions): Track {
    const rec = new MediaRecorder(stream, { mimeType: writer.meta.mime, ...opts });
    const x: Track = { rec, writer, begun: 0, length: null, stopped: Promise.resolve() };
    x.stopped = new Promise((resolve) => {
      rec.onstop = () => resolve();
    });
    rec.ondataavailable = (e) => writer.write(e.data);
    rec.onerror = (e) => {
      log('recorder error', e);
      halt(x);
    };
    rec.start(SLICE_MS);
    x.begun = performance.now();
    return x;
  }

  private dismantle(): void {
    this.unfollow?.();
    this.unfollow = null;
    this.comp?.stop();
    this.comp = null;
    for (const k of [...this.feeds.keys()]) this.unplug(k);
    try {
      this.silence?.stop();
      this.silence?.disconnect();
    } catch {
      // never started
    }
    this.silence = null;
    this.mix = null;
    for (const el of this.videos.values()) drop(el);
    this.videos.clear();
    this.videoHost?.remove();
    this.videoHost = null;
  }

  // =========================================================================================== the sound

  /** The mix: this side's microphone, the others' sound, the piano, the track and the metronome; and each person's
   * own sound into their own file. */
  private wireSound(): void {
    const { ctx, mix } = this;
    if (!ctx || !mix || this.ending) return;
    const want = new Map<string, { key: unknown; make(): AudioNode; who?: Person }>();
    const stream = (key: string, s: MediaStream | null, who?: Person, same: unknown = s) => {
      if (s?.getAudioTracks().length) want.set(key, { key: same, make: () => ctx.createMediaStreamSource(s), who });
    };
    const own = (key: string, tr: MediaStreamTrack | null, who?: Person) => {
      if (tr?.readyState === 'live') stream(key, new MediaStream([tr]), who, tr);
    };
    own('self', this.host.mic(), { id: this.host.selfId(), name: this.host.selfName() });
    own('self:screen', this.host.screenSound());
    for (const p of this.host.peers()) {
      // (a phone used as someone's camera says nothing: no silent file of its own)
      stream(p.id, p.audio, p.info.of ? undefined : { id: p.id, name: p.info.name });
      // what their shared screen plays
      stream(`${p.id}:screen`, p.remote?.screenSound ? p.screenAudio : null);
    }
    this.host.localSources().forEach((n, i) => want.set(`local${i}`, { key: n, make: () => n }));

    for (const [k, f] of this.feeds) if (want.get(k)?.key !== f.key) this.unplug(k);
    for (const [k, w] of want) {
      if (this.feeds.has(k)) continue;
      const node = w.make();
      const voice = w.who && this.o.voices ? this.voiceOf(w.who) : null;
      const into = voice ? [mix, voice] : [mix];
      for (const x of into) node.connect(x);
      this.feeds.set(k, { node, into, key: w.key });
    }
  }

  private unplug(key: string): void {
    const f = this.feeds.get(key);
    this.feeds.delete(key);
    // (from the recording only: the piano and the track go on to the speakers)
    for (const x of f?.into ?? []) {
      try {
        f!.node.disconnect(x);
      } catch {
        // already
      }
    }
  }

  /** The way into someone's own file, started the first time they are heard: one file each, to the end. */
  private voiceOf(who: Person): AudioNode | null {
    const known = this.voices.get(who.id);
    if (known !== undefined) return known?.into ?? null;
    this.voices.set(who.id, null);
    const mime = pickMime(true);
    if (!mime) return null;
    try {
      const into = this.ctx!.createMediaStreamDestination();
      this.silence!.connect(into);
      const writer = this.file({
        id: `${this.id}-v${this.voices.size}`,
        started: this.started,
        mime,
        kind: 'voice',
        name: who.name,
        done: false,
        offsetMs: Math.round(this.elapsed),
      });
      const track = this.record(into.stream, writer, { audioBitsPerSecond: VOICE_BPS });
      // (the video's own next piece says what is wrong with the storage)
      writer.onfail = () => halt(track);
      this.voices.set(who.id, { into, track });
      return into;
    } catch (e) {
      log('voice recording failed', e);
      return null;
    }
  }

  // =========================================================================================== the picture

  /** What the picture shows: the score, the others and what they share, then this side. (Large is the score, as on
   * screen, or else what is shared.) */
  private pictures(): CompSource[] {
    const out: CompSource[] = [];
    const sheet = this.o.sheet();
    if (sheet) out.push({ el: sheet, label: '', main: true });
    const used = new Set<MediaStream | MediaStreamTrack>();
    const peers = this.host.peers().filter((p) => p.link === 'connected' || p.link === 'reconnecting');
    for (const p of peers) {
      if (p.remote?.extra && p.extra) {
        used.add(p.extra);
        const { name } = p.info;
        const label = p.remote.extra === 'camera' ? `${name} · ${t('second camera')}` : t("{name}'s screen", { name });
        out.push({ el: this.video(p.extra), label, main: true });
      }
      const cam = p.video && p.remote?.cam !== false ? p.video : null;
      if (cam) used.add(cam);
      // a phone used as someone's camera: only when it shows something
      if (p.info.of && !cam) continue;
      out.push({
        el: cam ? this.video(cam) : null,
        of: p.id,
        label: p.info.of ? `${p.info.name} · ${t('phone')}` : p.info.name,
        color: roleColor(p.info.role),
      });
    }
    const extra = this.host.extra();
    if (extra) {
      used.add(extra.track);
      out.push({ el: this.video(extra.track), label: extra.kind === 'screen' ? t('Your screen') : '', main: true });
    }
    const cam = this.host.camera();
    if (cam) used.add(cam);
    out.push({
      el: cam ? this.video(cam) : null,
      of: 'me',
      // as the others see it, not mirrored as in one's own preview: a score or a word held up reads right
      label: this.host.selfName(),
      color: '#f5b544',
    });
    for (const [k, el] of this.videos) {
      if (used.has(k)) continue;
      drop(el);
      this.videos.delete(k);
    }
    return out;
  }

  /** A playing (hidden) video element for a stream or track: what the compositor draws from. */
  private video(src: MediaStream | MediaStreamTrack): HTMLVideoElement {
    let el = this.videos.get(src);
    if (!el) {
      if (!this.videoHost) {
        // in the page but out of sight: a detached or hidden element may stop decoding frames
        this.videoHost = document.createElement('div');
        this.videoHost.style.cssText =
          'position:fixed;left:0;top:0;width:2px;height:2px;overflow:hidden;opacity:0;pointer-events:none';
        this.videoHost.setAttribute('aria-hidden', 'true');
        document.body.appendChild(this.videoHost);
      }
      el = document.createElement('video');
      el.muted = true;
      el.autoplay = true;
      el.playsInline = true;
      el.srcObject = src instanceof MediaStream ? src : new MediaStream([src]);
      this.videoHost.appendChild(el);
      void el.play().catch(() => {});
      this.videos.set(src, el);
    }
    return el;
  }
}

/** Stop its encoder (its last piece comes then). */
function halt(x: Track): void {
  x.length ??= performance.now() - x.begun;
  try {
    if (x.rec.state !== 'inactive') x.rec.stop();
  } catch {
    // it stopped by itself
  }
}

function drop(el: HTMLVideoElement): void {
  el.srcObject = null;
  el.remove();
}

function roleColor(role: string): string {
  return role === 'observer' ? '#ab9dff' : '#52d6b4';
}
