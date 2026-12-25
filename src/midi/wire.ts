// MIDI over an unreliable, unordered data channel, without stuck notes.
//
// A reliable channel would resend lost packets, holding back every later note for a round trip or more (head of
// line blocking). Game netcode does better: send unreliably, and make loss harmless instead.
//   • Redundancy: every packet repeats the events of the last 250 ms, so a lost packet is repaired by the next one,
//     and the last packet of a phrase is sent a second time 30 ms later.
//   • Sequence numbers: events are applied once, in order; duplicates and stale ones are dropped.
//   • State snapshots: every second while keys or pedals are held (whatever is played meanwhile), and a few times
//     after everything is released, further and further apart, the sender sends the full list of held notes and
//     pedal positions. The receiver releases anything it still holds that the snapshot does not. Whatever is lost,
//     a note hangs for about a second, or until the browser says that the network is gone (`PeerPlayback.stop`). A
//     snapshot says how things stand, never that a note was played: a note it holds that was lost still sounds when a
//     packet repeats it.
//   • A note recovered too late (400 ms) is skipped rather than played out of time; releases always go through.
//   • Timing: each events packet ends with the sender's clock (ms). The receiver learns the usual transit time
//     (the median over the last packets) and plays each event at its own moment plus that transit plus the delay
//     asked for (Playout): the network's jitter does not reach the rhythm, as the sound's jitter buffer does for
//     the sound. Older receivers ignore the stamp.
//
// Packets:
//   events    [1][lastSeq u32][count u8] then per event, oldest first: [age ms u16][length u8][bytes];
//             then [sender clock ms u32]
//   snapshot  [2][seq u32][channels u8] then per channel: [ch][sustain][sostenuto][soft][count][notes...];
//             then [bent u8] and the channels whose pitch is bent (their return to the middle may have been lost)

export const REDUNDANCY_MS = 250;
export const MAX_EVENTS = 32;
export const TAIL_RESEND_MS = 30;
export const SNAPSHOT_EVERY_MS = 1000;
/** once everything is released: the wait before each of the last snapshots (the first ones for a lost packet, the
 * others for a network that was gone when the player stopped) */
export const LAST_SNAPSHOTS_MS = [120, 600, 2000, 5000, 15_000];
export const LATE_NOTE_MS = 400;
/** a busy page hears of a note this much later than usual at most, as far as the others are told (they skip what comes
 * too late); and by more than this, the clock that stamps the notes was set anew */
const HEARD_LATE_MS = 200;
const STAMPS_MOVED_MS = 2000;
/** a packet earlier than the usual transit by this much: this side's clock stood still */
const CLOCK_BACK_MS = 1000;
/** later by this much: the sender's clock restarted (a reload) or wrapped */
const CLOCK_AHEAD_MS = 10_000;
/** after a rest this long, two clocks have drifted apart: what was usual between them says nothing any more */
const LONG_REST_MS = 60_000;

const T_EVENTS = 1;
const T_SNAPSHOT = 2;

export type MidiBytes = number[];

/** Held notes and pedals per channel, as a sequence of MIDI messages leaves them. */
export class NoteState {
  /** velocity of each held note, [channel * 128 + note] (0: up) */
  readonly notes = new Uint8Array(16 * 128);
  /** CC 64, 66, 67 per channel */
  readonly pedals = new Uint8Array(16 * 3);
  /** channels whose pitch is bent (1) */
  readonly bent = new Uint8Array(16);
  private count = 0;

  apply(m: MidiBytes): void {
    const type = m[0] & 0xf0;
    const ch = m[0] & 0x0f;
    if (type === 0x90 && m[2] > 0) {
      if (!this.notes[ch * 128 + m[1]]) this.count++;
      this.notes[ch * 128 + m[1]] = m[2];
    } else if (type === 0x80 || (type === 0x90 && m[2] === 0)) {
      if (this.notes[ch * 128 + m[1]]) this.count--;
      this.notes[ch * 128 + m[1]] = 0;
    } else if (type === 0xb0) {
      const p = pedalIndex(m[1]);
      if (p >= 0) this.pedals[ch * 3 + p] = m[2];
      if (m[1] === 120 || m[1] === 123) this.clearChannel(ch);
    } else if (type === 0xe0) this.bent[ch] = m[1] === 0 && m[2] === 64 ? 0 : 1;
  }

