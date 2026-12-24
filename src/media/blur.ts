// Background blur for the camera, on this device, only when asked for. Where the operating system blurs the
// camera itself (Windows Studio Effects, some laptops), its own effect is used: no work here. Otherwise the person
// is found in each frame by MediaPipe's selfie segmentation (Apache-2.0; its model and WebAssembly are served with
// the app, loaded the first time blur is turned on) and drawn sharp over a blurred copy of the picture.

import { canvasTrack, workerTicker } from './ticker.ts';

import solutionUrl from '@mediapipe/selfie_segmentation/selfie_segmentation.js?url';
import binarypbUrl from '@mediapipe/selfie_segmentation/selfie_segmentation.binarypb?url';
import tfliteUrl from '@mediapipe/selfie_segmentation/selfie_segmentation_landscape.tflite?url';
import tfliteSquareUrl from '@mediapipe/selfie_segmentation/selfie_segmentation.tflite?url';
import simdJsUrl from '@mediapipe/selfie_segmentation/selfie_segmentation_solution_simd_wasm_bin.js?url';
import simdWasmUrl from '@mediapipe/selfie_segmentation/selfie_segmentation_solution_simd_wasm_bin.wasm?url';
import simdDataUrl from '@mediapipe/selfie_segmentation/selfie_segmentation_solution_simd_wasm_bin.data?url';
import jsUrl from '@mediapipe/selfie_segmentation/selfie_segmentation_solution_wasm_bin.js?url';
import wasmUrl from '@mediapipe/selfie_segmentation/selfie_segmentation_solution_wasm_bin.wasm?url';

const FILES: Record<string, string> = {
  'selfie_segmentation.binarypb': binarypbUrl,
  'selfie_segmentation_landscape.tflite': tfliteUrl,
  'selfie_segmentation.tflite': tfliteSquareUrl,
  'selfie_segmentation_solution_simd_wasm_bin.js': simdJsUrl,
  'selfie_segmentation_solution_simd_wasm_bin.wasm': simdWasmUrl,
  'selfie_segmentation_solution_simd_wasm_bin.data': simdDataUrl,
  'selfie_segmentation_solution_wasm_bin.js': jsUrl,
  'selfie_segmentation_solution_wasm_bin.wasm': wasmUrl,
};

interface Segmenter {
  setOptions(o: { modelSelection?: number; selfieMode?: boolean }): void;
  onResults(cb: (r: { image: CanvasImageSource; segmentationMask: CanvasImageSource }) => void): void;
  send(i: { image: HTMLVideoElement | HTMLCanvasElement }): Promise<void>;
  initialize(): Promise<void>;
  close(): Promise<void>;
}

let lib: Promise<new (o: { locateFile: (f: string) => string }) => Segmenter> | null = null;

/** The solution's script (a classic script: it defines a global), once. */
function loadLib() {
  if (!lib) {
    lib = new Promise((resolve, reject) => {
      const w = window as unknown as {
        SelfieSegmentation?: new (o: { locateFile: (f: string) => string }) => Segmenter;
      };
      if (w.SelfieSegmentation) return resolve(w.SelfieSegmentation);
      const s = document.createElement('script');
      s.src = solutionUrl;
      s.crossOrigin = 'anonymous';
      s.onload = () => (w.SelfieSegmentation ? resolve(w.SelfieSegmentation) : reject(new Error('no segmenter')));
      s.onerror = () => reject(new Error('blur could not load'));
      document.head.appendChild(s);
    });
    lib.catch(() => (lib = null));
  }
  return lib;
}

/** The system blurs this camera itself (a capability of the track, where the platform offers it). */
export function systemBlur(track: MediaStreamTrack): boolean {
  const caps = track.getCapabilities?.() as MediaTrackCapabilities & { backgroundBlur?: boolean[] };
  return Array.isArray(caps?.backgroundBlur) && caps.backgroundBlur.includes(true);
}

export async function setSystemBlur(track: MediaStreamTrack, on: boolean): Promise<boolean> {
  try {
    await track.applyConstraints({ backgroundBlur: on } as MediaTrackConstraints);
    return true;
  } catch {
    return false;
  }
}

/**
 * Does the canvas know filters? Safari does not (and says nothing when one is set: the background was only a smaller
 * copy of itself, and everybody could see the room).
 */
const canFilter = (): boolean =>
  typeof CanvasRenderingContext2D !== 'undefined' && 'filter' in CanvasRenderingContext2D.prototype;

/** Has this browser WebGL? The segmentation needs it, and without it opens an alert of its own, in English, that stops
 * the page until it is closed: MIDI, the chat, everything. (Graphics acceleration turned off, an old graphics card.) */
