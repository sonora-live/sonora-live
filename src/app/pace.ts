// How fast a file goes, while people play. A file sent as fast as the browser takes it fills the router's queue: the
// sound waits in the same one, comes a quarter of a second later and in pieces, for as long as the file takes. So only
// so much of it is on its way at once (the window) that this queue stays short:
//
//   first steps ── each round lets three times as much out, until a queue shows ──► cruising: up to half as much again
//        ▲                                                                          for each round, less as soon as
//        └────────────── less did not help: it is the way that takes longer ◄────── the queue is too long
//
// The other side says how much has arrived ("got"), at every chunk. How much later than usual it says so is the queue.
// (The same idea as LEDBAT, RFC 6817, which downloads in the background use.) A page of a day ago says nothing: its
// file goes as it always did.
//
// Not all that is late has waited in a queue of ours. On mobile data, or a busy Wi-Fi, each packet takes longer by
// something else, 10 or 30 ms. By its quickest answers such a way looked empty and by all others full, and a file crept
// for minutes. So what counts is the average of a round, against the best average there was; how much the averages
// wobble by themselves is allowed; and what does not get shorter when much less is sent was not ours.

/** what a file may add to the way of the sound, ms */
const QUEUE_MS = 15;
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
/** a page that says what arrives has said so by then */
const SAYS_SO_MS = 2000;
/** a round has as many answers at least, in the first steps and later, and takes as long then (what makes one packet late
 * makes the next one late as well) */
const FIRST_ANSWERS = 4;
const ANSWERS = 8;
const ROUND_MS = 60;
/** the usual time is the least one of this long (and of as long before that): the way may change */
const USUAL_MS = 20_000;
/** a queue of ours is shorter when no more than this part of what was on its way still is */
const MUCH_LESS = 0.6;
/** so often it was not: it is the way */
const IN_VAIN = 3;

export class Pace extends EventTarget {
  window = WINDOW_LEAST;
  private sent = 0;
  private got = 0;
  private first = 0;
  private cruising = false;
  /** when what was sent up to `end` was given to the browser */
  private out: { end: number; at: number }[] = [];
  /** the answers to what was sent since the window is as it is */
  private round = { since: -Infinity, answers: 0, took: 0, from: 0, bytes: 0, full: false };
  /** averages of rounds: the least of late (for small and for large chunks), the last one, and how much one differs from
   * the next */
  private readonly usuals = [CHUNK, CHUNK_LARGE].map(() => ({ before: Infinity, now: Infinity, since: -Infinity }));
  private last: { took: number; large: boolean } | null = null;
  private wobble = 0;
  /** a queue was seen with so much on its way, and less is let out since: rounds that were hardly quicker for it, and the
   * least of what remained */
  private seen: { window: number; queue: number; vain: number; rest: number } | null = null;

  constructor(private readonly clock: () => number = () => performance.now()) {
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
    return !this.got && this.sent > 0 && this.clock() - this.first > SAYS_SO_MS;
  }

  sending(bytes: number): void {
    this.sent += bytes;
    this.first ||= this.clock();
    this.out.push({ end: this.sent, at: this.clock() });
  }

  /** So much of it has arrived there. */
  arrived(total: number): void {
    const bytes = Math.min(total, this.sent) - this.got;
    if (!(bytes > 0)) return;
    const full = this.sent - this.got > this.window / 2;
    this.got += bytes;
    let at = -1;
    while (this.out.length && this.out[0].end <= this.got) at = this.out.shift()!.at;
    const { round } = this;
    if (at >= round.since) {
      const now = this.clock();
      if (!round.answers++) round.from = now;
      round.took += now - at;
      round.bytes += bytes;
      round.full ||= full;
      const enough = this.cruising
        ? round.answers >= ANSWERS && now - round.from >= ROUND_MS
        : round.answers >= FIRST_ANSWERS;
      if (enough && round.bytes >= this.window) this.judge(round.took / round.answers, round.full, now);
    }
    this.dispatchEvent(new Event('got'));
  }

  /** A round is over: its answers took so long on average. (`full`: all that may be on its way was, not the end of a file) */
  private judge(took: number, full: boolean, now: number): void {
    const { usual, large, last } = this;
    if (now - usual.since > USUAL_MS) Object.assign(usual, { before: usual.now, now: took, since: now });
    else usual.now = Math.min(usual.now, took);
    if (this.seen) this.wasItOurs(this.seen, took, now);
    if (this.cruising && last?.large === large) this.wobble += (Math.abs(took - last.took) - this.wobble) / 4;
    this.last = { took, large };

    const queue = took - this.way;
    const most = QUEUE_MS + Math.min(WOBBLE_MS, this.wobble);
    const { window } = this;
    if (queue > most / 2) this.cruising = true;
    if (queue > most) {
      this.window = Math.max(WINDOW_LEAST, window * Math.max(0.5, (this.way + most / 2) / took));
      this.seen ??= { window, queue, vain: 0, rest: Infinity };
    } else if (full) {
      this.window = Math.min(WINDOW_MOST, window * (1 + (this.cruising ? 0.35 : 2) * (1 - queue / most)));
      if (this.seen && window >= this.seen.window) this.seen = null;
    }
    this.round = { since: now, answers: 0, took: 0, from: 0, bytes: 0, full: false };
  }

  /** How long an answer takes without a queue. */
  private get way(): number {
    const [small, large] = this.usuals.map((u) => Math.min(u.before, u.now));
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
    Object.assign(this.usual, { before: Infinity, now: seen.rest, since: now });
    this.cruising = false;
    this.seen = null;
  }
}
