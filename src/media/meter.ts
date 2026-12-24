// Input level meter for the microphone. In pure mode nothing adjusts the gain, so the meter also warns when the
// input clips (a forte chord too loud for the microphone setting) or stays very quiet. It looks at both sides: one may
// clip while the other is empty, and then the sound is on one side only (src/media/sides.ts).

import { signal } from '@preact/signals';
import { startsAgain } from './restart.ts';
import { Sides } from './sides.ts';

/** It is looked at this often: the bars were moved at every frame, and on a slow phone that was most of what the page did.
 * Nothing is missed: each look goes back to the one before. */
const LOOK_MS = 100;
/** and in moments this long (samples): a chord's beginning, a breath between two words */
const MOMENT = 1024;
/** the bars move by such steps */
const STEP = 1 / 20;

let ctx: AudioContext | null = null;

/** One shared context for analysis (never used for playback, so its latency does not matter). */
export function meterContext(): AudioContext | null {
  if (ctx) return ctx;
  const AC =
    window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AC) return null;
  ctx = new AC();
  startsAgain(ctx);
  return ctx;
}

export function resumeMeters(): void {
  if (ctx && ctx.state === 'suspended') void ctx.resume().catch(() => {});
}

export class Meter {
  /** 0..1, perceptual (from -60 dBFS to 0 dBFS) */
  readonly level = signal(0);
  /** recently clipped (peaks at full scale) */
  readonly clipping = signal(false);
  /** the microphone's sound is on one side only (kept while the same one is opened again) */
  readonly oneSided = signal(false);
  private sides = new Sides();
  private of = '';
  private src: MediaStreamAudioSourceNode | null = null;
  private ears: { node: AnalyserNode; heard: Float32Array<ArrayBuffer> }[] = [];
  private looks: ReturnType<typeof setInterval> | undefined;
  private at = 0;
  /** the level, as it falls */
  private now = 0;
  private clipAt = -Infinity;
  private track: MediaStreamTrack | null = null;

  attach(track: MediaStreamTrack | null): void {
    if (track === this.track) return;
    this.detach();
    this.track = track;
    if (!track) return;
    if (track.label !== this.of) {
      this.of = track.label;
      this.sides = new Sides();
      this.oneSided.value = false;
    }
    const c = meterContext();
    if (!c) return;
    try {
      this.src = c.createMediaStreamSource(new MediaStream([track]));
      // (a microphone with one channel is on both sides: Firefox gives it as one, and a splitter alone would leave the
      // right side empty)
      const both = c.createGain();
      both.channelCount = 2;
      both.channelCountMode = 'explicit';
      const split = c.createChannelSplitter(2);
      // (somewhat longer than it is between two looks: a busy page is late for some)
      const length = 2 ** Math.ceil(Math.log2((c.sampleRate * LOOK_MS * 1.5) / 1000));
      this.src.connect(both).connect(split);
      this.ears = [0, 1].map((side) => {
        const node = c.createAnalyser();
        node.fftSize = length;
        split.connect(node, side);
        return { node, heard: new Float32Array(length) };
      });
      this.at = performance.now();
      this.looks = setInterval(() => this.look(), LOOK_MS);
    } catch {
      this.detach();
    }
  }

  private look(): void {
    if (document.hidden) return;
    const now = performance.now();
    const perMs = ctx!.sampleRate / 1000;
    for (const { node, heard } of this.ears) node.getFloatTimeDomainData(heard);
    const [left, right] = this.ears.map((e) => e.heard);
    let peak = 0;
    let loudest = 0;
    // one moment after the other, from where the last look ended; what is left of one is for the next look
    let at = Math.max(0, left.length - Math.floor((now - this.at) * perMs));
    for (; at + MOMENT <= left.length; at += MOMENT) {
      let l = 0;
      let r = 0;
      for (let i = at; i < at + MOMENT; i++) {
        l += left[i] * left[i];
        r += right[i] * right[i];
        peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]));
      }
      loudest = Math.max(loudest, l / MOMENT, r / MOMENT);
      this.oneSided.value = this.sides.hear(l / MOMENT, r / MOMENT, now - (left.length - at - MOMENT) / perMs);
    }
    this.at = now - (left.length - at) / perMs;
    const db = 10 * Math.log10(loudest + 1e-18);
    const lvl = Math.max(0, Math.min(1, (db + 60) / 60));
    // smooth the fall, not the rise
    this.now = lvl > this.now ? lvl : this.now * 0.4 + lvl * 0.6;
    this.level.value = Math.round(this.now / STEP) * STEP;
    if (peak >= 0.985) this.clipAt = now;
    const clipping = now - this.clipAt < 1500;
    if (clipping !== this.clipping.peek()) this.clipping.value = clipping;
  }

  detach(): void {
    clearInterval(this.looks);
    try {
      this.src?.disconnect();
    } catch {
      // ignore
    }
    this.src = null;
    this.ears = [];
    this.track = null;
    this.now = 0;
    this.clipAt = -Infinity;
    this.level.value = 0;
    this.clipping.value = false;
  }
}
