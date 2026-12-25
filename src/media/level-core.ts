// Automatic level for music, like a sound engineer setting the input gain: slow, and only from the loudest
// moments. Speech AGC (the browser's) rides the gain within a phrase, so a crescendo is undone and a sustained
// chord is pulled down; this one looks at the peaks of the last seconds, raises the gain slowly (only while
// something plays: silence is not "too quiet"), lowers it faster when the peaks run over, and a soft limiter keeps
// a sudden forte from clipping in between. A crescendo stays a crescendo; a quiet microphone is brought up.
//
// A knock is no music: a bump against the phone, the piano's lid, a plug. It is caught like a forte, but nothing is set
// by it, or the piano would be 7 to 19 dB quieter for the others for half a minute. What is loud only once is a knock;
// what lasts, or comes a second time (staccato, a drum), is played.
//
// Blocks of samples in, the same blocks out (no added delay). Several channels share one gain (the stereo image
// does not move).

/** where the peaks of the last seconds are brought (−10.5 dBFS): room for a crescendo of +10 dB above them */
const TARGET = 0.3;
/** the gain stays within these (−6 dB … +20 dB) */
const MIN_GAIN = 0.5;
const MAX_GAIN = 10;
/** gain changes, in dB per second */
const RAISE_DB_S = 2;
/** lowering when the peaks are above the target (a peak that would reach the limiter is caught at once) */
const LOWER_DB_S = 3;
/** the peak memory fades this fast (dB per second): the loudest moments of the last few seconds count */
const PEAK_FALL_DB_S = 2;
/** below this block RMS (−50 dBFS), nothing plays: the gain holds */
const GATE = 0.00316;
/** the soft limiter starts here, and never lets a sample past 1 */
const KNEE = 0.89;
/** the fastest the gain gets from one value to another */
const GLIDE_S = 0.001;

const dbToGain = (db: number) => Math.pow(10, db / 20);

/** the remembered peak holds this long before it starts to fade: a pause is not a quieter piece */
const HOLD_S = 10;
/** the gain rises only on the loud parts: a block whose peak reaches this share of the remembered peak (a pause's
 * room noise never does, so it is not brought up) */
const LOUD_PART = 0.25;
/** a knock is over within this, and comes once in so long */
const KNOCK_S = 0.15;
const ONCE_S = 3;
/** then the gain is what it was before (first so long after it began: a whole wave of the lowest note tells whether it
 * is over), this fast */
const BACK_S = KNOCK_S + 0.04;
const BACK_DB_S = 100;

export class Leveler {
  gain: number;
  /** the others are playing: hold the gain (it would bring up what is left of their echo, not this side) */
  far = false;
  private peak = 0;
  private holdUntil = 0;
  /** louder than the remembered peak, but only once so far: how loud, and since when */
  private once = 0;
  private onceAt = -ONCE_S;
  /** the gain before something ran over, until it is known whether that was a knock (0: nothing did) */
  private back = 0;
  private backAt = 0;
  private t = 0;
  private readonly rate: number;

  /** `gainDb`: where it starts (what was found for this microphone before, or a little up). */
  constructor(sampleRate: number, gainDb = 6) {
    this.rate = sampleRate;
    this.gain = dbToGain(gainDb);
  }

  /** Process one block in place, `channels` arrays of the same length. */
  process(channels: Float32Array[]): void {
    const n = channels[0]?.length ?? 0;
    if (!n) return;
    const dt = n / this.rate;
    this.t += dt;
    const from = this.gain;
    let peak = 0;
    let sum = 0;
    /** the first sample that would run over as it is */
    let over = n;
    for (const ch of channels)
      for (let i = 0; i < n; i++) {
        const a = Math.abs(ch[i]);
        if (a > peak) peak = a;
        if (a * from > KNEE && i < over) over = i;
        sum += ch[i] * ch[i];
      }
    const rms = Math.sqrt(sum / (n * channels.length));
    // the remembered peak: jumps up with what is played (not with a knock), holds through pauses, then fades slowly
    if (peak >= this.peak) {
      this.holdUntil = this.t + HOLD_S;
      const since = this.t - this.onceAt;
      if (since >= KNOCK_S && since < ONCE_S) this.peak = Math.min(peak, this.once);
      if (since >= ONCE_S || (peak > this.once && since >= KNOCK_S)) {
        this.once = peak;
        this.onceAt = this.t;
      } else this.once = Math.max(this.once, peak);
    } else if (this.t > this.holdUntil) {
      this.peak = Math.max(peak, this.peak * dbToGain(-PEAK_FALL_DB_S * dt));
    }
    const want = Math.min(MAX_GAIN, Math.max(MIN_GAIN, TARGET / Math.max(this.peak, 1e-5)));
    if (rms > GATE && this.peak > 1e-5) {
      if (want > this.gain) {
        if (!this.far && peak >= LOUD_PART * this.peak)
          this.gain = Math.min(want, this.gain * dbToGain(RAISE_DB_S * dt));
      } else this.gain = Math.max(want, this.gain * dbToGain(-LOWER_DB_S * dt));
    }
    // something ran over: it was played, and the gain stays where that brought it; or it was a knock
    if (this.back && this.peak * this.back > KNEE) this.back = 0;
    else if (this.back && this.t - this.backAt > BACK_S) {
      const to = Math.min(this.back, want);
      this.gain = Math.max(this.gain, Math.min(to, this.gain * dbToGain(BACK_DB_S * dt)));
      if (this.gain >= to) this.back = 0;
    }
    // instant attack: this block's peak is known before the gain is applied, so a forte after a pianissimo is
    // turned down at once (the limiter below is only a safety net: as a steady stage it would distort)
    if (peak * this.gain > KNEE) {
      this.back ||= from;
      this.backAt = this.t;
      this.gain = Math.max(MIN_GAIN * 0.1, KNEE / peak);
    }
    // the gain glides across the block, or is there when the forte is; never from one sample to the next, which is a click
    // (what runs over meanwhile is for the safety limiter)
    const to = this.gain;
    const glide = Math.min(n, Math.max(over, Math.round(GLIDE_S * this.rate)));
    for (const ch of channels)
      for (let i = 0; i < n; i++) {
        const g = i < glide ? from + ((to - from) * (i + 1)) / glide : to;
        ch[i] = limit(ch[i] * g);
      }
  }
}

/** Soft limiter: unchanged below the knee, then bends smoothly towards 1, never past it. */
export function limit(x: number): number {
  const a = Math.abs(x);
  if (a <= KNEE) return x;
  const over = (a - KNEE) / (1 - KNEE);
  const y = KNEE + (1 - KNEE) * Math.tanh(over);
  return x < 0 ? -y : y;
}
