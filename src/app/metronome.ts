// The shared metronome. Tempo, beats per bar, subdivisions and the accent are the same for everyone; each person sets
// their own volume. Whoever starts it is the one it is in time with: they hear it on time, the others later by how
// long that person's sound takes to reach them, so the playing they hear lands on the clicks (as for the backing
// track, src/app/backing.ts). Clicks are made here (src/media/clicks.ts), scheduled a little ahead at exact times
// of the audio clock, and played into the track bus: on speakers they are kept out of the microphone too.

import { computed, signal } from '@preact/signals';
import { engine } from '../media/engine.ts';
import { ClickVoice } from '../media/clicks.ts';
import { ctxTimeAt, soonest } from '../media/clock.ts';
import { putOff, Reports, timelinePos } from '../media/backing-core.ts';
import {
  beatTimeline,
  clampBpm,
  clicksBetween,
  FOLLOW_MS,
  MAX_BEAT,
  type ClickKind,
  type MetronomeSetup,
} from '../media/metronome-core.ts';
import type { BackingTrack } from './backing.ts';
import { settings, update } from './settings.ts';
import { arriving, leaving, SharedState, type Stamp, type ToolHost } from './shared-state.ts';
import { sentAgo, SoundDelay, startsWith, wayFrom } from './sync.ts';

/** a start begins this long after it is given, so it begins everywhere together; or, on headphones that play late,
 * this long after the first moment they can */
const LEAD_MS = 200;
const LEAD_LATE_MS = 60;
/** clicks are scheduled this far ahead of what the audio thread has made already: a slow phone's page stands still for
 * 300 ms when a large score opens. (Whatever changes takes them back) */
const LOOKAHEAD_MS = 400;
const TICK_MS = 25;

interface Metro extends MetronomeSetup {
  running: boolean;
  /** the beat at `anchor` */
  beat: number;
  /** this side's performance.now() when the timeline is at `beat` */
  anchor: number;
  /** who it is in time with (while no track plays) */
  ref: string;
}
export type MetroShared = Metro & Stamp;

/** Until someone changes it: as this device left it. */
function asSetHere(): Metro {
  const m = settings.peek().metronome;
  return {
    running: false,
    beat: 0,
    anchor: 0,
    bpm: clampBpm(m.bpm),
    beats: m.beats,
    sub: m.sub,
    accent: m.accent,
    ref: '',
  };
}

const timeline = (s: Metro) => beatTimeline(s.running, s.beat, s.anchor, s.bpm);

export class Metronome {
  private readonly state: SharedState<Metro>;
  readonly shared;
  /** the beat of the bar heard last (for the lights), and when */
  readonly lit = signal<{ beat: number; kind: ClickKind; at: number } | null>(null);
  /** Who it is in time with. While a track plays: with whoever that is in time with. (With somebody else, each side would
   * hear the two apart, by the way between them.) */
  readonly ref = computed(() => this.track?.lead.value?.ref ?? this.shared.value.ref);
  /** this side hears it this much after them (ms) */
  readonly delay = computed(() => this.track?.lead.value?.delay ?? this.later.ms.value);

  private voice: ClickVoice | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  /** what comes before this moment (this side's clock) was given before the last change */
  private from = 0;
  /** the last click scheduled (its number): when the timeline moves a little, none is given twice, and none left out */
  private lastIndex = -Infinity;
  /** the clicks given last, some still to come: the beat, when it is heard (this side's clock), its light */
  private ahead: { beat: number; at: number; light?: ReturnType<typeof setTimeout> }[] = [];
  /** after a change, until the next click is given: the last beat that was given before it and stays, and the one that was
   * to come after it (taken back, if it had been given) */
  private kept = NaN;
  private due = NaN;
  /** the clicks given last: so many to a beat */
  private sub = 1;
  private readonly later = new SoundDelay();
  /** who the clicks given so far are in time with */
  private given = '';
  /** who was chosen by hand on this side, for whenever this side starts it ('' or itself: whoever starts it) */
  readonly chosen = signal('');
  private readonly reports = new Reports();
  /** the bar that the track counts in, on this side (this side's clock) */
  private counted = { from: 0, to: 0 };

