// How long a message waited on its way. What someone says while the network is gone arrives once it is back, all of it, up
// to half a minute late: "the track is here", "it plays from bar 9". Taken for news it threw the track, the beat and the
// video back, on the side that had been right. So each message says when it was sent, and one that took much longer
// than they usually do is known to be old, and by how much.
//
// (By the clock of the day, which goes on while a laptop sleeps. What two devices' clocks differ by does not matter.)

/** less is an ordinary wobble; and a slower way, which the round trip tells already */
const HELD_UP_MS = 500;
/** the usual time is the least one of this long, and of as long before that */
const USUAL_MS = 30_000;
/** messages this far apart, late by the same (within SAME_MS): one of the clocks was set anew */
const APART_MS = 3000;
const SAME_MS = 100;
/** and so it was when one is as late as this: a connection that is silent for so long is given up */
const LONGEST_MS = 60_000;

export class HeldUp {
  private least = Infinity;
  private before = Infinity;
  private since = -Infinity;
  /** the last one that was late: when it came, and by how much */
  private late: { at: number; by: number } | null = null;
  /** how much later than usual the last one came, however little (ms). For as long as USUAL_MS after one of the clocks was
   * put forward, all of them seem to: good for doubting what a message says, not for reckoning with it */
  later = 0;

  /** A message sent at `sent` (by their clock) arrives at `now` (by ours): how much later than usual, ms (0: as ever). */
  of(sent: number, now: number): number {
    const took = now - sent;
    if (now - this.since > USUAL_MS) {
      this.before = this.least;
      this.least = Infinity;
      this.since = now;
    }
    this.least = Math.min(this.least, took);
    const by = took - Math.min(this.least, this.before);
    this.later = by;
    if (by <= HELD_UP_MS) {
      this.late = null;
      return 0;
    }
    const late = this.late && Math.abs(this.late.by - by) <= SAME_MS ? this.late : { at: now, by };
    if (by > LONGEST_MS || now - late.at > APART_MS) {
      this.least = this.before = took;
      this.late = null;
      this.later = 0;
      return 0;
    }
    this.late = late;
    return by;
  }
}
