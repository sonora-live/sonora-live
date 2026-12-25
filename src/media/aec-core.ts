// One echo canceller, without the browser: src/media/aec.wasm (SpeexDSP MDF, third_party/speexdsp) for one source of
// echo, with the search for that echo's delay. Used on the audio thread by src/media/aec.worklet.ts (one of these per
// source); tested in tests/unit/aec-core.test.ts.
//
// The reference (what a source plays) is delayed first: its echo reaches the microphone after the output and input
// latencies, and the filter's length is better spent on the room than on that wait. The delay is measured here, not
// taken from the latencies browsers report (they can be off, and a reference later than its echo cannot be cancelled
// at all): the onsets in what the speakers play are matched with the onsets the microphone hears (block energies,
// cross-correlated over the last second), the way WebRTC's own echo canceller finds it. Until then: no delay, which
// the filter's length covers.
//
// Music repeats itself: with a drum beat, the onsets match as well one beat late, where the filter would learn nothing.
// So a match is weighed (weigh(), once a second) over several seconds, against the best one the filter already covers,
// and nothing is changed while the echo is being taken out: each change costs what the filter has learned, seconds of
// echo. tests/unit/aec-core.test.ts has the music that fooled it.
//
// Who plays here? The filter learns from everything the microphone hears, and an instrument here is nothing like the
// reference: it averages out. Unless both play the same notes at the same time, as a teacher and a student do: then the
// filter learns to make the student's note out of the teacher's, and takes a part of it away. And the onsets of someone
// who plays louder than the echo are taken for its onsets. So (class Listener): how loudly the source comes back is
// learned, band by band, while it is alone. What is louder than that is someone playing here, and as long as they do,
// the filter in use is held as it is and the search changes nothing.
//
//   new ──the filter takes the echo out, or there is none──► known ──louder than the echo can be──► held
//    ▲                                                         ▲                                     │ │
//    │                                                         └─────nothing of the kind for 1½ s────┘ │
//    └───the same, or the free filter takes nearly all out, when the echo went another way meanwhile ───┘
//    └── (from new and known: another output, another delay)
//
// A phone's speaker is as loud in its microphone as the piano behind it, or louder: a student who plays along is then not
// louder than the echo can be, and lost up to 25 dB of their piano, half of the time. But they are louder than what the
// filter leaves of the echo as a rule, which is learned as well, for each band the source has played in. This is a faint
// hold (`faint`): a rattling speaker or a hand that moves looks the same for a moment. So it needs the known echo to be
// there still (it is not, when it went another way), and it is over as soon as the free filter takes out as much as it
// always did: with someone playing here it could not. Then nobody does, and what it learned meanwhile is kept.
//
// A phone that is moved a hand's breadth is the hard case: the low notes still fit the filter in use, and what it leaves
// of the others looks like someone playing. Two things tell (`fits`). In the first moment of a note, which has all its
// high tones, the filter in use finds little of its echo. And while the note goes on, a copy of the free filter, a
// quarter of a second old, takes out what is left; of a piano that is played here it takes out much less.
//
// But the way itself may change while they play: the volume, another speaker. Speex has a second filter, which goes on
// learning and is heard by nobody. How much it takes out of what it learns from says nothing (of a student's piano, when
// they play the same as the teacher: up to 7 dB over 3 s, and 15 dB in a slow piece). So it has to prove itself: a copy
// of it is put on trial, on notes that came after it was made. What was learned from a piano does not fit the next notes;
// what was learned from the echo does. A copy that leaves less than the filter in use, note after note, changes places
// with it, and the hold goes on. The one it replaces is on trial next: what was chance after all is undone by the same
// rule. The volume is only one number: how much louder than expected the echo is, and every note says the same.
//
// All this is counted in notes of the source, not in seconds: a chord held for two seconds says the same thing over and
// over, and in a slow unison that looked like proof. (Only a drone may say it by itself, after 5 s: long().)
//
// When nothing is left of the echo the filter in use knows, or the search finds it at another delay, the hold goes on
// with a filter that expects nothing (astray()): the echo is heard until the free one has proved itself, and what is
// played here is left alone. (To learn again at once, as when nobody plays, took up to 10 dB of the student's piano away.)
//
// So it is with another output. Headphones pulled out while one listens: the echo is there from one moment to the next,
// and is learned at once, because that is announced (again()). When someone has just been playing here it is not: it would cost
// up to 17 dB of their piano for as long as both go on. The filter goes on as it is, and all is learned again as soon as the
// free one has proved itself, a second or two after the source is heard alone.
//
// A microphone that is off (its mute key, another app) gives plain zeros, and says nothing about the echo either: the
// filter in use is held, the Listener waits, and all goes on as before when it is back.
//
// A microphone hisses, and a room is never silent. Both are measured at their quietest (quietest()) and left out of every
// comparison: a soft echo that is all gone would seem to be still there, and the hiss itself to be someone playing.
//
// While `new`, all is as if nobody played here: when both play from the first second, the filter does learn the piano
// (so it does when a unison is the first thing ever heard of the teacher; a few words from them, and the way is known).
// Not for long where there is no echo to learn (headphones). The price: an echo that appears later, unannounced (the
// volume was at zero), has to prove itself like any other, over some notes.
//
// It runs where a late block is a hole in the sound, so its cost is the same for every block: the search looks at one
// lag per block instead of all of them at once (a spike of several blocks' time on a phone), nothing is allocated,
// and a source that has been silent for longer than its echo can last costs nothing (idle).
//
//   idle ──the source plays──► running ──silent for longer than its echo──► idle
//     (the microphone passes)     (one block of crossfade each way: no click)

export const FRAME = 128;
/** delay search: block energy history and the lags tried (blocks of 128 samples, 2.7 ms at 48 kHz) */
const HIST = 640;
const WINDOW = 375;
const MAX_LAG = 240;
/** keep this much of the measured delay for the filter (the direct sound must not fall before it) */
const MARGIN = 8;
/** from the delay in use, the filter covers an echo up to this many seconds later, and the room's after it */
const COVERED = 0.12;
/** this much echo taken out (as a power ratio: 8 dB): the delay in use is right, or right enough */
const WORKS = 10 ** 0.8;
/** and with less than this (2 dB), it may well be wrong */
const FAILS = 10 ** 0.2;
/** a better delay is that much more likely than any the filter covers now */
const BETTER = 1.4;
/** a search says the same as the average of those before when the lag matches at least this much as well in it alone */
const AS_WELL = 0.7;
/** seconds the amount taken out is measured over */
const SECONDS = 3;
/** a block quieter than this (−90 dBFS) is silence: nothing the speakers play, no echo to cancel */
const SILENT = FRAME * 1e-9;
/** louder than this (−60 dBFS) counts as playing, for the statistics and the search */
const PLAYING = FRAME * 1e-6;

