// One audio engine for the lesson: a single audio context for everything this page makes sound with (the built-in
// piano, the backing track, the metronome), and where the microphone is processed before it is sent.
//
//   the others' voices ─► their audio elements ─────────────────────────────────────────────► speakers
//        │                                                                                      ▲
//        ├─ (a copy, only while the music-safe canceller runs) ─► voices ─► (reference 1) ─┐    │
//        └─ (this listener cleans their noise: through here instead) ─┐                    │    │
//   built-in piano, clicks ───────────────────────────────────────────┤                    │    │
//   backing track ─► track bus ───────────────────────────────────────┴─► out ─────────────┼────┘
//                                                                          └─(reference 2)─┤
//   microphone ─────────────────────────────────────────────────────────► echo cancellers ─┴─► level ─► sent
//
// The others' voices never wait for this engine: what is heard of someone comes from a plain audio element, the
// shortest path, whatever the canceller costs. (It once played through here while the music-safe canceller ran, so
// that the canceller knew it; on a phone, each block the audio thread finished late was a hole in the other person's
// sound.) The canceller listens to a copy; if the engine stops, the voices go on. Only noise reduction, which this
// listener asks for one person, needs their sound to pass here: their element is then muted.
//
// Browsers' own echo cancelling is made for speech and pulls the piano played here down whenever the others play; the
// music-safe one is linear (it only subtracts the echo it has learned), so the piano is left as it is; except when
// both play the same notes from the first seconds on, before it knows the echo: it then takes some of the piano for it
// (src/media/aec-core.ts). One canceller per source of echo: the voices and what this page plays reach the microphone
// by different ways, with different delays. With the browser's cancelling, only the second runs, and only while a
// track or the metronome plays: the browser does not know what the page itself plays. Which one runs, and when, is
// decided in src/media/mic-plan.ts.
//
// The engine's state (`state`), one at a time:
//
//   idle ──a tap──► loading ──downloaded──► running ◄───► stopped (interrupted for 2 s: a call, another app took the
//     │                │                       │   ▲            │     sound)
//     └────────────────┴───────────────────────┴───┼────────────┴──► unable (no AudioWorklet or WebAssembly, or a
//                                                  │                   │     processor failed: for good; or they could
//                                                  └─downloaded after all    not be downloaded)
//
// `loading` lasts for as long as nothing needs the processors: they are downloaded when something does. (A context that
// starts with them already there is `running` at once, one that stops while they are on their way is `stopped`.)
//
// A processor that fails leaves silence where its sound was. Whatever went through it goes around it from then on: the
// microphone is sent as the browser gives it, the voices play from their elements. It is not tried again: it would
// fail again, in the middle of a sentence.

import { signal } from '@preact/signals';
import aecWorkletUrl from './aec.worklet.ts?worker&url';
import { DENOISE_DELAY } from './denoise-core.ts';
import denoiseWorkletUrl from './denoise.worklet.ts?worker&url';
import levelWorkletUrl from './level.worklet.ts?worker&url';
import LevelWorker from './level.worker.ts?worker';
import aecWasmUrl from './aec.wasm?url';
import { channelsOf } from './constraints.ts';
import type { EngineState, MicChain } from './mic-plan.ts';
import { startsAgain } from './restart.ts';

/** Chrome's frame path for a track (MediaStreamTrackProcessor / MediaStreamTrackGenerator): processing at the
 * microphone's own pace, with no audio context (and its sound card buffers) in between. */
type TrackProcessorCtor = new (o: { track: MediaStreamTrack }) => { readable: ReadableStream };
type TrackGeneratorCtor = new (o: { kind: 'audio' }) => MediaStreamTrack & { writable: WritableStream };
const g = globalThis as unknown as {
  MediaStreamTrackProcessor?: TrackProcessorCtor;
  MediaStreamTrackGenerator?: TrackGeneratorCtor;
};
export const framePath = (): boolean =>
  !!g.MediaStreamTrackProcessor && !!g.MediaStreamTrackGenerator && typeof Worker !== 'undefined';

export interface EchoStats {
  /** microphone level drop from the cancelling while the speakers play (dB), null before enough playing */
  reductionDb: number | null;
  /** share of the last second during which the speakers played */
  playing: number;
  /** the reference's delay, as measured (output + input latency, minus a margin) */
  delayMs: number;
}

