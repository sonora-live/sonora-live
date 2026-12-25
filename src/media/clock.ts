// The audio context's clock against the page's (performance.now()): which context time is heard at a given moment.
// The context's output timestamp says when what it renders reaches the speakers; scheduling sound for the moment it
// is heard is what keeps a backing track, a metronome and a count-in in time with each other and with the lesson.
//
// Only Chrome's timestamp says that. Firefox takes the output's delay off both of its times, and Safari gives the moment
// at which it hands the sound on: both say, a sound is heard as soon as it is made. (40 ms wrong with a cable, 200 with
// Bluetooth headphones: a student who played on the click was heard that much beside it. Firefox was measured at the
// output; Safari's is read in its source, RemoteAudioDestinationProxy.cpp.) Their delay is taken off here.

import { browser, isAppleWebKit } from '../app/platform.ts';

const webkit = typeof navigator !== 'undefined' && isAppleWebKit();
/** (Firefox on an iPhone is Safari inside) */
const gecko = browser === 'firefox' && !webkit;

/** looks at Firefox's clock count for this long */
const LOOKS_MS = 2000;
/** a look this far from the middle one means something (each is 10 to 20 ms off anyway) */
const FAR_MS = 60;
/** by context: when it was looked at, and how far its time was behind the page's (ms) */
const looks = new WeakMap<AudioContext, [at: number, behind: number][]>();

const middle = (seen: [at: number, behind: number][]): number =>
  seen.map(([, behind]) => behind).sort((a, b) => a - b)[seen.length >> 1];

/** The context's own time (s). Firefox moves it on a block at a time, 10 to 20 ms, and the clicks were as uneven: it is
 * taken from the middle one of the last looks.
 *
 * Far behind it, there are two cases. The page was busy (a score opened): then Firefox gives the time from before, once,
 * and a beat must not move because of that. Or the sound stood still (a suspended context), and all is later from now
 * on. A time from before is never older than the last look at it: what is further behind stood still. */
function steadyTime(ctx: AudioContext, now: number): number {
  const behind = now - ctx.currentTime * 1000;
  let seen = (looks.get(ctx) ?? []).filter(([at]) => at > now - LOOKS_MS);
  if (seen.length) {
    const off = behind - middle(seen);
    const busy = now - seen[seen.length - 1][0] + FAR_MS / 2;
    if (off < -FAR_MS || off > Math.max(FAR_MS, busy)) seen = [];
  }
  seen.push([now, behind]);
  looks.set(ctx, seen);
  return (now - middle(seen)) / 1000;
}

/** The context time heard now, and that moment on the page's clock (ms). */
export function heardNow(ctx: AudioContext): { ctx: number; perf: number } {
  // (Safari says its output's delay since 18.4)
  const c = ctx as AudioContext & { outputLatency?: number };
  const out = (c.baseLatency ?? 0) + (c.outputLatency ?? 0);
  if (gecko) {
    const now = performance.now();
    return { ctx: steadyTime(ctx, now) - out, perf: now };
  }
  const ts = ctx.getOutputTimestamp?.();
  if (ts && typeof ts.contextTime === 'number' && typeof ts.performanceTime === 'number' && ts.performanceTime > 0)
    return { ctx: ts.contextTime - (webkit ? out : 0), perf: ts.performanceTime };
  return { ctx: ctx.currentTime - out, perf: performance.now() };
}

/** The context time heard at `perf` (performance.now(), ms). */
export function ctxTimeAt(ctx: AudioContext, perf: number): number {
  const c = heardNow(ctx);
  return c.ctx + (perf - c.perf) / 1000;
}

/** The earliest moment (performance.now(), ms) a sound given to the context now can be heard: 150 ms or more from now
 * on Bluetooth headphones. */
export function soonest(ctx: AudioContext): number {
  return perfTimeOf(ctx, ctx.currentTime);
}

/** When (performance.now(), ms) context time `t` is heard. */
export function perfTimeOf(ctx: AudioContext, t: number): number {
  const c = heardNow(ctx);
  return c.perf + (t - c.ctx) * 1000;
}