// Who plays here (the times are in seconds; Listener counts in blocks):
/** bands of the spectrum (third_party/speexdsp/sonora_aec.c), and where they start among the levels it measures */
const BANDS = 13;
const NEAR_BANDS = 7;
const FAR_BANDS = NEAR_BANDS + BANDS;
/** louder by this much (4.5 dB) than the loudest echo there can be, and the room's noise: someone plays here */
const LOUDER = 10 ** 0.45;
/** and still does for this long after (a note dies away, the next one follows) */
const HOLD = 1.5;
/** another output, and someone has been playing here: at this many of 24 parts (6 s), leaving out the last 8. (An echo that
 * is there all at once looks like someone playing, and the browser tells of the other output a moment later) */
const PLAYED = 6;
const JUST_NOW = 8;
/** the microphone was off for so many blocks (50 ms): what the free filter has learned from that is dropped */
const WAS_OFF = 20;
/** or than what the filter in use usually leaves of that echo: at its loudest in each part, while nobody plays here. It is
 * a twentieth of it at least, falls by no more than this from one part to the next, and rises by no more than that */
const LEAST = 0.05;
const FALLS = 0.85;
const RISES = 1.15;
/** (in the bands in which the source plays now: with more than this share of its energy) */
const PLAYS = 0.01;
/** the echo is there as the filter in use has it: between half as much of it and twice as much, over 0.1 s */
const HALF = 0.5;
const TWICE = 2;
/** a faint hold was a mistake when the free filter leaves no more of the microphone, over 1.5 s, than 1.4 times what it
 * leaves as a rule (or than 15 dB less; but never when that is more than 4 dB less), and nearly so in the last half second.
 * More is left than was thought, then: up to twice as much */
const USUAL = 1.4;
const CLEAN = 0.03;
const NEVER = 0.4;
const NEARLY = 0.7;
const MORE = 2;
/** or when the filter in use fits less than this (`fits`), after three parts at least, and the sooner the less */
const UNFIT = 0.3;
/** the microphone's own hiss, and the room's noise: what it hears at its quietest. They may become louder by so much in
 * each part (0.16 dB a second: a fan was switched on) */
const NOISIER = 1.0095;
/** what is louder than that by less than this share of it is nothing yet */
const HEARD = 0.1;
/** the statistics are kept in parts of this length: the last 12 (3 s), and the last 6 for the bands */
const PART = 1 / 4;
const PARTS = 12;
const BAND_PARTS = 6;
/** what the filter in use is judged by during a hold: so many notes of the source */
const NOTES = 12;
/** a note begins: a band with this share of the source's energy is twice as loud as in the part before */
const MATTERS = 0.03;
/** this much taken out over 3 s (5 dB; and 4 dB in the last part): the filter knows the way */
const KNOWS = 10 ** 0.5;
const KNOWS_NOW = 10 ** 0.4;
/** the microphone is this far below the source (24 dB): there is no echo, or hardly any */
const NONE = 0.004;
/** a band the source has not played in yet comes back at most this much louder (15 dB) than the loudest one known. (With
 * no such limit a student in the teacher's register is taken for echo; with 10 dB, the echo from another speaker is taken
 * for a student) */
const UNKNOWN = 30;
/** a copy of the free filter on trial: so many notes are left out first (those it was learned from still sound), and then
 * so many decide */
const RINGING = 2;
const TRIAL = 8;
/** it is the better one when it leaves this much less (1 dB) over 4 notes or more, or a hundredth less over all 8; and does
 * so note after note: 2.5 times what chance does. (One lucky note makes 3 dB: without the second condition, a copy
 * learned from a student who plays the same as the teacher passes now and then) */
const LESS = 10 ** -0.1;
const A_LITTLE_LESS = 0.99;
const CHANCE = 2.5;
/** or when it takes this share out of each note, the soft ones like the loud one that would decide alone otherwise */
const SHARE = 0.2;
/** the filter in use takes nothing out (leaves more than this), and the copy no more: the next copy will know more */
const NOTHING = 0.9;
/** the volume was changed: over the last notes the echo is this much louder than the filter in use has it, or softer, and
 * not by chance: 6 times what that does */
const TURNED_UP = 1.5;
const TURNED_DOWN = 0.67;
const NO_CHANCE = 6;
/** but with less than this of it (7 dB softer), it is another way, not another volume */
const ANOTHER = 0.2;
/** or it makes up this much of the microphone over so many notes: that needs no more proof (it never was a piano) */
const MOST = 0.6;
const SOON = 4;
/** or nearly all of it, in every part of 3 s, when the note has lasted for so many (5 s: a drone. In a shorter one, two
 * keyboards in tune say the same now and then: the student holds the teacher's note) */
const ALL = 0.9;
const LONG = 20;
/** the echo went another way during a hold, and how loud it is now is not known: the free filter takes so much out (10 dB
 * over 1.5 s, and 9 dB in the last half second) when nobody plays here any more. (With less, or over 1 s, two people on
 * the same notes looked like that now and then) */
const ALONE = 6;
const MOVED = 10;
const MOVED_NOW = 8;
/** the filter in use has found nothing of its echo over 3 s, at this many parts in which a note began or had just begun,
 * one after the other, and the free one has not proved to find it either: it came by another way, and is of no use */
const GONE = 20;
const FRESH = 2;
/** and after this many, the search for another delay needs no more evidence than at other times. (One look is not enough:
 * a quiet echo is often not found under a loud piano) */
const LOST = 6;
/** or at once, when hardly anything of it is there at any moment: 40 times less than expected. (By chance, with a student
 * who plays the same or something else, it was 27 at most in 179 performances of 180) */
const CLEAR = 40;
/** while someone plays here, a search is believed as at other times when the lag matches this well (their own rhythm
 * matched the source's by 0.46 at most), and else after this much evidence instead of 4 (twelve clear matches in a row; two
 * people on different pieces agreed by chance for eleven). So it is while no echo is heard at all: in a microphone that
 * hears only its own hiss, a rhythm was found now and then */
const MATCHES = 0.55;
const LONGER = 24;

/** Energies (or powers) by part, the current one last, in a ring. */
class Parts {
  private readonly v: Float32Array;
  private readonly length: number;
  private at = 0;