function canDraw3d(): boolean {
  const c = document.createElement('canvas');
  const gl = c.getContext('webgl2') ?? c.getContext('webgl');
  // (a browser allows only so many at a time)
  gl?.getExtension('WEBGL_lose_context')?.loseContext();
  return !!gl;
}

/** no frame for this long: not a slow device, but one that slept (a laptop closed for a moment) */
const SLEPT_MS = 10_000;

/** so many masks in a row that failed: that one will not make any more */
const FAILURES = 10;
/** no graphics to start another one on: tried again after this long */
const AGAIN_MS = 5000;
/** another one for one that worked: not more often than this */
const RENEW_MS = 60_000;

/** What finds the person in a picture. */
interface Cutter {
  seg: Segmenter;
  /** Its graphics are gone (a laptop that slept, a phone that was in another app, a driver that started again): all it
   * gives from then on is empty masks, the person blurred with the room. */
  lost(): boolean;
}

/**
 * Those that are over, for the next picture. The library cannot be got rid of: it hangs listeners on the page that keep
 * all of it (about 40 MB) for as long as the page is open, also once it is closed, and the camera is started anew for
 * every lesson, turn of a tablet and choice of a camera. This way there are never more than were needed at once: two.
 */
const spare: Cutter[] = [];

class NoGraphics extends Error {}

async function cutter(): Promise<Cutter> {
  for (let c = spare.pop(); c; c = spare.pop()) if (!c.lost()) return c;
  if (!canDraw3d()) throw new NoGraphics('no WebGL');
  const Seg = await loadLib();
  const seg = new Seg({ locateFile: (f) => FILES[f] ?? f });
  seg.setOptions({ modelSelection: 1, selfieMode: false });
  await seg.initialize();
  const gl = graphicsOf(seg);
  return { seg, lost: () => !!gl?.isContextLost() };
}

/** The library keeps the canvas it works on to itself, one level down, under a name that says nothing. */
function graphicsOf(seg: Segmenter): WebGLRenderingContext | WebGL2RenderingContext | null {
  const inside: unknown[] = Object.values(seg).flatMap((x) => (x && typeof x === 'object' ? Object.values(x) : []));
  const canvas = inside.find((x) => x instanceof HTMLCanvasElement);
  return canvas ? (canvas.getContext('webgl2') ?? canvas.getContext('webgl')) : null;
}

/** A camera with its background blurred: `track` is what to send. */
export class Blurred {
  readonly track: MediaStreamTrack;
  private pushFrame: () => void;
  private canvas = document.createElement('canvas');
  private g: CanvasRenderingContext2D;
  private video = document.createElement('video');
  private busy = false;
  /** masks that failed, in a row */
  private failures = 0;
  /** the one at work now gave a mask: it can work here */
  private works = false;
  /** the last time another one was started: when, and what `looks` was */
  private renewed = { at: -Infinity, looks: -1 };
  private nextSeg = 0;
  /** the latest mask (white where the person is) */
  private mask = document.createElement('canvas');
  /** the background, small (blurred there) */
  private small = document.createElement('canvas');
  /** half of it, a quarter, an eighth: the blur of a browser whose canvas has none */
  private smaller = Array.from({ length: canFilter() ? 0 : 3 }, () => document.createElement('canvas'));
  private stopTicker: (() => void) | null = null;
  /** the last time nothing ran here for so long that the computer must have slept */
  private sleptAt = -Infinity;
  /** counts how often the page was left and come back to: a phone stops a page that nobody looks at */
  private looks = 0;
  private readonly onLook = () => void this.looks++;
  private stopped = false;
  /** the frame the model sees: its own size (256×144), not the camera's (16 to 36 times fewer pixels to upload) */
  private modelIn = document.createElement('canvas');
  /** how long a mask takes here (ms, smoothed), and how many were made */
  private segMs = 0;
  private lastTick = 0;
  private stalls: number[] = [];
  private started = performance.now();
  private segs = 0;
  /** the device cannot keep up: blur gives up (the caller sends the camera as it is) */
  onTooSlow: (() => void) | null = null;

  private constructor(
    private source: MediaStreamTrack,
    private cut: Cutter,
  ) {
    const st = source.getSettings();
    this.canvas.width = st.width ?? 1280;
    this.canvas.height = st.height ?? 720;
    this.g = this.canvas.getContext('2d')!;
    // a frame each time one is drawn (a stream that captures on its own stops while the tab is in the background)
    const c = canvasTrack(this.canvas, st.frameRate ?? 30);
    this.track = c.track;
    this.pushFrame = c.frame;
    this.track.contentHint = 'motion';
    this.video.muted = true;
    this.video.playsInline = true;
    this.video.srcObject = new MediaStream([source]);
  }

