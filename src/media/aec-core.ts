// One echo canceller, without the browser: src/media/aec.wasm (SpeexDSP MDF, third_party/speexdsp) for one source of
// echo, with the search for that echo's delay. Used on the audio thread by src/media/aec.worklet.ts (one of these per
// source); tested in tests/unit/aec-core.test.ts.
//
// The reference (what a source plays) is delayed first: its echo reaches the microphone after the output and input
// latencies, and the filter's length is better spent on the room than on that wait. The delay is measured here, not
// taken from the latencies browsers report (they can be off, and a reference later than its echo cannot be cancelled
// at all): the onsets in what the speakers play are matched with the onsets the microphone hears (block energies,
// cross-correlated over the last second), the way WebRTC's own echo canceller finds it. Until then: no delay, which
// the filter's length covers.
//
// It runs where a late block is a hole in the sound, so its cost is the same for every block: the search looks at one
// lag per block instead of all of them at once (a spike of several blocks' time on a phone), nothing is allocated,
// and a source that has been silent for longer than its echo can last costs nothing (idle).
//
//   idle ──the source plays──► running ──silent for longer than its echo──► idle
//     (the microphone passes)     (one block of crossfade each way: no click)

export const FRAME = 128;
const MAX_DELAY_S = 1;
/** delay search: block energy history and the lags tried (blocks of 128 samples, 2.7 ms at 48 kHz) */
const HIST = 640;
const WINDOW = 375;
const MAX_LAG = 240;
/** keep this much of the measured delay for the filter (the direct sound must not fall before it) */
const MARGIN = 8;
/** a block quieter than this (−90 dBFS) is silence: nothing the speakers play, no echo to cancel */
const SILENT = FRAME * 1e-9;
/** louder than this (−60 dBFS) counts as playing, for the statistics and the search */
const PLAYING = FRAME * 1e-6;

interface Exports {
  memory: WebAssembly.Memory;
  aec_init(frame: number, tail: number, mics: number, rate: number): number;
  aec_mic(): number;
  aec_ref(): number;
  aec_out(): number;
  aec_process(): void;
  aec_reset(): void;
}

export class EchoStage {
  private e: Exports | null = null;
  private mics = 0;
  private heap = new Float32Array(0);
  private pm = 0;
  private pr = 0;
  private po = 0;
  // the reference's delay line
  private readonly ring: Float32Array;
  private w = 0;
  private delay = 0;
  /** blocks in a row without sound from the source; idle once its last echo has passed */
  private quiet = Infinity;
  private running = false;
  /** the source played in the last block (louder than −60 dBFS) */
  playing = false;

  // delay search: block energies, then one lag at a time on a copy of their onsets
  private readonly eRef = new Float32Array(HIST);
  private readonly eMic = new Float32Array(HIST);
  private h = 0;
  private filled = 0;
  private since = 0;
  private readonly onMic = new Float32Array(WINDOW);
  private readonly onRef = new Float32Array(WINDOW + MAX_LAG);
  /** the lag looked at next (−1: no search under way) */
  private lag = -1;
  private bestC = 0;
  private best = -1;
  private sum = 0;
  private sum2 = 0;
  private lastLag = -1;
  private agree = 0;
  private found = false;

  private readonly wasm: WebAssembly.Module;
  private readonly rate: number;
  private readonly tail: number;
  private readonly searching: boolean;

  /** `tail`: the filter's length in samples (the room's echo after its delay). */
  constructor(wasm: WebAssembly.Module, rate: number, tail: number, searching = true) {
    this.wasm = wasm;
    this.rate = rate;
    this.tail = tail;
    this.searching = searching;
    this.ring = new Float32Array(Math.ceil((MAX_DELAY_S * rate) / FRAME + 1) * FRAME);
  }

  /** The echo's delay in use (ms). */
  get delayMs(): number {
    return (this.delay / this.rate) * 1000;
  }

  /** Is it cancelling now (the source plays, or its echo may still be in the room)? */
  get active(): boolean {
    return this.running;
  }

