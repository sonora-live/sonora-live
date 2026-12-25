// One recording of the lesson while it is made: the picture drawn as the lesson looks (src/media/compositor.ts), the
// sound of everything this device hears mixed with its own microphone (the others, what everyone plays over MIDI, the
// backing track and the metronome), and, when chosen, each person's sound on its own. MediaRecorder encodes them; each
// second goes straight into this browser's storage (src/media/recstore.ts). Who starts and stops it, and what happens to
// the files: src/app/recorder.ts.
//
// In time: one plays to what one hears. That left this page a moment before (the way to the ears, long with Bluetooth
// headphones), and one's own playing takes another to come in through the microphone. Laid on each other as they are here,
// one would always be late. So in the recording everything else waits for the microphone. (Not the others' pictures: they
// are a tenth of a second or so ahead of their sound, more with Bluetooth headphones. Music in time matters more than lips.)

import { effect } from '@preact/signals';
import { AAC_BPS, AAC_VIDEO, recordsAac } from '../media/aac.ts';
import { Compositor, type CompSource } from '../media/compositor.ts';
import { holdLive, newLessonId, RecWriter, within, type RecMeta } from '../media/recstore.ts';
import { nextLook, SoundClock } from '../media/sound-clock.ts';
import type { MidiTape } from '../midi/tape.ts';
import type { PeerView } from './participants.ts';
import { t } from './i18n.ts';
import { log } from './log.ts';
import { isAppleWebKit } from './platform.ts';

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
  /** its only sound is in one input of two: it belongs in the middle (as the others hear it) */
  oneSided(): boolean;
  /** the audio context, and the track and metronome it plays */
  context(): AudioContext | null;
  localSources(): AudioNode[];
  /** listen to what everyone plays over MIDI, from now on */
  tape(): Pick<MidiTape, 'pianos' | 'onInstrument' | 'close'>;
  /** how long sound takes from the instrument here into this page, and from this page to the ears here (ms) */
  delays(): { in: number; out: number };
}

export const QUALITY = {
  '720p': { w: 1280, h: 720, video: 2_500_000 },
  '1080p': { w: 1920, h: 1080, video: 5_000_000 },
} as const;
const OPUS_BPS = 160_000;
const VOICE_BPS = 128_000;
/** the delays changed for good (another output): by more than this (ms), as the middle one of this many looks says. (The
 * browser's own figures wobble, and each correction is a small jump in the sound) */
const DELAY_STEP_MS = 15;
const DELAY_LOOKS = 3;
const MAX_DELAY_MS = 700;
const FPS = 30;
export const SLICE_MS = 1000;
/** an encoder that has not given its last piece after this will not */
const LAST_PIECE_MS = 5000;

const AAC_AUDIO = ['audio/mp4;codecs=mp4a.40.2', 'audio/mp4'];
/**
 * The best format this browser records in, for whoever gets the file. MP4 with H.264 and AAC plays everywhere, and a voice
 * in AAC is what every sound editor opens; `aac`: tried, it works (src/media/aac.ts). Next, H.264 with Opus, the sound
 * encoder every browser has; WebM; and AAC untried, before nothing at all.
 */
