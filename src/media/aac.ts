// Does this browser really record AAC? It is the one sound that every player and editor knows in an MP4 (Windows' own
// did not know Opus there before 2026, on Windows 10 it never will, and Logic does not). But browsers leave it to the
// system's encoder, and promise it unseen: Windows' takes 44.1 and 48 kHz only, some editions have none, and one
// recording made so came out without its sound. Nobody notices before the lesson is over.
//
// So before the first recording of a visit a tone is recorded, not heard, and listened to: a third of a second, with a
// small picture, as the lesson will be. Apple's browsers are taken at their word: AAC is what they have always recorded.

import { isAppleWebKit } from '../app/platform.ts';
import { plainMp4 } from './mp4.ts';

export const AAC_VIDEO = ['video/mp4;codecs=avc1.640028,mp4a.40.2', 'video/mp4;codecs=avc1,mp4a.40.2'];
/** (the most that Windows' encoder gives; it knows 96, 128, 160 and 192 only) */
export const AAC_BPS = 192_000;

/** (from when it has begun: Chrome says so once it has both sound and picture, and a file closed before has no sound) */
const TRY_MS = 350;
const BEGIN_MS = 2500;
/** an encoder that has not answered after this is not one to rely on */
const LIMIT_MS = 4000;
const LOUD = 0.5;

/** what was found, at which rate */
let found: { rate: number; works: Promise<boolean> } | null = null;

/** A recording made with AAC has its sound. (`ctx` runs: the sound comes from it) */
export function recordsAac(ctx: AudioContext): Promise<boolean> {
  const mime =
    typeof MediaRecorder === 'undefined' ? undefined : AAC_VIDEO.find((m) => MediaRecorder.isTypeSupported(m));
  if (!mime) return Promise.resolve(false);
  if (isAppleWebKit()) return Promise.resolve(true);
  if (found?.rate !== ctx.sampleRate) {
    const works = comesBack(ctx, mime).catch((e) => {
      console.warn('[sonora] AAC', e);
      // (the sound was asleep: that says nothing)
      if (ctx.state !== 'running') found = null;
      return false;
    });
    found = { rate: ctx.sampleRate, works };
  }
  return found.works;
}

/** A tone recorded in this format is in the file. */
export async function comesBack(ctx: AudioContext, mimeType: string): Promise<boolean> {
  const canvas = document.createElement('canvas');
  canvas.width = 640;
  canvas.height = 360;
  const g = canvas.getContext('2d')!;
  const into = ctx.createMediaStreamDestination();
  into.channelCount = 2;
  const tone = ctx.createOscillator();
  const level = ctx.createGain();
  level.gain.value = LOUD;
  tone.connect(level).connect(into);
  const picture = canvas.captureStream(30);
  let n = 0;
  const draw = () => {
    g.fillStyle = n++ % 2 ? '#222' : '#ddd';
    g.fillRect(0, 0, canvas.width, canvas.height);
  };
  draw();
  const drawing = setInterval(draw, 33);
  tone.start();
  let rec: MediaRecorder | null = null;
  try {
    const both = new MediaStream([...picture.getVideoTracks(), ...into.stream.getAudioTracks()]);
    const r = (rec = new MediaRecorder(both, { mimeType, audioBitsPerSecond: AAC_BPS }));
    const pieces: Blob[] = [];
    await new Promise<void>((done, fail) => {
      r.ondataavailable = (e) => pieces.push(e.data);
      r.onstop = () => done();
      r.onerror = (e) => fail((e as ErrorEvent).error ?? new Error('the encoder failed'));
      const stop = () => r.state !== 'inactive' && r.stop();
      r.onstart = () => setTimeout(stop, TRY_MS);
      setTimeout(stop, BEGIN_MS);
      setTimeout(() => fail(new Error('the encoder did not answer')), LIMIT_MS);
      r.start();
    });
    const plain = await plainMp4(new Blob(pieces, { type: 'video/mp4' }));
    if (!plain?.sounds) throw new Error('no sound in the file');
    const heard = await ctx.decodeAudioData(await plain.file.arrayBuffer());
    const most = heard.getChannelData(0).reduce((a, x) => Math.max(a, Math.abs(x)), 0);
    if (most < LOUD / 2) throw new Error('silence in the file');
    return true;
  } finally {
    clearInterval(drawing);
    if (rec && rec.state !== 'inactive') rec.stop();
    for (const t of picture.getTracks()) t.stop();
    tone.stop();
    level.disconnect();
  }
}
