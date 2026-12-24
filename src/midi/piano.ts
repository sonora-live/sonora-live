// The built-in piano: plays the other side's MIDI when no instrument is connected here (and the on-screen keys).
//
// Sound: the Splendid Grand Piano, a Steinway D sampled by Akai and released into the public domain, as
// remastered by the SFZ Instruments project: 4 velocity layers, a sample every one or two semitones (226 samples).
// Served by this site (Opus for Chromium and Firefox, AAC for Apple devices) and cached for offline use.
//
// Playing: what makes a sampled piano feel like an instrument rather than a sample player:
//   • velocity picks the layer (the tone colour changes with touch, not only the loudness), with equal-power
//     crossfades between layers, so no step is audible when playing softer or louder;
//   • a loudness curve over a 30 dB range and a gentle darkening of very soft notes;
//   • dampers: a released key is damped like a real string (longer in the bass), the top octave and a half has
//     no dampers and rings on, as on a real grand;
//   • sustain (CC 64, with half-pedalling), sostenuto (CC 66) and una corda (CC 67), per player;
//   • re-striking a ringing note damps the previous strike, as the hammer does;
//   • a small concert-room reverb, a little richer while the sustain pedal is down (sympathetic resonance);
//   • a soft limiter, so a fortissimo chord with the pedal down never distorts.
// Latency: notes start immediately on an "interactive" audio context, at the sample's first sample.

import { computed } from '@preact/signals';
import { LOAD_ORDER, nearestSample, SampleLoader, SAMPLES, sampleName, type LayerName } from './samples.ts';
import { synthNote, type InstrumentSound } from './synth.ts';
import { engine } from '../media/engine.ts';
import { isMobile } from '../app/platform.ts';

/** Velocity zones: [from, to, layer]. The softest zone uses the pp samples, darkened. */
const ZONES: [number, number, LayerName][] = [
  [1, 67, 'pp'],
  [68, 84, 'mp'],
  [85, 100, 'mf'],
  [101, 127, 'ff'],
];
const XFADE = 4;
/** first undamped key on a grand piano (F#6) */
const FIRST_UNDAMPED = 90;
const MAX_VOICES = 96;
/** keys pressed within this are one chord */
const CHORD_MS = 300;

/** Layers to sound for a velocity, with their gains (equal-power crossfade at zone edges). */
export function layersFor(vel: number): { layer: LayerName; gain: number }[] {
  for (let z = 0; z < ZONES.length; z++) {
    const [lo, hi, layer] = ZONES[z];
    if (vel < lo || vel > hi) continue;
    const next = ZONES[z + 1];
    if (next && vel > hi - XFADE) {
      const x = (vel - (hi - XFADE)) / (2 * XFADE); // 0..0.5 within this zone
      return [
        { layer, gain: Math.cos((x * Math.PI) / 2) },
        { layer: next[2], gain: Math.sin((x * Math.PI) / 2) },
      ];
    }
    const prev = ZONES[z - 1];
    if (prev && vel < lo + XFADE) {
      const x = 0.5 + (vel - lo) / (2 * XFADE); // 0.5..1 from the previous zone
      return [
        { layer: prev[2], gain: Math.cos((x * Math.PI) / 2) },
        { layer, gain: Math.sin((x * Math.PI) / 2) },
      ];
    }
    return [{ layer, gain: 1 }];
  }
  return [{ layer: 'pp', gain: 1 }];
}

/** Loudness of a velocity (30 dB range, slightly expanded at the top). */
export function velocityGain(vel: number): number {
  const v = Math.max(1, Math.min(127, vel)) / 127;
  return Math.pow(10, (-30 * (1 - Math.pow(v, 0.8))) / 20);
}

function isAppleWebKit(): boolean {
  const ua = navigator.userAgent;
  if (/iPad|iPhone|iPod/.test(ua)) return true;
  if (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1) return true; // iPadOS
  return /Safari\//.test(ua) && !/Chrome|Chromium|CriOS|FxiOS|Edg|OPR|Android/.test(ua);
}

