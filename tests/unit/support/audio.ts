// An AudioContext in memory, for what the app does around the sound: which nodes are connected, when it runs, on
// which output, and what happens when one of its processors dies. It computes nothing: what is heard is tested in
// real browsers, and the processors themselves block by block (aec-worklet.test.ts, level.test.ts…).
//
//   audioGlobals();                         // before the pages load: they find an AudioContext
//   FakeContext.engine.change('suspended')  // the system took the sound

import { readFileSync } from 'node:fs';
import { vi } from 'vitest';
import { Track } from './browser.ts';
import { thisPage, type Page } from './pages.ts';

type Any = Record<string | symbol, unknown>;

/** A node of any kind: whatever is asked of it is there, and does nothing. */
export class FakeNode {
  readonly to: FakeNode[] = [];
  readonly told: unknown[] = [];
  readonly port = {
    postMessage: (m: unknown) => this.told.push(m),
    onmessage: null as unknown,
    open: true,
    close() {
      this.open = false;
    },
  };
  onprocessorerror: ((e: unknown) => void) | null = null;

  constructor(
    readonly kind: string,
    readonly made: unknown[] = [],
  ) {
    return new Proxy(this, {
      get: (t, p) => (p in t ? (t as unknown as Any)[p] : ((t as unknown as Any)[p] = param())),
    });
  }

  connect(n: FakeNode): FakeNode {
    this.to.push(n);
    return n;
  }
  disconnect(n?: FakeNode): void {
    if (n) this.to.splice(0, this.to.length, ...this.to.filter((x) => x !== n));
    else this.to.length = 0;
  }
}

/** A parameter, a method, a list: asked for in passing, and never looked at. */
function param(): unknown {
  const f = (): unknown => undefined;
  return new Proxy(f, { get: (t, p) => (p === 'value' ? 0 : p in t ? (t as unknown as Any)[p] : param()) });
}

export class FakeContext extends EventTarget {
  /** every context made since audioGlobals() */
  static all: FakeContext[] = [];
  static nodes: FakeNode[] = [];
  /** the audio engine's (the level meter has one of its own) */
  static get engine(): FakeContext {
    return FakeContext.all.findLast((c) => c.options?.latencyHint)!;
  }
  /** worklets that cannot be downloaded now */
  static offline = false;
  /** the rate of the sound card */
  static deviceRate = 48_000;
  /** asked to start, it does, or never answers (a phone in a call) */
  static starts: 'at once' | 'never' = 'at once';

  state: string = 'suspended';
  sinkId = '';
  sampleRate: number;
  currentTime = 0;
  baseLatency = 0.01;
  destination = new FakeNode('destination');
  /** how often it was asked to start */
  resumed = 0;
  readonly page: Page = thisPage();
  readonly audioWorklet = {
    addModule: async () => {
      if (FakeContext.offline) throw new DOMException('no connection', 'AbortError');
    },
  };

  constructor(readonly options?: AudioContextOptions) {
    super();
    this.sampleRate = options?.sampleRate ?? FakeContext.deviceRate;
    FakeContext.all.push(this);
    return new Proxy(this, {
      get: (t, p) => {
        const v =
          p in t ? (t as unknown as Any)[p] : typeof p === 'string' && p.startsWith('create') ? make(p) : undefined;
        return typeof v === 'function' ? v.bind(t) : v;
      },
    });
  }

  /** It runs, stops, is interrupted: the page is told. */
  change(state: string): void {
    if (state === this.state) return;
    this.state = state;
    this.page.run(() => this.dispatchEvent(new Event('statechange')));
  }

  async resume(): Promise<void> {
    this.resumed++;
    if (FakeContext.starts === 'never') return new Promise(() => {});
    this.change('running');
  }

  async setSinkId(id: string): Promise<void> {
    this.sinkId = id;
  }

  async close(): Promise<void> {
    this.change('closed');
  }
}

/** AudioBuffer. */
class Buffer {
  private data: Float32Array[];
  constructor(
    readonly numberOfChannels: number,
    readonly length: number,
    readonly sampleRate: number,
  ) {
    this.data = Array.from({ length: numberOfChannels }, () => new Float32Array(length));
  }
  getChannelData(c: number): Float32Array {
    return this.data[c];
  }
}

const make =
  (kind: string) =>
  (...made: unknown[]): FakeNode => {
    if (kind === 'createBuffer') return new Buffer(...(made as [number, number, number])) as unknown as FakeNode;
    const n = new FakeNode(kind.slice('create'.length), made);
    if (kind === 'createMediaStreamDestination')
      (n as unknown as Any).stream = new MediaStream([new Track('audio', 'processed') as unknown as MediaStreamTrack]);
    FakeContext.nodes.push(n);
    return n;
  };

/** AudioWorkletNode: `kind` is the processor's name. */
export class FakeWorkletNode extends FakeNode {
  constructor(_: unknown, name: string, options?: unknown) {
    super(name, [options]);
    FakeContext.nodes.push(this);
  }

  /** Its processor threw on the audio thread: from then on it gives silence, and the page is told. */
  die(page: Page): void {
    page.run(() => this.onprocessorerror?.(new Event('processorerror')));
  }
}

/** From here on, pages find all this in their browser (vi.unstubAllGlobals() ends it). */
export function audioGlobals(): void {
  Object.assign(FakeContext, { all: [], nodes: [], offline: false, starts: 'at once', deviceRate: 48_000 });
  vi.stubGlobal('AudioWorkletNode', FakeWorkletNode);
  const wasm = readFileSync(new URL('../../../src/media/aec.wasm', import.meta.url));
  vi.stubGlobal('fetch', async () => {
    if (FakeContext.offline) throw new TypeError('Failed to fetch');
    return new Response(wasm);
  });
}