  constructor(length: number) {
    this.v = new Float32Array(length);
    this.length = length;
  }
  add(x: number): void {
    this.v[this.at] += x;
  }
  next(): void {
    this.at = (this.at + 1) % this.length;
    this.v[this.at] = 0;
  }
  /** the sum of `n` parts, after skipping the `skip` latest */
  sum(n: number, skip = 0): number {
    let s = 0;
    for (let k = skip; k < skip + n; k++) s += this.v[(this.at - k + this.length) % this.length];
    return s;
  }
}
const ring = (n: number, length: number) => Array.from({ length: n }, () => new Parts(length));

/** What can be done with the filters while someone plays here. */
interface Filters {
  /** a copy of the free one goes on trial */
  try(): void;
  /** the one on trial and the one in use change places */
  swap(): void;
  /** the one in use expects an echo this much louder */
  louder(by: number): void;
  /** the one in use expects no echo at all */
  empty(): void;
}

/** Does someone play here, over the echo? (see the top) */
class Listener {
  state: 'new' | 'known' | 'held' = 'new';
  /** nothing comes back of what the source plays, as far as can be told (of what it played last, while it is silent) */
  none = false;
  /** blocks until the hold ends, if nothing loud comes */
  private left = 0;

  /** how loudly the source comes back in each band (power ratio; not known: Infinity), at its loudest */
  private readonly back = new Float32Array(BANDS).fill(Infinity);
  /** the source in each band: its last peak, dying away like the room does */
  private readonly peak = new Float32Array(BANDS);
  /** the microphone, and what is left of it, over a few blocks */
  private mic = 0;
  private rest = 0;
  /** the echo as the filter in use has it: times the microphone, and squared */
  private likeness = 0;
  private expected = 0;
  /** what the filter in use leaves of the loudest echo there can be, by band (1: not known yet); and in this part, or
   * since the hold began */
  private readonly leaves = new Float32Array(BANDS).fill(1);
  private worst = 0;
  /** what the free filter leaves of the microphone as a rule (a share; 0: not known yet) */
  private usual = 0;
  /** held, but nothing was louder than the echo can be: only louder than what is left of it as a rule */
  private faint = false;
  /** parts since this hold began */
  private lasts = 0;
  /** in a faint hold: the filter in use, in the parts in which the source began a note (the echo times the microphone, and
   * squared); and in the others what it left, and what a copy of the free filter did that was made just before each */
  private newBoth = 0;
  private newEcho = 0;
  private oldLeft = 0;
  private oldTried = 0;
  /** a faint hold has just ended because nobody plays here after all */
  mistaken = false;
  /** the microphone at its quietest: in this part, and so far; and as it is used, once it was heard for 3 s */
  private low = Infinity;
  private lowest = Infinity;
  private noise = 0;
  /** the same in each band, over a whole part */
  private readonly quiet = new Float32Array(BANDS).fill(Infinity);
  /** parts of it that were heard so far */
  private on = 0;

  /** a band not known yet: at most this */
  private unknown = 1e3;
  /** bands in which the echo was heard over the hiss (in the others, only what the hiss can hide is known) */
  private readonly told = new Uint8Array(BANDS);

  // by part: the microphone, and what the free filter leaves of it; both, and the source, by band
  private readonly mics = new Parts(PARTS);
  private readonly rests = new Parts(PARTS);
  private readonly near = ring(BANDS, BAND_PARTS);
  private readonly far = ring(BANDS, BAND_PARTS);
  private blocks = 0;
  private parts = 0;

  // the same during a hold, and the echo as the filter in use has it (times the microphone, and squared): by part,
  private readonly heldMic = new Parts(PARTS + 1);
  private readonly heldBoth = new Parts(PARTS + 1);
  private readonly heldEcho = new Parts(PARTS + 1);
  private heldParts = 0;
  /** the echo went another way during this hold: when it ends, all is to be learned again */
  private moved = false;
  /** (in which the filter in use found nothing of its echo) */
  private gone = 0;
  // and note by note, since the filter in use was changed
  private readonly noteMic = new Parts(NOTES + 1);
  private readonly noteBoth = new Parts(NOTES + 1);
  private readonly noteEcho = new Parts(NOTES + 1);
  private notes = 0;
  /** was it held at the end of the last 32 parts (a bit for each, the latest is the lowest)? */
  private helds = 0;
  /** parts since the source began the last one (or since the hold began) */
  private age = 0;
  /** notes since the hold began */
  private heard = 0;
  /** notes since a copy of the free filter was put on trial (0: none is) */
  private trial = 0;
  /** what the filter in use left meanwhile, and the copy; the difference by note, squared; the same as a share of the note */
  private left1 = 0;
  private left2 = 0;
  private spread = 0;
  private share = 0;
  private shares = 0;
  /** (sums of the part under way) */
  private both = 0;
  private echo = 0;
  /** (and of the note) */
  private inUse = 0;
  private tried = 0;

  private readonly part: number;
  private readonly hold: number;
  /** what is left of a peak one block later */
  readonly fade: number;
  private readonly smooth: number;
  private readonly slow: number;
  private readonly filters: Filters;

  constructor(rate: number, filters: Filters) {
    this.filters = filters;
    this.part = Math.round((PART * rate) / FRAME);
    this.hold = Math.round((HOLD * rate) / FRAME);
    this.fade = 0.985 ** (48_000 / rate);
    this.smooth = 0.8 ** (48_000 / rate);
    this.slow = 0.97 ** (48_000 / rate);
  }

