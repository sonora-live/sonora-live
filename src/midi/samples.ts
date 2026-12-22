// The grand piano's samples: which there are, and having them loaded.
//
//   idle ──load()──► loading ──all in──► done
//                      │   ▲
//   three failures in a │   │ one arrives
//   row (no network)    ▼   │
//                      stuck (goes on trying, less and less often)
//
// `ready` comes on the way: when the main layer is in. A sample that could not be fetched goes back in the queue; one
// this browser cannot decode is not asked for again, and not counted.

import { signal } from '@preact/signals';
import versions from 'virtual:sonora-assets';

/** Sampled notes per layer (MIDI numbers), from public/piano. */
export const SAMPLES: Record<LayerName, number[]> = {
  pp: [
    23, 27, 29, 31, 33, 35, 37, 38, 40, 41, 43, 45, 47, 48, 50, 52, 53, 55, 56, 57, 58, 59, 60, 62, 64, 65, 67, 69, 71,
    72, 74, 76, 77, 79, 80, 81, 82, 83, 85, 86, 87, 89, 90, 91, 92, 93, 94, 95, 96, 97, 98, 99, 100, 101, 102, 103, 104,
    105, 106, 107, 108,
  ],
  mp: [
    23, 27, 29, 31, 33, 35, 37, 38, 40, 41, 43, 45, 47, 48, 50, 52, 53, 55, 56, 57, 58, 59, 60, 62, 64, 65, 67, 69, 71,
    72, 74, 76, 77, 79, 80, 81, 82, 83, 85, 86, 87, 88, 89, 90, 91, 92, 93, 94, 95, 96, 97, 98, 99, 101, 102, 103, 104,
    105, 106,
  ],
  mf: [
    23, 27, 29, 31, 33, 35, 37, 38, 40, 41, 43, 45, 47, 48, 50, 52, 53, 55, 56, 57, 58, 59, 60, 62, 64, 65, 67, 69, 71,
    72, 74, 76, 77, 79, 80, 81, 82, 83, 85, 86, 87, 88, 89, 90, 91, 92, 93, 94, 95, 96, 97, 98, 99, 100, 101, 102, 103,
    104, 105, 106, 107, 108,
  ],
  ff: [
    23, 27, 29, 31, 33, 35, 37, 38, 40, 41, 43, 45, 47, 48, 50, 52, 53, 55, 56, 57, 58, 59, 60, 62, 64, 65, 67, 69, 71,
    72, 74, 76, 77, 79, 80, 81, 82, 83, 85, 86, 88, 89, 91, 93,
  ],
};

export type LayerName = 'pp' | 'mp' | 'mf' | 'ff';

/** the most used layer first */
export const LOAD_ORDER: LayerName[] = ['mf', 'mp', 'pp', 'ff'];

const PCS = ['c', 'cs', 'd', 'ds', 'e', 'f', 'fs', 'g', 'gs', 'a', 'as', 'b'];

/** File name of a sample: the set names middle C "C3". */
export function sampleName(layer: LayerName, midi: number): string {
  const oct = Math.floor(midi / 12) - 2;
  return `${layer}-${PCS[midi % 12]}${oct < 0 ? `m${-oct}` : oct}`;
}

/** Nearest sampled note in a layer (ties: the higher one, pitched down, sounds more natural). */
export function nearestSample(layer: LayerName, note: number): { sample: number; dist: number } {
  let best = SAMPLES[layer][0];
  for (const s of SAMPLES[layer]) {
    const d = Math.abs(s - note);
    const bd = Math.abs(best - note);
    if (d < bd || (d === bd && s > best)) best = s;
  }
  return { sample: best, dist: Math.abs(best - note) };
}

/**
 * The order to load a layer's samples in: each next one is the farthest from those already loaded (starting from
 * middle C), so the whole keyboard is soon covered by samples a few semitones away, then filled in.
 */
export function spreadOrder(samples: number[]): number[] {
  const left = [...samples];
  const out: number[] = [];
  const start = nearestIn(left, 60);
  out.push(start);
  left.splice(left.indexOf(start), 1);
  while (left.length) {
    let best = left[0];
    let bestGap = -1;
    for (const s of left) {
      const gap = Math.min(...out.map((o) => Math.abs(o - s)), s - 18, 111 - s);
      // ties: nearer the middle of the keyboard first
      if (gap > bestGap || (gap === bestGap && Math.abs(s - 64) < Math.abs(best - 64))) {
        best = s;
        bestGap = gap;
      }
    }
    out.push(best);
    left.splice(left.indexOf(best), 1);
  }
  return out;
}

function nearestIn(list: number[], note: number): number {
  return list.reduce((a, b) => (Math.abs(b - note) < Math.abs(a - note) ? b : a));
}

/** Where the note starts (the files may have a little silence before the hammer). */
function onsetOf(buf: AudioBuffer): number {
  const d = buf.getChannelData(0);
  const max = Math.min(d.length, Math.floor(buf.sampleRate * 0.05));
  for (let i = 0; i < max; i++) if (Math.abs(d[i]) > 0.003) return Math.max(0, (i - 16) / buf.sampleRate);
  return 0;
}