  /**
   * One block: `io` (the microphone, 1 or 2 channels of FRAME samples) without the echo of `ref`, in place. Throws
   * when the canceller cannot run here (the caller lets the microphone through).
   */
  process(io: Float32Array[], ref: Float32Array | undefined): void {
    let rawRef = 0;
    const ring = this.ring;
    const at = this.w;
    if (ref) {
      for (let i = 0; i < FRAME; i++) {
        const v = ref[i];
        ring[at + i] = v;
        rawRef += v * v;
      }
    } else ring.fill(0, at, at + FRAME);
    this.w = at + FRAME === ring.length ? 0 : at + FRAME;
    this.playing = rawRef > PLAYING;
    if (rawRef > SILENT) this.quiet = 0;
    else this.quiet++;

    const last = this.quiet * FRAME > this.delay + this.tail + MARGIN * FRAME * 4;
    const was = this.running;
    if (last && !was) {
      this.track(rawRef, 0);
      return;
    }
    const mics = Math.min(2, io.length);
    if (!this.e || this.mics !== mics) this.start(mics);
    this.running = !last;

    let rawMic = 0;
    const m0 = io[0];
    for (let i = 0; i < FRAME; i++) rawMic += m0[i] * m0[i];
    this.track(rawRef, rawMic);

    // the memory never grows (a fixed arena, third_party/speexdsp/sonora_aec.c): one view of it, kept
    const heap = this.heap;
    let r = at - this.delay;
    if (r < 0) r += ring.length;
    for (let i = 0; i < FRAME; i++) {
      heap[this.pr + i] = ring[r];
      if (++r === ring.length) r = 0;
    }
    for (let c = 0; c < mics; c++) heap.set(io[c], this.pm + c * FRAME);
    this.e!.aec_process();
    for (let c = 0; c < mics; c++) {
      const x = io[c];
      const o = this.po + c * FRAME;
      if (was && this.running) for (let i = 0; i < FRAME; i++) x[i] = heap[o + i];
      else
        for (let i = 0; i < FRAME; i++) {
          const g = (was ? FRAME - i : i) / FRAME;
          x[i] = heap[o + i] * g + x[i] * (1 - g);
        }
    }
  }

  private start(mics: number): void {
    if (!this.e) {
      const inst = new WebAssembly.Instance(this.wasm, { env: { cos: Math.cos, sin: Math.sin, exp: Math.exp } });
      this.e = inst.exports as unknown as Exports;
    }
    if (!this.e.aec_init(FRAME, this.tail, mics, this.rate)) throw new Error('aec_init');
    this.mics = mics;
    this.heap = new Float32Array(this.e.memory.buffer);
    this.pm = this.e.aec_mic() >> 2;
    this.pr = this.e.aec_ref() >> 2;
    this.po = this.e.aec_out() >> 2;
  }

  /** Remember the block's energies, and move the delay search on by one lag. */
  private track(ref: number, mic: number): void {
    if (!this.searching) return;
    this.eRef[this.h] = Math.log(ref + 1e-9);
    this.eMic[this.h] = Math.log(mic + 1e-9);
    this.h = (this.h + 1) % HIST;
    if (this.filled < HIST) this.filled++;
    if (this.lag >= 0) this.look();
    // one search a second: each over its own second of sound (overlapping ones would agree with each other)
    if (++this.since >= WINDOW && this.filled === HIST && this.lag < 0) {
      this.since = 0;
      this.begin();
    }
  }

  /** The onsets of the last second: rises in log energy (falls and steady parts say little about timing). */
  private begin(): void {
    const at = (k: number) => (this.h - 1 - k + 2 * HIST) % HIST;
    let active = 0;
    const loud = Math.log(PLAYING);
    for (let k = 0; k < WINDOW + MAX_LAG; k++) {
      const a = at(k);
      const b = at(k + 1);
      if (k < WINDOW) this.onMic[k] = Math.max(0, this.eMic[a] - this.eMic[b]);
      this.onRef[k] = Math.max(0, this.eRef[a] - this.eRef[b]);
      if (this.eRef[a] > loud) active++;
    }
    if (active < WINDOW / 4) return; // the speakers hardly played
    this.lag = 0;
    this.best = -1;
    this.bestC = this.sum = this.sum2 = 0;
  }

  /** One more lag: how well the microphone's onsets follow the speakers' at that distance. */
  private look(): void {
    const lag = this.lag;
    let c = 0;
    for (let k = 0; k < WINDOW; k++) c += this.onMic[k] * this.onRef[k + lag];
    this.sum += c;
    this.sum2 += c * c;
    if (c > this.bestC) {
      this.bestC = c;
      this.best = lag;
    }
    if (++this.lag < MAX_LAG) return;
    this.lag = -1;
    const mean = this.sum / MAX_LAG;
    const sd = Math.sqrt(Math.max(0, this.sum2 / MAX_LAG - mean * mean));
    // a clear peak only
    if (this.best >= 0 && this.bestC > mean + 4 * sd) this.heard(this.best);
  }

  private heard(lag: number): void {
    // searches in a row that agree (within a few blocks): two for the first estimate, three to change one in use
    // (each change costs what the filter learned)
    if (this.lastLag >= 0 && Math.abs(lag - this.lastLag) <= 2) this.agree++;
    else this.agree = 0;
    this.lastLag = lag;
    if (this.agree < (this.found ? 2 : 1)) return;
    this.found = true;
    const delay = Math.max(0, lag - MARGIN) * FRAME;
    // only a big change: a delay well inside the filter's length costs little, and each change costs what the
    // filter learned (seconds of echo while it learns again)
    if (Math.abs(delay - this.delay) <= 45 * FRAME) return;
    this.delay = delay;
    // a different alignment: what was learned is shifted; learn again
    this.e?.aec_reset();
  }
}
