// How far the sound of a recording is behind its picture, as time goes by. Pictures are told the time by the page's
// clock. Chrome's AAC encoder looks at it once, and from then on counts the sounds it gets: when the audio context stands
// still for a moment (headphones pulled out, a call), all that follows would be that much too early, to the end of the
// lesson. And the clock of a sound card is never quite the computer's: a tenth of a second or two in an hour.
//
// So both clocks are looked at a few times a second, and where they part is noted, to be put right when the file is made
// (src/media/mp4.ts).

/** From when on (in the sound's own time, ms) it is how much later than it seems (ms); between two of these, a little at
 * a time. Where it stood still, the same moment is there twice. */
export type Late = [at: number, by: number][];

/** the least of so many looks counts: the context's clock goes on a block of sound at a time, so each look finds it a
 * little behind, by up to a tenth of a second with some headphones */
const LOOKS = 48;
/** (and of so many at least) */
const FEWEST = 8;
/** noted when it has changed by more than this (ms); and from this on it stood still */
const STEP_MS = 20;
const STOOD_MS = 40;

/** How long until the next look (ms): never the same, or all would find the same place in a block. */
export const nextLook = (): number => 80 + Math.random() * 100;

export class SoundClock {
  private readonly looks: { sound: number; behind: number }[] = [];
  /** how far behind it was at first (null: not known yet), and the sound's time at the look before the first of `looks` */
  private from: number | null = null;
  private before = 0;
  private readonly late: Late = [];

  /** One look: the audio context's time and the page's (ms). */
  look(sound: number, page: number): void {
    if (this.looks.push({ sound, behind: page - sound }) >= LOOKS) this.judge();
  }

  /** It is over: the last looks count too. */
  end(): void {
    while (this.looks.length >= FEWEST) this.judge();
  }

  /** What the first of the looks says, with those that followed. */
  private judge(): void {
    const behind = this.looks.map((x) => x.behind);
    const least = Math.min(...behind);
    const later = Math.min(...behind.slice(FEWEST));
    const { before } = this;
    const { sound: at } = this.looks.shift()!;
    this.before = at;
    if (this.from === null) {
      this.from = least;
      this.late.push([at, 0]);
    }
    const was = this.late.at(-1)![1];
    const by = least - this.from;
    // (it is about to stand still, or does so now: too few looks to judge by, and soon there are better ones)
    if (Math.abs(by - was) < STEP_MS || later - least > STOOD_MS) return;
    // (it stood still after the look before this one, or was doing so then already)
    if (by - was > STOOD_MS) this.late.push([before, was], [before, by]);
    else this.late.push([at, by]);
  }

  /** For a file that began at this moment of the context (ms): counted from there. */
  since(begun: number): Late {
    const before = lateAt(this.late, begun);
    return this.late.filter(([at]) => at > begun).map(([at, by]) => [Math.round(at - begun), Math.round(by - before)]);
  }
}

/** How much later is what the sound has at `at`? */
export function lateAt(late: Late, at: number): number {
  let [from, by] = [0, 0];
  for (const [next, then] of late) {
    if (at < next) return by + ((then - by) * (at - from)) / (next - from);
    [from, by] = [next, then];
  }
  return by;
}
