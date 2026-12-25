// Firefox on Linux: after a moment in which the computer stood still, for a tenth of a second or two, all that the
// microphone hears comes that much later, to the end of the lesson. What came in meanwhile waits in a buffer that is never
// made shorter again (cubeb-pulse, `stream.rs`). Measured: 14 ms late as a rule, 100 after a stop of 120 ms, 190 after two;
// closed and opened again, 15.
//
// It does not say so. But its sound output stood still in the same moment, and the audio context's clock with it.

/** so many looks, a second apart, before and after. The least of them counts: Firefox's clock goes on 10 to 20 ms at a
 * time, and gives an older time when the page is busy */
const LOOKS = 4;
/** so far apart is no wobble, ms */
const STOOD_MS = 40;
/** a microphone just opened: the clock may stand still for that alone */
const NEW_MS = 3000;
/** not more often than this: opening it again is a gap in the sound, too */
const REST_MS = 60_000;

export class LateMic {
  private of: object | null = null;
  private since = 0;
  private behind: number[] = [];
  /** it is late (not said yet, if the last time was a moment ago) */
  private late = false;
  private last = -Infinity;

  /** One look, once a second: the microphone in use (null: none, or the context does not run), the context's time and the
   * page's (ms). True: it stood still, and the microphone is late from now on. */
  look(mic: object | null, sound: number, page: number): boolean {
    if (mic !== this.of) {
      this.of = mic;
      this.since = page;
      this.behind = [];
      this.late = false;
    }
    if (!mic || page - this.since < NEW_MS) return false;
    this.behind.push(page - sound);
    if (this.behind.length <= 2 * LOOKS) return false;
    this.behind.shift();
    const by = Math.min(...this.behind.slice(LOOKS)) - Math.min(...this.behind.slice(0, LOOKS));
    this.late ||= by >= STOOD_MS;
    if (!this.late || page - this.last < REST_MS) return false;
    this.last = page;
    this.late = false;
    this.behind = [];
    return true;
  }
}