  /**
   * One more block: its levels (aec_levels() in third_party/speexdsp/sonora_aec.c) are in `h` from `at`. `playing`: the
   * source does; `off`: the microphone gives nothing; `ahead`: how much louder the source has just been than what the
   * filter was given of it so far (its delay may be longer than the echo's).
   */
  hear(h: Float32Array, at: number, playing: boolean, off: boolean, ahead: number): void {
    if (off) {
      for (let b = 0; b < BANDS; b++) this.peak[b] = Math.max(h[at + FAR_BANDS + b], this.peak[b] * this.fade);
      return;
    }
    this.mics.add(h[at]);
    this.rests.add(h[at + 1]);
    this.inUse += h[at + 2];
    this.both += h[at + 3];
    this.echo += h[at + 4];
    this.tried += h[at + 5];
    // (the filter in use has learned: how loud the one before had the echo says nothing about it)
    if (h[at + 6]) this.notes = 0;
    let loudest = 0;
    let left = 0;
    for (let b = 0; b < BANDS; b++) {
      const far = h[at + FAR_BANDS + b];
      this.near[b].add(h[at + NEAR_BANDS + b]);
      this.far[b].add(far);
      this.peak[b] = Math.max(far, this.peak[b] * this.fade);
      const echo = this.peak[b] * Math.min(this.unknown, this.back[b]);
      loudest += echo;
      left += echo * this.leaves[b];
    }
    const s = this.smooth;
    this.mic = s * this.mic + (1 - s) * h[at];
    this.rest = s * this.rest + (1 - s) * h[at + 2];
    this.likeness = this.slow * this.likeness + h[at + 3];
    this.expected = this.slow * this.expected + h[at + 4];

    // (what is left is louder than the microphone when the filter is wrong: that is nobody playing)
    // (nor is it the microphone's own hiss, when the echo has died away between two notes)
    this.low = Math.min(this.low, this.mic);
    const most = ahead * loudest + this.noise;
    if (loudest > 0) this.worst = Math.max(this.worst, this.rest / most);
    const there = this.likeness > HALF * this.expected && this.likeness < TWICE * this.expected;
    const loud = Math.min(this.mic, this.rest);
    this.mistaken = false;
    if (this.state !== 'new' && loud > LOUDER * (there ? ahead * left + this.noise : most)) {
      if (this.state !== 'held') {
        this.faint = true;
        this.lasts = this.newBoth = this.newEcho = this.oldLeft = this.oldTried = 0;
      }
      if (loud > LOUDER * most) this.faint = false;
      this.state = 'held';
      this.left = this.hold;
    } else if (this.state === 'held' && playing && --this.left <= 0) {
      // (it comes another way by now, and that was all there was to hear)
      this.mistaken = this.faint && this.fits < UNFIT;
      if (this.mistaken) this.leaves.fill(1);
      if (this.moved) this.forget();
      else {
        this.state = 'known';
        // (what the free filter took out meanwhile was the piano as well: that says nothing of how loud the echo is)
        this.parts = 0;
      }
    }
    if (++this.blocks === this.part) this.judge();
  }

  /** The filter in use finds nothing of its echo in the microphone any more: this is not the way. */
  get lost(): boolean {
    return this.gone >= LOST;
  }

  /** Someone has been playing here for some seconds. */
  get played(): boolean {
    let n = 0;
    for (let bits = this.helds >>> JUST_NOW; bits; bits >>>= 1) n += bits & 1;
    return n >= PLAYED;
  }

  /** Another way: all is to be learned again. */
  forget(): void {
    this.state = 'new';
    this.moved = false;
    this.parts = 0;
    this.another();
    this.back.fill(Infinity);
    this.told.fill(0);
    this.unknown = 1e3;
    this.leaves.fill(1);
    this.usual = 0;
  }

  /** Another way, while someone plays here: the filter in use expects nothing from now on, until another has proved itself. */
  astray(): void {
    this.moved = true;
    this.heard = 0;
    this.another();
  }

  /** What was found out about the filter in use is not true of the one that is from now on. */
  private another(): void {
    this.heldParts = this.gone = this.notes = this.trial = 0;
  }

  /** How loud is the microphone when there is nothing to hear? */
  private quietest(): void {
    // (not in the first part: `mic` begins at nothing)
    if (++this.on > 1) {
      this.lowest = Math.min(this.lowest * NOISIER, this.low);
      for (let b = 0; b < BANDS; b++) this.quiet[b] = Math.min(this.quiet[b] * NOISIER, this.near[b].sum(1));
    }
    if (this.on > PARTS / 2) this.noise = this.lowest;
    this.low = Infinity;
  }

  /** The end of a part. */
  private judge(): void {
    this.helds = (this.helds << 1) | (this.state === 'held' ? 1 : 0);
    this.quietest();
    this.returns();
    if (this.parts < PARTS) this.parts++;
    if (this.state === 'held') this.holding();
    else this.trial = this.inUse = this.tried = this.heard = this.age = 0;
    const knows =
      this.parts === PARTS && this.takes(PARTS) > KNOWS && this.takes(3) > KNOWS && this.takes(1) > KNOWS_NOW;
    if (this.moved && this.takes(ALONE) > MOVED && this.takes(2) > MOVED_NOW) this.forget();
    const first = knows && this.state === 'new';
    if (first || (this.state === 'new' && this.parts === PARTS && this.none)) this.state = 'known';
    if (this.parts >= BAND_PARTS) this.learn(knows, first);
    if (knows && this.state === 'known') {
      this.leave(LEAST, FALLS, RISES);
      this.usual += (this.usual ? 0.1 : 1) * (1 / this.takes(PARTS) - this.usual);
    } else if (this.state === 'held' && this.faint && !this.moved && (this.unfit() || this.nobody())) {
      // (what is left of the echo as a rule was found out about another way)
      if (this.unfit()) this.leaves.fill(1);
      else this.leave(0, 1, MORE);
      this.state = 'known';
      this.mistaken = true;
      this.parts = 0;
    }
    if (this.state !== 'held') this.worst = 0;

    this.blocks = this.both = this.echo = 0;
    this.mics.next();
    this.rests.next();
    for (let b = 0; b < BANDS; b++) {
      this.near[b].next();
      this.far[b].next();
    }
  }

  /** So much is left of the echo in the bands in which the source plays: no less than `least`, nor than `down` times what
   * was thought, and no more than `up` times that. (In a register it has not played in yet, the filter leaves more.) */
  private leave(least: number, down: number, up: number): void {
    let all = 0;
    for (let b = 0; b < BANDS; b++) all += this.far[b].sum(1);
    for (let b = 0; b < BANDS; b++) {
      if (this.far[b].sum(1) <= PLAYS * all) continue;
      const was = this.leaves[b];
      this.leaves[b] = Math.min(1, Math.max(least, down * was, Math.min(this.worst, up * was)));
    }
  }

  /** A faint hold: how well does the filter in use fit what is heard? 1: it finds its echo in every new note, and the
   * free one knows no better about those that go on. Near 0: the echo comes another way. */
  private get fits(): number {
    const found = this.newEcho ? Math.max(0.05, this.newBoth / this.newEcho) : 1;
    const better = this.oldLeft ? Math.max(0.05, this.oldTried / this.oldLeft) : 1;
    return found * Math.sqrt(better);
  }

  private unfit(): boolean {
    return this.lasts > 2 && this.fits < UNFIT * (1 - 2 / this.lasts);
  }