type Format = 'ogg' | 'm4a';
type Sample = { buf: AudioBuffer; offset: number };

/** stuck: several failures in a row (it goes on trying, and is loading again with the first one that works) */
export type SamplesState = 'idle' | 'loading' | 'stuck' | 'done';

export interface Loading {
  at: SamplesState;
  /** samples in, and how many there are to have */
  loaded: number;
  total: number;
  /** the main layer is in */
  ready: boolean;
}

/** background loading: the pause after each sample (ms) */
const GENTLE_GAP_MS = 250;
/** loading for notes about to be played: the pause after each sample (ms) */
const URGENT_GAP_MS = 30;
/** the pause after a failure (ms), doubled at each further one in a row, up to RETRY_MAX_MS */
const RETRY_MS = 1000;
const RETRY_MAX_MS = 30_000;
/** failures in a row before saying so */
const STUCK_AFTER = 3;

export class SampleLoader {
  readonly state = signal<Loading>({ at: 'idle', loaded: 0, total: 0, ready: false });
  private decode: (data: ArrayBuffer) => Promise<AudioBuffer>;
  private base: string;
  private samples = new Map<string, Sample>();
  private queue: { layer: LayerName; note: number }[] = [];
  private format: Format = 'ogg';
  /** entering a lesson: a longer pause after each sample */
  private gentle = true;
  private busy = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  /** failures in a row */
  private failures = 0;
  private all: Promise<void> | null = null;
  private finish: () => void = () => {};

  constructor(
    decode: (data: ArrayBuffer) => Promise<AudioBuffer>,
    base = `${import.meta.env?.BASE_URL ?? './'}piano/`,
  ) {
    this.decode = decode;
    this.base = base;
  }

  get(name: string): Sample | undefined {
    return this.samples.get(name);
  }

  /** Load `layers`, one sample at a time (resolves when all are in). Again: `urgent` hurries what is still to come. */
  load(layers: LayerName[], format: Format, urgent: boolean): Promise<void> {
    if (urgent) this.gentle = false;
    if (!this.all) {
      this.format = format;
      for (const layer of layers) for (const note of spreadOrder(SAMPLES[layer])) this.queue.push({ layer, note });
      this.all = new Promise((resolve) => (this.finish = resolve));
      this.told();
    }
    this.next();
    return this.all;
  }

  /** A key is played whose own sample is still missing: fetch it next. */
  want(layer: LayerName, note: number): void {
    const { sample } = nearestSample(layer, note);
    const i = this.queue.findIndex((q) => q.layer === layer && q.note === sample);
    if (i > 0) this.queue.unshift(...this.queue.splice(i, 1));
  }

  /** Say where things stand. */
  private told(): void {
    const left = this.queue.length;
    const loaded = this.samples.size;
    this.state.value = {
      at: !left ? 'done' : this.failures >= STUCK_AFTER ? 'stuck' : 'loading',
      loaded,
      total: loaded + left,
      ready: loaded > 0 && !this.queue.some((q) => q.layer === LOAD_ORDER[0]),
    };
  }

  private next(): void {
    if (this.busy || this.timer !== null || !this.queue.length) return;
    this.busy = true;
    const item = this.queue[0];
    void this.fetch(item.layer, item.note).then((got) => {
      this.busy = false;
      // (its place may have changed: a key played meanwhile moves its own sample to the front)
      this.queue.splice(this.queue.indexOf(item), 1);
      let wait = this.gentle ? GENTLE_GAP_MS : URGENT_GAP_MS;
      if (got === 'again') {
        // a little further back, so that one missing file does not hold up the others
        this.queue.splice(4, 0, item);
        wait = Math.min(RETRY_MAX_MS, RETRY_MS * 2 ** this.failures++);
      } else this.failures = 0;
      this.told();
      if (!this.queue.length) return this.finish();
      this.timer = setTimeout(() => {
        this.timer = null;
        this.next();
      }, wait);
    });
  }

  /** Fetch and decode one sample. `again`: not now (the network, the server); `never`: this browser cannot use it. */
  private async fetch(layer: LayerName, note: number): Promise<'in' | 'again' | 'never'> {
    const name = sampleName(layer, note);
    const { format } = this;
    let data: ArrayBuffer;
    try {
      const r = await fetch(`${this.base}${format}/${name}.${format}${versions.piano ? `?v=${versions.piano}` : ''}`);
      if (!r.ok) return r.status === 404 ? 'never' : 'again';
      data = await r.arrayBuffer();
    } catch {
      return 'again';
    }
    try {
      const buf = await this.decode(data);
      this.samples.set(name, { buf, offset: onsetOf(buf) });
      return 'in';
    } catch {
      if (format === 'm4a' || this.samples.size) return 'never';
      // this browser cannot decode Opus in Ogg: AAC from here on
      this.format = 'm4a';
      return this.fetch(layer, note);
    }
  }
}
