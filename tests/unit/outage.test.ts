// The network of one of two people is gone for some seconds in the middle of a piece, and back: what they play together goes
// on where it is, on both sides. (The browser keeps what was sent meanwhile and hands it over late, all at once.)

import { afterEach, describe, expect, it } from 'vitest';
import { HeldUp } from '../../src/net/held-up.ts';
import { App, type Visitor } from './support/app.ts';
import { pass, seeded } from './support/pages.ts';

afterEach(() => App.over());

async function lesson() {
  const app = new App(3);
  const ana = await app.enter('Ana');
  const ben = await app.enter('Ben', ana.code);
  await app.until(() => ana.sees('Ben') && ben.sees('Ana'), 20_000);
  await pass(5000);
  return { app, ana, ben };
}
const now = (v: Visitor) => v.page.run(() => performance.now());
/** where the metronome is on someone's side, ms */
const beat = (v: Visitor) => {
  const m = v.session.metronome.shared.peek();
  return (m.beat * 60_000) / m.bpm + now(v) - m.anchor;
};
/** where the video is, ms */
const video = (v: Visitor) => {
  const y = v.session.video.shared.peek();
  return y.pos * 1000 + (now(v) - y.anchor) * y.rate;
};
/** Time goes by. The one the others are in time with says where it is, as it does where there is sound (none here). */
async function playing(who: Visitor, ms: number) {
  for (let t = 0; t < ms; t += 100) {
    await pass(100);
    who.do((x) => {
      const [m, y] = [x.metronome.shared.peek(), x.video.shared.peek()];
      x.metronome['state'].report({ beat: (beat(who) * m.bpm) / 60_000 });
      x.video['state'].report({ id: y.id, pos: video(who) / 1000 });
    });
  }
}
/** The network of `who` is gone for `ms`; `meanwhile` happens in the middle of it. */
async function outage(who: Visitor, ref: Visitor, ms: number, meanwhile = () => {}) {
  who.page.online = false;
  await playing(ref, ms / 2);
  meanwhile();
  await playing(ref, ms / 2);
  who.page.online = true;
}