  /** A faint hold, and the free filter takes out as much as it does when nobody plays here. */
  private nobody(): boolean {
    const most = Math.min(NEVER, Math.max(CLEAN, USUAL * this.usual));
    return this.lasts >= ALONE && this.takes(ALONE) * most > 1 && this.takes(2) * most > NEARLY;
  }

  /** The end of a part of a hold: is the filter in use still the right one? */
  private holding(): void {
    const begins = this.begins();
    this.age = begins ? 0 : this.age + 1;
    if (this.faint) this.compare(begins);
    this.lasts++;
    const mic = this.mics.sum(1);
    this.heldMic.add(mic);
    this.heldBoth.add(this.both);
    this.heldEcho.add(this.echo);
    this.heldMic.next();
    this.heldBoth.next();
    this.heldEcho.next();
    this.heldParts++;
    this.noteMic.add(mic);
    this.noteBoth.add(this.both);
    this.noteEcho.add(this.echo);
    this.look(PARTS);
    if (this.gone >= GONE) {
      this.filters.empty();
      this.astray();
    }
    if (!begins) {
      if (this.age % LONG === 0) this.long();
      return;
    }
    this.heard++;
    this.noteMic.next();
    this.noteBoth.next();
    this.noteEcho.next();
    this.notes++;
    if (this.turned()) this.another();
    else if (this.proved()) {
      this.filters.swap();
      this.another();
      // (was it chance after all? The one it replaces is on trial now, by the same rule)
      this.start(RINGING);
    } else if (this.trial) this.trial++;
    this.inUse = this.tried = 0;
    // (the first copy once a whole note was heard: before, there is nothing it could have learned)
    if (!this.trial && this.heard > 1 && !this.faint) {
      this.filters.try();
      this.start(0);
    }
  }

  /** The end of a part of a faint hold: what `fits` is made of. (No long trial then: the copy is a new one each time.) */
  private compare(begins: boolean): void {
    if (begins) {
      this.newBoth += this.both;
      this.newEcho += this.echo;
    } else if (this.lasts) {
      this.oldLeft += this.inUse;
      this.oldTried += this.tried;
    }
    this.inUse = this.tried = 0;
    this.filters.try();
  }

  /** Does the source play something new? */
  private begins(): boolean {
    let all = 0;
    for (let b = 0; b < BANDS; b++) all += this.far[b].sum(1);
    let some = false;
    for (let b = 0; b < BANDS; b++) {
      const now = this.far[b].sum(1);
      if (now > MATTERS * all && now > 2 * this.far[b].sum(1, 1)) some = true;
    }
    return some;
  }

  /** Does next to nothing of what the source plays come back (headphones, the volume at zero), or nothing that can be told
   * from the hiss? Then there is no echo to learn. */
  private returns(): void {
    let near = 0;
    let far = 0;
    for (let b = 0; b < BANDS; b++) {
      near += this.near[b].sum(BAND_PARTS);
      far += this.far[b].sum(BAND_PARTS - 2, 2);
    }
    const hiss = this.noise * this.part * BAND_PARTS;
    if (far > 1e6) this.none = near - hiss < Math.max(NONE * far, HEARD * hiss);
  }

  /**
   * How much the free filter takes out of the microphone, over the last `n` parts: of what is not its hiss. (With the
   * hiss, a quiet echo that is all gone would seem to be still there, and the filter never to know it.) Nothing, when
   * hiss is nearly all there is.
   */
  private takes(n: number): number {
    const hiss = this.noise * this.part * n;
    const all = this.mics.sum(n) - hiss;
    return all < HEARD * hiss ? 1 : (all + 1) / (Math.max(0, this.rests.sum(n) - hiss) + 1);
  }

  /**
   * Held, and the volume was changed: the echo is there as the filter in use has it, but louder or softer. It says so all
   * the time; a piano that has the same notes is at one moment more of it, and at the next one less.
   */
  private turned(): boolean {
    if (this.notes < SOON) return false;
    let both = this.noteBoth.sum(SOON, 1);
    let echo = this.noteEcho.sum(SOON, 1) + 1;
    let louder = both / echo;
    // (nearly all there is to hear: that needs no more time)
    if (louder < TURNED_UP || both * louder < MOST * this.noteMic.sum(SOON, 1)) {
      if (this.notes < NOTES) return false;
      both = this.noteBoth.sum(NOTES, 1);
      echo = this.noteEcho.sum(NOTES, 1) + 1;
      louder = both / echo;
      const up = louder > TURNED_UP;
      // (hardly anything of it: that is another way)
      if (!up && (louder > TURNED_DOWN || louder < ANOTHER)) return false;
      let q = 0;
      for (let k = 1; k <= NOTES; k++) q += (this.noteBoth.sum(1, k) - louder * this.noteEcho.sum(1, k)) ** 2;
      const chance = Math.sqrt((q * NOTES) / (NOTES - 1)) / echo;
      // (halfway to where it is as expected)
      if ((up ? louder - (1 + TURNED_UP) / 2 : (1 + TURNED_DOWN) / 2 - louder) < NO_CHANCE * chance) return false;
    }
    this.filters.louder(Math.min(10, louder));
    return true;
  }

  /** The same within one long note. */
  private long(): void {
    const n = PARTS;
    const louder = this.heldBoth.sum(n, 1) / (this.heldEcho.sum(n, 1) + 1);
    if (this.heldParts < n || louder < TURNED_UP) return;
    for (let k = 1; k <= n; k++) if (this.heldBoth.sum(1, k) * louder < ALL * this.heldMic.sum(1, k)) return;
    this.filters.louder(Math.min(10, louder));
    this.another();
  }

  /** A trial begins, as if so many parts of it were over. */
  private start(parts: number): void {
    this.trial = 1 + parts;
    this.left1 = this.left2 = this.spread = this.share = this.shares = 0;
  }

  /** Held, and the filter on trial is better than the one in use. (One that is not is followed by another.) */
  private proved(): boolean {
    const n = this.trial - RINGING;
    if (n <= 0) return false;
    const less = this.inUse - this.tried;
    this.left1 += this.inUse;
    this.left2 += this.tried;
    this.spread += less * less;
    const share = less / (this.inUse + 1);
    this.share += share;
    this.shares += share * share;
    if (n > 1 && this.left2 > 1.1 * this.left1) this.trial = 0;
    else if (this.left1 > NOTHING * this.noteMic.sum(n, 1) && this.left2 > NOTHING * this.left1) this.trial = 0;
    if (!this.trial || n < TRIAL / 2) return false;
    const left1 = this.left1;
    const left2 = this.left2;
    if (left2 < (1 - SHARE) * left1 && this.share > SHARE * n && sure(this.share / n, this.shares / n, n)) return true;
    const little = left2 < (n < TRIAL ? LESS : A_LITTLE_LESS) * left1;
    if (little && sure((left1 - left2) / n, this.spread / n, n)) return true;
    if (n === TRIAL) this.trial = 0;
    return false;
  }

