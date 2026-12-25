// How fast a file goes, while people play. A file sent as fast as the browser takes it fills the router's queue: the
// sound waits in the same one, comes a quarter of a second later and in pieces, for as long as the file takes. So only
// so much of it is on its way at once (the window) that this queue stays short:
//
//   first steps ── each round lets three times as much out, until a queue shows ──► cruising: up to a third more for
//        ▲                                                                          each round, less as soon as the
//        └────────────── less did not help: it is the way that takes longer ◄────── queue is too long
//
// The other side says how much has arrived ("got"), at every chunk. How much later than usual it says so is the queue.
// (The same idea as LEDBAT, RFC 6817, which downloads in the background use.) A page of a day ago says nothing: its
// file goes as it always did. (Of a newer one that says nothing, nothing has arrived: their page or their network is gone.)
//
// Not all that is late has waited in a queue of ours. On mobile data, or a busy Wi-Fi, each packet takes longer by
// something else, 10 or 30 ms. By its quickest answers such a way looked empty and by all others full, and a file crept
// for minutes. So what counts is the average of a round, against the best average there was; how much the averages
// wobble by themselves is allowed; and what does not get shorter when much less is sent was not ours.
//
// Two waits are none of the sound's:
// - An answer's, on its way back, when somebody there is downloading. They say when they answered, by their clock: how
//   much later than usual that comes is left out.
// - A chunk's in the browser. It begins slowly by itself: of what it is given it sends 4 or 12 KB, half as much again when
//   that is confirmed, and so on; the rest waits in it, once there and back or longer, and it does not tell truly. Over a
//   long way a track took four times as long because of that. So there the window grows as the browser does, a little with
//   each answer; and what counts is not the average but the quicker answers: a queue in a router delays all of them, the
//   browser only some.

/** what a file may add to the way of the sound, ms; where that is long anyway, this part of it (there and back) */
const QUEUE_MS = 15;
const QUEUE_PART = 8;
/** and more, where the rounds differ by themselves, at most */
const WOBBLE_MS = 40;
const KB = 1024;
/** Chunks are small, as one being sent cannot be overtaken, and MIDI shares the connection; and larger where so much is on
 * its way that small ones would be too many. Of one size as long as possible: a larger one takes longer by itself. */
const CHUNK = 4 * KB;
const CHUNK_LARGE = 16 * KB;
const LARGE_FROM = 128 * KB;
const LONGER_MS = 20;
const WINDOW_LEAST = 4 * KB;
const WINDOW_MOST = 4 * KB * KB;
/** a page that says what arrives has said so by then (as long as nothing else tells which it is) */
const SAYS_SO_MS = 2000;
/** a round has as many answers at least, in the first steps and later, and takes as long then (what makes one packet late
 * makes the next one late as well) */
const FIRST_ANSWERS = 4;
const ANSWERS = 8;
const ROUND_MS = 60;
/** so long there and back is a long way. There, the window grows by this part of what has arrived, in the first steps; and
 * so many of a round's answers are quicker than the one that counts */
const FAR_MS = 150;
const GROWS = 0.5;
const QUICKER = 1 / 3;
/** the usual time is the least one of this long (and of as long before that): the way may change */
const USUAL_MS = 20_000;
/** a queue of ours is shorter when no more than this part of what was on its way still is */
const MUCH_LESS = 0.6;
/** so often it was not: it is the way */
const IN_VAIN = 3;

/** The least of something in the last USUAL_MS, and in those before. */
class Usual {
  private before = Infinity;
  private now = Infinity;
  private since = -Infinity;
  get least(): number {
    return Math.min(this.before, this.now);
  }
  note(ms: number, at: number): void {
    if (at - this.since > USUAL_MS) [this.before, this.now, this.since] = [this.now, ms, at];
    else this.now = Math.min(this.now, ms);
  }
  reset(ms: number, at: number): void {
    [this.before, this.now, this.since] = [Infinity, ms, at];
  }
}

export class Pace extends EventTarget {
  window = WINDOW_LEAST;
  private sent = 0;
  private got = 0;
  private first = 0;
  private cruising = false;
  /** when what was sent up to `end` was given to the browser */
  private out: { end: number; at: number }[] = [];
  /** the answers to what was sent since the window is as it is */
  private round = { since: -Infinity, window: 0, answers: [] as number[], from: 0, bytes: 0, full: false };
  /** averages of rounds: the least of late (for small and for large chunks), the last one, and how much one differs from
   * the next */
  private readonly usuals = [new Usual(), new Usual()];
  /** how long an answer takes back, by two clocks */
  private readonly back = new Usual();
  private last: { took: number; large: boolean } | null = null;
  private wobble = 0;
  /** a queue was seen with so much on its way, and less is let out since: rounds that were hardly quicker for it, and the
   * least of what remained */
  private seen: { window: number; queue: number; vain: number; rest: number } | null = null;

  /** `tells`: theirs is known to be a page that says what has come */
  constructor(
    private readonly clock: () => number = () => performance.now(),
    private readonly tells: () => boolean = () => false,
  ) {
    super();
  }