/** The layers worth having here: all, or the main one on light connections and small devices. */
function layersToLoad(): LayerName[] {
  const conn = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  const light = !!conn?.saveData || /(^|-)2g|3g/.test(conn?.effectiveType ?? '');
  // all four layers take some 500 MB once decoded: phones, tablets and small computers keep one (about 130)
  const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  const small = isMobile || (typeof memory === 'number' && memory <= 4);
  return light || small ? LOAD_ORDER.slice(0, 1) : LOAD_ORDER;
}

/** How fast the damper stops a string (s): longer in the bass; the top octave and a half has none. */
function damperOf(note: number): number | null {
  return note >= FIRST_UNDAMPED ? null : 0.05 + 0.22 * Math.pow(1 - (note - 21) / 69, 1.5);
}

interface Voice {
  note: number;
  src: AudioScheduledSourceNode;
  /** the other sources of a synthesised note, stopped with it */
  others?: AudioScheduledSourceNode[];
  /** how fast it fades once let go (s); null: no damper, it rings on */
  damper: number | null;
  /**
   * What the damper turns down. Its level is looked at when a key or a pedal comes up, and must be right before the
   * audio thread has made anything of the note (key down and up arrive together after a stall). So the rise and fall that
   * a synthesised note makes by itself is a gain of its own, before this one: of what was only scheduled, the browser
   * says 1, and a soft note let go at once was a bang.
   */
  out: GainNode;
  player: string;
  /** key still down */
  keyDown: boolean;
  /** the sustain pedal half down slows its damper */
  halfDamped: boolean;
  releasing: boolean;
}

interface PlayerPedals {
  sustain: number;
  /** the notes whose dampers the sostenuto pedal holds up while it is down (null: it is up). The dampers, not what
   * sounded at that moment: a bass note caught by it and struck again rings on too */
  caught: Set<number> | null;
  soft: boolean;
}

export class Piano {
  private samples: SampleLoader;
  /** samples in, and how many there are to have */
  readonly loaded = computed(() => this.samples.state.value.loaded);
  readonly total = computed(() => this.samples.state.value.total);
  /** the main layer is in: every key plays a real piano */
  readonly ready = computed(() => this.samples.state.value.ready);
  /** it cannot be had now (a simpler tone plays meanwhile) */
  readonly failed = computed(() => {
    const { at, ready } = this.samples.state.value;
    return !ready && (at === 'stuck' || at === 'done');
  });
  private ctx: AudioContext | null = null;
  private bus!: GainNode;
  private reverbSend!: GainNode;
  private master!: GainNode;
  private voices: Voice[] = [];
  /** players whose notes sound as another instrument than the grand */
  private sounds: Map<string, InstrumentSound>;
  private pedals = new Map<string, PlayerPedals>();
  private volume = 0.8;
  private reverbOn = true;
  private wave: PeriodicWave | null = null;
  /** when the chord that waits for the sound to go on was begun (performance.now()) */
  private waitingSince = -Infinity;

  /** the one whose twin this is */
  private of: Piano | null;

  constructor(of: Piano | null = null) {
    this.of = of;
    this.samples = of?.samples ?? new SampleLoader((data) => this.ctx!.decodeAudioData(data));
    this.sounds = of?.sounds ?? new Map();
  }

  /** Another one like it (the same samples, everyone's choice of sound), heard only where its output() is taken to. */
  twin(): Piano {
    return new Piano(this);
  }

  /**
   * The audio engine's context (src/media/engine.ts: the piano is part of what the echo canceller knows the
   * speakers play). Call from a click or key press the first time (autoplay rules).
   */
  context(): AudioContext | null {
    const ctx = engine.ensure();
    if (!ctx || !engine.out) return null;
    if (this.ctx !== ctx) {
      this.ctx = ctx;
      this.build(ctx, engine.out);
    }
    return ctx;
  }

  /** Where its sound leaves it, once it has a context. */
  output(): AudioNode | null {
    return this.ctx ? this.master : null;
  }

  /** How it is set. */
  get look(): { volume: number; reverb: boolean } {
    return { volume: this.volume, reverb: this.reverbOn };
  }

