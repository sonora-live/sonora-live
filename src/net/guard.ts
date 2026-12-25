// Sound and MIDI first. When the round trip grows well past its usual value, packets are queuing somewhere on the
// path (a slow upload, busy Wi-Fi, a relay). Video is what fills that queue, so its bitrate is cut at once, and
// comes back gently once the round trip is back to normal. The browser's own congestion control reacts too, but
// more slowly, and mostly to loss: a second of queue is a second of late notes.
//
// On a line so narrow that a queue still stands when the picture is at its least, the sound itself fills it, and half a
// second late it comes in pieces. It is sent smaller then (Opus at 96 kbit/s is still music), one step after the other,
// and tried larger again after calm time. A line that is still narrow then is asked less and less often.

/** a round trip this much above its usual value means a queue is building on the path */
export const QUEUE_MS = 60;
export const MIN_VIDEO_BPS = 150_000;
/** and where the sound had to give way too: a picture that still moves. (Chrome goes there by itself, Firefox does not) */
const LEAST_VIDEO_BPS = 75_000;
/** the usual round trip: the lowest over this window */
const BASE_WINDOW_MS = 30_000;
/** calm time between two raises of the video's room */
const RAISE_EVERY_MS = 3000;
/** what the sound may take on a narrow line, where more was asked for: first this, then this */
const SOUND_BPS = [96_000, 64_000];
/** a queue that stood this long is not one the picture has left: the first step, and the next one */
const STANDS_MS = [1500, 5000];
/** calm time before the sound is tried larger: twice as long after each time that this was too much */
const TRY_AFTER_MS = 10_000;
const TRY_AFTER_MAX_MS = 5 * 60_000;
/** an attempt that is too much for the line shows within this */
const TRIED_MS = 15_000;
/** what the browser takes a line for that has room for sound as asked and a picture; where it is worth trying (one of 300
 * kbit/s it never took for more than 370); and where there is none */
const WIDE_BPS = 500_000;
const ROOM_BPS = 400_000;
const NARROW_BPS = 300_000;

export class LatencyGuard {
  /** video bitrate allowed now (Infinity: whatever was asked) */
  cap = Infinity;
  private log: { t: number; rtt: number }[] = [];
  /** since when the round trip has been calm (null: it is not) */
  private calmSince: number | null = null;
  /**
   * The sound: at step 0 as it was asked for, at 1 and 2 as in SOUND_BPS. `stands`: since when there is a queue though the
   * picture is at its least, `calm`: since when there is none, `tried`: when it was last made larger, `wait`: how long
   * it has to be calm before that.
   */
  private sound = { step: 0, stands: -1, calm: -1, tried: -Infinity, wait: TRY_AFTER_MS };
  /** what the browser takes the line for, bit/s; it was wide once, and for how many looks in a row it has been narrow */
  private line = { bps: Infinity, wide: false, narrow: 0 };

  /** What the sound may take, of the `asked` bit/s. */
  soundOf(asked: number): number {
    return Math.min(asked, SOUND_BPS[this.sound.step - 1] ?? Infinity);
  }

  /** Another path to them (from the Wi-Fi to the phone's network): what was usual on the one before says nothing about
   * this one, whose longer round trip is no queue. `same`: it goes the same way as the one before, over a line that is
   * as narrow as it was. True when what may be sent changed. */
  anew(same = false): boolean {
    const held = !same && (this.cap !== Infinity || this.sound.step > 0);
    this.log = [];
    this.calmSince = null;
    if (same) return false;
    this.sound = { step: 0, stands: -1, calm: -1, tried: -Infinity, wait: TRY_AFTER_MS };
    this.line = { bps: Infinity, wide: false, narrow: 0 };
    this.cap = Infinity;
    return held;
  }

  /**
   * What the browser takes the line for, once a second (undefined: it does not say, or sends no picture to find out by).
   * One that has become narrow it knows after a second or two; the round trip, whose measurements wait in the same queue,
   * may take ten. (The first seconds of a connection start low.) True when what may be sent changed.
   */
  look(bps = Infinity): boolean {
    const { line, sound } = this;
    line.bps = bps;
    line.wide ||= bps > WIDE_BPS && bps < Infinity;
    line.narrow = line.wide && bps < NARROW_BPS ? line.narrow + 1 : 0;
    if (line.narrow < 2 || sound.step) return false;
    line.wide = false;
    sound.calm = sound.stands = -1;
    sound.step = 1;
    return true;
  }

  /** A new round-trip measurement (ms; give each one once); true when what may be sent changed. `wanted`: the video
   * bitrate asked for. */
  sample(rtt: number, now: number, wanted: number): boolean {
    this.log.push({ t: now, rtt });
    while (this.log.length && now - this.log[0].t > BASE_WINDOW_MS) this.log.shift();
    let base = Infinity;
    for (const x of this.log) base = Math.min(base, x.rtt);
    let cap = this.cap;
    if (rtt > base + QUEUE_MS) {
      // halve at every new queued measurement (each one counted once): a queue drains within a few
      cap = Math.max(this.sound.step ? LEAST_VIDEO_BPS : MIN_VIDEO_BPS, Math.min(cap, wanted) * 0.5);
      this.calmSince = null;
    } else if (rtt < base + QUEUE_MS / 2 && cap !== Infinity) {
      // a quarter more every few calm seconds, however often measurements come
      if (this.calmSince === null) this.calmSince = now;
      const steps = Math.floor((now - this.calmSince) / RAISE_EVERY_MS);
      if (steps > 0) {
        this.calmSince += steps * RAISE_EVERY_MS;
        const next = cap * 1.25 ** steps;
        cap = next >= wanted ? Infinity : next;
      }
    } else {
      this.calmSince = null;
    }
    const step = this.stepSound(rtt > base + QUEUE_MS, now);
    if (cap === this.cap && !step) return false;
    this.cap = cap;
    return true;
  }

  private stepSound(queued: boolean, now: number): boolean {
    const s = this.sound;
    if (!queued) {
      s.stands = -1;
      if (s.calm < 0) s.calm = now;
      if (!s.step || now - s.calm < s.wait || this.line.bps < ROOM_BPS) return false;
      s.step--;
      s.calm = s.tried = now;
      return true;
    }
    s.calm = -1;
    // (just made larger: that is what fills it, wherever the picture is)
    const tried = now - s.tried < TRIED_MS;
    if (s.step === SOUND_BPS.length || (this.cap > MIN_VIDEO_BPS && !tried)) return false;
    if (s.stands < 0) s.stands = now;
    if (!tried && now - s.stands < STANDS_MS[s.step]) return false;
    s.wait = tried ? Math.min(2 * s.wait, TRY_AFTER_MAX_MS) : TRY_AFTER_MS;
    s.stands = -1;
    s.tried = -Infinity;
    s.step++;
    return true;
  }
}