/** the filter's length: the room's echo after the latencies (a medium room, a laptop or phone at a piano) */
const TAIL_S = 0.3;
/** stopped for longer than this, the engine is not counted on any more (the microphone falls back to what works
 * without it); shorter interruptions are ridden out: opening a microphone can itself interrupt a phone's sound */
const STOPPED_MS = 2000;
/** up to this rate the canceller has time to spare (stereo, 0.3 s of echo: a third of a block at 96 kHz) */
const MAX_RATE = 96_000;
/** a music rate: below it is a telephone's */
const MIN_RATE = 44_100;
/** what could not be downloaded is asked for once more after this long */
const RELOAD_MS = 20_000;

/** Someone's sound: played by their element, or through the engine while this listener cleans it. */
interface Voice {
  stream: MediaStream;
  /** through the engine (their element is muted) */
  through: { src: MediaStreamAudioSourceNode; clean: AudioWorkletNode } | null;
  /** the canceller's copy, while they play from their element */
  copy: MediaStreamAudioSourceNode | null;
}

/**
 * At the device's own rate: forcing another (48 kHz on a 44.1 kHz output) adds a resampler, and its delay. Except above
 * 96 kHz (a studio interface set to 192): the echo canceller's work grows with the rate, and there it needs more than
 * the time of a block, while everything sent is 48 kHz anyway. And below 44.1 kHz: a Bluetooth headset whose microphone is
 * in use, on a telephone's 16 or 24 kHz. A context keeps the rate it was born with: the headset taken off, the track, the
 * piano and what is sent would be dull until the page is loaded again. (Firefox before 148 takes no microphone into a
 * context of another rate than the device's.)
 */
function openContext(AC: typeof AudioContext): AudioContext {
  const own = new AC({ latencyHint: 'interactive' });
  const firefox = +(/Firefox\/(\d+)/.exec(navigator.userAgent)?.[1] ?? Infinity);
  if ((own.sampleRate >= MIN_RATE && own.sampleRate <= MAX_RATE) || firefox < 148) return own;
  void own.close().catch(() => {});
  return new AC({ latencyHint: 'interactive', sampleRate: 48_000 });
}

class AudioEngine {
  ctx: AudioContext | null = null;
  /** everything played out loud goes here */
  out: GainNode | null = null;
  /** the backing track and the clicks play here (into `out`) */
  trackBus: GainNode | null = null;
  /** copies of the others' voices, for the canceller only (never heard) */
  private voices: GainNode | null = null;
  /** worklets loaded (all), or false when they cannot run here */
  private ready: Promise<boolean> | null = null;
  /** the worklets that are there (one is registered once: asking for it again fails) */
  private readonly modules = new Set<string>();
  private reloads = 0;
  /** the level's worker could not run: the audio context does its work */
  private noFrames = false;
  wasm: ArrayBuffer | null = null;
  readonly state = signal<EngineState>('idle');
  private stopTimer: ReturnType<typeof setTimeout> | null = null;
  /** the audio context runs at this moment (after a tap; not during an interruption, however short) */
  readonly running = signal(false);
  readonly echo = signal<EchoStats | null>(null);
  /** the automatic level's gain now (dB), null when it does not run */
  readonly levelDb = signal<number | null>(null);
  /** the gain it last found for a microphone: its work is done elsewhere when the metronome starts, or a track is
   * opened, and it goes on from there (the others would hear a quiet microphone fade, and come back in ten seconds) */
  private found: { mic: string; gainDb: number } | null = null;
  /** the worklets are loaded (noise reduction for someone's sound can be set up) */
  readonly loaded = signal(false);

  private chain: {
    track: MediaStreamTrack;
    want: MicChain;
    src: MediaStreamAudioSourceNode | null;
    nodes: AudioNode[];
    aec: AudioWorkletNode | null;
    /** what feeds the canceller's references (each connected to a node of `nodes`) */
    refs?: { from: AudioNode; to: AudioNode }[];
    /** the automatic level's node (context path), and where the chain ends */
    level?: AudioWorkletNode | null;
    dest?: MediaStreamAudioDestinationNode;
    channels?: number;
    output: MediaStreamTrack;
    /** the frame path: its worker and the copy of the microphone it reads */
    frames?: { worker: Worker; input: MediaStreamTrack };
  } | null = null;
  /** how the microphone is processed now: not at all, on its frames (no added delay), or in the audio context */
  readonly path = signal<'none' | 'frames' | 'context'>('none');
  private heard = new Map<string, Voice>();
  private sinkId = '';
  /** the canceller compiled once, on this thread (compiling it on the audio thread stalls every sound) */
  private module: WebAssembly.Module | null = null;
  /** the others are playing (the automatic level holds) */
  private far = false;