describe('the network of one of them is gone for a while', () => {
  it('a line with room for the sound only: the new connection begins without a picture too, and the other side is told', async () => {
    const { app, ana, ben } = await lesson();
    const link = (v: Visitor) => v.session['parts'].links()[0];
    const old = link(ana);
    ana.page.run(() => {
      const from = performance.now();
      for (let t = 0; t < 40_000; t += 1000) old.guard.sample(t < 5000 ? 30 : 600, from + t, 1_000_000);
    });
    expect(old.guard.soundOnly).toBe(true);
    ben.page.online = false;
    await pass(60_000);
    ben.page.online = true;
    await app.until(() => ana.sees('Ben') && ben.sees('Ana'), 60_000);
    expect(link(ana)).not.toBe(old);
    expect(link(ana).guard.soundOnly).toBe(true);
    await pass(1500);
    expect(ben.session.peers.peek()[0].stats?.theirsPaused).toBe(true);
    // (nothing waits on it any more)
    await pass(60_000);
    expect([link(ana).guard.soundOnly, ben.session.peers.peek()[0].stats?.theirsPaused]).toEqual([false, false]);
  });

  for (const s of [4, 12, 30])
    it(`${s} s: the beat and the video do not jump back when it returns`, async () => {
      const { ana, ben } = await lesson();
      ana.do((x) => {
        x.metronome.start();
        x.video.open('dQw4w9WgXcQ');
      });
      await pass(1000);
      ana.do((x) => x.video.play());
      await playing(ana, 20_000);
      let far = 0;
      const look = () => (far = Math.max(far, Math.abs(beat(ana) - beat(ben)), Math.abs(video(ana) - video(ben))));
      await outage(ben, ana, s * 1000, look);
      for (let i = 0; i < 100; i++) {
        await playing(ana, 100);
        look();
      }
      expect(far).toBeLessThan(150);
    });

  for (const who of ['cut off', 'other'] as const)
    it(`the ${who} one changes the tempo and moves the video meanwhile: both agree as soon as it is back`, async () => {
      const { ana, ben } = await lesson();
      ana.do((x) => {
        x.metronome.start();
        x.video.open('dQw4w9WgXcQ');
      });
      await pass(1000);
      ana.do((x) => x.video.play());
      await playing(ana, 20_000);
      await outage(ben, ana, 24_000, () =>
        (who === 'other' ? ana : ben).do((x) => {
          x.metronome.setBpm(63);
          x.video.seek(100);
        }),
      );
      await pass(1000);
      for (let i = 0; i < 80; i++) {
        await playing(ana, 100);
        for (const v of [ana, ben]) expect(v.session.metronome.shared.peek().bpm).toBe(63);
        expect(Math.abs(beat(ana) - beat(ben))).toBeLessThan(150);
        expect(Math.abs(video(ana) - video(ben))).toBeLessThan(150);
      }
      // (it went on from there meanwhile)
      expect(video(ana)).toBeGreaterThan(100_000 + 12_000);
    });

  it('a computer so slow that it comes to most messages 50 to 230 ms late: its beat stays where it is', async () => {
    const { app, ana, ben } = await lesson();
    ana.do((x) => x.metronome.start());
    await playing(ana, 20_000);
    const rnd = seeded(5);
    let free = 0;
    for (const c of app.paths.all.filter((c) => c.page === ben.page && !c.closed))
      for (const ch of c.channels) {
        const { onmessage } = ch;
        // (one after the other, as they came)
        ch.onmessage = (e: { data: unknown }) => {
          free = Math.max(free, performance.now() + (rnd() < 0.2 ? 0 : 50 + 180 * rnd()));
          setTimeout(() => onmessage?.(e), free - performance.now());
        };
      }
    await playing(ana, 1000);
    const apart = beat(ana) - beat(ben);
    for (let i = 0; i < 1200; i++) {
      await playing(ana, 100);
      expect(Math.abs(beat(ana) - beat(ben) - apart), `after ${i / 10} s`).toBeLessThan(25);
    }
  });

  it('what was played on the piano meanwhile does not sound all at once afterwards, and what follows is heard', async () => {
    const { ana, ben } = await lesson();
    const heard: number[] = [];
    ben.do((x) => {
      const { piano } = x.midi;
      const was = piano.midi.bind(piano);
      piano.midi = (m, ...rest) => {
        if ((m[0] & 0xf0) === 0x90 && m[2] > 0) heard.push(m[1]);
        return was(m, ...rest);
      };
    });
    /** four notes a second, each a key higher */
    const play = async (from: number, notes: number) => {
      for (let i = 0; i < notes; i++) {
        ana.do((x) => x.midi.fromScreen([0x90, from + i, 80]));
        await pass(150);
        ana.do((x) => x.midi.fromScreen([0x80, from + i, 0]));
        await pass(100);
      }
    };
    await play(30, 8);
    expect(heard).toEqual([30, 31, 32, 33, 34, 35, 36, 37]);
    heard.length = 0;
    ben.page.online = false;
    await play(40, 40);
    ben.page.online = true;
    await pass(1000);
    expect(heard.length).toBeLessThan(4);
    heard.length = 0;
    await play(90, 8);
    await pass(500);
    expect(heard).toEqual([90, 91, 92, 93, 94, 95, 96, 97]);
  });

  it('a chord held when their network goes is let go when they are out of reach; back, the pedal is down again', async () => {
    const { ana, ben } = await lesson();
    const played = () => {
      const p = ben.session.midi['remote'].get(ana.session.selfId)!.played;
      return { keys: p.held(0), pedal: p.pedals[0] };
    };
    ana.do((x) => {
      x.midi.fromScreen([0xb0, 64, 127]);
      for (const key of [48, 55, 64]) x.midi.fromScreen([0x90, key, 90]);
    });
    await pass(1500);
    expect(played()).toEqual({ keys: [48, 55, 64], pedal: 127 });
    ana.page.online = false;
    // (their voice is gone at once; the browser says so after some seconds)
    await pass(8000);
    expect(played()).toEqual({ keys: [], pedal: 0 });
    ana.page.online = true;
    await pass(8000);
    expect(played()).toEqual({ keys: [], pedal: 127 });
    ana.do((x) => x.midi.fromScreen([0x90, 67, 90]));
    await pass(500);
    expect(played().keys).toEqual([67]);
  });

  it('a long line drawn on the score meanwhile does not keep waiting once for each moment it grew', async () => {
    const { app, ana, ben } = await lesson();
    ana.do((x) => x.score.load(new File([new Uint8Array([1, 2, 3])], 'a.png', { type: 'image/png' })));
    await pass(3000);
    const s = {
      id: 'line',
      by: ben.do((x) => x.selfId),
      page: 0,
      tool: 'pen' as const,
      color: '#e5484d',
      width: 0.003,
    };
    const line = { ...s, pts: [] as number[] };
    ben.page.online = false;
    for (let i = 0; i < 400; i++) {
      line.pts.push(Math.random(), Math.random());
      ben.do((x) => x.score.drawing(line));
      await pass(25);
    }
    const [c] = app.paths.of(ben.page);
    expect(c.channels.find((x) => x.label === 'ctl')!.bufferedAmount).toBeLessThan(20_000);
    ben.do((x) => x.score.add(line));
    ben.page.online = true;
    await pass(3000);
    expect(ana.session.score.ink.peek().map((k) => k.id)).toEqual(['line']);
  });
});

describe('how much later than usual a message came', () => {
  it('nothing for the wobble of an ordinary network, all of it after an outage, and nothing again', () => {
    const h = new HeldUp();
    let t = 0;
    for (; t < 60_000; t += 1000) expect(h.of(t - 7_000_000, t + 40 + (t % 3000) / 10)).toBe(0);
    // sent every 2 s for half a minute, all here at once
    for (let sent = t; sent < t + 30_000; sent += 2000)
      expect(h.of(sent - 7_000_000, t + 31_000)).toBeCloseTo(t + 31_000 - 40 - sent, 6);
    for (t += 32_000; t < 200_000; t += 1000) expect(h.of(t - 7_000_000, t + 60)).toBe(0);
  });

  it.each([
    [5000, 5],
    [3_600_000, 0],
  ])('a clock that is set anew (theirs goes back by %d ms) is not taken for an outage for long', (back, messages) => {
    const h = new HeldUp();
    for (let t = 0; t < 20_000; t += 1000) h.of(t, t + 30);
    const late = [];
    for (let t = 20_000; t < 40_000; t += 1000) late.push(h.of(t - back, t + 30));
    expect(late.filter(Boolean).length).toBeLessThanOrEqual(messages);
    expect(late.at(-1)).toBe(0);
  });
});
