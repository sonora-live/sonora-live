// Sound and MIDI first. When the round trip grows well past its usual value, packets are queuing somewhere on the
// path (a slow upload, busy Wi-Fi, a relay). Video is what fills that queue, so its bitrate is cut at once, and
// comes back gently once the round trip is back to normal. The browser's own congestion control reacts too, but
// more slowly, and mostly to loss: a second of queue is a second of late notes.
//
// On a line so narrow that a queue still stands when the picture is at its least, the sound itself fills it, and half a
// second late it comes in pieces. It is sent smaller then (Opus at 96 kbit/s is still music), one step after the other,
// and tried larger again after calm time. A line that is still narrow then is asked less and less often. (Where only the
// browser took the line for narrow, after a hiccup of the Wi-Fi, it is as asked again as soon as that is over.)
//
// And where a queue stands even then, the picture pauses. The least one, 5 pictures a second, takes 100 kbit/s with what is
// around it: on 200 kbit/s for two, or 400 for three, every twentieth moment of the sound was missing beside it, and one in a
// hundred (what the line itself lost) without. It comes back in the same way as the sound's size: after calm time, and less
// and less often where that was too much. If the queue stands without it as well, and hardly anything is lost, it is not
// ours (someone else loads something): the picture is back, and this is the usual way from now on. Nor is it a queue where the
// round trips are long and all alike, whatever we send, and both sides miss nothing: the way itself has become longer.
//
// The round trip has both ways in it, and at home the way up is often the narrow one. Taken for our own, a queue on theirs
// kept our picture and our sound small as well, for as long as their line was poor. So it is ours only if nothing says
// otherwise: the browser, where it knows the line (`wide`), or else what arrives (they lose nothing of our sound, we lose much
// of theirs: each side tells the other, once a second, while there is trouble).

/** a round trip this much above its usual value means a queue is building on the path */
export const QUEUE_MS = 60;
export const MIN_VIDEO_BPS = 150_000;
/** and where the sound had to give way too: a picture that still moves. (Chrome goes there by itself, Firefox does not) */
const LEAST_VIDEO_BPS = 75_000;
/** the usual round trip: the lowest over this window */
const BASE_WINDOW_MS = 30_000;
/** calm time between two raises of the video's room */
const RAISE_EVERY_MS = 3000;
/** on a line so narrow that the sound had to give way each raise that was too much costs a moment of it: twice as long
 * after each, up to this */
const RAISE_EVERY_MAX_MS = 60_000;
/** what the sound may take on a narrow line, where more was asked for: first this, then this */
const SOUND_BPS = [96_000, 64_000];
/** and the step after these: no picture */
const NO_PICTURE = SOUND_BPS.length + 1;
/** a queue that stood this long is not one the picture has left: the first step, the next one, the last; and where it stands
 * without a picture, it is not ours (nor theirs: the round trip has both ways in it, and their picture pauses seconds later
 * than ours) */
const STANDS_MS = [1500, 5000, 5000, 20_000];
/** (a line that is full loses more than this share of the sound); and where so much of it is missing, the sound's second step
 * comes as soon as the first one. (Not the picture's pause: Firefox goes on sending what it had in hand for three or four
 * seconds. On 300 kbit/s, where there is room for a picture, it was gone before the step before had shown) */
export const LITTLE_LOST = 0.05;
const MUCH_LOST = 0.1;
/** a picture that is back begins with a large one: the queue of that alone is over by then. (Unless much of the sound is
 * missing beside it: then it is too much) */
const FIRST_PICTURE_MS = 1500;
/** what the round trip says now is of what was lost up to this long ago */
const LATELY_MS = 3000;
/** a second has gone by since the last measurement, about */
const SECOND_MS = 900;
/** much is missing for so many seconds in a row: that is no hiccup of the Wi-Fi */
const HICCUP = 3;
/** long round trips that differ by no more than this for so long, however little we send, and both say that nothing is lost:
 * that is no queue. The way has become longer */