  /** something in the microphone's way failed: `process` again, and it goes around it */
  onFailure: () => void = () => {};

  /** Create the context (in a tap the first time: Safari starts audio only then) and wake it. */
  ensure(): AudioContext | null {
    if (!this.ctx) {
      const AC =
        window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) return null;
      const ctx = openContext(AC);
      this.ctx = ctx;
      this.out = ctx.createGain();
      this.playInMono(this.mono);
      // headroom: several sounds together (someone's playing, the built-in piano) may add up past full scale; a
      // soft clip above −1 dB instead of hard clipping (a wave shaper adds no delay)
      const clip = ctx.createWaveShaper();
      clip.curve = softClipCurve();
      clip.oversample = 'none';
      this.out.connect(clip).connect(ctx.destination);
      this.trackBus = ctx.createGain();
      this.trackBus.connect(this.out);
      this.voices = ctx.createGain();
      ctx.addEventListener('statechange', () => this.follow(ctx.state === 'running'));
      startsAgain(ctx);
      this.follow(ctx.state === 'running');
      if (this.sinkId) void this.setSink(this.sinkId);
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume().catch(() => {});
    return this.ctx;
  }

  /** Something plays on this output from now on, whatever else does: silence. (An output that sleeps while nothing does takes
   * seconds to wake, and a microphone opened meanwhile is late: src/media/late-mic.ts.) At another rate than ours: of two
   * contexts with the same one Firefox makes one stream, and that one is what is opened anew with the microphone. */
  async keepAwake(): Promise<void> {
    if (!this.ctx || this.silence) return;
    const ctx = (this.silence = new window.AudioContext({
      sampleRate: this.ctx.sampleRate === 48_000 ? 44_100 : 48_000,
    }));
    const none = ctx.createGain();
    none.gain.value = 0;
    none.connect(ctx.destination);
    const on = ctx.createOscillator();
    on.connect(none);
    on.start();
    await Promise.race([ctx.resume(), new Promise((r) => setTimeout(r, 1000))]);
    await new Promise((r) => setTimeout(r, 1000));
  }
  private silence: AudioContext | null = null;

  /** What this page plays, the track and its piano, with one sound on both speakers (`monoHere` in mic-plan.ts). */
  playInMono(on: boolean): void {
    this.mono = on;
    if (!this.out) return;
    this.out.channelCount = on ? 1 : 2;
    this.out.channelCountMode = on ? 'explicit' : 'max';
  }
  private mono = false;

  /** A tap, or back on the page: whatever stopped it, it starts again (once it was started at all). */
  wake(): void {
    const c = this.ctx;
    if (c && c.state !== 'running' && c.state !== 'closed') void c.resume().catch(() => {});
  }

  /** The context started or stopped: `running` at once, `state` once it is more than a short interruption (and
   * "running" only with what it processes with: a microphone opened for the engine sooner would be silent until then). */
  private follow(running: boolean): void {
    this.running.value = running;
    if (this.stopTimer) clearTimeout(this.stopTimer);
    this.stopTimer = null;
    if (this.state.peek() === 'unable') return;
    if (running) this.state.value = this.loaded.peek() ? 'running' : 'loading';
    else if (this.state.peek() === 'running' || this.state.peek() === 'loading')
      this.stopTimer = setTimeout(() => {
        this.stopTimer = null;
        if (this.state.peek() !== 'unable') this.state.value = 'stopped';
      }, STOPPED_MS);
  }

  /** The canceller and the noise reduction cannot run here. */
  private cannot(why: unknown): void {
    console.warn('[sonora] audio processing unavailable', why);
    if (this.stopTimer) clearTimeout(this.stopTimer);
    this.stopTimer = null;
    this.state.value = 'unable';
  }

