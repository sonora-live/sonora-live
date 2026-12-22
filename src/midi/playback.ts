// One other person's playing, as it sounds here.
//
//   their packets ──► receiver ──► waiting (in order, each until its moment) ──► played: the keys, the instrument
//
// Two states of their hands, on purpose: the receiver's (`what they tell`, at once) and `played` (what sounds here,
// later by the delay). Whatever is released here is released by `played`: the receiver may already know of a key-up
// that is still waiting, and would leave its note hanging.

import { MidiReceiver, NoteState, type MidiBytes } from './wire.ts';

/** how fast the delay follows a change (ms per ms) */
const GLIDE = 0.02;
/** a change larger than this (ms) applies at once */
const JUMP = 25;
/** a timer may fire this much early (browsers cut its delay to a whole number of ms) */
const EARLY = 1;

export class PeerPlayback {
  /** what sounds here of theirs */
  readonly played = new NoteState();
  /** play a message now (the keys, the instrument or the built-in piano) */
  private sound: (m: MidiBytes) => void;
  private receiver = this.fresh();
  /** what waits, oldest first; its moments never go backwards */
  private waiting: { due: number; m: MidiBytes }[] = [];
  /** set while something waits: when the first of them is due */
  private timer: ReturnType<typeof setTimeout> | null = null;
  /** the delay: where it is going, and where it was at `at` (it glides, see delayNow); null: never set */
  private delay: { target: number; from: number; at: number } | null = null;

  constructor(sound: (m: MidiBytes) => void) {
    this.sound = sound;
  }

  private fresh(): MidiReceiver {
    return new MidiReceiver((m, late, at) => this.arrived(m, late, at));
  }

  receive(packet: ArrayBuffer): void {
    this.receiver.receive(packet);
  }

  /** Delay their notes by `ms` (0: as they arrive), to keep them in time with their sound. */
  setDelay(ms: number): void {
    const target = Math.max(0, Math.min(500, Math.round(ms)));
    const now = performance.now();
    const cur = this.delayNow(now);
    // the first value at once, and a large change (the start, the network changing): its sound's delay jumps too;
    // small changes glide (delayNow)
    const jump = !this.delay || target === 0 || Math.abs(target - cur) > JUMP;
    this.delay = { target, from: jump ? target : cur, at: now };
  }

  /** The delay asked for (ms). */
  get delayMs(): number {
    return this.delay?.target ?? 0;
  }

  /**
   * The delay applied now: changes glide at 20 ms per second (as the sound's jitter buffer stretches or shrinks
   * its delay), so a new delay never shifts a phrase at once; a step of 10 ms is spread over half a second.
   */
  private delayNow(now: number): number {
    const d = this.delay;
    if (!d) return 0;
    const step = (now - d.at) * GLIDE;
    return d.target > d.from ? Math.min(d.target, d.from + step) : Math.max(d.target, d.from - step);
  }

  /**
   * A message to play when the delay has passed, after anything of theirs already waiting (order kept). With the
   * sender's moment `at` (stamped packets), the delay counts from its usual arrival, so the network's jitter is
   * taken out (src/midi/wire.ts, Playout); otherwise from this arrival, minus `late` (how old the message already
   * is: recovered from a later packet).
   */
  private arrived(m: MidiBytes, late: number, at: number | undefined): void {
    // a hidden page's timers are slowed down to a second: play at once then, after what was already waiting (in
    // order: a release must never overtake its note, or the note hangs)
    if (typeof document !== 'undefined' && document.hidden) {
      this.flush(Infinity);
      this.play(m);
      return;
    }
    const now = performance.now();
    const d = this.delayNow(now);
    const planned = d > 0 && at !== undefined ? this.receiver.playout.due(at, d) : null;
    const due = Math.max(planned ?? now + Math.max(0, d - late), this.waiting.at(-1)?.due ?? 0);
    if (due <= now && !this.waiting.length) {
      this.play(m);
      return;
    }
    this.waiting.push({ due, m });
    this.arm(now);
  }

  private play(m: MidiBytes): void {
    this.played.apply(m);
    this.sound(m);
  }

  /** Play, in order, what is due by `until`. */
  private flush(until: number): void {
    while (this.waiting.length && this.waiting[0].due <= until) this.play(this.waiting.shift()!.m);
  }

  /** One timer, for the first in the queue: two notes of the same millisecond cannot change places. */
  private arm(now: number): void {
    if (this.timer !== null || !this.waiting.length) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.flush(performance.now() + EARLY);
      this.arm(performance.now());
    }, this.waiting[0].due - now);
  }

  /**
   * They left, or stopped sending: what waits never sounds, what sounds is released, and their next packet starts
   * afresh. Their delay stays (they may start again).
   */
  stop(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    this.waiting = [];
    this.receiver = this.fresh();
    for (const m of this.played.releaseAll()) this.play(m);
  }
}
