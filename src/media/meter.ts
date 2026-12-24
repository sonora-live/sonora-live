// Input level meter for the microphone. In pure mode nothing adjusts the gain, so the meter also warns when the
// input clips (a forte chord too loud for the microphone setting) or stays very quiet. It looks at both sides: one may
// clip while the other is empty, and then the sound is on one side only (src/media/sides.ts).

import { signal } from '@preact/signals';
import { startsAgain } from './restart.ts';
import { Sides } from './sides.ts';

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
  private ears: AnalyserNode[] = [];
  private buf = new Float32Array(1024);
  private raf = 0;
  private clipAt = 0;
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
      this.src.connect(both).connect(split);
      this.ears = [0, 1].map((side) => {
        const ear = c.createAnalyser();
        ear.fftSize = this.buf.length;
        split.connect(ear, side);
        return ear;
      });
      this.loop();
    } catch {
      this.detach();
    }
  }

  private loop = (): void => {
    this.raf = requestAnimationFrame(this.loop);
    if (!this.ears.length || document.hidden) return;
    let peak = 0;
    const [left, right] = this.ears.map((ear) => {
      ear.getFloatTimeDomainData(this.buf);
      let sum = 0;
      for (let i = 0; i < this.buf.length; i++) {
        const v = this.buf[i];
        sum += v * v;
        const a = v < 0 ? -v : v;
        if (a > peak) peak = a;
      }
      return sum / this.buf.length;
    });
    const now = performance.now();
    this.oneSided.value = this.sides.hear(left, right, now);
    const db = 10 * Math.log10(Math.max(left, right) + 1e-18);
    const lvl = Math.max(0, Math.min(1, (db + 60) / 60));
    // smooth the fall, not the rise
    const prev = this.level.peek();
    this.level.value = lvl > prev ? lvl : prev * 0.85 + lvl * 0.15;
    if (peak >= 0.985) this.clipAt = now;
    const clipping = now - this.clipAt < 1500;
    if (clipping !== this.clipping.peek()) this.clipping.value = clipping;
  };

  detach(): void {
    cancelAnimationFrame(this.raf);
    try {
      this.src?.disconnect();
    } catch {
      // ignore
    }
    this.src = null;
    this.ears = [];
    this.track = null;
    this.level.value = 0;
    this.clipping.value = false;
  }
}