  /** One of our processors failed on the audio thread: its node gives silence from now on. None is used any more. */
  private broke(what: string): void {
    if (!this.loaded.peek()) return;
    this.ready = Promise.resolve(false);
    this.loaded.value = false;
    this.cannot(`the ${what} failed`);
    this.onFailure();
  }

  /** The connection may be back: the download once more. */
  private async reload(): Promise<void> {
    this.ready = null;
    if (await this.load()) this.state.value = this.running.peek() ? 'running' : 'stopped';
  }

  /** Load the worklets and the canceller (once). False: they cannot run here (or not yet: `state` says when). */
  load(): Promise<boolean> {
    if (!this.ready) {
      const ctx = this.ensure();
      this.ready = (async () => {
        if (!ctx || typeof AudioWorkletNode === 'undefined' || typeof WebAssembly === 'undefined') {
          this.cannot('no AudioWorklet or WebAssembly');
          return false;
        }
        const module = async (url: string) => {
          if (this.modules.has(url)) return;
          // (a browser may remember that an address failed: another name for the same file)
          await ctx.audioWorklet.addModule(this.reloads ? `${url}#${this.reloads}` : url);
          this.modules.add(url);
        };
        try {
          const [, , , bytes] = await Promise.all([
            module(aecWorkletUrl),
            module(denoiseWorkletUrl),
            module(levelWorkletUrl),
            fetch(aecWasmUrl).then((r) => {
              if (!r.ok) throw new Error(`aec.wasm: ${r.status}`);
              return r.arrayBuffer();
            }),
          ]);
          // compiled here, once: a browser that cannot falls back at once
          this.module = new WebAssembly.Module(bytes);
          this.wasm = bytes;
          this.loaded.value = true;
          if (this.state.peek() === 'loading') this.state.value = 'running';
          return true;
        } catch (e) {
          this.cannot(e);
          // a file that did not arrive may arrive later; what this browser cannot compile, it never will
          if (!this.reloads && !(e instanceof WebAssembly.CompileError)) {
            this.reloads++;
            setTimeout(() => void this.reload(), RELOAD_MS);
          }
          return false;
        }
      })();
    }
    return this.ready;
  }

  /**
   * The track to send for microphone `track`, processed as `want` says (src/media/mic-plan.ts). The microphone
   * itself when nothing is wanted, or while the engine cannot run it (no tap so far, interrupted, still downloading:
   * call again when `state` says so). Nothing here is waited for: what is sent meanwhile would be silence.
   */
  process(track: MediaStreamTrack, want: MicChain): MediaStreamTrack {
    if (!want.voices && !want.own && !want.level) {
      this.dropChain();
      return track;
    }
    if (track.readyState !== 'live') return track;
    // the level alone: on the microphone's frames where the browser allows it (no audio context, no tap needed)
    if (!want.voices && !want.own && framePath() && !this.noFrames) {
      const c = this.chain;
      if (c?.frames && c.track === track) return c.output;
      this.dropChain();
      try {
        return this.frameChain(track, want);
      } catch (e) {
        console.warn('[sonora] frame path unavailable', e);
      }
    }
    if (!this.loaded.peek() || !this.ctx || !this.out || !this.voices) {
      void this.load();
      if (this.levels(track, want)) return this.chain!.output;
      this.dropChain();
      return track;
    }
    const ctx = this.ctx;
    if (ctx.state !== 'running') {
      // asked for, not waited for: before a tap it may not come for minutes. What is in place is kept through a
      // short interruption; afterwards, the microphone itself rather than silence from a stopped context
      if (ctx.state === 'suspended') void ctx.resume().catch(() => {});
      if (this.levels(track, want)) return this.chain!.output;
      const c = this.chain;
      if (c && !c.frames && c.track === track && this.state.peek() === 'running') return c.output;
      this.dropChain();
      return track;
    }
    const c = this.chain;
    const same = !!c && !c.frames && c.track === track && c.want.voices === want.voices && c.want.own === want.own;
    if (c && same && c.want.level === want.level) return c.output;
    // only the level changes after the canceller: keep the canceller (and what it learned of the room) and the
    // same output track, rewire after it
    if (c && same && c.aec && c.dest) {
      c.aec.disconnect();
      if (c.level) {
        stopNode(c.level);
        c.level.disconnect();
        this.levelDb.value = null;
      }
      c.level = want.level ? this.levelNode(ctx, c.channels ?? 1, track) : null;
      if (c.level) c.aec.connect(c.level).connect(c.dest);
      else c.aec.connect(c.dest);
      c.want = { ...want };
      return c.output;
    }
    this.dropChain();

    const channels = channelsOf(track);
    const src = ctx.createMediaStreamSource(new MediaStream([track]));
    const nodes: AudioNode[] = [];
    const refs: { from: AudioNode; to: AudioNode }[] = [];
    let aec: AudioWorkletNode | null = null;
    let head: AudioNode = src;
    // one reference per source of echo: the others' voices (from their elements), and what this page plays
    const sources = [...(want.voices ? [this.voices] : []), ...(want.own ? [this.out] : [])];
    if (sources.length) {
      const node = this.aecNode(ctx, channels, sources.length);
      node.port.onmessage = (e: MessageEvent<EchoStats & { failed?: string }>) => {
        if (e.data.failed) this.cannot(e.data.failed);
        else if (this.chain?.aec === node) this.echo.value = e.data;
      };
      head.connect(node, 0, 0);
      sources.forEach((from, i) => {
        const mono = ctx.createGain();
        mono.channelCount = 1;
        mono.channelCountMode = 'explicit';
        mono.channelInterpretation = 'speakers';
        from.connect(mono);
        mono.connect(node, 0, i + 1);
        refs.push({ from, to: mono });
        nodes.push(mono);
      });
      nodes.push(node);
      aec = node;
      head = node;
    }
    let level: AudioWorkletNode | null = null;
    if (want.level) {
      level = this.levelNode(ctx, channels, track);
      head.connect(level);
      head = level;
    }
    const dest = ctx.createMediaStreamDestination();
    dest.channelCount = channels;
    head.connect(dest);
    nodes.push(dest);
    const output = dest.stream.getAudioTracks()[0];
    output.contentHint = 'music';
    this.chain = { track, want: { ...want }, src, nodes, aec, refs, level, dest, channels, output };
    this.path.value = 'context';
    for (const v of this.heard.values()) this.listen(v);
    return output;
  }

