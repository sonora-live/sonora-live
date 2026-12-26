// Firefox on Linux: a microphone that is late, by 100 to 190 ms, to the end of the lesson. What it hears waits in a buffer for
// the sound output to take it, step by step, and what there is too much of stays in it for good (cubeb-pulse, `stream.rs`:
// it means to throw it away at the start, and looks at another buffer). Two ways to get there:
//
// - The microphone was open before any sound ran: the output began a moment after it. Half of all lessons began so (his
//   ears heard her after 310 ms instead of 165). Nothing shows it: such a one is taken to be late.
// - The computer stood still, for a tenth of a second or two. The audio context's clock stood still in the same moment.
//
// Closed and opened again while the sound runs, it is in time. Except on an output of PulseAudio that sleeps while nothing
// else plays on it (PipeWire has none of this): there the sound stands for four seconds with each microphone that is opened,
// and what was heard meanwhile fills the buffer: his ears heard her after 320 ms. With something else playing there, if only
// silence, it does not (`sleeps`): 190 ms.

/** so many looks, a second apart, before and after. The least of them counts: Firefox's clock goes on 10 to 20 ms at a
 * time, and gives an older time when the page is busy. (Before, fewer will do: with one, a stop may be missed, but none is
 * seen where there was none. It is while a lesson begins that a computer has most to do) */
const LOOKS = 4;
/** so far apart is no wobble, ms */
const STOOD_MS = 40;
/** a microphone just opened: what the sound output does for that alone is no stop. (Less than a second, so that the first look
 * counts: it is opened again as a lesson begins, and a computer stands still soon after. But it counts from the first second
 * in which the sound runs. An output that sleeps was taken for a computer that stood still, and the microphone was opened
 * again every minute, all lesson long) */
const NEW_MS = 900;
/** the sound stood for so long because a microphone was opened: that output sleeps */
const SLEEPS_MS = 1000;
/** not more often than this: opening it again is a gap in the sound, too */
const REST_MS = 60_000;

export class LateMic {
  /** The sound output sleeps while nothing else plays on it: something has to, before a microphone is opened again. */
  sleeps = false;
  private of: object | null = null;
  private since = 0;
  private behind: number[] = [];
  /** what the sound's clock was behind the page's at the last look, whatever microphone there was */
  private before = Infinity;
  /** for how long the sound has stood since this microphone was opened, before it ran */
  private stood = 0;
  /** it is late (not said yet, if the last time was a moment ago) */
  private late = false;
  /** a microphone not looked at yet, and when it was opened */
  private fresh: { mic: object; at: number } | null = null;
  /** the one asked for while no sound ran */
  private first: object | null = null;
  private last = -Infinity;

  /** This microphone was opened just now (`page`: the page's time). `sounding`: the sound ran already when it was asked for. */
  opened(mic: object, page: number, sounding: boolean): void {
    this.fresh = sounding ? { mic, at: page } : null;
    if (!sounding) this.first = mic;
  }

  /** One look, once a second: the microphone in use (null: none, or the context does not run), the context's time and the
   * page's (ms). True: the microphone is late, from now on. */
  look(mic: object | null, sound: number, page: number): boolean {
    const behind = page - sound;
    const more = behind - this.before;
    this.before = behind;
    if (mic !== this.of) {
      this.of = mic;
      // (looked at anew, because the sound was interrupted: as if it were opened now)
      this.since = this.fresh?.mic === mic ? this.fresh.at : page;
      this.fresh = null;
      this.behind = [];
      this.stood = 0;
      this.late = !!mic && mic === this.first;
    }
    if (!mic || page - this.since < NEW_MS) return false;
    if (more >= STOOD_MS && !this.behind.length && !this.late) {
      this.stood += more;
      return false;
    }
    if (this.stood >= SLEEPS_MS && !this.sleeps) return (this.sleeps = true);
    this.behind.push(behind);
    if (this.behind.length > LOOKS) {
      if (this.behind.length > 2 * LOOKS) this.behind.shift();
      const by = Math.min(...this.behind.slice(-LOOKS)) - Math.min(...this.behind.slice(0, -LOOKS));
      this.late ||= by >= STOOD_MS;
    }
    if (!this.late || page - this.last < REST_MS) return false;
    // (what is put right at the start does not make a stop wait: a lesson begins with both)
    if (mic !== this.first) this.last = page;
    this.late = false;
    this.behind = [];
    return true;
  }
}