  private build(ctx: AudioContext, out: AudioNode): void {
    // no compressor: it would delay every note (its look-ahead, about 6 ms) and squeeze the dynamics; the
    // engine's output keeps the headroom (a soft clip at −1 dB, no delay)
    this.bus = ctx.createGain();
    this.bus.gain.value = 0.7;
    this.master = ctx.createGain();
    this.master.gain.value = this.volume;
    this.bus.connect(this.master);
    this.reverbSend = ctx.createGain();
    this.reverbSend.gain.value = this.reverbOn ? 0.16 : 0;
    const conv = ctx.createConvolver();
    // (a slow phone needs a moment to make it: not in the one that opens the lesson)
    if (rooms.has(ctx)) conv.buffer = roomImpulse(ctx);
    else setTimeout(() => (conv.buffer = roomImpulse(ctx)), ROOM_AFTER_MS);
    this.bus.connect(this.reverbSend);
    this.reverbSend.connect(conv);
    conv.connect(this.master);
    if (!this.of) this.master.connect(out);
    // a piano-like tone for the seconds before the samples are in (or if they cannot load)
    const n = 24;
    const re = new Float32Array(n);
    const im = new Float32Array(n);
    for (let h = 1; h < n; h++) im[h] = (1 / Math.pow(h, 1.35)) * (h % 7 === 0 ? 0.2 : 1);
    this.wave = ctx.createPeriodicWave(re, im);
  }

  /**
   * Start loading the samples, one at a time: decoding several at once starved the audio engine (measured: the
   * sound sent through it dropped out, and the other side's jitter buffer grew by over 100 ms for half a minute).
   * `urgent` when notes are about to be played here: a short pause after each sample; otherwise (entering a
   * lesson) a longer one, so the call also keeps its bandwidth. The most used layer comes first, spread over the
   * keyboard so that every key soon has a real sample close by. Light connections and small devices get one layer.
   */
  load(urgent = true): Promise<void> {
    if (this.of) return this.of.load(urgent);
    if (!this.context()) return Promise.resolve();
    return this.samples.load(layersToLoad(), isAppleWebKit() ? 'm4a' : 'ogg', urgent);
  }