  /** The level is at work on this microphone's frames, and is wanted: until the audio context can do that and more, it
   * goes on. */
  private levels(track: MediaStreamTrack, want: MicChain): boolean {
    return !!this.chain?.frames && this.chain.track === track && want.level;
  }

  /** The cancellers' node: the module compiled here when the browser can hand it over, else the bytes. */
  private aecNode(ctx: AudioContext, channels: number, sources: number): AudioWorkletNode {
    const node = this.makeAecNode(ctx, channels, sources);
    node.onprocessorerror = () => this.broke('echo canceller');
    return node;
  }

  private makeAecNode(ctx: AudioContext, channels: number, sources: number): AudioWorkletNode {
    const opts = {
      numberOfInputs: 1 + sources,
      numberOfOutputs: 1,
      outputChannelCount: [channels],
      channelCount: channels,
      channelCountMode: 'explicit' as const,
    };
    try {
      return new AudioWorkletNode(ctx, 'sonora-aec', {
        ...opts,
        processorOptions: { module: this.module, tail: TAIL_S, sources, channels },
      });
    } catch {
      return new AudioWorkletNode(ctx, 'sonora-aec', {
        ...opts,
        processorOptions: { bytes: this.wasm!.slice(0), tail: TAIL_S, sources, channels },
      });
    }
  }

  private levelNode(ctx: AudioContext, channels: number, track: MediaStreamTrack): AudioWorkletNode {
    const lv = new AudioWorkletNode(ctx, 'sonora-level', {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [channels],
      channelCount: channels,
      channelCountMode: 'explicit',
      processorOptions: { gainDb: this.gainFor(track) },
    });
    lv.port.onmessage = (e: MessageEvent<{ gainDb: number }>) => {
      if (this.chain?.level === lv) this.levelled(track, e.data.gainDb);
    };
    lv.port.postMessage({ far: this.far });
    lv.onprocessorerror = () => this.broke('automatic level');
    return lv;
  }

  private levelled(track: MediaStreamTrack, gainDb: number): void {
    this.levelDb.value = gainDb;
    this.found = { mic: nameOf(track), gainDb };
  }

  /** Where the level starts for this microphone (undefined: it is new). */
  private gainFor(track: MediaStreamTrack): number | undefined {
    return this.found?.mic === nameOf(track) ? this.found.gainDb : undefined;
  }