  private clearChannel(ch: number): void {
    for (let n = 0; n < 128; n++) {
      if (this.notes[ch * 128 + n]) this.count--;
      this.notes[ch * 128 + n] = 0;
    }
  }

  /** nothing held, and every pedal all the way up (one half down damps differently: it counts) */
  get empty(): boolean {
    return this.count === 0 && this.pedals.every((v) => v === 0);
  }

  get heldCount(): number {
    return this.count;
  }

  channelsInUse(): number[] {
    const out: number[] = [];
    for (let ch = 0; ch < 16; ch++) {
      let used = this.pedals[ch * 3] > 0 || this.pedals[ch * 3 + 1] > 0 || this.pedals[ch * 3 + 2] > 0;
      for (let n = 0; n < 128 && !used; n++) if (this.notes[ch * 128 + n]) used = true;
      if (used) out.push(ch);
    }
    return out;
  }

  held(ch: number): number[] {
    const out: number[] = [];
    for (let n = 0; n < 128; n++) if (this.notes[ch * 128 + n]) out.push(n);
    return out;
  }

  /** Messages that release everything this state holds, and put a bent pitch back. */
  releaseAll(): MidiBytes[] {
    const out: MidiBytes[] = [];
    for (let ch = 0; ch < 16; ch++) {
      for (let n = 0; n < 128; n++) if (this.notes[ch * 128 + n]) out.push([0x80 | ch, n, 64]);
      for (let p = 0; p < 3; p++) if (this.pedals[ch * 3 + p]) out.push([0xb0 | ch, PEDAL_CC[p], 0]);
      if (this.bent[ch]) out.push([0xe0 | ch, 0, 64]);
    }
    return out;
  }

  /** Messages that put the pedals where they are here. */
  pedalsDown(): MidiBytes[] {
    const out: MidiBytes[] = [];
    this.pedals.forEach((v, i) => v && out.push([0xb0 | Math.floor(i / 3), PEDAL_CC[i % 3], v]));
    return out;
  }
}

/** sustain, sostenuto, soft: in the order of NoteState.pedals */
export const PEDAL_CC = [64, 66, 67];

function pedalIndex(cc: number): number {
  return cc === 64 ? 0 : cc === 66 ? 1 : cc === 67 ? 2 : -1;
}

/**
 * Messages worth sending to the other side: notes, the three piano pedals, pitch bend, all-notes-off. Checked again
 * on arrival: whatever another version sends, this side's instrument keeps its sound, its volume and its settings.
 */
export function forwardable(m: ArrayLike<number>): boolean {
  if (m.length < 3 || m[1] > 127 || m[2] > 127) return false;
  const type = m[0] & 0xf0;
  if (type === 0xb0) return m[1] === 64 || m[1] === 66 || m[1] === 67 || m[1] === 120 || m[1] === 123;
  return type === 0x80 || type === 0x90 || type === 0xe0;
}

interface Ev {
  seq: number;
  /** when it was played, and when it was sent first */
  t: number;
  sent: number;
  data: MidiBytes;
}

type Clock = () => number;
type Timer = (fn: () => void, ms: number) => unknown;
type ClearTimer = (t: unknown) => void;

/**
 * How much later than usual this page hears of a note. The browser says when each was played, but some drivers' clocks
 * are not the page's (off by anything, and drifting): the least delay of the last quarter to half minute is none.
 */
class HeardLate {
  private least = Infinity;
  private before = Infinity;
  private since = -Infinity;

  of(now: number, at: number): number {
    if (now - this.since > 15_000) {
      // (after a long rest it says nothing any more)
      this.before = now - this.since > LONG_REST_MS ? Infinity : this.least;
      this.least = Infinity;
      this.since = now;
    }
    this.least = Math.min(this.least, now - at);
    const late = now - at - Math.min(this.least, this.before);
    return late > STAMPS_MOVED_MS ? 0 : Math.min(late, HEARD_LATE_MS);
  }
}

export class MidiSender {
  /** where packets go (every connected peer) */
  send: (packet: Uint8Array) => void;
  private seq = 0;
  private history: Ev[] = [];
  private heardLate = new HeardLate();
  readonly state = new NoteState();
  private now: Clock;
  private setTimer: Timer;
  private clearTimer: ClearTimer;
  private tailTimer: unknown = null;
  private snapTimer: unknown = null;
  private snapFrom = 0;
  /** how many of the last snapshots are sent (since the last event) */
  private last = 0;