  /** Blur `source` (loads the segmentation the first time). */
  static async create(source: MediaStreamTrack): Promise<Blurred> {
    const b = new Blurred(source, await cutter());
    b.cut.seg.onResults((r) => b.keepMask(r.segmentationMask));
    await b.video.play().catch(() => {});
    const fps = Math.min(30, source.getSettings().frameRate ?? 30);
    // a worker's timer: the picture keeps going while the tab is in the background
    b.stopTicker = workerTicker(Math.round(1000 / fps), () => b.tick());
    document.addEventListener('visibilitychange', b.onLook);
    return b;
  }

  /**
   * Every frame: the picture with the latest mask (a person moves little between two). The mask itself is renewed
   * at most 15 times a second, and never for more than about a sixth of the time: a slow device keeps its picture
   * smooth and its page responsive, with a mask a little behind.
   */
  private tick(): void {
    if (this.stopped) return;
    // the page itself stalling (frames due every 33 ms arriving half a second late, again and again): whatever
    // the cause, a blurred background is not worth a frozen lesson
    const t = performance.now();
    const gap = this.lastTick ? t - this.lastTick : 0;
    if (gap > 400 && !this.slept(gap, t)) {
      this.stalls = [...this.stalls.filter((x) => t - x < 10_000), t];
      // three short stalls in ten seconds, or a single long one (a mask that holds the page for seconds: a slow
      // graphics path, where the next mask would only come a minute later)
      if ((this.stalls.length >= 3 || gap > 2000) && t - this.started > 4000) this.onTooSlow?.();
    }
    // (a page in the background may be stopped until it is looked at again: that gap is none of ours)
    this.lastTick = document.hidden ? 0 : t;
    if (this.video.readyState < 2) return;
    const vw = this.video.videoWidth;
    const vh = this.video.videoHeight;
    if (vw && (vw !== this.canvas.width || vh !== this.canvas.height)) {
      this.canvas.width = vw;
      this.canvas.height = vh;
    }
    // (before the first mask it is empty: all is background, and nobody sees the room)
    this.draw(this.video, this.mask);
    this.pushFrame();
    const now = performance.now();
    if (this.busy || now < this.nextSeg) return;
    if (!this.cut.lost() && this.failures < FAILURES) void this.segment(now);
    // (it never worked: another one would not either)
    else if (!this.cut.lost() && !this.works) this.onTooSlow?.();
    else if (this.mayRenew(now)) void this.renew();
    // all is background until then
    else if (this.works) this.clearMask();
  }

  /**
   * Another one now? Each costs 40 MB for good (see `spare`). Not while nobody looks: a phone takes the graphics away from
   * a page in the background, and would again and again. One that was lost before it gave a mask: not before the page has
   * been left and looked at once more.
   */
  private mayRenew(now: number): boolean {
    if (document.hidden) return false;
    return this.works ? now - this.renewed.at > RENEW_MS : this.looks !== this.renewed.looks;
  }

  private clearMask(): void {
    this.mask.getContext('2d')!.clearRect(0, 0, this.mask.width, this.mask.height);
  }

  /** The one at work will not make masks any more: another one. Until it does, all is background. */
  private async renew(): Promise<void> {
    this.busy = true;
    this.clearMask();
    const { looks } = this;
    // (starting one may hold the page for a moment, as at the beginning: that is not a slow device)
    this.started = Infinity;
    try {
      const next = await cutter();
      if (this.stopped) return void spare.push(next);
      this.cut = next;
      next.seg.onResults((r) => this.keepMask(r.segmentationMask));
      this.failures = this.segs = 0;
      this.works = false;
      this.renewed = { at: performance.now(), looks };
    } catch (e) {
      if (e instanceof NoGraphics) this.nextSeg = performance.now() + AGAIN_MS;
      else this.renewed = { at: performance.now(), looks };
    } finally {
      this.busy = false;
      this.started = performance.now();
      this.stalls = [];
    }
  }

  /** Nothing ran for `gap` ms: did the computer sleep, rather than work? Not if it happens again within a minute. */
  private slept(gap: number, now: number): boolean {
    if (gap < SLEPT_MS) return false;
    const again = now - this.sleptAt < 60_000;
    this.sleptAt = now;
    return !again;
  }