const WAVERS_MS = 20;
const STEADY_MS = 7000;
/** then the picture does not pause again for so long */
const VAIN_MS = 5 * 60_000;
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
/** the sound as it is asked for, about, with what is around it */
const SOUND_TAKES_BPS = 200_000;

const asAsked = () => ({
  step: 0,
  stands: -1,
  calm: -1,
  tried: -Infinity,
  wait: TRY_AFTER_MS,
  why: 'queue' as 'queue' | 'line' | 'both',
});

/** What one second has shown (see `look`). */
export interface Seen {
  bps?: number;
  ours?: number;
  theirs?: number;
}

export class LatencyGuard {
  /** video bitrate allowed now (Infinity: whatever was asked) */
  cap = Infinity;
  private log: { t: number; rtt: number }[] = [];
  /** since when the round trip has been calm (null: it is not) */
  private calmSince: number | null = null;
  /** how much of the sound was missing in the last second (0 to 1): of ours, as they say (undefined: they do not), of theirs
   * here, and when that was much; for how many seconds in a row some has been missing, and much; and when any last was */
  private lost = {
    ours: undefined as number | undefined,
    theirs: 0,
    theirsAt: -Infinity,
    some: 0,
    much: 0,
    at: -Infinity,
  };
  /** the usual round trip, as far as is known */
  private base = Infinity;
  /** what it was before a longer one was taken for usual. (Should some of the sound be lost from then on, it was a queue) */
  private shorter = Infinity;
  /** when the queue last turned out not to be ours */
  private vain = -Infinity;
  /** how long it has to be before the picture gets more */
  private raiseEvery = RAISE_EVERY_MS;
  /**
   * The sound: at step 0 as it was asked for, at 1 and 2 as in SOUND_BPS, at 3 (NO_PICTURE) so as well, and the picture
   * pauses. `stands`: since when there is a queue though the picture is at its least, `calm`: since when there is none,
   * `tried`: when it was last made larger, `wait`: how long it has to be calm before that. `why` it is not at step 0: for a
   * queue, or because the browser took the line for a narrow one, and there was no queue ('line'), or one was seen as well
   * ('both').
   */
  private sound = asAsked();
  /** what the browser takes the line for, bit/s; it was wide once, and for how many looks in a row it has been narrow */
  private line = { bps: Infinity, wide: false, narrow: 0 };

  /** `before`: that of the connection which this one takes the place of. On a line so full that the browser gave it up, the
   * new one begins as small as that was. */
  constructor(before?: LatencyGuard) {
    if (!before?.held) return;
    this.cap = before.cap;
    this.base = before.base;
    this.shorter = before.shorter;
    this.vain = before.vain;
    this.raiseEvery = before.raiseEvery;
    this.sound = { ...asAsked(), step: before.sound.step, wait: before.sound.wait };
  }

  /** What the sound may take, of the `asked` bit/s. */
  soundOf(asked: number): number {
    const { step } = this.sound;
    return step ? Math.min(asked, SOUND_BPS[Math.min(step, SOUND_BPS.length) - 1]) : asked;
  }

  /** The line is too narrow for what was asked for. */
  get held(): boolean {
    return this.cap !== Infinity || this.sound.step > 0;
  }

  /** There is a queue, whoever's it is, or something is held back: a time to tell each other how much arrives. */
  get troubled(): boolean {
    return this.held || this.queued;
  }

  /** the round trip was last a long one */
  private get queued(): boolean {
    return (this.log.at(-1)?.rtt ?? 0) > this.base + QUEUE_MS;
  }

  /** The queue there is now is on their way to us, not on ours. */
  private theirQueue(now: number, wanted: number): boolean {
    const wide = this.line.bps < Infinity && this.line.bps > 2 * (Math.min(this.cap, wanted) + SOUND_TAKES_BPS);
    const { ours, theirsAt } = this.lost;
    return wide || (ours !== undefined && ours <= LITTLE_LOST && now - theirsAt < LATELY_MS);
  }