  constructor(
    private host: ToolHost,
    private track?: Pick<BackingTrack, 'lead' | 'setReference'>,
  ) {
    this.state = new SharedState<Metro>(host, {
      name: 'mt',
      nothing: asSetHere,
      write: ({ running, beat, anchor, bpm, beats, sub, accent, ref }) => {
        const at = leaving(beatTimeline(running, beat, anchor, bpm));
        return { running, beat: at.pos, lead: at.lead, bpm, beats, sub, accent, ref };
      },
      read: (msg, from) => this.read(msg, from),
      way: (a, b) => Number(b.running) - Number(a.running),
    });
    this.shared = this.state.now;
  }

  get canControl(): boolean {
    return this.state.canControl;
  }

  // ============================================================================================ commands

  /** Start it: whoever starts it is the one it is in time with, or whom they chose. */
  start(): void {
    if (this.shared.peek().running) return;
    const ctx = engine.ensure();
    const anchor = Math.max(performance.now() + LEAD_MS, ctx ? soonest(ctx) + LEAD_LATE_MS : 0);
    this.change({ running: true, beat: 0, anchor, ref: this.leader() });
  }

  stop(): void {
    if (!this.shared.peek().running) return;
    this.change({ running: false });
  }

  /** The button, and T. */
  toggle(): void {
    if (this.state.pressedAsWell()) return;
    if (this.shared.peek().running) this.stop();
    else this.start();
  }

  /** A new tempo: while it runs, it carries on from the beat it is at, at the new speed. */
  setBpm(bpm: number): void {
    const s = this.shared.peek();
    const v = clampBpm(bpm);
    if (v === s.bpm) return;
    this.remember({ bpm: v });
    if (!s.running) return this.change({ bpm: v });
    const now = performance.now();
    if (s.anchor > now) return this.change({ bpm: v });
    this.change({ bpm: v, beat: timelinePos(timeline(s), now), anchor: now });
  }

  setBeats(beats: number): void {
    const v = Math.max(1, Math.min(12, Math.round(beats)));
    this.remember({ beats: v });
    this.change({ beats: v });
  }

  setSub(sub: MetronomeSetup['sub']): void {
    this.remember({ sub });
    this.change({ sub });
  }

  setAccent(accent: boolean): void {
    this.remember({ accent });
    this.change({ accent });
  }

  /** Who it is in time with: now, and whenever this side starts it. */
  setReference(id: string): void {
    if (!this.canControl) return;
    this.chosen.value = id;
    const s = this.shared.peek();
    if (s.running && s.ref !== id) this.change({ ref: id });
    if (this.track?.lead.peek()) this.track.setReference(id);
  }

  /** The track counts in here, between these moments, with clicks of its own that are exactly in time with it: ours are
   * silent meanwhile, or there would be two rows. (Nothing given: no more.) */
  leaveOut(from = 0, to = 0): void {
    const was = this.counted;
    if (was.from === from && was.to === to) return;
    this.counted = { from, to };
    if (this.timer && Math.max(was.to, to) > performance.now()) {
      this.again();
      this.tick();
    }
  }

  /** (Whatever the sound's delay has changed by since the moments were given: the nearest of our clicks is the same one.) */
  private isCounted(at: number, s: MetroShared): boolean {
    const near = 30_000 / (s.bpm * s.sub);
    return at > this.counted.from - near && at < this.counted.to - near;
  }

  /** While it runs: the first moment from `at` on (this side's clock) at which one of its bars begins. */
  barAfter(at: number): number | null {
    const s = this.shared.peek();
    if (!s.running) return null;
    const tl = timeline(s);
    const beat = Math.max(s.beat, s.beat + ((at - s.anchor) / 1000) * tl.rate);
    const bar = Math.ceil(beat / s.beats - 1e-6) * s.beats;
    return s.anchor + ((bar - s.beat) / tl.rate) * 1000;
  }

  private leader(): string {
    return startsWith(this.chosen.peek(), this.host.peers(), this.host.selfId());
  }

  /** This side's volume (not shared). */
  setVolume(v: number): void {
    const vol = Math.max(0, Math.min(1, v));
    this.remember({ volume: vol });
    this.voice?.setVolume(vol * vol);
  }