  constructor(
    send: (packet: Uint8Array) => void,
    clock: Clock = () => performance.now(),
    timer: Timer = (fn, ms) => setTimeout(fn, ms),
    clear: ClearTimer = (t) => clearTimeout(t as ReturnType<typeof setTimeout>),
  ) {
    this.send = send;
    this.now = clock;
    this.setTimer = timer;
    this.clearTimer = clear;
  }

  /** `at`: when it was played, if the browser says so (a page that stood still for a moment would play the others a
   * chord where there was a run). */
  push(data: MidiBytes, at?: number): void {
    const now = this.now();
    this.seq = (this.seq + 1) >>> 0;
    const played = at === undefined ? now : now - this.heardLate.of(now, at);
    this.history.push({
      seq: this.seq,
      t: Math.max(played, this.history.at(-1)?.t ?? played),
      sent: now,
      data: data.slice(0, 3),
    });
    this.state.apply(data);
    this.trim(now);
    this.send(this.eventsPacket(now));
    // the last packet of a burst goes twice
    if (this.tailTimer !== null) this.clearTimer(this.tailTimer);
    this.tailTimer = this.setTimer(() => {
      this.tailTimer = null;
      const t = this.now();
      this.trim(t);
      if (this.history.length) this.send(this.eventsPacket(t));
    }, TAIL_RESEND_MS);
    this.last = 0;
    this.scheduleSnapshots();
  }

  private trim(now: number): void {
    while (this.history.length > MAX_EVENTS || (this.history.length && now - this.history[0].sent > REDUNDANCY_MS)) {
      this.history.shift();
    }
  }

  private eventsPacket(now: number): Uint8Array {
    let size = 6 + 4;
    for (const e of this.history) size += 3 + e.data.length;
    const out = new Uint8Array(size);
    const v = new DataView(out.buffer);
    v.setUint8(0, T_EVENTS);
    v.setUint32(1, this.seq);
    v.setUint8(5, this.history.length);
    let p = 6;
    for (const e of this.history) {
      v.setUint16(p, Math.min(65535, Math.max(0, Math.round(now - e.t))));
      v.setUint8(p + 2, e.data.length);
      for (let i = 0; i < e.data.length; i++) out[p + 3 + i] = e.data[i];
      p += 3 + e.data.length;
    }
    v.setUint32(p, Math.round(now) >>> 0);
    return out;
  }

  /**
   * Snapshots every second while anything is held, however much is played meanwhile (a lost release must not hang
   * until the next rest); a few more once everything is released, the first one soon.
   */
  private scheduleSnapshots(): void {
    const now = this.now();
    // the second counts from the last one sent (or from the first note after a silence)
    if (this.snapTimer === null) this.snapFrom = now;
    else this.clearTimer(this.snapTimer);
    this.snapTimer = null;
    let at = this.snapFrom + SNAPSHOT_EVERY_MS;
    if (this.state.empty) {
      if (this.last >= LAST_SNAPSHOTS_MS.length) return;
      const wait = now + LAST_SNAPSHOTS_MS[this.last];
      at = this.last === 0 ? Math.min(at, wait) : wait;
    }
    this.snapTimer = this.setTimer(
      () => {
        this.snapTimer = null;
        if (this.state.empty) this.last++;
        this.send(this.snapshot());
        this.scheduleSnapshots();
      },
      Math.max(0, at - now),
    );
  }

  snapshot(): Uint8Array {
    const chans = this.state.channelsInUse();
    const parts: number[] = [T_SNAPSHOT, 0, 0, 0, 0, chans.length];
    for (const ch of chans) {
      const held = this.state.held(ch);
      parts.push(
        ch,
        this.state.pedals[ch * 3],
        this.state.pedals[ch * 3 + 1],
        this.state.pedals[ch * 3 + 2],
        held.length,
        ...held,
      );
    }
    // (a page from before this one reads no further than the channels above)
    const bent = [...this.state.bent.keys()].filter((ch) => this.state.bent[ch]);
    parts.push(bent.length, ...bent);
    const out = new Uint8Array(parts);
    new DataView(out.buffer).setUint32(1, this.seq);
    return out;
  }