  /** The others are playing (or not): the automatic level holds its gain meanwhile. */
  setFar(on: boolean): void {
    if (on === this.far) return;
    this.far = on;
    const c = this.chain;
    c?.frames?.worker.postMessage({ far: on });
    c?.level?.port.postMessage({ far: on });
  }

  /** The sound may reach the microphone by another way from now on: the canceller learns it afresh. */
  anotherWay(): void {
    this.chain?.aec?.port.postMessage({ again: true });
  }

  /** The automatic level on the microphone's frames, in a worker. */
  private frameChain(track: MediaStreamTrack, want: MicChain): MediaStreamTrack {
    const input = track.clone();
    // the copy always runs (a muted microphone is silenced on what is sent, see LocalMedia.applyMute)
    input.enabled = true;
    const proc = new g.MediaStreamTrackProcessor!({ track: input });
    const gen = new g.MediaStreamTrackGenerator!({ kind: 'audio' });
    const worker = new LevelWorker();
    worker.onmessage = (e: MessageEvent<{ gainDb: number }>) => {
      if (this.chain?.frames?.worker === worker) this.levelled(track, e.data.gainDb);
    };
    worker.postMessage({ readable: proc.readable, writable: gen.writable, gainDb: this.gainFor(track) }, [
      proc.readable as unknown as Transferable,
      gen.writable as unknown as Transferable,
    ]);
    worker.postMessage({ far: this.far });
    // (its script did not arrive, or failed: nothing would come out of it)
    worker.onerror = (e) => {
      console.warn('[sonora] the level’s worker failed', e.message);
      this.noFrames = true;
      if (this.chain?.frames?.worker !== worker) return;
      this.dropChain();
      this.onFailure();
    };
    gen.contentHint = 'music';
    this.chain = { track, want: { ...want }, src: null, nodes: [], aec: null, output: gen, frames: { worker, input } };
    this.path.value = 'frames';
    return gen;
  }

  /** Stop processing the microphone (it was released). */
  release(): void {
    this.dropChain();
  }

  private dropChain(): void {
    const c = this.chain;
    if (!c) return;
    this.chain = null;
    if (c.frames) {
      c.frames.worker.terminate();
      c.frames.input.stop();
    }
    for (const n of [c.src, ...c.nodes, c.level]) {
      if (!n) continue;
      stopNode(n);
      try {
        n.disconnect();
      } catch {
        // already
      }
    }
    for (const { from, to } of c.refs ?? []) {
      try {
        from.disconnect(to);
      } catch {
        // not connected
      }
    }
    c.output.stop();
    this.echo.value = null;
    this.levelDb.value = null;
    this.path.value = 'none';
    for (const v of this.heard.values()) this.listen(v);
  }

  /** the microphone chain runs (what is sent is processed) */
  get processing(): boolean {
    return !!this.chain && (!!this.chain.frames || this.ctx?.state === 'running');
  }

  /** the music-safe canceller runs on what is sent (it takes out the others' voices, and what this page plays) */
  get cancelling(): boolean {
    return this.processing && !!this.chain?.want.voices;
  }

  /**
   * Someone's sound (`stream`), played by their audio element: known here so that the canceller can listen to it.
   * With `clean`, it plays through here with its steady noise reduced, and the caller mutes the element (which must
   * keep playing: Chrome delivers a remote stream to an audio context only then). True: it plays through here now.
   * False: from the element (also while the noise reduction cannot run yet: call again on `running`, `loaded`).
   */
  hear(id: string, stream: MediaStream, clean: boolean): boolean {
    let v = this.heard.get(id);
    if (v && v.stream !== stream) {
      this.forget(id);
      v = undefined;
    }
    if (!v) {
      if (!stream.getAudioTracks().length) return false;
      v = { stream, through: null, copy: null };
      this.heard.set(id, v);
    }
    if (clean && !this.loaded.peek()) void this.load();
    const can = clean && this.loaded.peek() && this.running.peek() && !!this.ctx && !!this.out;
    if (can && !v.through) v.through = this.cleaned(this.ctx!, this.out!, stream);
    else if (!can && v.through) {
      v.through.src.disconnect();
      stopNode(v.through.clean);
      v.through.clean.disconnect();
      v.through = null;
    }
    this.listen(v);
    return !!v.through;
  }