  /** Entering a lesson: load in the background, unless the connection is metered or slow (then as soon as someone's
   * instrument may be heard here, or with the first note). */
  preload(): void {
    const conn = (
      navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string; type?: string } }
    ).connection;
    if (conn?.saveData || conn?.type === 'cellular' || /(^|-)2g|3g/.test(conn?.effectiveType ?? '')) return;
    void this.load(false);
  }

  setVolume(v: number): void {
    if (v === this.volume) return;
    this.volume = v;
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.02);
  }

  setReverb(on: boolean): void {
    if (on === this.reverbOn) return;
    this.reverbOn = on;
    if (this.reverbSend && this.ctx) this.reverbSend.gain.setTargetAtTime(on ? 0.16 : 0, this.ctx.currentTime, 0.05);
  }

  /** Play a MIDI message from `player` (a peer id, or 'local' for the on-screen keys). */
  midi(m: number[], player: string): void {
    const type = m[0] & 0xf0;
    if (type === 0x90 && m[2] > 0) this.noteOn(m[1], m[2], player);
    else if (type === 0x80 || type === 0x90) this.noteOff(m[1], player);
    else if (type === 0xb0) {
      if (m[1] === 64) this.sustain(player, m[2]);
      else if (m[1] === 66) this.sostenuto(player, m[2] >= 64);
      else if (m[1] === 67) this.pedal(player).soft = m[2] >= 64;
      else if (m[1] === 123) this.keysUp(player);
      else if (m[1] === 120) this.silence(player);
    }
  }

  private pedal(player: string): PlayerPedals {
    let p = this.pedals.get(player);
    if (!p) this.pedals.set(player, (p = { sustain: 0, caught: null, soft: false }));
    return p;
  }

  /** Whose playing sounds as what (each player's own choice: the others hear it as they chose). */
  setSound(player: string, sound: InstrumentSound): void {
    if (sound === 'grand') this.sounds.delete(player);
    else this.sounds.set(player, sound);
  }

  soundOf(player: string): InstrumentSound {
    return this.sounds.get(player) ?? 'grand';
  }

  noteOn(note: number, vel: number, player = 'local'): void {
    const ctx = this.context();
    if (!ctx || note < 21 || note > 108) return;
    if (ctx.state !== 'running' && !this.waits(player)) return;
    const now = ctx.currentTime;
    const pedals = this.pedal(player);
    if (pedals.soft) vel = Math.max(1, Math.round(vel * 0.82));
    // the hammer re-strikes the same string: damp what it was still sounding
    for (const v of this.voices) if (v.note === note && v.player === player && !v.releasing) this.release(v, now, 0.04);
    const sound = this.soundOf(player);
    if (sound !== 'grand') {
      const s = synthNote(ctx, this.bus, sound, note, vel);
      this.track(note, player, { src: s.main, others: s.others, out: s.out, damper: s.releaseTau });
      return;
    }
    // (someone who plays the keys on their screen says of no instrument beforehand, and on mobile data nothing was
    // loaded on entering: their first note does it)
    void this.load();
    const gain = velocityGain(vel);
    // very soft playing is also darker
    const cutoff = vel < 56 ? 900 + Math.pow(vel / 56, 1.6) * 9000 : pedals.soft ? 6500 : 0;
    // Between two layers both are played, each a little softer. Where one stands in for the other (a phone loads one only)
    // it is the same recording twice, which would add up to more than was meant: it is played once.
    const picks = new Map<AudioBuffer, { offset: number; sample: number; share: number }>();
    for (const { layer, gain: share } of layersFor(vel)) {
      const pick = this.pickBuffer(layer, note);
      if (pick) picks.set(pick.buf, { ...pick, share: Math.hypot(share, picks.get(pick.buf)?.share ?? 0) });
    }
    for (const [buf, pick] of picks) {
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.playbackRate.value = Math.pow(2, (note - pick.sample) / 12);
      const out = ctx.createGain();
      out.gain.value = gain * pick.share;
      let head: AudioNode = src;
      if (cutoff) {
        const f = ctx.createBiquadFilter();
        f.type = 'lowpass';
        f.frequency.value = cutoff;
        f.Q.value = 0.5;
        src.connect(f);
        head = f;
      }
      head.connect(out);
      out.connect(this.bus);
      src.start(now, pick.offset);
      this.track(note, player, { src, out, damper: damperOf(note) });
    }
    if (!picks.size) this.fallbackNote(ctx, note, gain, player);
  }

  /**
   * The sound stands still (a phone call; a page nobody has tapped yet), and its clock with it: whatever is played now is
   * heard when it goes on, all at once. A minute of the teacher's playing would be one bang. So nothing of what others
   * play; and of what is played here the last chord only (the first key pressed is what starts the sound).
   */
  private waits(player: string): boolean {
    if (player !== 'local') return false;
    const now = performance.now();
    if (now - this.waitingSince > CHORD_MS) {
      this.waitingSince = now;
      for (const v of this.voices.splice(0)) this.cut(v, 0);
    }
    return true;
  }

  private pickBuffer(layer: LayerName, note: number): { buf: AudioBuffer; offset: number; sample: number } | null {
    // the wanted layer, else the closest loaded one
    const order: LayerName[] = [layer, ...LOAD_ORDER.filter((l) => l !== layer)];
    for (const l of order) {
      const { sample, dist } = nearestSample(l, note);
      const b = this.samples.get(sampleName(l, sample));
      if (b && dist <= 3) return { ...b, sample };
    }
    // still loading: the nearest real piano note there is, retuned, sounds far more like a piano than a synthesiser
    this.samples.want(layer, note);
    if (layer !== 'mf') this.samples.want('mf', note);
    let best: { buf: AudioBuffer; offset: number; sample: number } | null = null;
    for (const l of order) {
      for (const n of SAMPLES[l]) {
        const b = this.samples.get(sampleName(l, n));
        if (b && Math.abs(n - note) <= 12 && (!best || Math.abs(n - note) < Math.abs(best.sample - note)))
          best = { ...b, sample: n };
      }
    }
    return best;
  }

  private fallbackNote(ctx: AudioContext, note: number, gain: number, player: string): void {
    if (!this.wave) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.setPeriodicWave(this.wave);
    osc.frequency.value = 440 * Math.pow(2, (note - 69) / 12);
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.setValueAtTime(Math.min(12000, 600 + gain * 8000), now);
    f.frequency.exponentialRampToValueAtTime(400, now + 2.5);
    const level = ctx.createGain();
    const decay = 0.6 + (108 - note) / 30;
    level.gain.setValueAtTime(0, now);
    level.gain.linearRampToValueAtTime(gain * 0.5, now + 0.004);
    level.gain.setTargetAtTime(0, now + 0.004, decay);
    const out = ctx.createGain();
    osc.connect(f).connect(level).connect(out).connect(this.bus);
    osc.start(now);
    osc.stop(now + decay * 6);
    this.track(note, player, { src: osc, out, damper: damperOf(note) });
  }

  private track(note: number, player: string, made: Pick<Voice, 'src' | 'others' | 'out' | 'damper'>): void {
    const v: Voice = { note, player, ...made, keyDown: true, halfDamped: false, releasing: false };
    this.voices.push(v);
    v.src.onended = () => {
      const i = this.voices.indexOf(v);
      if (i >= 0) this.voices.splice(i, 1);
      try {
        v.out.disconnect();
      } catch {
        // ignore
      }
    };
    if (this.voices.length > MAX_VOICES) {
      // steal the oldest voice, preferring released ones, and stop it now (a release may still have seconds to go).
      // Nobody knows it any more: the next one of the same chord takes another
      const i = Math.max(
        0,
        this.voices.findIndex((x) => x.releasing),
      );
      const [victim] = this.voices.splice(i, 1);
      this.cut(victim, 0.015);
    }
  }

  /** Whatever its damper was doing: it stays where it is. */
  private hold(v: Voice, now: number): void {
    const left = v.out.gain.value;
    v.out.gain.cancelScheduledValues(now);
    v.out.gain.setValueAtTime(left, now);
  }

  /** Stop it `s` seconds from now, without a click. */
  private cut(v: Voice, s: number): void {
    const now = this.ctx!.currentTime;
    try {
      v.releasing = true;
      this.hold(v, now);
      v.out.gain.linearRampToValueAtTime(0, now + s * 0.8);
      v.src.stop(now + s);
      for (const o of v.others ?? []) o.stop(now + s);
    } catch {
      // already stopped
    }
  }

  noteOff(note: number, player = 'local'): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const pedals = this.pedal(player);
    for (const v of this.voices) {
      if (v.note !== note || v.player !== player || !v.keyDown) continue;
      v.keyDown = false;
      if (!pedals.caught?.has(note)) this.fall(v, pedals.sustain, ctx.currentTime);
    }
  }

  /** Nothing but the sustain pedal holds the damper up any more: it falls as far as that one lets it. */
  private fall(v: Voice, sustain: number, now: number): void {
    if (v.releasing || sustain >= 64 || v.damper === null) return;
    if (sustain > 20) {
      v.halfDamped = true;
      v.out.gain.setTargetAtTime(0, now, halfPedalTau(sustain));
    } else this.damp(v, now);
  }

  /** The damper falls on the string, if it has one. */
  private damp(v: Voice, now: number): void {
    if (v.damper !== null) this.release(v, now, v.damper);
  }

  private release(v: Voice, now: number, tau: number): void {
    if (v.releasing) return;
    v.releasing = true;
    try {
      this.hold(v, now);
      v.out.gain.setTargetAtTime(0, now, tau);
      v.src.stop(now + tau * 7);
      for (const o of v.others ?? []) o.stop(now + tau * 7);
    } catch {
      // already stopped
    }
  }

  private sustain(player: string, value: number): void {
    const p = this.pedal(player);
    p.sustain = value;
    const ctx = this.ctx;
    if (!ctx) return;
    const now = ctx.currentTime;
    // a little more room while the strings resonate freely
    if (this.reverbOn && this.reverbSend) this.reverbSend.gain.setTargetAtTime(value >= 64 ? 0.22 : 0.16, now, 0.3);
    for (const v of this.voices) {
      if (v.player !== player || v.keyDown || v.releasing || p.caught?.has(v.note) || v.damper === null) continue;
      if (value <= 20) {
        this.damp(v, now);
        continue;
      }
      // fully down and it was: nothing touches the string (a pedal sends many values on its way)
      if (value >= 64 && !v.halfDamped) continue;
      this.hold(v, now);
      // touching lightly (half pedal), or lifted again: the string keeps what it has left, and rings on
      v.halfDamped = value < 64;
      if (v.halfDamped) v.out.gain.setTargetAtTime(0, now, halfPedalTau(value));
    }
  }

  private sostenuto(player: string, down: boolean): void {
    const p = this.pedal(player);
    const { caught } = p;
    if (down === !!caught) return;
    const theirs = this.voices.filter((v) => v.player === player);
    p.caught = down ? new Set(theirs.filter((v) => v.keyDown).map((v) => v.note)) : null;
    const ctx = this.ctx;
    if (!caught || !ctx) return;
    for (const v of theirs) if (caught.has(v.note) && !v.keyDown) this.fall(v, p.sustain, ctx.currentTime);
  }

  /** "All notes off": every key is released, and what the pedals hold rings on. */
  private keysUp(player: string): void {
    const held = this.voices.filter((v) => v.player === player && v.keyDown).map((v) => v.note);
    for (const n of new Set(held)) this.noteOff(n, player);
  }

  /** "All sound off": nothing rings on, wherever the pedals are. */
  private silence(player?: string): void {
    const now = this.ctx?.currentTime ?? 0;
    for (const v of [...this.voices]) if (!player || v.player === player) this.release(v, now, 0.08);
  }

  /** Silence everything one player sounds (or everybody), and forget their pedals: they left, or play elsewhere. */
  allOff(player?: string): void {
    this.silence(player);
    if (player) this.pedals.delete(player);
    else this.pedals.clear();
  }
}