  /** Tell a newly connected peer where things stand. */
  hello(): Uint8Array {
    return this.snapshot();
  }

  dispose(): void {
    if (this.tailTimer !== null) this.clearTimer(this.tailTimer);
    if (this.snapTimer !== null) this.clearTimer(this.snapTimer);
    this.tailTimer = this.snapTimer = null;
  }
}

/**
 * When to play events of a sender, from their stamps: the usual transit (local arrival − sender clock, the median
 * of the last packets, which also absorbs the two clocks' offset) added to each event's own moment. Events that
 * arrive later than that play as soon as they arrive.
 */
export class Playout {
  private samples: number[] = [];
  private sorted: number[] | null = null;
  /** when the last packet came */
  private last = -Infinity;
  static readonly WINDOW = 96;
  /** one is enough: the first packet's own transit gives what playing at arrival gave, and the median follows */
  static readonly MIN_SAMPLES = 1;

  /** A packet stamped `sent` (sender clock) arrived at `now` (local clock). */
  add(now: number, sent: number): void {
    const off = now - sent;
    const med = this.offset();
    // The clocks moved against each other: start over. A packet far later than usual is most often a network that
    // stalled, and is played as it arrives; one far earlier cannot be the network: this device slept (its clock
    // may stand still then), and notes planned by the old transit would wait as long as it slept.
    if (med !== null && (off < med - CLOCK_BACK_MS || off > med + CLOCK_AHEAD_MS)) this.samples = [];
    // (and after a long rest: they drift apart, by some tens of milliseconds in half an hour)
    if (now - this.last > LONG_REST_MS) this.samples = [];
    this.last = now;
    this.samples.push(off);
    if (this.samples.length > Playout.WINDOW) this.samples.shift();
    this.sorted = null;
  }

  /** The usual transit plus clock offset (ms), or null before enough packets. */
  offset(): number | null {
    if (this.samples.length < Playout.MIN_SAMPLES) return null;
    this.sorted ??= [...this.samples].sort((a, b) => a - b);
    return this.sorted[this.sorted.length >> 1];
  }

  /** Local time to play an event of sender time `at`, `delay` ms after its usual arrival; null if unknown yet. */
  due(at: number, delay: number): number | null {
    const off = this.offset();
    return off === null ? null : at + off + delay;
  }
}

export class MidiReceiver {
  /** a message to play now; `late`: how old it is (ms); `at`: when it was played, on the sender's clock (stamped
   * packets only) */
  deliver: (m: MidiBytes, late: number, at?: number) => void;
  /** the sender's timing, from the stamps */
  readonly playout = new Playout();
  private clock: () => number;
  /** the last event applied (-1: none) */
  private lastSeq = -1;
  /** the last snapshot: the event it was made after, and what was held then */
  private snap: { seq: number; held: NoteState } | null = null;
  /**
   * What is held as their packets tell it. What sounds here may be behind (notes wait for their sound:
   * src/midi/playback.ts).
   */
  readonly state = new NoteState();
  /** counters for the connection panel and tests */
  readonly counters = { events: 0, duplicates: 0, recovered: 0, skippedLate: 0, reconciled: 0, gaps: 0 };

  constructor(
    deliver: (m: MidiBytes, late: number, at?: number) => void,
    clock: () => number = () => performance.now(),
  ) {
    this.deliver = deliver;
    this.clock = clock;
  }

  receive(packet: ArrayBuffer | Uint8Array): void {
    const b = packet instanceof Uint8Array ? packet : new Uint8Array(packet);
    if (b.length < 6) return;
    const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
    const type = v.getUint8(0);
    if (type === T_EVENTS) this.onEvents(b, v);
    else if (type === T_SNAPSHOT) this.onSnapshot(b, v);
  }

  /** seq a is after seq b (wrapping 32-bit counter) */
  private after(a: number, b: number): boolean {
    if (b < 0) return true;
    return ((a - b) | 0) > 0;
  }

