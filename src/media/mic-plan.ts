// How the microphone is opened and processed, decided in one place from everything that has a say in it: the sound
// mode, headphones or speakers, which echo canceller, whether the audio engine runs, what plays here. Pure
// functions: src/media/local.ts brings the device to the plan, tests/unit/mic-plan.test.ts has the whole table.
//
// Who cancels the speakers' echo, in pure sound on speakers:
//
//                      the audio engine runs         it does not (no tap yet, still          it cannot (old
//                                                    downloading, interrupted)               browser)
//   music-safe         the app (capture untouched)   the browser, until it runs              the browser
//   the browser's      the browser                   the browser                             the browser
//
// Headphones: nobody (nothing to cancel). Voice only: the browser, always (made for speech). And whenever the
// browser was asked and did not give it (a microphone or a platform that cannot): the app, if it can. On speakers,
// never nobody while somebody can: the others would hear themselves, and two open loops howl.
//
// While the app does, everything is heard in mono, the others and what this page plays (`monoHere`): its canceller knows
// one sound for both speakers, and a phone's two are not alike (one is beside the microphone). What only one of them plays
// would come back to the others.
//
// Automatic means the browser's on computers, and the app's where the browser's is the telephone processing of the system
// (one for voices), which can take a piano out altogether: on phones and tablets, and in Safari on a Mac.

import type { SoundMode } from './constraints.ts';

/** the setting: which echo canceller in pure sound */
export type Canceller = 'auto' | 'browser' | 'music';

/** the audio engine (src/media/engine.ts): not started; started, but what it processes with is not here (it is
 * downloaded when it is wanted); running; stopped for a while; or not possible here */
export type EngineState = 'idle' | 'loading' | 'running' | 'stopped' | 'unable';

export interface MicFacts {
  mode: SoundMode;
  /** the sound plays on speakers (pure sound: its echo is cancelled) */
  speakers: boolean;
  canceller: Canceller;
  /** the browser's echo cancelling is the system's, for telephone calls (`telephoneEcho` in src/app/platform.ts) */
  telephone: boolean;
  engine: EngineState;
  /** the automatic level is wanted */
  level: boolean;
  /** a backing track or the metronome plays here: the browser's canceller does not know their sound */
  playsHere: boolean;
}

/** What the browser is asked for. */
export interface Capture {
  mode: SoundMode;
  echo: boolean;
}

/** What the audio engine does to what is sent. */
export interface MicChain {
  /** cancel the echo of the others' voices (the music-safe canceller) */
  voices: boolean;
  /** cancel the echo of what this page plays itself: the track, the clicks, the built-in piano */
  own: boolean;
  /** automatic level for music (src/media/level-core.ts) */
  level: boolean;
}

/** Is the music-safe canceller the one chosen (by hand, or by default on this kind of device)? */
export const musicSafe = (c: Canceller, telephone: boolean): boolean => c === 'music' || (c === 'auto' && telephone);

/** Is the app to cancel the echo, once the engine can? */
export const appCancels = (f: MicFacts): boolean =>
  f.mode === 'pure' && f.speakers && musicSafe(f.canceller, f.telephone);

export function capturePlan(f: MicFacts): Capture {
  if (f.mode === 'voice') return { mode: 'voice', echo: true };
  return { mode: 'pure', echo: f.speakers && !(appCancels(f) && f.engine === 'running') };
}

/** `given`: the browser cancels echo in the microphone as opened. */
export function chainPlan(f: MicFacts, given: boolean): MicChain {
  const wanted = f.mode === 'voice' || f.speakers;
  const can = f.engine !== 'unable';
  const voices = wanted && !given && can;
  return { voices, own: voices || (f.speakers && f.playsHere && can), level: f.level && f.mode === 'pure' };
}

/** Is all that plays here heard in mono: does the app take its echo out, or will it as soon as it can? */
export const monoHere = (f: MicFacts, given: boolean): boolean =>
  f.engine !== 'unable' && (appCancels(f) || chainPlan(f, given).voices);
