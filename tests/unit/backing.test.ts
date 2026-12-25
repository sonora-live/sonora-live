import { describe, expect, it } from 'vitest';
import {
  past,
  putOff,
  Reports,
  cleanLoop,
  clockOf,
  correction,
  localTarget,
  MAX_NUDGE,
  stepRate,
  timelinePos,
  wrap,
  type Timeline,
} from '../../src/media/backing-core.ts';

const tl = (o: Partial<Timeline> = {}): Timeline => ({
  playing: true,
  pos: 10,
  anchor: 1000,
  rate: 1,
  loop: null,
  duration: 120,
  ...o,
});

describe('backing track timeline', () => {
  it('advances with time and speed', () => {
    expect(timelinePos(tl(), 3000)).toBeCloseTo(12);
    expect(timelinePos(tl({ rate: 0.5 }), 3000)).toBeCloseTo(11);
    expect(timelinePos(tl({ playing: false }), 3000)).toBe(10);
  });

  it('plays behind the reference by the delay', () => {
    const t = localTarget(tl(), 3000, 250);
    expect(t.pos).toBeCloseTo(11.75);
    expect(t.wait).toBe(0);
  });

  it('waits for a lead-in, and for the delay at the start', () => {
    expect(localTarget(tl({ anchor: 1150 }), 1000, 0)).toEqual({ pos: 10, wait: 150, ended: false });
    expect(localTarget(tl(), 1000, 120)).toEqual({ pos: 10, wait: 120, ended: false });
  });

  it('repeats the loop, and ends without one', () => {
    const loop = { a: 10, b: 14 };
    expect(localTarget(tl({ loop }), 1000 + 5000, 0).pos).toBeCloseTo(11);
    expect(wrap(13, loop)).toBe(13);
    expect(wrap(9, loop)).toBe(9);
    const end = localTarget(tl({ duration: 12 }), 1000 + 5000, 0);
    expect(end.ended).toBe(true);
    expect(end.pos).toBe(12);
  });

  it('keeps only loops that make sense', () => {
    expect(cleanLoop({ a: 20, b: 5 }, 60)).toEqual({ a: 5, b: 20 });
    expect(cleanLoop({ a: 5, b: 5.1 }, 60)).toBeNull();
    expect(cleanLoop({ a: 50, b: 90 }, 60)).toEqual({ a: 50, b: 60 });
    expect(cleanLoop({ a: NaN, b: 3 }, 60)).toBeNull();
    expect(cleanLoop(null, 60)).toBeNull();
  });

  it('jumps when far, nudges the speed when close, leaves it in time', () => {
    expect(correction(0.5, 1)).toEqual({ seek: true, rate: 1 });
    expect(correction(0.005, 1)).toEqual({ seek: false, rate: 1 });
    const behind = correction(0.05, 1);
    expect(behind.seek).toBe(false);
    expect(behind.rate).toBeGreaterThan(1);
    expect(behind.rate).toBeLessThanOrEqual(1 + MAX_NUDGE);
    expect(correction(-0.05, 0.8).rate).toBeLessThan(0.8);
  });

  it('steps through the offered speeds', () => {
    expect(stepRate(1, 1)).toBe(1.05);
    expect(stepRate(1, -1)).toBe(0.95);
    expect(stepRate(0.5, -1)).toBe(0.5);
    expect(stepRate(1.5, 1)).toBe(1.5);
    expect(stepRate(0.97, 1)).toBe(1);
  });

  it('shows times as m:ss, and with the hours of a long lesson', () => {
    expect(clockOf(3600 + 5 * 60 + 9)).toBe('1:05:09');
    expect(clockOf(0)).toBe('0:00');
    expect(clockOf(65.9)).toBe('1:05');
    expect(clockOf(NaN)).toBe('0:00');
  });
});

describe('the reports of the one it is in time with', () => {
  /** This side's timeline is `early` ms ahead of theirs, whose reports are on their way for 20 ms, and `late` more. */
  const follower = (early: number) => {
    const reports = new Reports();
    let off = early;
    let moves = 0;
    return {
      hears(late: number, way = 20, later = 0) {
        const by = reports.take('a', off + 20 + late, way, 8, later);
        if (by) moves++;
        off -= by;
        return Math.round(off);
      },
      drifts: (ms: number) => void (off += ms),
      get moves() {
        return moves;
      },
    };
  };
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

  it('arrive now and then up to 25 ms late, on an ordinary Wi-Fi: this side stays where it is', () => {
    // (it went back and forth 123 times in ten minutes)
    const f = follower(0);
    for (let i = 0; i < 300; i++) expect(Math.abs(f.hears(25 * rnd() ** 2))).toBeLessThanOrEqual(12);
    expect(f.moves).toBeLessThan(4);
  });

  it('two clocks drift apart, either way: followed within a few ms', () => {
    for (const ms of [0.2, -0.2]) {
      const f = follower(0);
      for (let i = 0; i < 1800; i++) {
        f.drifts(ms);
        expect(Math.abs(f.hears(10 * rnd() ** 2))).toBeLessThanOrEqual(15);
      }
    }
  });

  it('this side began late: put right by the first report; far too early: by the third in a row, not by one', () => {
    expect(follower(-40).hears(0)).toBe(0);
    const early = follower(300);
    expect([early.hears(3), early.hears(0), early.hears(5)]).toEqual([300, 300, 0]);
    // one message held up for a moment (a lost packet, sent again)
    const f = follower(0);
    expect([f.hears(0), f.hears(400), f.hears(1500), f.hears(0)]).toEqual([0, 0, 0, 0]);
  });

  it('a slow computer comes to them 50 to 230 ms late, several in a row: its beat does not jump to and fro', () => {
    const f = follower(0);
    // (now and then one in time. By the clocks, how late each was, to a few ms)
    for (let i = 0; i < 300; i++) {
      const late = rnd() < 0.2 ? 0 : 50 + 180 * rnd();
      expect(Math.abs(f.hears(late, 20, Math.max(0, late - 4 * rnd())))).toBeLessThanOrEqual(8);
    }
    // and really far too early it is still put right: by what is left
    f.drifts(300);
    for (const late of [100, 60, 200]) f.hears(late, 20, late);
    expect(f.hears(0)).toBe(0);
  });

  it('a version that was changed is another timeline: what was reported before says nothing', () => {
    const reports = new Reports();
    for (let i = 0; i < 8; i++) reports.take('a', 20, 20, 8);
    expect(reports.take('b', -100, 20, 8)).toBe(-120);
  });

  it('the timeline is put off in a loop too, and never waits for its start again', () => {
    const loop = { a: 4, b: 6 };
    const at5 = tl({ pos: 5, loop });
    const moved = { ...at5, ...putOff(at5, 30, 0, 9000) };
    expect(timelinePos(moved, 9030)).toBeCloseTo(timelinePos(at5, 9000), 6);
    expect(putOff(at5, 9000, 4.5, 9000)).toEqual({ pos: 4.5, anchor: 9000 });
    // just past the loop's end, and just before it
    expect(past(4.01, 5.99, loop)).toBeCloseTo(0.02, 6);
    expect(past(5.99, 4.01, loop)).toBeCloseTo(-0.02, 6);
    expect(past(5.99, 4.01, null)).toBeCloseTo(1.98, 6);
  });
});