  private onEvents(b: Uint8Array, v: DataView): void {
    const last = v.getUint32(1);
    const count = v.getUint8(5);
    const evs: { seq: number; age: number; data: MidiBytes }[] = [];
    let p = 6;
    for (let i = 0; i < count; i++) {
      if (p + 3 > b.length) return;
      const age = v.getUint16(p);
      const len = v.getUint8(p + 2);
      if (len < 1 || len > 3 || p + 3 + len > b.length) return;
      evs.push({ seq: (last - (count - 1 - i)) >>> 0, age, data: Array.from(b.subarray(p + 3, p + 3 + len)) });
      p += 3 + len;
    }
    // the sender's clock (newer senders)
    const sent = p + 4 <= b.length ? v.getUint32(p) : undefined;
    if (sent !== undefined) this.playout.add(this.clock(), sent);
    let first = true;
    // a packet overtaken by a snapshot: of what it tells, only the notes still held then are news (the release of
    // another may be in a packet that never comes)
    const old = this.snap && this.after(this.snap.seq, last) ? this.snap.held : null;
    for (const e of evs) {
      if (!this.after(e.seq, this.lastSeq)) {
        this.counters.duplicates++;
        continue;
      }
      if (old && !((e.data[0] & 0xf0) === 0x90 && old.notes[(e.data[0] & 15) * 128 + (e.data[1] & 127)])) continue;
      if (first && this.lastSeq >= 0 && ((e.seq - this.lastSeq) | 0) > 1) this.counters.gaps++;
      first = false;
      const isLast = e === evs[evs.length - 1];
      if (!isLast) this.counters.recovered++;
      this.lastSeq = e.seq;
      this.apply(e.data, e.age, sent === undefined ? undefined : sent - e.age);
    }
  }

  private apply(m: MidiBytes, late: number, at?: number): void {
    if (!forwardable(m)) return;
    const type = m[0] & 0xf0;
    const noteOn = type === 0x90 && m[2] > 0;
    if (noteOn && late > LATE_NOTE_MS) {
      this.counters.skippedLate++;
      return;
    }
    if ((type === 0x80 || (type === 0x90 && m[2] === 0)) && !this.state.notes[(m[0] & 15) * 128 + m[1]]) {
      // releasing a note we never sounded (skipped as late, or from before we connected)
      return;
    }
    this.counters.events++;
    this.state.apply(m);
    this.deliver(m, late, at);
  }

  private onSnapshot(b: Uint8Array, v: DataView): void {
    const seq = v.getUint32(1);
    // older than what we applied, or than another snapshot
    if (this.lastSeq >= 0 && this.after(this.lastSeq, seq)) return;
    if (this.snap && this.after(this.snap.seq, seq)) return;
    const want = new NoteState();
    const n = v.getUint8(5);
    let p = 6;
    for (let i = 0; i < n; i++) {
      if (p + 5 > b.length) return;
      const ch = b[p] & 15;
      want.pedals[ch * 3] = b[p + 1];
      want.pedals[ch * 3 + 1] = b[p + 2];
      want.pedals[ch * 3 + 2] = b[p + 3];
      const count = b[p + 4];
      if (p + 5 + count > b.length) return;
      for (let k = 0; k < count; k++) want.notes[ch * 128 + (b[p + 5 + k] & 127)] = 1;
      p += 5 + count;
    }
    this.snap = { seq, held: want };
    // (a page from before says nothing of the pitch)
    const bent = p < b.length ? [...b.subarray(p + 1, p + 1 + b[p])] : null;
    // release what we hold and the sender does not; set pedals to the sender's positions, and a bent pitch back
    for (let ch = 0; ch < 16; ch++) {
      if (bent && this.state.bent[ch] && !bent.includes(ch)) {
        this.counters.reconciled++;
        const m = [0xe0 | ch, 0, 64];
        this.state.apply(m);
        this.deliver(m, 0);
      }
      for (let note = 0; note < 128; note++) {
        if (this.state.notes[ch * 128 + note] && !want.notes[ch * 128 + note]) {
          this.counters.reconciled++;
          const m = [0x80 | ch, note, 64];
          this.state.apply(m);
          this.deliver(m, 0);
        }
      }
      for (let k = 0; k < 3; k++) {
        const have = this.state.pedals[ch * 3 + k];
        const target = want.pedals[ch * 3 + k];
        if (have >= 64 !== target >= 64 || (k === 0 && Math.abs(have - target) > 8)) {
          this.counters.reconciled++;
          const m = [0xb0 | ch, PEDAL_CC[k], target];
          this.state.apply(m);
          this.deliver(m, 0);
        }
      }
    }
  }
}
