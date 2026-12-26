// Preferences, kept in this browser only (localStorage). Nothing about a lesson is stored anywhere else.

import type { InstrumentSound } from '../midi/synth.ts';
import { effect, signal } from '@preact/signals';
import { browser, isMobile, os } from './platform.ts';
import type { AudioQuality, VideoQuality } from '../media/constraints.ts';
import type { Canceller } from '../media/mic-plan.ts';
import type { PlayOn } from '../midi/hub.ts';
import type { TurnConfig } from '../net/ice.ts';

export type SoundSetting = 'auto' | 'pure' | 'voice';
/** echo cancelling in pure sound: 'auto', on unless the sound plays on headphones; the others by hand, for every output */
export type EchoSetting = 'auto' | 'on' | 'off';

export interface Settings {
  /** 2: an answer to "Wearing headphones?" that cannot be remembered by the output's name is not kept in `echo`, where it
   * held for every output for ever, headphones or not (until December 2026).
   * 3: what the sound check measured by itself in Firefox on Linux is measured again: its microphone was 150 ms late half of
   * the time (src/media/late-mic.ts) */
  format: 1 | 2 | 3;
  /** 'auto': the browser's language */
  language: 'auto' | 'en' | 'fr' | 'es' | 'de' | 'it' | 'pt';
  name: string;
  sound: SoundSetting;
  /** what it was before it was set to 'voice' */
  soundBefore: 'auto' | 'pure';
  echo: EchoSetting;
  /** which echo canceller in pure sound: the music-safe one (linear, never ducks, may leave some echo), the
   * browser's (robust; ducks what is played here while the others play), or the one that suits this device
   * (src/media/mic-plan.ts: music-safe on phones, tablets and in Safari) */
  canceller: Canceller;
  /** automatic level for music in pure sound, on speakers (slow, keeps crescendos); with headphones nothing is
   * processed */
  autoLevel: boolean;
  /** the metronome this device starts with (tempo, bar, subdivision, accent) and its own volume */
  metronome: { bpm: number; beats: number; sub: 1 | 2 | 3 | 4; accent: boolean; volume: number; countIn: boolean };
  /** recording: picture size, and a separate sound file for each person too */
  record: { quality: '720p' | '1080p'; voices: boolean };
  /** in rooms one opens: hold the shared controls (remembered from the last time) */
  holdControls: boolean;
  /** the lesson timer in the top bar (this side only): off, counting up, or a length to count down */
  timer: { on: boolean; minutes: 0 | 30 | 45 | 60 | 90 };
  /** blur the camera's background */
  blur: boolean;
  /** the sound check's measurements: the delay beyond what the browser reports (ms), per output and microphone */
  calibration: Record<string, number>;
  /**
   * Set by ear, per person the track and metronome play in time with (by name): how much later (ms, + or −) they
   * play here than worked out. For what no measurement sees (an unusual device, a singer who sings ahead).
   */
  nudge: Record<string, number>;
  /** the tuner's reference pitch for A4 (Hz) */
  tunerA4: number;
  /** what each sound output is, as the person said (by its name): browsers do not tell headphones from speakers */
  outputs: Record<string, 'headphones' | 'speakers'>;
  /** the others' MIDI waits for their sound (keys, notes, voice and microphone in time) */
  midiSync: boolean;
  audioQuality: AudioQuality;
  videoQuality: VideoQuality;
  micId: string;
  camId: string;
  speakerId: string;
  /** the camera was off when it was last turned on or off: it starts so the next time */
  camOff: boolean;
  /** the camera always starts off, however it was left */
  startCamOff: boolean;
  /** front or back camera (phones and tablets) */
  facing: 'user' | 'environment';
  mirror: boolean;
  lockRooms: boolean;
  roomLimit: number;
  joinSound: boolean;
  /** whose sound this listener cleans of steady background noise (by name: names last from one lesson to the
   * next, ids do not) */
  cleanNoise: string[];
  notifyJoin: boolean;
  chatOpen: boolean;
  /** this listener's backing track volume (0..1) */
  backingVolume: number;
  midi: {
    /** instrument key to reconnect automatically */
    instrument: string;
    send: boolean;
    playOn: PlayOn;
    outChannel: number;
    pianoVolume: number;
    reverb: boolean;
    /** show the on-screen keys while MIDI plays */
    keyboard: boolean;
    /** the on-screen keys were left open */
    keysOpen: boolean;
    qwerty: boolean;
    /** the built-in instrument's sound, as the others hear what this side plays */
    sound: InstrumentSound;
  };
  turn: TurnConfig;
}

export const DEFAULTS: Settings = {
  format: 3,
  language: 'auto',
  name: '',
  sound: 'auto',
  soundBefore: 'auto',
  echo: 'auto',
  canceller: 'auto',
  autoLevel: true,
  outputs: {},
  tunerA4: 440,
  calibration: {},
  nudge: {},
  metronome: { bpm: 100, beats: 4, sub: 1, accent: true, volume: 0.7, countIn: false },
  record: { quality: '720p', voices: false },
  holdControls: false,
  timer: { on: false, minutes: 0 },
  blur: false,
  midiSync: true,
  audioQuality: 'high',
  videoQuality: 'hd',
  micId: '',
  camId: '',
  speakerId: '',
  camOff: false,
  startCamOff: false,
  facing: 'user',
  mirror: true,
  lockRooms: true,
  roomLimit: 2,
  joinSound: true,
  cleanNoise: [],
  notifyJoin: true,
  chatOpen: true,
  backingVolume: 0.8,
  midi: {
    instrument: '',
    send: true,
    playOn: 'auto',
    outChannel: 0,
    pianoVolume: 0.8,
    reverb: true,
    keyboard: true,
    keysOpen: false,
    qwerty: false,
    sound: 'grand',
  },
  turn: { urls: '', username: '', credential: '' },
};

