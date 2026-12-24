// The backing track's player: Signalsmith Stretch (MIT; a WebAssembly time-stretcher and pitch-shifter in an
// AudioWorklet, https://signalsmith-audio.co.uk/code/stretch/) plays the decoded file at any speed and in any key,
// with each change scheduled at an exact time of the audio context. This module only keeps track of what was
// scheduled, so where the track is at any moment is known exactly (no polling of the worklet).
//
// Times: the worklet's `output` time is the audio context time at which a sample leaves the node; the context's
// output timestamp says when that is heard (performance.now() of the moment), which is the clock the lesson's
// timeline is on (src/media/backing-core.ts).

import { lazy } from './lazy.ts';
import { wrap, type Loop } from './backing-core.ts';
import { ctxTimeAt, perfTimeOf } from './clock.ts';

interface StretchNode extends AudioWorkletNode {
  schedule(o: {
    output?: number;
    active?: boolean;
    input?: number;
    rate?: number;
    semitones?: number;
    loopStart?: number;
    loopEnd?: number;
  }): Promise<unknown>;
  addBuffers(buffers: Float32Array[], transfer?: Transferable[]): Promise<number>;
  dropBuffers(): Promise<unknown>;
  configure(o: Record<string, never>): Promise<unknown>;
  latency(): Promise<number>;
}

/** One stretch of playing at a steady speed, as scheduled. */
interface Segment {
  /** context time (s) at which `input` is heard */
  at: number;
  input: number;
  rate: number;
  semis: number;
  loop: Loop | null;
}

type MakeNode = (ctx: BaseAudioContext, o?: AudioWorkletNodeOptions) => Promise<StretchNode>;

/** The library could not be downloaded (the network was away for a moment): nothing is wrong with the track. */
export class NotLoaded extends Error {}

/** the library, loaded the first time a track plays (it is mostly its WebAssembly) */
const load = lazy(async () => {
  try {
    return (await import('signalsmith-stretch')).default as unknown as MakeNode;
  } catch (cause) {
    throw new NotLoaded('the track player could not be downloaded', { cause });
  }
});

/** The node of a track that is over, for the next one: the library never ends a node, so one per track would pile up
 * (each keeps its WebAssembly, and Firefox keeps running them all). */
let spare: { ctx: BaseAudioContext; node: StretchNode } | null = null;

async function nodeFor(ctx: AudioContext): Promise<StretchNode> {
  const make = await load();
  if (spare?.ctx === ctx) {
    const { node } = spare;
    spare = null;
    // set up again, or it would begin with the last tenth of a second of the track before
    await node.configure({});
    return node;
  }
  // its usual layout (one input, unused here: it plays from its buffers; without one it stays silent)
  return make(ctx, { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2] });
}

/** The place in 5.1 (left, right, middle, low, and two behind) of each channel of 3.0, 5.0, 6.1 and 7.1: the browser mixes
 * down 4 and 6 channels only, and of any other number it plays the first two. */
const AS_FIVE_ONE: Record<number, number[]> = {
  3: [0, 1, 2],
  5: [0, 1, 2, 4, 5],
  7: [0, 1, 2, 3, 4, 5],
  8: [0, 1, 2, 3, 4, 5],
};

/** Surround sound as the browser mixes it down: the voice is often in the middle, which is neither left nor right. */
function stereo(b: AudioBuffer): AudioBuffer | Promise<AudioBuffer> {
  if (b.numberOfChannels <= 2) return b;
  const mix = new OfflineAudioContext(2, b.length, b.sampleRate);
  const src = mix.createBufferSource();
  const places = AS_FIVE_ONE[b.numberOfChannels];
  const whole = places ? mix.createBuffer(6, b.length, b.sampleRate) : b;
  // (filled before it is given to the source: Firefox takes what is in it then)
  places?.forEach((to, from) => whole.copyToChannel(b.getChannelData(from), to));
  src.buffer = whole;
  src.connect(mix.destination);
  src.start();
  return mix.startRendering();
}

export class StretchPlayer {
  readonly duration: number;
  /** the node's own delay (s): changes are scheduled at least this far ahead */
  readonly latency: number;
  private seg: Segment | null = null;
  private over = false;

  private constructor(
    private ctx: AudioContext,
    private node: StretchNode,
    readonly gain: GainNode,
    buffer: AudioBuffer,
    latency: number,
  ) {
    this.duration = buffer.duration;
    this.latency = latency;
  }

  /** Decode `data` and get it ready to play into `dest`. */
  static async create(ctx: AudioContext, data: ArrayBuffer, dest: AudioNode): Promise<StretchPlayer> {
    // first (it is there at once, but for the first track): without it a whole track would be decoded for nothing, at each
    // try
    await load();
    const buffer = await stereo(await ctx.decodeAudioData(data));
    // (after decoding: a file this browser cannot play leaves no node behind)
    const node = await nodeFor(ctx);
    const channels = Math.min(2, buffer.numberOfChannels);
    const bufs = Array.from({ length: channels }, (_, c) => buffer.getChannelData(c).slice());
    await node.addBuffers(
      bufs,
      bufs.map((b) => b.buffer),
    );
    const gain = ctx.createGain();
    node.connect(gain).connect(dest);
    const latency = await node.latency();
    return new StretchPlayer(ctx, node, gain, buffer, latency);
  }

  toCtx(perf: number): number {
    return ctxTimeAt(this.ctx, perf);
  }

  toPerf(ctxTime: number): number {
    return perfTimeOf(this.ctx, ctxTime);
  }

  /** the earliest moment (performance.now(), ms) a change can be heard with the node fully caught up */
  earliest(): number {
    return this.toPerf(this.ctx.currentTime + this.latency + 0.03);
  }

  get playing(): boolean {
    return !!this.seg;
  }

  /** what is scheduled now: speed, key, loop */
  get current(): Segment | null {
    return this.seg;
  }

  /** Where the track is heard at `perf` (performance.now(), ms), or null when stopped. */
  positionAt(perf: number): number | null {
    const s = this.seg;
    if (!s) return null;
    const t = this.toCtx(perf);
    if (t < s.at) return s.input;
    return wrap(s.input + (t - s.at) * s.rate, s.loop);
  }

  /** Play from `input` (seconds of the track), heard at `perf`, at `rate`, `semis` semitones away, with `loop`. */
  play(perf: number, input: number, rate: number, semis: number, loop: Loop | null): void {
    const at = this.toCtx(perf);
    this.seg = { at, input, rate, semis, loop };
    void this.node.schedule({
      output: at,
      active: true,
      input,
      rate,
      semitones: semis,
      loopStart: loop?.a ?? 0,
      loopEnd: loop?.b ?? 0,
    });
  }

  stop(): void {
    if (!this.seg) return;
    this.seg = null;
    void this.node.schedule({ output: this.ctx.currentTime, active: false });
  }

  setVolume(gain: number): void {
    this.gain.gain.setTargetAtTime(gain, this.ctx.currentTime, 0.02);
  }

  dispose(): void {
    if (this.over) return;
    this.over = true;
    if (!this.seg) return this.end();
    // (taken away while it plays: faded out, or it would end with a click)
    this.stop();
    this.gain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.005);
    setTimeout(() => this.end(), 60);
  }

  private end(): void {
    try {
      this.node.disconnect();
      this.gain.disconnect();
    } catch {
      // already
    }
    void this.node.dropBuffers();
    // (one is enough; any other is given back: the browser keeps a worklet for as long as its port is open)
    if (spare) this.node.port.close();
    else spare = { ctx: this.ctx, node: this.node };
  }
}