  /**
   * Is the echo that the filter in use expects still there? It is gone when less than a fifth of it was found over the
   * last `n` parts of holds. (Of an echo 20 dB below what is played here, nobody can say, as a rule. Nor when it is there
   * several times over at one moment, and the opposite of it at the next: that is a piano with the same notes.)
   */
  private look(n: number): void {
    const echo = this.heldEcho.sum(n, 1);
    const both = this.heldBoth.sum(n, 1);
    let chance = 0;
    for (let k = 1; k <= n; k++) chance += this.heldBoth.sum(1, k) ** 2;
    const clear = (echo * echo) / (chance + 1);
    const heard = this.heldParts >= n && (clear > CLEAR || echo > 0.01 * this.heldMic.sum(n, 1));
    if (heard && both < 0.2 * echo && clear > 2) {
      if (clear > CLEAR) this.gone = Math.max(this.gone, LOST);
      if (this.age < FRESH) this.gone++;
      // (what was clear once stays so until it is found again)
    } else if (heard || this.gone < LOST) this.gone = 0;
  }

  /**
   * How loudly the source comes back, by band. While the filter takes the echo out and nobody plays here (`knows`), what
   * the microphone hears over its hiss is the echo. At other times, there is no more echo than that: a lower figure is
   * taken over (a phone's speaker plays no bass: a passage in the left hand says so, and nothing about the right one), a
   * higher one only slowly (0.2 dB a second).
   */
  private learn(knows: boolean, first: boolean): void {
    let all = 0;
    for (let b = 0; b < BANDS; b++) all += this.far[b].sum(BAND_PARTS);
    for (let b = 0; b < BANDS; b++) {
      // (the latest parts are left out: their echo is not all there yet)
      const far = this.far[b].sum(BAND_PARTS - 2, 2);
      if (far < 1e-3 * all || far < 700) continue;
      const hiss = this.noise ? this.quiet[b] : 0;
      const now = this.back[b];
      const near = this.near[b].sum(BAND_PARTS) - hiss * BAND_PARTS;
      const hidden = HEARD * hiss * BAND_PARTS;
      if (near < hidden) {
        this.back[b] = Math.min(now, hidden / far);
        continue;
      }
      const most = near / far;
      // (it may have become louder a moment ago)
      if (first) this.back[b] = Math.max(0, this.near[b].sum(2) - 2 * hiss) / (this.far[b].sum(2) + 700);
      // (a register the source has not played in before: while someone plays here, that is what is heard)
      else if (now === Infinity) this.back[b] = this.state === 'held' ? Infinity : most;
      else if (knows && this.state === 'known') this.back[b] = 0.7 * now + (0.3 * near) / this.far[b].sum(BAND_PARTS);
      else if (most < now) this.back[b] = 0.7 * now + 0.3 * most;
      else if (this.state !== 'held') this.back[b] = now * 1.0116;
      if (this.back[b] !== Infinity) this.told[b] = 1;
    }
    let loudest = 0;
    let least = Infinity;
    for (let b = 0; b < BANDS; b++) {
      if (this.told[b]) loudest = Math.max(loudest, this.back[b]);
      else least = Math.min(least, this.back[b]);
    }
    const most = UNKNOWN * (loudest || least);
    if (knows || this.state === 'new' || most < this.unknown) this.unknown = Math.min(1e3, most);
  }
}

/** `n` notes with this mean, and this mean of their squares: is it more than what chance does? */
function sure(mean: number, squares: number, n: number): boolean {
  return mean > CHANCE * Math.sqrt(Math.max(0, squares - mean * mean) / (n - 1));
}

/** the energy of a block, in all its channels */
function energy(io: Float32Array[], channels: number): number {
  let e = 0;
  for (let c = 0; c < channels; c++) {
    const x = io[c];
    for (let i = 0; i < FRAME; i++) e += x[i] * x[i];
  }
  return e;
}

interface Exports {
  memory: WebAssembly.Memory;
  aec_init(frame: number, tail: number, mics: number, rate: number): number;
  aec_mic(): number;
  aec_ref(): number;
  aec_out(): number;
  aec_process(): void;
  aec_reset(): void;
  aec_hold(hold: 0 | 1 | 2): void;
  aec_try(): void;
  aec_swap(): void;
  aec_louder(louder: number): void;
  aec_empty(): void;
  aec_levels(): number;
}

/** The instances of stages that are over, for the next ones: on a computer's speakers there is a new canceller each time
 * the metronome or the track starts, and a browser gives back the memory of an instance late (Chrome has room for about
 * 125 of them, and then refuses). */
const spare: Exports[] = [];

function instance(wasm: WebAssembly.Module): Exports {
  const inst = new WebAssembly.Instance(wasm, { env: { cos: Math.cos, sin: Math.sin, exp: Math.exp } });
  return inst.exports as unknown as Exports;
}

export class EchoStage {
  private readonly e: Exports;
  private mics = 0;
  private heap = new Float32Array(0);
  private pm = 0;
  private pr = 0;
  private po = 0;
  private pl = 0;
  // the reference's delay line
  private readonly ring: Float32Array;
  private w = 0;
  private delay = 0;
  /** blocks in a row without sound from the source; idle once its last echo has passed */
  private quiet = Infinity;
  private running = false;
  /** the source played in the last block (louder than −60 dBFS) */
  playing = false;

  private readonly listener: Listener;
  /** the source's last peak, and that of what the filter was given of it (its delay later) */
  private peak = 0;
  private peakGiven = 0;