  /** The tempo, beats and accent this device starts with next time. */
  private remember(patch: Partial<ReturnType<typeof settings.peek>['metronome']>): void {
    update({ metronome: { ...settings.peek().metronome, ...patch } });
  }

  private change(patch: Partial<Metro>): void {
    const was = this.shared.peek();
    if (this.state.change(patch)) this.follow(was);
  }

  // ============================================================================================ messages

  private read(msg: Record<string, unknown>, from: string): Metro {
    const sub = Number(msg.sub);
    const beat = Number(msg.beat);
    return {
      running: msg.running === true,
      beat: Math.abs(beat) < MAX_BEAT ? beat : 0,
      anchor: arriving(msg.lead, sentAgo(this.host.peers(), from, msg)),
      bpm: clampBpm(Number(msg.bpm)),
      beats: Math.max(1, Math.min(12, Math.round(Number(msg.beats)) || 4)),
      sub: sub === 2 || sub === 3 || sub === 4 ? sub : 1,
      accent: msg.accent !== false,
      ref: typeof msg.ref === 'string' ? msg.ref : String(msg.by),
    };
  }

  onControl(from: string, msg: Record<string, unknown>): void {
    if (msg.t === 'mt-at') return this.onReport(from, msg);
    const was = this.state.receive(from, msg);
    if (was) this.follow(was);
  }

  /**
   * The one it is in time with says where it is: the timeline follows (Reports). The clicks already scheduled stay; the
   * next ones follow the new timeline.
   */
  private onReport(from: string, msg: Record<string, unknown>): void {
    const s = this.shared.peek();
    if (!s.running || this.ref.peek() !== from || !this.state.isCurrent(msg)) return;
    const beat = Number(msg.beat);
    const now = performance.now();
    const way = wayFrom(this.host.peers(), from);
    if (way === null || !(Math.abs(beat) < MAX_BEAT) || now < s.anchor) return;
    const tl = timeline(s);
    const here = timelinePos(tl, now);
    const ahead = ((here - beat) / tl.rate) * 1000;
    const about = `${this.state.which} ${from}`;
    const off = this.reports.take(about, ahead, way, FOLLOW_MS, Number(msg.later) || 0);
    if (!off) return;
    const { pos, anchor } = putOff(tl, off, here - (off / 1000) * tl.rate, now);
    this.state.settle({ beat: pos, anchor });
    // not a little, but by a click or more (their laptop slept, and its clock with it): begun again from there, or it would
    // be silent for as long as they slept
    if ((Math.abs(off) / 1000) * tl.rate * s.sub > 0.5) this.follow(s);
  }

  /** Someone joined or connected again: they get where it is. */
  onConnected(id: string): void {
    this.state.tell(id);
  }

  /** Said again, to everyone (see shared-state.ts). */
  tell(): void {
    this.state.tell();
  }

  /** Leaving the lesson. */
  clear(): void {
    const was = this.shared.peek();
    this.state.clear();
    this.follow(was);
    this.voice?.dispose();
    this.voice = null;
  }

  // ============================================================================================ playing