  /** How large the next chunk is. */
  get chunk(): number {
    if (this.silent) return CHUNK_LARGE;
    return this.large ? CHUNK_LARGE : Math.min(CHUNK, this.window / 2);
  }
  private get large(): boolean {
    return this.window >= LARGE_FROM;
  }
  private get usual() {
    return this.usuals[this.large ? 1 : 0];
  }

  /** May another one go? ('got' is fired when it is worth asking again) */
  get open(): boolean {
    return this.silent || this.sent - this.got + this.chunk <= this.window;
  }

  /** a page of a day ago: it does not say what has come */
  private get silent(): boolean {
    return !this.got && this.sent > 0 && this.clock() - this.first > SAYS_SO_MS && !this.tells();
  }

  /** Has all of it arrived there? (as far as they say it) */
  get arrivedWhole(): boolean {
    return this.silent || this.got >= this.sent;
  }

  sending(bytes: number): void {
    this.sent += bytes;
    this.first ||= this.clock();
    this.out.push({ end: this.sent, at: this.clock() });
  }

  /** So much of it has arrived there; they say so at that time, by their clock. */
  arrived(total: number, theirs?: number): void {
    const bytes = Math.min(total, this.sent) - this.got;
    if (!(bytes > 0)) return;
    const full = this.sent - this.got > this.window / 2;
    this.got += bytes;
    let at = -1;
    while (this.out.length && this.out[0].end <= this.got) at = this.out.shift()!.at;
    const { round } = this;
    const now = this.clock();
    if (theirs !== undefined) this.back.note(now - theirs, now);
    const late = theirs === undefined ? 0 : now - theirs - this.back.least;
    if (full && !this.cruising && this.far) this.window = Math.min(WINDOW_MOST, this.window + bytes * GROWS);
    if (at >= round.since) {
      if (!round.answers.length) round.from = now;
      round.answers.push(now - at - late);
      round.bytes += bytes;
      round.full ||= full;
      const enough = this.cruising
        ? round.answers.length >= ANSWERS && now - round.from >= ROUND_MS
        : round.answers.length >= FIRST_ANSWERS;
      if (enough && round.bytes >= round.window) this.judge(this.typical(round.answers), round.full, now);
    }
    this.dispatchEvent(new Event('got'));
  }

  private get far(): boolean {
    return this.way > FAR_MS && this.way < Infinity;
  }

  /** How long the answers of a round took. */
  private typical(answers: number[]): number {
    if (!this.far) return answers.reduce((a, b) => a + b, 0) / answers.length;
    return answers.sort((a, b) => a - b)[Math.floor(QUICKER * (answers.length - 1))];
  }

  /** A round is over: its answers took so long. (`full`: all that may be on its way was, not the end of a file) */
  private judge(took: number, full: boolean, now: number): void {
    const { usual, large, last } = this;
    usual.note(took, now);
    if (this.seen) this.wasItOurs(this.seen, took, now);
    if (this.cruising && last?.large === large) this.wobble += (Math.abs(took - last.took) - this.wobble) / 4;
    this.last = { took, large };

    const queue = took - this.way;
    const wobble = Math.min(WOBBLE_MS, this.wobble);
    const most = Math.max(QUEUE_MS, this.way / QUEUE_PART) + wobble;
    const { window } = this;
    if (queue > (QUEUE_MS + wobble) / 2) this.cruising = true;
    if (queue > most) {
      this.window = Math.max(WINDOW_LEAST, window * Math.max(0.5, (this.way + most / 2) / took));
      this.seen ??= { window, queue, vain: 0, rest: Infinity };
    } else if (full) {
      const more = this.cruising ? 0.35 : this.far ? 0 : 2;
      this.window = Math.min(WINDOW_MOST, window * (1 + more * (1 - queue / most)));
      if (this.seen && window >= this.seen.window) this.seen = null;
    }
    this.round = { since: now, window: this.window, answers: [], from: 0, bytes: 0, full: false };
  }

  /** How long an answer takes without a queue. */
  private get way(): number {
    const [small, large] = this.usuals.map((u) => u.least);
    // (the first large ones may have met a queue)
    return this.large ? Math.min(large, small + LONGER_MS) : small;
  }

  /** Much less is on its way than when the queue was seen. One of ours is shorter now, by what is missing. */
  private wasItOurs(seen: NonNullable<Pace['seen']>, took: number, now: number): void {
    if (this.window > seen.window * MUCH_LESS) return;
    const due = Math.max(0, ((seen.queue + this.way) * this.window) / seen.window - this.way);
    if (took - this.way > (seen.queue + due) / 2) {
      seen.vain++;
      seen.rest = Math.min(seen.rest, took - due);
    } else if (seen.vain) seen.vain--;
    if (seen.vain < IN_VAIN) return;
    this.usual.reset(seen.rest, now);
    this.cruising = false;
    this.seen = null;
  }
}