  /** Someone's sound is over (they left, their screen is no longer shared). */
  forget(id: string): void {
    const v = this.heard.get(id);
    if (!v) return;
    this.heard.delete(id);
    v.copy?.disconnect();
    if (!v.through) return;
    v.through.src.disconnect();
    stopNode(v.through.clean);
    v.through.clean.disconnect();
  }

  private cleaned(ctx: AudioContext, out: AudioNode, stream: MediaStream): Voice['through'] {
    const src = ctx.createMediaStreamSource(stream);
    // (two always: how many arrive is not known before the first sound, and changes when this listener puts headphones on)
    const channels = 2;
    const clean = new AudioWorkletNode(ctx, 'sonora-denoise', {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [channels],
      channelCount: channels,
      channelCountMode: 'explicit',
    });
    clean.onprocessorerror = () => this.broke('noise reduction');
    src.connect(clean).connect(out);
    return { src, clean };
  }

  /** The canceller's copy of a voice: only while it runs, and only of what plays from an element (what plays
   * through here is in `out` already). */
  private listen(v: Voice): void {
    const want = !!this.chain?.want.voices && !v.through && !!this.ctx && !!this.voices;
    if (want === !!v.copy) return;
    if (!want) {
      v.copy?.disconnect();
      v.copy = null;
      return;
    }
    v.copy = this.ctx!.createMediaStreamSource(v.stream);
    v.copy.connect(this.voices!);
  }

  /** How someone's sound plays: through the engine (cleaned), or from its element (and heard by the canceller). */
  remoteRoute(id: string): { engine: boolean; denoise: boolean; reference: boolean } {
    const v = this.heard.get(id);
    return { engine: !!v?.through, denoise: !!v?.through, reference: !!v?.copy };
  }

  /** Output device for everything played through the engine (Chromium). */
  async setSink(id: string): Promise<void> {
    this.sinkId = id;
    const c = this.ctx as (AudioContext & { setSinkId?: (id: string) => Promise<void> }) | null;
    if (!c?.setSinkId) return;
    await c.setSinkId(id).catch(() => {});
    // unplugged, the output it played on stopped it; on the next one it starts only when asked
    if (this.state.peek() !== 'idle' && c.state === 'suspended') void c.resume().catch(() => {});
  }

  /** What reducing someone's noise adds (ms): the filter, a packet of sound waited for, and a block of the context, through
   * which it goes now. (Measured at the output: 24 to 29 ms, where the filter alone takes 9.) */
  get cleanMs(): number {
    return (DENOISE_DELAY / (this.ctx?.sampleRate ?? 48_000)) * 1000 + 10 + (this.ctx?.baseLatency ?? 0.01) * 1000;
  }

  /** what the engine adds before sound reaches the speakers (ms) */
  get outputLatencyMs(): number {
    const c = this.ctx as (AudioContext & { outputLatency?: number }) | null;
    if (!c) return 0;
    return Math.round(((c.baseLatency ?? 0) + (c.outputLatency ?? 0)) * 1000);
  }
}

export const engine = new AudioEngine();

/** Which microphone this is (the default one may be another later, by the same id). */
const nameOf = (mic: MediaStreamTrack) => `${mic.getSettings().deviceId ?? ''} ${mic.label}`;

/** A processing node that is no longer used: told to stop (otherwise it may keep running), and let go of. A port that is
 * open and listened to keeps its node, and all that this one's processor holds, for as long as the page is open. (What
 * was sent before it is closed arrives.) */
function stopNode(n: AudioNode): void {
  if (typeof AudioWorkletNode === 'undefined' || !(n instanceof AudioWorkletNode)) return;
  n.port.postMessage({ stop: true });
  n.port.onmessage = null;
  n.onprocessorerror = null;
  n.port.close();
}

/** Unchanged up to −1 dBFS, then bending smoothly to full scale (a soft clip, for headroom). */
function softClipCurve(): Float32Array<ArrayBuffer> {
  const n = 4096;
  const curve = new Float32Array(n);
  const knee = 0.89;
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    const a = Math.abs(x);
    const y = a <= knee ? a : knee + (1 - knee) * Math.tanh((a - knee) / (1 - knee));
    curve[i] = x < 0 ? -y : y;
  }
  return curve;
}