  /** What sounds here follows the state, which was `before`. */
  private follow(before: MetroShared): void {
    const next = this.shared.peek();
    // anything about the beat changed: what was scheduled ahead is redone from there on
    const changed =
      before.running !== next.running ||
      before.anchor !== next.anchor ||
      before.beat !== next.beat ||
      before.bpm !== next.bpm ||
      before.sub !== next.sub ||
      before.beats !== next.beats ||
      before.accent !== next.accent;
    // (the moment of the change is heard here `delay` later: a beat they have heard before it is still to come)
    if (changed) this.again(before.running && next.running ? next.anchor + this.delay.peek() : 0);
    if (next.running) {
      if (!this.timer) {
        engine.ensure();
        this.timer = setInterval(() => this.tick(), TICK_MS);
      } else if (!changed) return;
      this.tick();
    } else if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
      for (const c of this.ahead.splice(0)) clearTimeout(c.light);
      this.lit.value = null;
    }
  }

  /** What was given ahead is taken back, from the moment `since` on (this side's clock), to be given anew. */
  private again(since = 0): void {
    // (what the audio thread has made is on its way to the ears: a click in it is heard, and not given again)
    // (a hair before the change: a press exactly on a beat does not give it twice)
    this.from = this.voice && engine.ctx ? Math.max(soonest(engine.ctx), since - 0.01) : 0;
    this.voice?.cancel(this.from);
    const taken = this.ahead.find(({ at }) => at >= this.from)?.beat;
    this.ahead = this.ahead.filter(({ at, light }) => at < this.from || clearTimeout(light));
    this.kept = this.ahead.at(-1)?.beat ?? NaN;
    // (another change before one was given: the same is still to come)
    this.due = taken ?? (this.due > this.kept ? this.due : this.kept + 1 / this.sub);
    this.lastIndex = -Infinity;
  }

  private ensureVoice(): ClickVoice | null {
    // (woken when it starts, not at every tick: a browser waiting for a tap would be asked 40 times a second)
    const ctx = engine.ctx ?? engine.ensure();
    if (!ctx || !engine.trackBus) return null;
    if (!this.voice) {
      this.voice = new ClickVoice(ctx, engine.trackBus);
      const v = settings.peek().metronome.volume;
      this.voice.setVolume(v * v);
    }
    return this.voice;
  }

  /** Schedule the clicks of the next moment. */
  private tick(): void {
    const s = this.shared.peek();
    if (!s.running) return;
    const voice = this.ensureVoice();
    const ctx = engine.ctx;
    if (!voice || !ctx) return;
    const now = performance.now();
    // in time with somebody else from now on: what was scheduled ahead is redone
    const ref = this.ref.peek();
    if (ref !== this.given) this.again();
    this.given = ref;
    const from = Math.max(this.from, now);
    // Bluetooth headphones play a sound 150 ms or more after it is made: a click must be given that much earlier
    const to = Math.max(now, soonest(ctx)) + LOOKAHEAD_MS;
    const own = this.later.follow(this.host.peers(), this.host.selfId(), ref);
    const delay = this.track?.lead.peek()?.delay ?? own;
    // one click for each beat, whatever has changed. On Bluetooth headphones much was on its way already: the beat after
    // the last of it may be over in a faster tempo (it comes at once then), and that last one be still to come in a slower
    const late = this.lastIndex === -Infinity ? 30_000 / (s.bpm * s.sub) : 0;
    const tl = timeline(s);
    // (it may be from just before the change, which came a little late: nothing comes before a timeline's start)
    if (late && this.due < tl.pos)
      Object.assign(tl, { pos: tl.pos - (late / 1000) * tl.rate, anchor: tl.anchor - late });
    const clicks = clicksBetween(tl, s, from - late, to, delay);
    // sound asleep (no tap on this page yet, a phone call): the lights go on, but a click given to it now would
    // wait there, and all of them would sound at once when it wakes
    const awake = ctx.state === 'running';
    for (const c of clicks) {
      // already scheduled
      if (c.index <= this.lastIndex) continue;
      const beat = c.index / s.sub;
      // (only what was to come: of the eighths just chosen, the first may be over)
      if (c.at < from && !(Math.abs(beat - this.due) < 1e-3)) continue;
      this.lastIndex = c.index;
      if (Math.abs(beat - this.kept) < 1e-3) continue;
      const at = Math.max(c.at, from);
      if (awake && !this.isCounted(at, s)) voice.play(c.kind, ctxTimeAt(ctx, at), at);
      const light = () => (this.lit.value = { beat: c.beat, kind: c.kind, at });
      this.ahead.push({ beat, at, light: c.kind === 'sub' ? undefined : setTimeout(light, Math.max(0, at - now)) });
    }
    // (not before one was given: the last one, still to come in a slower tempo, would be given again)
    if (this.lastIndex !== -Infinity) {
      this.kept = this.due = NaN;
      this.sub = s.sub;
    }
    if (this.ahead.length > 64) this.ahead.splice(0, this.ahead.length - 64);
    this.report(s, now);
  }

  /** The one it is in time with: where it is, to everyone. */
  private report(s: MetroShared, now: number): void {
    if (this.ref.peek() !== this.host.selfId() || now < s.anchor) return;
    this.state.report({ beat: Math.round(timelinePos(timeline(s), now) * 1e6) / 1e6 });
  }
}