  /** The last round trips have been long and steady, and nothing was lost all that time: they are of the way itself. */
  private longerWay(now: number): boolean {
    if (this.lost.ours === undefined) return false;
    const { log, base } = this;
    let [from, min, max] = [log.length, Infinity, 0];
    while (from > 0) {
      const { t, rtt } = log[from - 1];
      [min, max] = [Math.min(min, rtt), Math.max(max, rtt)];
      if (t <= this.lost.at || rtt <= base + QUEUE_MS || max - min > WAVERS_MS) break;
      from--;
    }
    const since = log[from]?.t ?? now;
    if (log.length - from < 3 || now - since < STEADY_MS) return false;
    this.usualFrom(since);
    return true;
  }

  /** The round trips from then on are the usual ones. */
  private usualFrom(t: number): void {
    this.shorter = Math.min(this.shorter, this.base);
    this.log = this.log.filter((x) => x.t >= t);
  }

  /** The line has room for the sound only: no picture is sent. */
  get soundOnly(): boolean {
    return this.sound.step === NO_PICTURE;
  }

  /** Another path to them (from the Wi-Fi to the phone's network): what was usual on the one before says nothing about
   * this one, whose longer round trip is no queue. `same`: it goes the same way as the one before, over a line that is
   * as narrow as it was. True when what may be sent changed. */
  anew(same = false): boolean {
    const { held } = this;
    this.calmSince = null;
    // (as usual as before, then: learnt anew now, it would be the queue)
    if (same && held) return false;
    this.log = [];
    this.base = this.shorter = Infinity;
    if (same) return false;
    this.vain = -Infinity;
    this.sound = asAsked();
    this.raiseEvery = RAISE_EVERY_MS;
    this.line = { bps: Infinity, wide: false, narrow: 0 };
    this.cap = Infinity;
    return held;
  }

  /**
   * What the browser takes the line for, once a second (undefined: it does not say, or sends no picture to find out by).
   * One that has become narrow it knows after a second or two; the round trip, whose measurements wait in the same queue,
   * may take ten. (The first seconds of a connection start low. And of a line that stuttered for a moment it thinks little
   * for a while, if the picture is so small, of a covered camera, that it learns nothing from it.) And how much of the sound
   * was missing in that second (0 to 1): of `ours`, as they said just now (undefined: they did not), and of `theirs` here.
   * True when what may be sent changed.
   */
  look(now: number, wanted: number, { bps = Infinity, ours, theirs = 0 }: Seen = {}): boolean {
    const { line, sound } = this;
    line.bps = bps;
    line.wide ||= bps > WIDE_BPS && bps < Infinity;
    line.narrow = line.wide && bps < NARROW_BPS ? line.narrow + 1 : 0;
    this.lost = {
      ours,
      theirs,
      theirsAt: theirs > MUCH_LOST ? now : this.lost.theirsAt,
      some: (ours ?? theirs) > LITTLE_LOST ? this.lost.some + 1 : 0,
      much: (ours ?? theirs) > MUCH_LOST ? this.lost.much + 1 : 0,
      at: Math.max(ours ?? 0, theirs) > LITTLE_LOST ? now : this.lost.at,
    };
    if (this.soundOnly && this.lost.at === now) sound.stands = now;
    // (what was taken for the usual way was a queue after all, and ours: theirs paused long after ours, say)
    if (this.lost.some >= HICCUP && this.base > this.shorter + QUEUE_MS) {
      this.base = this.shorter;
      this.vain = -Infinity;
    }
    // (on a full line the measurements are lost as well, and come every five or ten seconds: meanwhile the last one holds)
    const last = this.log.at(-1);
    const still = !!last && this.queued && this.lost.much >= HICCUP && now - last.t >= SECOND_MS;
    const less = still && this.sample(last.rtt, now, wanted);
    const over = sound.step === 1 && sound.why !== 'queue' && line.wide;
    if (!over && (line.narrow < 2 || sound.step)) return less;
    line.wide = over;
    sound.calm = sound.stands = -1;
    sound.step = over ? 0 : 1;
    sound.why = this.cap === Infinity ? 'line' : 'both';
    return true;
  }