  // delay search: block energies, then one lag at a time on a copy of their onsets
  private readonly eRef = new Float32Array(HIST);
  private readonly eMic = new Float32Array(HIST);
  private h = 0;
  private filled = 0;
  private since = 0;
  private readonly onMic = new Float32Array(WINDOW);
  private readonly onRef = new Float32Array(WINDOW + MAX_LAG);
  /** the lag looked at next (−1: no search under way) */
  private lag = -1;
  /** what makes the matches of this search comparable with those of the others */
  private norm = 0;
  private searches = 0;
  /** how well each lag has matched, over the last seconds */
  private readonly match = new Float32Array(MAX_LAG);
  /** and in this search alone */
  private readonly own = new Float32Array(MAX_LAG);
  /** the lag that matched best the last time, and the evidence for it so far */
  private best = -1;
  private evidence = 0;
  private doubts = 0;
  /** blocks with someone playing here since the last search, and whether this one is made over their playing */
  private held = 0;
  private busy = false;
  /** the filter in use is held as it is, now; and for how many blocks the microphone has been off */
  private holds = false;
  private offFor = 0;
  /** the microphone's power before and after, while the source plays: this second, and the last ones */
  private before = 0;
  private after = 0;
  private readonly befores = new Float32Array(SECONDS);
  private readonly afters = new Float32Array(SECONDS);

  private readonly rate: number;
  private readonly tail: number;
  private readonly searching: boolean;
  /** COVERED, in blocks */
  private readonly covered: number;

  /**
   * `tail`: the filter's length in samples (the room's echo after its delay). `mics`: the microphone's channels. Made
   * ready here, not at the source's first sound: that takes as long as a block lasts, or longer. Throws when the
   * canceller cannot run here.
   */
  constructor(wasm: WebAssembly.Module, rate: number, tail: number, searching = true, mics = 1) {
    this.rate = rate;
    this.tail = tail;
    this.searching = searching;
    this.covered = Math.round((COVERED * rate) / FRAME);
    this.listener = new Listener(rate, {
      try: () => this.e.aec_try(),
      swap: () => this.e.aec_swap(),
      louder: (by) => this.e.aec_louder(by),
      empty: () => this.e.aec_empty(),
    });
    // (the longest delay the search can find, whatever the sample rate)
    this.ring = new Float32Array(MAX_LAG * FRAME);
    // (aec_init starts from nothing, whatever it was used for before)
    this.e = spare.pop() ?? instance(wasm);
    this.start(Math.min(2, mics));
  }

  /** It is over (process() is not called again): what it ran in is for the next one. */
  release(): void {
    spare.push(this.e);
  }

  /** The echo's delay in use (ms). */
  get delayMs(): number {
    return (this.delay / this.rate) * 1000;
  }

  /** Is it cancelling now (the source plays, or its echo may still be in the room)? */
  get active(): boolean {
    return this.running;
  }

  /**
   * One block: `io` (the microphone, 1 or 2 channels of FRAME samples) without the echo of `ref`, in place. Throws
   * when the canceller cannot run here (the caller lets the microphone through).
   */
  process(io: Float32Array[], ref: Float32Array | undefined): void {
    let rawRef = 0;
    const ring = this.ring;
    const at = this.w;
    if (ref) {
      for (let i = 0; i < FRAME; i++) {
        const v = ref[i];
        ring[at + i] = v;
        rawRef += v * v;
      }
    } else ring.fill(0, at, at + FRAME);
    this.w = at + FRAME === ring.length ? 0 : at + FRAME;
    this.playing = rawRef > PLAYING;
    if (rawRef > SILENT) this.quiet = 0;
    else this.quiet++;

    // (also while idle: a microphone taken for silent until the source plays would seem to start with it)
    // (both channels: on an audio interface the microphone may be on the right one, and the left one is only hiss)
    const mics = Math.min(2, io.length);
    const rawMic = energy(io, mics);
    this.track(rawRef, rawMic);

    const last = this.quiet * FRAME > this.delay + this.tail + MARGIN * FRAME * 4;
    const was = this.running;
    if (last && !was) return;
    if (this.mics !== mics) this.start(mics);
    this.running = !last;

    // the memory never grows (a fixed arena, third_party/speexdsp/sonora_aec.c): one view of it, kept
    const heap = this.heap;
    let r = at - this.delay;
    if (r < 0) r += ring.length;
    for (let i = 0; i < FRAME; i++) {
      heap[this.pr + i] = ring[r];
      if (++r === ring.length) r = 0;
    }
    for (let c = 0; c < mics; c++) heap.set(io[c], this.pm + c * FRAME);
    this.e.aec_process();
    const off = rawMic < SILENT;
    this.listen(rawRef, off);
    // (off: the filter would put in what it expects to take out)
    for (let c = 0; c < mics && !off; c++) {
      const x = io[c];
      const o = this.po + c * FRAME;
      if (was && this.running) for (let i = 0; i < FRAME; i++) x[i] = heap[o + i];
      else
        for (let i = 0; i < FRAME; i++) {
          const g = (was ? FRAME - i : i) / FRAME;
          x[i] = heap[o + i] * g + x[i] * (1 - g);
        }
    }
    // how much is taken out, while the echo is there (not in the pauses, where there is none to take out)
    if (this.quiet * FRAME < this.delay + this.covered * FRAME) {
      this.before += rawMic;
      this.after += energy(io, mics);
    }
  }

  private start(mics: number): void {
    if (!this.e.aec_init(FRAME, this.tail, mics, this.rate)) throw new Error('aec_init');
    this.mics = mics;
    this.heap = new Float32Array(this.e.memory.buffer);
    this.pm = this.e.aec_mic() >> 2;
    this.pr = this.e.aec_ref() >> 2;
    this.po = this.e.aec_out() >> 2;
    this.pl = this.e.aec_levels() >> 2;
    this.listener.forget();
    this.holds = false;
    this.offFor = 0;
  }

  /** Someone plays here: the filter is held (see the top). */
  private listen(ref: number, off: boolean): void {
    // the block the filter was given now, among the energies kept for the search
    const given = this.delay ? Math.exp(this.eRef[(this.h - 1 - this.delay / FRAME + HIST) % HIST]) : ref;
    this.peak = Math.max(ref, this.peak * this.listener.fade);
    this.peakGiven = Math.max(given, this.peakGiven * this.listener.fade);
    this.listener.hear(this.heap, this.pl, this.playing, off, Math.max(1, this.peak / (this.peakGiven + 1e-9)));
    const is = this.listener.state;
    if (is === 'held') this.held++;
    const offFor = this.offFor;
    this.offFor = off ? offFor + 1 : 0;
    const holds = off || is === 'held';
    if (holds === this.holds) return;
    this.holds = holds;
    // (after a hold, the free filter has learned what was played here, unless nobody did; when the echo is gone, nothing
    // else is known. Or it has learned that there is no echo, from a microphone that was off)
    const drop = offFor > WAS_OFF || (!offFor && is === 'known' && !this.listener.mistaken);
    this.e.aec_hold(holds ? 1 : drop ? 2 : 0);
  }

