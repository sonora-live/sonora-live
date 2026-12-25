// How fast a file goes, while people play. A file sent as fast as the browser takes it fills the router's queue: the
// sound waits in the same one, comes a quarter of a second later and in pieces, for as long as the file takes. So only
// so much of it is on its way at once (the window) that this queue stays short:
//
//   first steps ── each answer lets twice as much out, until a queue shows ──► cruising: a little more while there is
//                                                                              none, less as soon as it is too long
//
// The other side says how much has arrived ("got"), at every chunk. How much later than usual it says so is the queue.
// (The same idea as LEDBAT, RFC 6817, which downloads in the background use.) A page of a day ago says nothing: its
// file goes as it always did.

/** what a file may add to the way of the sound, ms */
const QUEUE_MS = 15;
const KB = 1024;
/** as large as a chunk may be: one being sent cannot be overtaken, and MIDI shares the connection */
const CHUNK = 16 * KB;
const CHUNK_LEAST = 2 * KB;
const WINDOW_FIRST = 16 * KB;
const WINDOW_LEAST = 4 * KB;
const WINDOW_MOST = 4 * KB * KB;
/** more for each round trip without a queue, once cruising */
const STEP = 8 * KB;
/** a page that says what arrives has said so by then */
const SAYS_SO_MS = 2000;
/** a single late answer is no queue: the quickest of the last few counts */
const LAST = 6;
/** the usual time is the least one of this long (and of as long before that): the way may change */
const USUAL_MS = 20_000;

export class Pace extends EventTarget {
  window = WINDOW_FIRST;
  private sent = 0;
  private got = 0;
  private first = 0;
  private cruising = false;
  /** when what was sent up to `end` was given to the browser */
  private out: { end: number; at: number }[] = [];
  private took: number[] = [];
  private usual = { before: Infinity, now: Infinity, since: 0 };
  /** less was let out at this moment: what was sent before that still tells of the queue there was */
  private lessAt = -Infinity;

  constructor(private readonly clock: () => number = () => performance.now()) {
    super();
  }

  /** How large the next chunk is. */
  get chunk(): number {
    return Math.max(CHUNK_LEAST, Math.min(CHUNK, this.window / 4));
  }

  /** May another one go? ('got' is fired when it is worth asking again) */
  get open(): boolean {
    const silent = !this.got && this.sent > 0 && this.clock() - this.first > SAYS_SO_MS;
    return silent || this.sent - this.got + this.chunk <= this.window;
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
    if (at >= 0) this.judge(bytes, at, full);
    this.dispatchEvent(new Event('got'));
  }

  private judge(bytes: number, at: number, full: boolean): void {
    const now = this.clock();
    const took = now - at;
    const { usual } = this;
    if (now - usual.since > USUAL_MS) this.usual = { before: usual.now, now: took, since: now };
    else usual.now = Math.min(usual.now, took);
    this.took = [...this.took.slice(1 - LAST), took];
    const queue = Math.min(...this.took) - Math.min(this.usual.before, this.usual.now);
    if (queue > QUEUE_MS || (!this.cruising && queue > QUEUE_MS / 2)) {
      this.cruising = true;
      if (at < this.lessAt) return;
      this.lessAt = now;
      this.took = [];
      this.window = Math.max(WINDOW_LEAST, this.window * Math.max(0.5, QUEUE_MS / (QUEUE_MS + queue)));
    } else if (full) {
      const more = this.cruising ? (STEP * (1 - queue / QUEUE_MS) * bytes) / this.window : bytes;
      this.window = Math.min(WINDOW_MOST, this.window + more);
    }
  }
}