export function pickMime(audioOnly = false, aac = false): string {
  const can = (m: string) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(m);
  const best = audioOnly ? AAC_AUDIO : AAC_VIDEO;
  const others = audioOnly
    ? ['audio/webm;codecs=opus', 'audio/mp4;codecs=opus', 'audio/webm']
    : [
        'video/mp4;codecs=avc1.640028,opus',
        'video/mp4;codecs=avc1,opus',
        'video/webm;codecs=vp9,opus',
        'video/webm;codecs=vp8,opus',
        'video/webm',
        'video/mp4',
      ];
  return (aac ? [...best, ...others] : [...others, ...best]).find(can) ?? '';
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

/** Safari times the pictures by the sound, so that both stand still together: since 18.4, which was also the first to write
 * WebM. Before that it counts the sound and times the pictures by the clock, as Chrome does with AAC. */
const picturesFollow = () => isAppleWebKit() && MediaRecorder.isTypeSupported('video/webm');

/** One file being recorded. */
interface Track {
  rec: MediaRecorder;
  writer: RecWriter;
  /** performance.now() when it began, the audio context's time then (ms), and how long it is (ms), once stopped */
  begun: number;
  sound: number;
  length: number | null;
  stopped: Promise<void>;
}

interface Person {
  id: string;
  name: string;
}

/** A sound on its way into the recording. */
interface Feed {
  /** what sounds, and what it goes through first */
  node: AudioNode;
  through: AudioNode[];
  into: AudioNode[];
  /** another one: plugged in anew */
  key: unknown;
  /** it waits for the microphone */
  wait: { node: DelayNode; as: 'played' | 'heard' } | null;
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
  /** whose own file is missing or ends early, though the recording went on */
  readonly cut = new Set<string>();
  private comp: Compositor | null = null;
  private ctx: AudioContext | null = null;
  /** its sound is AAC; and the clock by which it is counted (null: it is timed like the pictures, or these are timed by it) */
  private aac = false;
  private clock: SoundClock | null = null;
  private looking: ReturnType<typeof setTimeout> | undefined;
  private mix: MediaStreamAudioDestinationNode | null = null;
  /** silence, into every file: a person's own goes on while they are muted or away, and stays in time */
  private silence: ConstantSourceNode | null = null;
  private tape: Pick<MidiTape, 'pianos' | 'onInstrument' | 'close'> | null = null;
  private feeds = new Map<string, Feed>();
  /** how long the sound of this device waits for its microphone (ms): what arrives here as it is played (one's own
   * MIDI, and the others' while the instrument here sounds it), and all that is heard first; and the last looks at what it should be */
  private waits = { played: 0, heard: 0 };
  private looks: { played: number; heard: number }[] = [];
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
    if (!ctx) throw new Error('no sound here');
    this.aac = await recordsAac(ctx);
    if (this.aac && !picturesFollow()) this.clock = new SoundClock();
    const mime = pickMime(false, this.aac);
    if (!mime) throw new Error('this browser cannot record');
    const q = QUALITY[this.o.quality];
    this.ctx = ctx;
    this.mix = ctx.createMediaStreamDestination();
    this.mix.channelCount = 2;
    this.silence = ctx.createConstantSource();
    this.silence.offset.value = 0;
    this.silence.connect(this.mix);
    this.silence.start();
    this.waits = this.look();
    this.tape = this.host.tape();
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
        audioBitsPerSecond: this.aac ? AAC_BPS : OPUS_BPS,
        // a keyframe every second: an MP4 is written a keyframe at a time, and an interruption loses at most that
        videoKeyFrameIntervalDuration: 1000,
      } as MediaRecorderOptions,
    );
    void this.main.stopped.then(() => this.cannotGoOn('died'));
    if (this.clock) this.lookAtClocks(this.clock);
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

  /** Do sound and picture still go by the same time? */
  private lookAtClocks(clock: SoundClock): void {
    clock.look(this.soundTime(), performance.now());
    this.looking = setTimeout(() => this.lookAtClocks(clock), nextLook());
  }
  private soundTime(): number {
    return (this.ctx?.currentTime ?? 0) * 1000;
  }

  /** Every few seconds: note the length so far (what an interrupted recording is known to last), and stay in time. */
  note(): void {
    this.keepTime();
    const now = performance.now();
    this.noteLate();
    for (const x of this.tracks()) x.writer.note(Math.round(x.length ?? now - x.begun));
  }
  private noteLate(): void {
    for (const { writer, sound } of this.tracks()) writer.meta.late = this.clock?.since(sound);
  }

  /** Stop it, for good: the files, the video first. Never fails, nor waits for ever. */
  async close(): Promise<RecWriter[]> {
    this.ending = true;
    const tracks = this.tracks();
    // (what ends all of it says so itself)
    if (!this.over)
      for (const { writer, length } of tracks) if (length !== null && writer.meta.name) this.cut.add(writer.meta.name);
    for (const x of tracks) halt(x);
    this.clock?.end();
    this.noteLate();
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
    const x: Track = { rec, writer, begun: 0, sound: 0, length: null, stopped: Promise.resolve() };
    x.stopped = new Promise((resolve) => {
      rec.onstop = () => {
        // (by itself, without an error)
        x.length ??= performance.now() - x.begun;
        resolve();
      };
    });
    rec.ondataavailable = (e) => writer.write(e.data);
    rec.onerror = (e) => {
      log('recorder error', e);
      halt(x);
    };
    rec.start(SLICE_MS);
    x.begun = performance.now();
    x.sound = this.soundTime();
    return x;
  }

  private dismantle(): void {
    clearTimeout(this.looking);
    this.unfollow?.();
    this.unfollow = null;
    this.comp?.stop();
    this.comp = null;
    for (const k of [...this.feeds.keys()]) this.unplug(k);
    this.tape?.close();
    this.tape = null;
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

  /** The mix: this side's microphone, the others' sound, everyone's MIDI, the track and the metronome; and each person's
   * own sound into their own file. */
  private wireSound(): void {
    const { ctx, mix } = this;
    if (!ctx || !mix || this.ending) return;
    type Want = { key: unknown; make(): AudioNode; who?: Person; waits?: 'played' | 'heard'; middle?: boolean };
    const want = new Map<string, Want>();
    const stream = (key: string, s: MediaStream | null, more: Partial<Want>) => {
      if (s?.getAudioTracks().length) want.set(key, { key: s, make: () => ctx.createMediaStreamSource(s), ...more });
    };
    const own = (key: string, tr: MediaStreamTrack | null, more: Partial<Want>) => {
      // (its stream only when it is needed: this is looked at with all statistics, and Chrome's track keeps every stream it was in)
      const make = () => ctx.createMediaStreamSource(new MediaStream([tr!]));
      if (tr?.readyState === 'live') want.set(key, { key: tr, make, ...more });
    };
    const me: Person = { id: this.host.selfId(), name: this.host.selfName() };
    const middle = this.host.oneSided();
    own(middle ? 'self:middle' : 'self', this.host.mic(), { who: me, middle });
    own('self:screen', this.host.screenSound(), { waits: 'heard' });
    const others = new Map<string, Person>();
    for (const p of this.host.peers()) {
      // (a phone used as someone's camera says nothing: no silent file of its own)
      if (!p.info.of) others.set(p.id, { id: p.id, name: p.info.name });
      stream(p.id, p.audio, { who: others.get(p.id), waits: 'heard' });
      // what their shared screen plays
      stream(`${p.id}:screen`, p.remote?.screenSound ? p.screenAudio : null, { waits: 'heard' });
    }
    for (const [id, piano] of this.tape?.pianos.value ?? []) {
      const sound = piano.output();
      const who = id === 'local' ? me : others.get(id);
      if (!who || !sound) continue;
      const waits = who === me || this.tape?.onInstrument ? 'played' : 'heard';
      // (another wait is another way in)
      want.set(`${id}:midi:${waits}`, { key: sound, make: () => sound, who, waits });
    }
    this.host.localSources().forEach((n, i) => want.set(`local${i}`, { key: n, make: () => n, waits: 'heard' }));

    for (const [k, f] of this.feeds) if (want.get(k)?.key !== f.key) this.unplug(k);
    for (const [k, w] of want) {
      if (this.feeds.has(k)) continue;
      const voice = w.who && this.o.voices ? this.voiceOf(w.who) : null;
      const f: Feed = { node: w.make(), through: [], into: voice ? [mix, voice] : [mix], key: w.key, wait: null };
      if (w.middle) {
        const mono = ctx.createGain();
        mono.channelCount = 1;
        mono.channelCountMode = 'explicit';
        f.through.push(mono);
      }
      if (w.waits) {
        f.wait = { node: ctx.createDelay(MAX_DELAY_MS / 1000), as: w.waits };
        f.wait.node.delayTime.value = this.waits[w.waits] / 1000;
        f.through.push(f.wait.node);
      }
      const end = f.through.reduce((from, to) => (from.connect(to), to), f.node);
      for (const x of f.into) end.connect(x);
      this.feeds.set(k, f);
    }
  }

  private unplug(key: string): void {
    const f = this.feeds.get(key);
    this.feeds.delete(key);
    if (!f) return;
    // (from the recording only: the track goes on to the speakers)
    for (const x of f.through.length ? [f.through[0]] : f.into) {
      try {
        f.node.disconnect(x);
      } catch {
        // already
      }
    }
    for (const x of f.through) x.disconnect();
  }

  /** How long everything else waits for the microphone here, now. */
  private look(): { played: number; heard: number } {
    const d = this.host.delays();
    const ms = (v: number) => Math.max(0, Math.min(MAX_DELAY_MS, v));
    return { played: ms(d.in), heard: ms(d.in + d.out) };
  }

  /** Another microphone or output takes another time. */
  private keepTime(): void {
    this.looks = [...this.looks.slice(1 - DELAY_LOOKS), this.look()];
    if (this.looks.length < DELAY_LOOKS) return;
    for (const as of ['played', 'heard'] as const) {
      const now = this.looks.map((x) => x[as]).sort((a, b) => a - b)[DELAY_LOOKS >> 1];
      if (Math.abs(now - this.waits[as]) <= DELAY_STEP_MS) continue;
      this.waits[as] = now;
      for (const f of this.feeds.values()) if (f.wait?.as === as) f.wait.node.delayTime.value = now / 1000;
    }
  }

  /** The way into someone's own file, started the first time they are heard: one file each, to the end. */
  private voiceOf(who: Person): AudioNode | null {
    const known = this.voices.get(who.id);
    if (known !== undefined) return known?.into ?? null;
    this.voices.set(who.id, null);
    const mime = pickMime(true, this.aac);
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
      const track = this.record(into.stream, writer, { audioBitsPerSecond: this.aac ? AAC_BPS : VOICE_BPS });
      // (the video's own next piece says what is wrong with the storage)
      writer.onfail = () => halt(track);
      this.voices.set(who.id, { into, track });
      return into;
    } catch (e) {
      log('voice recording failed', e);
      this.cut.add(who.name);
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
      // (by name, as the others' are: the film is watched by both)
      const name = this.host.selfName();
      const label = extra.kind === 'screen' ? t("{name}'s screen", { name }) : `${name} · ${t('second camera')}`;
      out.push({ el: this.video(extra.track), label, main: true });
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