  /** Remember the block's energies, and move the delay search on by one lag. */
  private track(ref: number, mic: number): void {
    if (!this.searching) return;
    this.eRef[this.h] = Math.log(ref + 1e-9);
    this.eMic[this.h] = Math.log(mic + 1e-9);
    this.h = (this.h + 1) % HIST;
    if (this.filled < HIST) this.filled++;
    if (this.lag >= 0) this.look();
    // one search a second: each over its own second of sound (overlapping ones would agree with each other)
    if (++this.since >= WINDOW && this.filled === HIST && this.lag < 0) {
      this.since = 0;
      this.begin();
    }
  }

  /** The onsets of the last second: rises in log energy (falls and steady parts say little about timing). */
  private begin(): void {
    const at = (k: number) => (this.h - 1 - k + 2 * HIST) % HIST;
    let active = 0;
    const loud = Math.log(PLAYING);
    let mic = 0;
    let ref = 0;
    let r0 = 0;
    let r1 = 0;
    for (let k = 0; k < WINDOW + MAX_LAG; k++) {
      const a = at(k);
      const b = at(k + 1);
      if (k < WINDOW) {
        const m = Math.max(0, this.eMic[a] - this.eMic[b]);
        this.onMic[k] = m;
        mic += m * m;
      }
      // each onset a little wider: an echo that falls between two blocks matches as well as one that falls on a block
      // (a beat that is not a whole number of blocks made the next one look better than the true one)
      const r2 = Math.max(0, this.eRef[a] - this.eRef[b]);
      const r = (r0 + 2 * r1 + r2) / 4;
      if (k) this.onRef[k - 1] = r;
      ref += r * r;
      r0 = r1;
      r1 = r2;
      if (this.eRef[a] > loud) active++;
    }
    this.onRef[WINDOW + MAX_LAG - 1] = (r0 + 2 * r1) / 4;
    if (active < WINDOW / 4) return; // the speakers hardly played
    const busy = this.held > WINDOW / 10;
    this.held = 0;
    if (busy !== this.busy) this.evidence = this.doubts = 0;
    this.busy = busy;
    this.norm = 1 / Math.sqrt((mic * ref * WINDOW) / (WINDOW + MAX_LAG) + 1);
    this.searches++;
    this.lag = 0;
  }

  /** One more lag: how well the microphone's onsets follow the speakers' at that distance. */
  private look(): void {
    const lag = this.lag;
    let c = 0;
    for (let k = 0; k < WINDOW; k++) c += this.onMic[k] * this.onRef[k + lag];
    this.own[lag] = c * this.norm;
    this.match[lag] += Math.max(0.25, 1 / this.searches) * (this.own[lag] - this.match[lag]);
    if (++this.lag < MAX_LAG) return;
    this.lag = -1;
    this.weigh();
  }

  /** All the lags were looked at once more: is the delay in use still the right one? */
  private weigh(): void {
    // (someone playing here is not taken out: such a second says nothing about the delay)
    const busy = this.busy;
    if (!busy) {
      const n = this.searches % SECONDS;
      this.befores[n] = this.before;
      this.afters[n] = this.after;
    }
    this.before = this.after = 0;
    let was = 1e-9;
    let is = 1e-9;
    for (let k = 0; k < SECONDS; k++) {
      was += this.befores[k];
      is += this.afters[k];
    }

    const m = this.match;
    const from = this.delay / FRAME;
    const to = from + MARGIN + this.covered;
    let best = 0;
    let covered = 0;
    let sum = 0;
    let sum2 = 0;
    for (let l = 0; l < MAX_LAG; l++) {
      sum += m[l];
      sum2 += m[l] * m[l];
      if (m[l] > m[best]) best = l;
      if (l > from && l <= to && m[l] > covered) covered = m[l];
    }
    const mean = sum / MAX_LAG;
    const peak = m[best] - mean;
    /** how far it stands out of the others, in standard deviations */
    const clear = peak / (Math.sqrt(Math.max(0, sum2 / MAX_LAG - mean * mean)) + 1e-9);

    if (Math.abs(best - this.best) > 2) this.evidence = this.doubts = 0;
    this.best = best;
    if ((best > from && best <= to) || (!busy && was > is * WORKS)) {
      this.evidence = this.doubts = 0;
      return;
    }
    // (one key pressed here half a second after the bell of someone who comes in matches as well as an echo does, once. The
    // average remembers it for seconds, and must not count again each time)
    let own = 0;
    for (let l = Math.max(0, best - 2); l <= Math.min(MAX_LAG - 1, best + 2); l++) own = Math.max(own, this.own[l]);
    if (own < AS_WELL * m[best]) return;
    // the same lag, again and again: two clear matches are enough, or four fair ones. One that is no better than what
    // the filter covers (one beat late?) only when nothing is taken out for longer
    if (clear >= 3 && peak > BETTER * (covered - mean)) this.evidence += clear >= 4 ? 2 : 1;
    if (clear >= 3 && !busy && was < is * FAILS) this.doubts++;
    // while someone plays here, the onsets are theirs as well: they must say the same for longer, unless they match very
    // well, or the echo is known to be gone from where it was. (They cannot be ignored for as long as someone plays: the
    // sound may move to another speaker while both play on)
    const theirs = busy && m[best] < MATCHES && !this.listener.lost;
    const enough = theirs || this.listener.none ? LONGER : 4;
    if (this.evidence >= enough || this.doubts >= (enough > 4 ? 10 : 5)) this.move(Math.max(0, best - MARGIN) * FRAME);
  }

  /** The sound goes another way from now on (headphones pulled out, another output): what was learned says nothing. (Someone
   * has just been playing here: all is learned again once the echo has proved itself. See the top.) */
  again(): void {
    if (this.listener.played) this.listener.astray();
    else this.move(this.delay, true);
  }

  /** Another delay: what was learned is shifted, or another way: learn again. */
  private move(delay: number, again = false): void {
    this.delay = delay;
    this.evidence = this.doubts = 0;
    this.befores.fill(0);
    this.afters.fill(0);
    this.e.aec_reset();
    if (this.listener.state === 'held' && !again) this.listener.astray();
    else this.listener.forget();
    // (a filter that starts anew is not held)
    this.holds = this.listener.state === 'held';
    if (this.holds) this.e.aec_hold(1);
  }
}
