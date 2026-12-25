// A file sent while people play (src/app/pace.ts), over a pretend line: the router's queue holds back whatever is sent
// faster than the line takes, the sound of the lesson as well.

import { describe, expect, it } from 'vitest';
import { Pace } from '../../src/app/pace.ts';

const MB = 1024 * 1024;

interface Line {
  /** the other side says what has come */
  says?: boolean;
  /** each packet takes up to so much longer, each way, whatever is sent (mobile data, a busy Wi-Fi); at `t` ms */
  jitter?: (t: number) => number;
  /** what they say waits so long before it comes back, at `t` ms: somebody there is downloading */
  back?: (t: number) => number;
}

/**
 * `size` bytes over a line of `kbps` with `rtt` ms there and back. What the file adds to the way of the sound, for each
 * chunk (ms), and how long it takes (s).
 */
function send(
  size: number,
  kbps: (t: number) => number,
  rtt: number,
  { says = true, jitter = () => 0, back = () => 0 }: Line = {},
) {
  let now = 0;
  const pace = new Pace(() => now);
  // (the packets keep their order: what is late holds up what follows)
  let seed = 7;
  const random = () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
  const last = [0, 0];
  const way = (from: number, which: number) =>
    (last[which] = Math.max(last[which], from + rtt / 2 + random() * jitter(from)));
  const events: { at: number; does: () => void }[] = [];
  const queue: { t: number; ms: number }[] = [];
  let [given, come, free, done, backUntil] = [0, 0, 0, 0, 0];
  const fill = () => {
    while (given < size && pace.open) {
      const n = Math.min(Math.floor(pace.chunk), size - given);
      given += n;
      pace.sending(n);
      queue.push({ t: now, ms: Math.max(0, free - now) });
      free = Math.max(free, now) + (n * 8) / kbps(now);
      const there = way(free, 0);
      const waits = Math.max(back(there), backUntil - there);
      backUntil = there + waits;
      events.push({
        at: way(there, 1) + waits + (given % 7),
        does: () => {
          come += n;
          done = now;
          // (their clock is another one)
          if (says) pace.arrived(come, there + 987_654);
        },
      });
    }
  };
  fill();
  while (given < size || events.length) {
    events.sort((a, b) => a.at - b.at);
    const next = events[0];
    // (it looks again every quarter of a second, whatever happens)
    if (next && next.at <= now + 250) {
      events.shift();
      now = Math.max(now, next.at);
      next.does();
    } else now += 250;
    fill();
  }
  const during = (from: number, to = Infinity) => queue.filter((q) => q.t >= from && q.t < to).map((q) => q.ms);
  return { seconds: done / 1000, during };
}
const mean = (x: number[]) => x.reduce((a, b) => a + b, 0) / x.length;

describe('a file sent while someone plays', () => {
  it('on a line of 2 Mbit/s: their sound waits a few hundredths of a second for it, not half a second', () => {
    const { seconds, during } = send(6 * MB, () => 2000, 90);
    expect(mean(during(2000))).toBeLessThan(45);
    expect(Math.max(...during(2000))).toBeLessThan(90);
    // and it takes little longer than the line needs for it (25 s)
    expect(seconds).toBeLessThan(35);
  });

  it('on a good line it takes no longer than it has to', () => {
    // (50 Mbit/s: a second for 6 MB)
    expect(send(6 * MB, () => 50_000, 30).seconds).toBeLessThan(3);
    // at home
    expect(send(6 * MB, () => 500_000, 2).seconds).toBeLessThan(1);
  });

  it('gives way when the line becomes narrower meanwhile, and goes on faster when it is wide again', () => {
    const { during } = send(20 * MB, (t) => (t < 5000 || t > 30_000 ? 8000 : 1000), 60);
    expect(mean(during(8000, 30_000))).toBeLessThan(80);
    const { seconds } = send(20 * MB, (t) => (t < 5000 || t > 30_000 ? 8000 : 1000), 60);
    expect(seconds).toBeLessThan(65);
  });

  it('to a page of a day ago, which does not say what has come: as it always went', () => {
    expect(send(6 * MB, () => 50_000, 30, { says: false }).seconds).toBeLessThan(6);
  });

  it('on mobile data, where each packet takes longer by itself: it does not creep because of that', () => {
    // a recording: 5 MB, a second or two by the line itself
    for (const most of [10, 20, 30])
      expect(send(5 * MB, () => 50_000, 40, { jitter: () => most }).seconds, `${most} ms`).toBeLessThan(15);
    // also where that only begins while it is on its way
    const later = (t: number) => (t < 1000 ? 0 : 20);
    expect(send(20 * MB, () => 50_000, 20, { jitter: later }).seconds).toBeLessThan(15);
    // a photographed page
    expect(send(MB / 3, () => 20_000, 40, { jitter: () => 10 }).seconds).toBeLessThan(2);
  });

  it('while somebody there downloads a film: that holds up the answers, not the file', () => {
    // (such a download fills their router for seconds, then lets go for a moment)
    const back = (t: number) => 60 + 240 * ((t % 4000) / 4000);
    expect(send(5 * MB, () => 10_000, 30, { back }).seconds).toBeLessThan(12);
  });

  it('on a narrow line that is unsteady as well, their sound still waits little for it', () => {
    const { seconds, during } = send(6 * MB, () => 2000, 40, { jitter: () => 10 });
    expect(mean(during(2000))).toBeLessThan(60);
    expect(seconds).toBeLessThan(40);
  });
});