/** Decay time constant with the sustain pedal half down (21..63): the deeper, the longer. */
function halfPedalTau(value: number): number {
  return 0.15 + ((value - 20) / 44) * 1.5;
}

const ROOM_AFTER_MS = 1500;
/** (one for all pianos: it takes a moment to make) */
const rooms = new WeakMap<BaseAudioContext, AudioBuffer>();

/** A medium room: early reflections and a darkening 1.7 s tail, generated (no file to load). */
function roomImpulse(ctx: BaseAudioContext): AudioBuffer {
  const made = rooms.get(ctx);
  if (made) return made;
  const rate = ctx.sampleRate;
  const len = Math.floor(rate * 2.2);
  const ir = ctx.createBuffer(2, len, rate);
  /** what is left of the tail from one sample to the next (it falls by 60 dB in 1.7 s) */
  const fall = Math.pow(10, -3 / (1.7 * rate));
  const pre = Math.floor(rate * 0.012);
  for (let c = 0; c < 2; c++) {
    const d = ir.getChannelData(c);
    let lp = 0;
    let seed = c ? 0x9e3779b9 : 0x7f4a7c15;
    const rnd = () => {
      seed ^= seed << 13;
      seed ^= seed >>> 17;
      seed ^= seed << 5;
      return ((seed >>> 0) / 0xffffffff) * 2 - 1;
    };
    let env = 1;
    for (let i = pre; i < len; i++, env *= fall) {
      const t = (i - pre) / rate;
      // the tail loses its highs as it decays
      const a = 0.25 + 0.7 * Math.min(1, t / 1.2);
      lp = lp * a + rnd() * (1 - a);
      d[i] = lp * env * 2.2;
    }
    // a few early reflections, different on each side
    const refl = c ? [0.017, 0.029, 0.041, 0.063] : [0.013, 0.023, 0.037, 0.055];
    refl.forEach((s, k) => {
      const i = pre + Math.floor(s * rate);
      if (i < len) d[i] += (0.5 / (k + 1)) * (k % 2 ? -1 : 1);
    });
  }
  rooms.set(ctx, ir);
  return ir;
}
