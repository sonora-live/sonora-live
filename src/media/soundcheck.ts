// The sound check in the browser: two short sweeps from the speakers (or from headphones held against the
// microphone), recorded on the audio context's own clock together with a digital copy of what was played. The
// distance between the copy and what the microphone heard is the device's real round trip, whatever the browser
// reports (src/media/soundcheck-core.ts finds it).

import { findSweep, heard, makeSweep } from './soundcheck-core.ts';

export interface CheckResult {
  /** the microphone heard the sweeps */
  heard: boolean;
  /** not heard, by a microphone that could not have heard them (its echo cancelled, or silent), under what was
   * played here meanwhile, or only one of them: that says nothing */
  unsure: boolean;
  /** the round trip out of the speakers and back through the microphone (ms), when heard */
  roundTripMs: number | null;
  /** how clearly (0..1) */
  strength: number;
  /** each sweep: where it was found (ms) and how clearly, for diagnostics */
  sweeps?: { ms: number; strength: number; prominence: number }[];
}

const LEVEL = 0.35;
/** both sweeps, and the longest way back that is looked for (`WAY_S`), after the second one too */
const RECORD_S = 1.8;
const WAY_S = 0.45;
/** what the microphone hears beside the sweeps, all the while: in anything louder (−40 dBFS) they may be lost, and not
 * hearing them says nothing */
const LOUD = 0.01;

/** the audio context answers within this time when it can start (a phone in a call never answers) */
const START_MS = 1500;

/** The check could not be made: no sound can be played now. */
export class NoSound extends Error {}

/**
 * Play the sweeps into `out` and listen with microphone `micId` (opened for the check, with no processing: echo
 * cancelling would remove the very sound it listens for. A browser may process it all the same, when the microphone
 * is open for something else too: see LocalMedia.apart).
 */
export async function runSoundCheck(ctx: AudioContext, out: AudioNode, micId?: string): Promise<CheckResult> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      ...(micId ? { deviceId: { exact: micId } } : {}),
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
    },
  });
  try {
    if (ctx.state !== 'running')
      await Promise.race([ctx.resume().catch(() => {}), new Promise((r) => setTimeout(r, START_MS))]);
    if (ctx.state !== 'running') throw new NoSound('the audio context does not start');
    const { played, recorded } = await playAndRecord(ctx, out, stream);
    // (newer browsers say 'all' or 'remote-only' instead of true)
    const given = stream.getAudioTracks()[0].getSettings().echoCancellation as boolean | string | undefined;
    return find(played, recorded, ctx.sampleRate, given !== undefined && given !== false);
  } finally {
    for (const tr of stream.getTracks()) tr.stop();
  }
}

/** The sweeps as played, and what the microphone heard meanwhile, on one clock. */
async function playAndRecord(ctx: AudioContext, out: AudioNode, stream: MediaStream) {
  const mic = ctx.createMediaStreamSource(stream);
  const rate = ctx.sampleRate;
  const sweep = makeSweep(rate);
  const buf = ctx.createBuffer(1, sweep.length, rate);
  buf.getChannelData(0).set(sweep);
  const merger = ctx.createChannelMerger(2);
  const proc = ctx.createScriptProcessor(4096, 2, 1);
  const sink = ctx.createGain();
  sink.gain.value = 0;
  const level = ctx.createGain();
  level.gain.value = LEVEL;
  const ref: Float32Array[] = [];
  const rec: Float32Array[] = [];
  proc.onaudioprocess = (e) => {
    ref.push(e.inputBuffer.getChannelData(0).slice());
    rec.push(e.inputBuffer.getChannelData(1).slice());
  };
  mic.connect(merger, 0, 1);
  merger.connect(proc).connect(sink).connect(ctx.destination);
  const sources: AudioBufferSourceNode[] = [];
  const t0 = ctx.currentTime + 0.25;
  for (const at of [t0, t0 + 0.65]) {
    const s = ctx.createBufferSource();
    s.buffer = buf;
    // to the speakers, and as the reference, exactly as played
    s.connect(level).connect(out);
    s.connect(merger, 0, 0);
    s.start(at);
    sources.push(s);
  }
  await new Promise((r) => setTimeout(r, RECORD_S * 1000));
  // (with its listener on, the browser keeps it, and the recording with it)
  proc.onaudioprocess = null;
  for (const n of [...sources, level, mic, merger, proc, sink]) n.disconnect();
  return { played: ref, recorded: rec };
}

/** What the recording says (`cancelled`: the browser took the speakers' sound out of it). */
export function find(played: Float32Array[], recorded: Float32Array[], rate: number, cancelled: boolean): CheckResult {
  const sweep = makeSweep(rate);
  const join = (parts: Float32Array[]) => {
    const n = parts.reduce((a, p) => a + p.length, 0);
    const outBuf = new Float32Array(n);
    let o = 0;
    for (const p of parts) {
      outBuf.set(p, o);
      o += p.length;
    }
    return outBuf;
  };
  const r = join(played);
  const m = join(recorded);
  // where each sweep starts in the reference (exactly), then where it is in what the microphone heard
  const starts: number[] = [];
  for (let i = 0; i < r.length && starts.length < 2; i++) {
    if (Math.abs(r[i]) > 1e-6) {
      starts.push(i);
      i += sweep.length + Math.floor(rate * 0.2);
    }
  }
  if (!starts.length) throw new NoSound('the audio context stopped');
  // Not heard says "headphones" only of a microphone that would have heard. (A real one is never perfectly silent.) A
  // piano played on through both sweeps is far louder than a laptop's speakers.
  const loud = (s: number) => {
    const part = m.subarray(s, s + sweep.length + WAY_S * rate);
    return part.reduce((a, x) => a + x * x, 0) > part.length * LOUD ** 2;
  };
  const unsure = cancelled || !m.some((x) => x !== 0) || starts.every(loud);
  const found = starts.map((s) => findSweep(sweep, m, s, rate, WAY_S));
  const sweeps = found.map((f) => ({
    ms: Math.round(f.lag * 10000) / 10,
    strength: Math.round(f.strength * 100) / 100,
    prominence: Math.round(f.prominence),
  }));
  const ok = found.filter(heard);
  if (ok.length < found.length) {
    return {
      heard: false,
      unsure: unsure || ok.length > 0,
      roundTripMs: null,
      strength: Math.max(0, ...found.map((f) => f.strength)),
      sweeps,
    };
  }
  // both sweeps agree (within 6 ms: capture can shift by an audio block, ~3 ms): a real echo, not a coincidence
  const lags = ok.map((f) => f.lag * 1000);
  if (Math.max(...lags) - Math.min(...lags) > 6)
    return { heard: false, unsure: true, roundTripMs: null, strength: Math.min(...ok.map((f) => f.strength)), sweeps };
  return {
    heard: true,
    unsure: false,
    roundTripMs: Math.round((lags.reduce((a, b) => a + b, 0) / lags.length) * 10) / 10,
    strength: Math.min(...ok.map((f) => f.strength)),
    sweeps,
  };
}