  private async segment(started: number): Promise<void> {
    this.busy = true;
    const { looks } = this;
    let failed = false;
    try {
      const iw = 256;
      const ih = Math.round((iw * this.canvas.height) / this.canvas.width) || 144;
      if (this.modelIn.width !== iw || this.modelIn.height !== ih) {
        this.modelIn.width = iw;
        this.modelIn.height = ih;
      }
      this.modelIn.getContext('2d')!.drawImage(this.video, 0, 0, iw, ih);
      await this.cut.seg.send({ image: this.modelIn });
    } catch {
      // a frame lost: the next one comes
      failed = true;
    } finally {
      this.busy = false;
      this.failures = failed ? this.failures + 1 : 0;
      if (this.stopped) this.giveBack();
      const now = performance.now();
      const took = now - started;
      // the page was left, or the computer slept, in the middle of it: that says nothing of the device
      const away =
        looks !== this.looks || (took > SLEPT_MS && (now - this.lastTick > SLEPT_MS || this.sleptAt > started));
      // a slow device: the mask renewed less often (its work never more than about a sixth of the time)
      this.nextSeg = started + Math.max(1000 / 15, away ? took : took * 6);
      // the first mask includes the model's warm-up; after it, a device that needs a quarter second or more per
      // mask is too slow: the lesson must not suffer for a blurred background
      if (away) {
        this.segs++;
      } else if (this.segs++ > 0) {
        this.segMs = this.segMs ? this.segMs * 0.7 + took * 0.3 : took;
        // slow on average, or one mask that held the page for a second: either is a frozen lesson
        if (((this.segs > 6 && this.segMs > 250) || took > 1000) && !this.stopped) this.onTooSlow?.();
      } else if (took > 5000 && !this.stopped) {
        // even the warm-up (the model's first run) should not take seconds
        this.onTooSlow?.();
      }
    }
  }

  /** The newest mask, kept (at its own small size) for the frames until the next one. */
  private keepMask(mask: CanvasImageSource): void {
    // (gone in the middle of it: an empty one)
    if (this.cut.lost()) return;
    this.works = true;
    const m = mask as { width: number; height: number };
    const w = Math.min(320, m.width || 256);
    const h = Math.round((w * (m.height || 144)) / (m.width || 256));
    if (this.mask.width !== w || this.mask.height !== h) {
      this.mask.width = w;
      this.mask.height = h;
    }
    const g = this.mask.getContext('2d')!;
    g.clearRect(0, 0, w, h);
    // softened at its edge here, where it is small: scaled up, the edge stays soft
    g.filter = 'blur(1.5px)';
    g.drawImage(mask, 0, 0, w, h);
    g.filter = 'none';
  }

  /**
   * The person sharp over a blurred background. The blur is made on a copy a quarter of the size (sixteen times
   * fewer pixels: cheap without a graphics processor too), and scaling it back up softens it further.
   */
  private draw(image: CanvasImageSource, mask: CanvasImageSource): void {
    const g = this.g;
    const { width: w, height: h } = this.canvas;
    const sw = Math.max(16, Math.round(w / 4));
    const sh = Math.max(9, Math.round(h / 4));
    if (this.small.width !== sw || this.small.height !== sh) {
      this.small.width = sw;
      this.small.height = sh;
    }
    const sg = this.small.getContext('2d')!;
    sg.filter = 'blur(3px)';
    // a little larger, so the blurred edges stay out of the frame
    const m = sw * 0.04;
    sg.drawImage(image, -m, -m, sw + 2 * m, sh + 2 * m);
    sg.filter = 'none';
    this.soften(sg, sw, sh);
    g.save();
    g.clearRect(0, 0, w, h);
    g.imageSmoothingQuality = 'high';
    g.drawImage(mask, 0, 0, w, h);
    g.globalCompositeOperation = 'source-in';
    g.drawImage(image, 0, 0, w, h);
    g.globalCompositeOperation = 'destination-over';
    g.drawImage(this.small, 0, 0, w, h);
    g.restore();
  }

  /** Without filters: down to an eighth in three steps and up again, each step mixing neighbours (a wide, soft blur). */
  private soften(sg: CanvasRenderingContext2D, sw: number, sh: number): void {
    let from = this.small;
    const step = (to: HTMLCanvasElement, w: number, h: number) => {
      const g = to.getContext('2d')!;
      g.imageSmoothingQuality = 'high';
      g.drawImage(from, 0, 0, w, h);
      from = to;
    };
    this.smaller.forEach((c, i) => {
      const [w, h] = [Math.max(2, sw >> (i + 1)), Math.max(2, sh >> (i + 1))];
      if (c.width !== w || c.height !== h) {
        c.width = w;
        c.height = h;
      }
      step(c, w, h);
    });
    for (const c of this.smaller.slice(0, -1).reverse()) step(c, c.width, c.height);
    if (from !== this.small) sg.drawImage(from, 0, 0, sw, sh);
  }

  /** For the next picture. */
  private giveBack(): void {
    const { seg } = this.cut;
    seg.onResults(() => {});
    if (this.failures) void seg.close().catch(() => {});
    else spare.push(this.cut);
  }

  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    this.stopTicker?.();
    document.removeEventListener('visibilitychange', this.onLook);
    // (one that is making a mask, once it has)
    if (!this.busy) this.giveBack();
    this.track.stop();
    this.video.srcObject = null;
  }

  get input(): MediaStreamTrack {
    return this.source;
  }
}
