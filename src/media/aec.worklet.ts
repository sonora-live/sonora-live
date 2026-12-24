// The echo cancellers on the audio thread (src/media/aec-core.ts), one after the other, on each block.
//
// Input 0: the microphone (1 or 2 channels). Inputs 1, 2…: one per source of echo, what it plays (mono): the others'
// voices, which play from their own audio elements, and what the page plays itself (the track, the clicks, the
// built-in piano). One canceller each, because each source reaches the microphone by a way of its own (another output
// buffer, another delay): a single filter could only learn one of them. Output: the microphone without their echo.
// Blocks of 128 samples, the audio thread's own: no added delay.

import { EchoStage, FRAME } from './aec-core.ts';

declare class AudioWorkletProcessor {
  readonly port: MessagePort;
  constructor(options?: { processorOptions?: unknown });
}
declare function registerProcessor(
  name: string,
  ctor: new (options: { processorOptions?: unknown }) => AudioWorkletProcessor,
): void;
declare const sampleRate: number;

class AecProcessor extends AudioWorkletProcessor {
  private stages: EchoStage[] = [];
  private alive = true;
  // statistics, sent every second: microphone and output power while the speakers play
  private micPow = 0;
  private outPow = 0;
  private blocks = 0;
  private playing = 0;
  /** the source heard most lately: its delay is the one told */
  private lead = 0;

  constructor(options: { processorOptions?: unknown }) {
    super(options);
    const o = (options.processorOptions ?? {}) as {
      module?: WebAssembly.Module;
      bytes?: ArrayBuffer;
      tail?: number;
      search?: boolean;
      sources?: number;
      channels?: number;
    };
    try {
      // compiled on the main thread when handed over (compiling here would stall the audio thread)
      const mod = o.module instanceof WebAssembly.Module ? o.module : new WebAssembly.Module(o.bytes!);
      const tail = Math.round((o.tail ?? 0.3) * sampleRate);
      for (let i = 0; i < (o.sources ?? 1); i++)
        this.stages.push(new EchoStage(mod, sampleRate, tail, o.search !== false, o.channels));
    } catch (e) {
      this.fail(e);
    }
    this.port.onmessage = (ev: MessageEvent<{ stop?: boolean; again?: boolean }>) => {
      if (ev.data?.stop) {
        this.alive = false;
        for (const s of this.stages) s.release();
        this.stages = [];
      }
      if (ev.data?.again) for (const s of this.stages) s.again();
    };
  }

  /** It cannot run here: the microphone passes as it is, and the page is told (it falls back to the browser's). */
  private fail(e: unknown): void {
    this.stages = [];
    this.port.postMessage({ failed: String(e) });
  }

  process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    // dropped: let the browser release this node
    if (!this.alive) return false;
    const mic = inputs[0] ?? [];
    const out = outputs[0] ?? [];
    for (let c = 0; c < out.length; c++) {
      const src = mic[c] ?? mic[0];
      if (src) out[c].set(src);
      else out[c].fill(0);
    }
    if (!mic.length || out[0]?.length !== FRAME || !this.stages.length) return true;
    let mp = 0;
    const o0 = out[0];
    for (let i = 0; i < FRAME; i++) mp += o0[i] * o0[i];
    let playing = false;
    try {
      for (let k = 0; k < this.stages.length; k++) {
        const s = this.stages[k];
        s.process(out, inputs[k + 1]?.[0]);
        if (s.playing) {
          playing = true;
          this.lead = k;
        }
      }
    } catch (e) {
      this.fail(e);
      return true;
    }
    if (playing) {
      let op = 0;
      for (let i = 0; i < FRAME; i++) op += o0[i] * o0[i];
      this.micPow += mp;
      this.outPow += op;
      this.playing++;
    }
    if (++this.blocks >= sampleRate / FRAME) {
      this.port.postMessage({
        // how much quieter the microphone is after cancelling, while the speakers play (echo + what is played here)
        reductionDb: this.playing > 10 ? 10 * Math.log10((this.micPow + 1e-12) / (this.outPow + 1e-12)) : null,
        playing: this.playing / this.blocks,
        delayMs: this.stages[this.lead].delayMs,
      });
      this.blocks = this.playing = 0;
      this.micPow = this.outPow = 0;
    }
    return true;
  }
}

registerProcessor('sonora-aec', AecProcessor);