  /** A new round-trip measurement (ms; give each one once); true when what may be sent changed. `wanted`: the video
   * bitrate asked for. */
  sample(rtt: number, now: number, wanted: number): boolean {
    this.log.push({ t: now, rtt });
    while (this.log.length && now - this.log[0].t > BASE_WINDOW_MS) this.log.shift();
    const least = () => this.log.reduce((min, x) => Math.min(min, x.rtt), Infinity);
    // (a queue that has stood all that time is not the usual way: taken for it, everything grew again, and the sound went to
    // pieces. It is once nothing we can do makes it shorter)
    if (this.longerWay(now) || least() <= this.base + QUEUE_MS || now - this.vain < VAIN_MS) this.base = least();
    const { base } = this;
    let cap = this.cap;
    const queued = rtt > base + QUEUE_MS && !this.theirQueue(now, wanted);
    if (queued) {
      // halve at every new queued measurement (each one counted once): a queue drains within a few
      const floor = this.sound.step ? LEAST_VIDEO_BPS : MIN_VIDEO_BPS;
      if (this.sound.step && cap > floor) this.raiseEvery = Math.min(2 * this.raiseEvery, RAISE_EVERY_MAX_MS);
      // (the sound just tried whole again: what the picture may be at least is more now, and it has less)
      cap = Math.min(cap, Math.max(floor, Math.min(cap, wanted) * 0.5));
      this.calmSince = null;
    } else if ((rtt < base + QUEUE_MS / 2 || rtt > base + QUEUE_MS) && cap !== Infinity && !this.soundOnly) {
      // a quarter more every few calm seconds, however often measurements come
      if (this.calmSince === null) this.calmSince = now;
      if (!this.sound.step) this.raiseEvery = RAISE_EVERY_MS;
      const steps = Math.floor((now - this.calmSince) / this.raiseEvery);
      if (steps > 0) {
        this.calmSince += steps * this.raiseEvery;
        const next = cap * 1.25 ** steps;
        cap = next >= wanted ? Infinity : next;
      }
    } else {
      this.calmSince = null;
    }
    const step = this.stepSound(queued, now);
    if (cap === this.cap && !step) return false;
    this.cap = cap;
    return true;
  }

  private stepSound(queued: boolean, now: number): boolean {
    const s = this.sound;
    if (!queued) {
      s.stands = -1;
      if (s.calm < 0) s.calm = now;
      // (what was tried last is not too much: whether the next step is has yet to be seen)
      if (s.tried > 0 && now - s.tried >= TRIED_MS) s.wait = TRY_AFTER_MS;
      // (there was never a queue: what is sent now is too little for the browser to learn better)
      if (!s.step || now - s.calm < s.wait || (this.line.bps < ROOM_BPS && s.why !== 'line')) return false;
      s.step--;
      s.why = 'queue';
      s.calm = s.tried = now;
      return true;
    }
    s.calm = -1;
    if (s.why === 'line') s.why = 'both';
    // (just made larger: that is what fills it, wherever the picture is)
    const tried = now - s.tried < TRIED_MS;
    if (this.cap > MIN_VIDEO_BPS && !tried) return false;
    const pauses = s.step === SOUND_BPS.length;
    if (pauses && now - this.vain < VAIN_MS) return false;
    if (s.stands < 0) s.stands = now;
    const { much } = this.lost;
    const stands = tried ? (pauses && !much ? FIRST_PICTURE_MS : 0) : STANDS_MS[much && !pauses ? 0 : s.step];
    if (now - s.stands < stands) return false;
    if (this.soundOnly) {
      this.vain = now;
      this.usualFrom(s.stands);
      s.stands = -1;
      s.step--;
      return true;
    }
    s.wait = tried ? Math.min(2 * s.wait, TRY_AFTER_MAX_MS) : TRY_AFTER_MS;
    s.stands = -1;
    s.tried = -Infinity;
    s.why = 'queue';
    s.step++;
    return true;
  }
}