const KEY = 'sonora.settings.v1';

/** Browsers that did not name their outputs then */
const unnamed = isMobile || browser === 'safari';

/** (nobody would hold their headphones to the microphone again: Bluetooth ones are later than any microphone) */
function headphonesOnly({ calibration = {}, outputs = {} }: Partial<Settings>): Settings['calibration'] {
  const worn = (key: string) => {
    const out = key.slice(0, key.lastIndexOf('|'));
    return out === 'headphones' || outputs[out] === 'headphones';
  };
  return Object.fromEntries(Object.entries(calibration).filter(([key]) => worn(key)));
}

function load(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return structuredClone(DEFAULTS);
    const { musicEcho, ...s } = JSON.parse(raw) as Partial<Settings> & { musicEcho?: boolean };
    return {
      ...DEFAULTS,
      // chosen before there was an automatic choice (a plain false was only the default)
      ...(musicEcho ? { canceller: 'music' as const } : {}),
      ...s,
      ...((s.format ?? 1) < 2 && unnamed ? { echo: 'auto' as const } : {}),
      ...((s.format ?? 1) < 3 && browser === 'firefox' && os === 'linux' ? { calibration: headphonesOnly(s) } : {}),
      format: 3,
      midi: { ...DEFAULTS.midi, ...(s.midi ?? {}) },
      metronome: { ...DEFAULTS.metronome, ...(s.metronome ?? {}) },
      record: { ...DEFAULTS.record, ...(s.record ?? {}) },
      timer: { ...DEFAULTS.timer, ...(s.timer ?? {}) },
      turn: { ...DEFAULTS.turn, ...(s.turn ?? {}) },
    };
  } catch {
    return structuredClone(DEFAULTS);
  }
}

export const settings = signal<Settings>(load());

const fields = (v: unknown) =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

/** `stored` with what changed from `before` to `now`: the rest may be from another tab, later than what this one knows. */
export function withChanges(stored: unknown, before: unknown, now: unknown): unknown {
  const [s, b, n] = [fields(stored), fields(before), fields(now)];
  if (!s || !b || !n) return now;
  const out = { ...s };
  for (const k of new Set([...Object.keys(b), ...Object.keys(n)])) {
    if (Object.is(b[k], n[k])) continue;
    if (k in n) out[k] = withChanges(s[k], b[k], n[k]);
    else delete out[k];
  }
  return out;
}

let kept = settings.peek();
effect(() => {
  const s = settings.value;
  try {
    // (at the start, whole: what an older version kept is written as this one reads it)
    const stored = s === kept ? null : JSON.parse(localStorage.getItem(KEY) ?? 'null');
    localStorage.setItem(KEY, JSON.stringify(withChanges(stored, kept, s)));
    kept = s;
  } catch {
    // private mode / storage full: preferences last for this visit, or until there is room again
  }
});

export function update(patch: Partial<Settings>): void {
  const now = settings.peek();
  const before = patch.sound === 'voice' && now.sound !== 'voice' ? { soundBefore: now.sound } : {};
  settings.value = { ...now, ...before, ...patch };
}

/** "Instrument and voice" again, after "voice only" for a while: as it was, with or without the voice alone while the
 * piano plays through MIDI. */
export function instrumentAgain(): 'auto' | 'pure' {
  const { sound, soundBefore } = settings.peek();
  return sound === 'voice' ? soundBefore : sound;
}

export function updateMidi(patch: Partial<Settings['midi']>): void {
  const now = settings.peek();
  settings.value = { ...now, midi: { ...now.midi, ...patch } };
}

/** A mark of this browser, the same in all its tabs, and another one in every room: whoever is taught by two people says
 * nothing to one that the other could recognise. (undefined: this browser keeps nothing.) */
export function browserMark(room: string, make: () => string): string | undefined {
  try {
    let own = localStorage.getItem('sonora.browser');
    if (!own) localStorage.setItem('sonora.browser', (own = make()));
    // (two halves of 32 bits: FNV-1a)
    const half = (text: string) => {
      let h = 0x811c9dc5;
      for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
      return (h >>> 0).toString(36);
    };
    return `${half(`${own} ${room}`)}-${half(`${room} ${own}`)}`;
  } catch {
    return undefined;
  }
}

/** This tab's id: kept across reloads of the tab, so a reload rejoins as the same person. */
export function tabId(make: () => string): string {
  try {
    let id = sessionStorage.getItem('sonora.tab');
    if (!id) {
      id = make();
      sessionStorage.setItem('sonora.tab', id);
    }
    return id;
  } catch {
    return make();
  }
}
