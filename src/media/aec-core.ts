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
// Music repeats itself: with a drum beat, the onsets match as well one beat late, where the filter would learn nothing.
// So a match is weighed (weigh(), once a second) over several seconds, against the best one the filter already covers,
// and nothing is changed while the echo is being taken out: each change costs what the filter has learned, seconds of
// echo. tests/unit/aec-core.test.ts has the music that fooled it.
//
// It runs where a late block is a hole in the sound, so its cost is the same for every block: the search looks at one
// lag per block instead of all of them at once (a spike of several blocks' time on a phone), nothing is allocated,
// and a source that has been silent for longer than its echo can last costs nothing (idle).
//
//   idle ──the source plays──► running ──silent for longer than its echo──► idle
//     (the microphone passes)     (one block of crossfade each way: no click)

export const FRAME = 128;
/** delay search: block energy history and the lags tried (blocks of 128 samples, 2.7 ms at 48 kHz) */
const HIST = 640;
const WINDOW = 375;
const MAX_LAG = 240;
/** keep this much of the measured delay for the filter (the direct sound must not fall before it) */
const MARGIN = 8;
/** from the delay in use, the filter covers an echo up to this many blocks later (120 ms), and the room's after it */
const COVERED = 45;
/** this much echo taken out (as a power ratio: 8 dB): the delay in use is right, or right enough */
const WORKS = 10 ** 0.8;
/** and with less than this (2 dB), it may well be wrong */
const FAILS = 10 ** 0.2;
/** a better delay is that much more likely than any the filter covers now */
const BETTER = 1.4;
/** seconds the amount taken out is measured over */
const SECONDS = 3;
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
  private readonly e: Exports;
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
  /** what makes the matches of this search comparable with those of the others */
  private norm = 0;
  private searches = 0;
  /** how well each lag has matched, over the last seconds */
  private readonly match = new Float32Array(MAX_LAG);
  /** the lag that matched best the last time, and the evidence for it so far */
  private best = -1;
  private evidence = 0;
  private doubts = 0;
  /** the microphone's power before and after, while the source plays: this second, and the last ones */
  private before = 0;
  private after = 0;
  private readonly befores = new Float32Array(SECONDS);
  private readonly afters = new Float32Array(SECONDS);

  private readonly rate: number;
  private readonly tail: number;
  private readonly searching: boolean;

  /**
   * `tail`: the filter's length in samples (the room's echo after its delay). `mics`: the microphone's channels. Made
   * ready here, not at the source's first sound: that takes as long as a block lasts, or longer. Throws when the
   * canceller cannot run here.
   */
  constructor(wasm: WebAssembly.Module, rate: number, tail: number, searching = true, mics = 1) {
    this.rate = rate;
    this.tail = tail;
    this.searching = searching;
    // (the longest delay the search can find, whatever the sample rate)
    this.ring = new Float32Array(MAX_LAG * FRAME);
    const inst = new WebAssembly.Instance(wasm, { env: { cos: Math.cos, sin: Math.sin, exp: Math.exp } });
    this.e = inst.exports as unknown as Exports;
    this.start(Math.min(2, mics));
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

    // (also while idle: a microphone taken for silent until the source plays would seem to start with it)
    let rawMic = 0;
    const m0 = io[0];
    for (let i = 0; i < FRAME; i++) rawMic += m0[i] * m0[i];
    this.track(rawRef, rawMic);

    const last = this.quiet * FRAME > this.delay + this.tail + MARGIN * FRAME * 4;
    const was = this.running;
    if (last && !was) return;
    const mics = Math.min(2, io.length);
    if (this.mics !== mics) this.start(mics);
    this.running = !last;

    // the memory never grows (a fixed arena, third_party/speexdsp/sonora_aec.c): one view of it, kept
    const heap = this.heap;
    let r = at - this.delay;
    if (r < 0) r += ring.length;
    for (let i = 0; i < FRAME; i++) {
      heap[this.pr + i] = ring[r];
      if (++r === ring.length) r = 0;
    }
    for (let c = 0; c < mics; c++) heap.set(io[c], this.pm + c * FRAME);
    this.e.aec_process();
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
    // how much is taken out, while the echo is there (not in the pauses, where there is none to take out)
    if (this.quiet * FRAME < this.delay + COVERED * FRAME) {
      this.before += rawMic;
      for (let i = 0; i < FRAME; i++) this.after += m0[i] * m0[i];
    }
  }

  private start(mics: number): void {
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
    let mic = 0;
    let ref = 0;
    let r0 = 0;
    let r1 = 0;
    for (let k = 0; k < WINDOW + MAX_LAG; k++) {
      const a = at(k);
      const b = at(k + 1);
      if (k < WINDOW) {
        const m = Math.max(0, this.eMic[a] - this.eMic[b]);
        this.onMic[k] = m;
        mic += m * m;
      }
      // each onset a little wider: an echo that falls between two blocks matches as well as one that falls on a block
      // (a beat that is not a whole number of blocks made the next one look better than the true one)
      const r2 = Math.max(0, this.eRef[a] - this.eRef[b]);
      const r = (r0 + 2 * r1 + r2) / 4;
      if (k) this.onRef[k - 1] = r;
      ref += r * r;
      r0 = r1;
      r1 = r2;
      if (this.eRef[a] > loud) active++;
    }
    this.onRef[WINDOW + MAX_LAG - 1] = (r0 + 2 * r1) / 4;
    if (active < WINDOW / 4) return; // the speakers hardly played
    this.norm = 1 / Math.sqrt((mic * ref * WINDOW) / (WINDOW + MAX_LAG) + 1);
    this.searches++;
    this.lag = 0;
  }

  /** One more lag: how well the microphone's onsets follow the speakers' at that distance. */
  private look(): void {
    const lag = this.lag;
    let c = 0;
    for (let k = 0; k < WINDOW; k++) c += this.onMic[k] * this.onRef[k + lag];
    this.match[lag] += Math.max(0.25, 1 / this.searches) * (c * this.norm - this.match[lag]);
    if (++this.lag < MAX_LAG) return;
    this.lag = -1;
    this.weigh();
  }

  /** All the lags were looked at once more: is the delay in use still the right one? */
  private weigh(): void {
    const n = this.searches % SECONDS;
    this.befores[n] = this.before;
    this.afters[n] = this.after;
    this.before = this.after = 0;
    let was = 1e-9;
    let is = 1e-9;
    for (let k = 0; k < SECONDS; k++) {
      was += this.befores[k];
      is += this.afters[k];
    }

    const m = this.match;
    const from = this.delay / FRAME;
    const to = from + MARGIN + COVERED;
    let best = 0;
    let covered = 0;
    let sum = 0;
    let sum2 = 0;
    for (let l = 0; l < MAX_LAG; l++) {
      sum += m[l];
      sum2 += m[l] * m[l];
      if (m[l] > m[best]) best = l;
      if (l > from && l <= to && m[l] > covered) covered = m[l];
    }
    const mean = sum / MAX_LAG;
    const peak = m[best] - mean;
    /** how far it stands out of the others, in standard deviations */
    const clear = peak / (Math.sqrt(Math.max(0, sum2 / MAX_LAG - mean * mean)) + 1e-9);

    if (Math.abs(best - this.best) > 2) this.evidence = this.doubts = 0;
    this.best = best;
    if ((best > from && best <= to) || was > is * WORKS) {
      this.evidence = this.doubts = 0;
      return;
    }
    // the same lag, again and again: two clear matches are enough, or four fair ones. One that is no better than what
    // the filter covers (one beat late?) only when nothing is taken out for longer
    if (clear >= 3 && peak > BETTER * (covered - mean)) this.evidence += clear >= 4 ? 2 : 1;
    if (clear >= 3 && was < is * FAILS) this.doubts++;
    if (this.evidence >= 4 || this.doubts >= 5) this.move(Math.max(0, best - MARGIN) * FRAME);
  }

  /** Another delay: what was learned is shifted; learn again. */
  private move(delay: number): void {
    this.delay = delay;
    this.evidence = this.doubts = 0;
    this.befores.fill(0);
    this.afters.fill(0);
    this.e.aec_reset();
  }
}
