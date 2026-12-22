// What people in a lesson go through, with the real Room, Participants, PeerLink and MqttRelay on several pages in
// one process (tests/unit/support/lesson.ts): arrivals, reloads, crashes, sleeping laptops, phones switching apps,
// brokers and networks that fail. Then the same in random order.

import { afterEach, describe, expect, it } from 'vitest';
import { BROKERS, Lesson, type Person } from './support/lesson.ts';
import { pass, seeded } from './support/pages.ts';

afterEach(() => Lesson.over());

/** Ana opened the room, Ben is in it with her. */
async function pair(l: Lesson, limit?: number): Promise<{ ana: Person; ben: Person }> {
  const ana = await l.enter('Ana', { fresh: true, limit });
  await pass(500);
  const ben = await l.enter('Ben', { limit });
  await l.until(() => l.whole());
  return { ana, ben };
}

describe('arriving', () => {
  it('two people meet within a second, each announced once', async () => {
    const l = new Lesson();
    const ana = await l.enter('Ana', { fresh: true });
    await pass(2000);
    const ben = await l.enter('Ben');
    expect(await l.until(() => l.whole())).toBeLessThanOrEqual(1000);
    await pass(10_000);
    expect(ana.news).toEqual(['Ben joined']);
    expect(ben.news).toEqual(['Ana joined']);
  });

  it('someone who leaves while still entering is never in the lesson', async () => {
    const l = new Lesson();
    const ana = await l.enter('Ana', { fresh: true });
    const ben = l.arrive('Ben');
    await pass(200);
    const entered = ben.enter();
    ben.leave();
    expect(await entered).toBe(false);
    await pass(10_000);
    expect(ben.screen).toBe('idle: nobody');
    expect(ana.screen).toBe('in: nobody');
    expect(ana.news).toEqual([]);
    expect(l.brokers.listening(ben.page)).toBe(0);
  });

  it('entering twice in a row is entering once: after leaving, nothing listens to the room any more', async () => {
    const l = new Lesson();
    const ana = l.arrive('Ana', { fresh: true });
    await pass(200);
    const [first, second] = await Promise.all([ana.enter(), ana.enter()]);
    expect([first, second]).toEqual([false, true]);
    await pass(500);
    expect(l.brokers.listening(ana.page)).toBe(BROKERS.length);
    ana.leave();
    await pass(500);
    expect(l.brokers.listening(ana.page)).toBe(0);
  });

  it('two people arriving at the same moment are connected to each other as fast as to the one inside', async () => {
    const l = new Lesson();
    await l.enter('Ana', { fresh: true });
    await pass(1000);
    const [ben, cleo] = [l.arrive('Ben'), l.arrive('Cleo')];
    await pass(200);
    await Promise.all([ben.enter(), cleo.enter()]);
    expect(await l.until(() => l.whole())).toBeLessThanOrEqual(2000);
  });

  it('a first connection that hangs: reloading the page helps at once', async () => {
    const l = new Lesson();
    const ana = await l.enter('Ana', { fresh: true });
    l.paths.blocked = true;
    const ben = await l.enter('Ben');
    await pass(3000);
    expect(ana.screen).toBe('in: Ben connecting');
    l.paths.blocked = false;
    // (its goodbye does not get out: a page that is closing often has no time for it)
    const back = await ben.reload(false);
    expect(await l.until(() => back.sees('Ana') && ana.sees('Ben'))).toBeLessThanOrEqual(1500);
  });

  it('the one who opened the room is gone without a word: whoever comes next still finds the others', async () => {
    const l = new Lesson();
    const { ana, ben } = await pair(l);
    ana.vanish();
    l.people.delete('Ana');
    await pass(8000);
    expect(ben.screen).toBe('in: Ana reconnecting');
    // their battery ran out, and they come back from their phone
    const phone = await l.enter('Ana’s phone');
    expect(await l.until(() => phone.views.some((v) => v.id === 'Ben' && v.link === 'connected'))).toBeLessThan(2000);
    // and are not shown the laptop that is not there
    expect(phone.screen).toBe('in: Ben connected');
    await l.until(() => l.whole(), 60_000);
  });
});

describe('a full room', () => {
  it('says so even to someone who was too slow to be told in time, and took the room for empty', async () => {
    const l = new Lesson();
    const { ana } = await pair(l, 2);
    l.brokers.latency = 1800;
    const cleo = l.arrive('Cleo', { limit: 2 });
    await pass(4000);
    await cleo.enter();
    await pass(3300);
    expect(cleo.screen).toBe('in: nobody');
    await l.until(() => cleo.room.phase === 'knocking');
    expect(cleo.room.state.peek()).toEqual({ at: 'knocking', reason: 'full' });
    expect(ana.news).toContain('Cleo knocks');
  });

  it('opens to whoever waits outside once everyone inside has left, two of them together', async () => {
    const l = new Lesson();
    const { ana, ben } = await pair(l, 2);
    const cleo = await l.enter('Cleo', { limit: 2 });
    const dan = await l.enter('Dan', { limit: 2 });
    await l.until(() => cleo.room.phase === 'knocking' && dan.room.phase === 'knocking');
    await pass(20_000);
    // as long as someone inside answers, they wait
    expect([cleo.room.phase, dan.room.phase]).toEqual(['knocking', 'knocking']);
    for (const p of [ana, ben]) {
      p.leave();
      l.people.delete(p.name);
    }
    await l.until(() => l.whole(), 25_000);
  });
});

describe('interruptions', () => {
  it('a short one is over by itself, and nothing is sent a second time', async () => {
    const l = new Lesson();
    const { ana, ben } = await pair(l);
    for (let i = 0; i < 3; i++) {
      ben.page.online = false;
      await l.until(() => ana.screen === 'in: Ben reconnecting');
      ben.page.online = true;
      await l.until(() => l.whole());
      await pass(5000);
    }
    // the chat so far, the shared track, the score: sent when we introduce ourselves
    expect([ana.introductions, ben.introductions]).toEqual([1, 1]);
    expect(ana.news).toEqual(['Ben joined']);
  });

  it('another network: repaired over new paths, as the same connection', async () => {
    const l = new Lesson();
    const { ana, ben } = await pair(l);
    l.paths.move(ben.page);
    await l.until(() => ana.screen === 'in: Ben reconnecting');
    await l.until(() => l.whole());
    expect(l.paths.all).toHaveLength(2);
    expect(ana.introductions).toBe(1);
  });

  it('another network that nobody told the page about: its brokers are found dead when they are needed', async () => {
    const l = new Lesson();
    const { ana, ben } = await pair(l);
    await pass(12_000);
    l.paths.move(ben.page);
    l.brokers.lose(ben.page);
    await l.until(() => ana.screen === 'in: Ben reconnecting');
    // (what repairs the connection goes through the brokers: they used to be given up after half a minute only,
    // about when the connection itself was)
    expect(await l.until(() => l.whole(), 40_000)).toBeLessThanOrEqual(12_000);
    expect(ana.news).toEqual(['Ben joined']);
  });

  it('one that ends by itself while it is being repaired does not get in the way of the next repair', async () => {
    const l = new Lesson();
    const { ana, ben } = await pair(l);
    l.brokers.lose(ben.page);
    ben.page.online = false;
    // both sides offer new paths by now, and nothing gets through
    await pass(8000);
    ben.page.online = true;
    await l.until(() => l.whole());
    await pass(60_000);
    // that repair is finished all the same (left half done, it would offer the next one paths long gone)
    expect(l.paths.all.map((c) => c.signalingState)).toEqual(['stable', 'stable']);
    l.paths.move(ben.page);
    await l.until(() => ana.screen === 'in: Ben reconnecting');
    expect(await l.until(() => l.whole(), 40_000)).toBeLessThanOrEqual(8000);
    expect(l.paths.all).toHaveLength(2);
  });

  it('a reload: back in a moment, nobody told', async () => {
    const l = new Lesson();
    const { ana, ben } = await pair(l);
    await ben.reload();
    expect(await l.until(() => l.whole())).toBeLessThanOrEqual(1000);
    await pass(10_000);
    expect(ana.news).toEqual(['Ben joined']);
  });

  it('a reload among three, with slow brokers and several answers to it, is one reload', async () => {
    const l = new Lesson();
    const { ben } = await pair(l);
    await l.enter('Cleo');
    await l.until(() => l.whole());
    l.brokers.latency = 500;
    const before = l.paths.all.length;
    await ben.reload(false);
    await l.until(() => l.whole());
    await pass(10_000);
    expect(l.whole()).toBe(true);
    // one new connection to each of the two others, at both ends
    expect(l.paths.all).toHaveLength(before + 4);
  });
});

describe('back after a while', () => {
  it('a laptop that slept a minute: connected again within seconds, though it still believes it was all along', async () => {
    const l = new Lesson();
    const { ana, ben } = await pair(l);
    ben.sleep();
    await l.until(() => ana.screen === 'in: nobody', 60_000);
    await pass(10_000);
    expect(ben.parts.links()[0].healthy()).toBe(true);
    ben.wake();
    expect(await l.until(() => l.whole())).toBeLessThanOrEqual(1500);
  });

  it('the same when nothing tells the page that it slept', async () => {
    const l = new Lesson();
    const { ana, ben } = await pair(l);
    ben.sleep();
    await l.until(() => ana.screen === 'in: nobody', 60_000);
    await pass(10_000);
    ben.wake(0);
    // (the browser needs its five seconds of silence to notice)
    await l.until(() => l.whole(), 12_000);
  });

  it('a working connection is left alone, however quiet it is (muted, no pictures, both pages hidden)', async () => {
    const l = new Lesson();
    const { ana, ben } = await pair(l);
    const link = ben.parts.links()[0];
    await pass(10 * 60_000);
    ben.back(10 * 60_000);
    ana.back(10 * 60_000);
    await pass(10_000);
    expect(ben.parts.links()).toEqual([link]);
    expect(l.paths.all).toHaveLength(2);
    expect([ana.introductions, ben.introductions]).toEqual([1, 1]);
    expect(ana.news).toEqual(['Ben joined']);
  });

  it('a phone that says twice that it is back makes one new connection, not two', async () => {
    const l = new Lesson();
    const { ben } = await pair(l);
    l.paths.move(ben.page);
    await l.until(() => ben.screen === 'in: Ana reconnecting');
    l.brokers.latency = 200;
    const before = l.paths.all.length;
    ben.back(60_000);
    await pass(400); // (the first look is over, its new connection under way)
    ben.back(60_000);
    await l.until(() => l.whole());
    await pass(5000);
    expect(l.whole()).toBe(true);
    expect(l.paths.all.length - before).toBe(2);
  });

  it('a look at another app while a connection is being made does not start it over', async () => {
    const l = new Lesson();
    await l.enter('Ana', { fresh: true });
    l.paths.blocked = true;
    const ben = await l.enter('Ben');
    await l.until(() => ben.parts.links().length === 1);
    const link = ben.parts.links()[0];
    await pass(1000);
    ben.back(4000);
    await pass(6000);
    expect(ben.parts.links()).toEqual([link]);
    l.paths.blocked = false;
    await l.until(() => l.whole());
  });
});

describe('the brokers', () => {
  it('a teacher waiting with another tab in front (timers once a minute) can be found the whole time', async () => {
    const l = new Lesson();
    const ana = l.arrive('Ana', { fresh: true });
    ana.page.slow = true;
    await pass(200);
    await ana.enter();
    let fewest = BROKERS.length;
    await pass(1000);
    for (let s = 0; s < 600; s++) {
      await pass(1000);
      fewest = Math.min(fewest, l.brokers.listening(ana.page));
    }
    expect(fewest).toBe(BROKERS.length);
  });

  it('one that is blocked is tried now and then, however often the page comes back to the front', async () => {
    const l = new Lesson();
    l.brokers.blocked.add(BROKERS[1]);
    const ana = await l.enter('Ana', { fresh: true });
    for (let i = 0; i < 40; i++) {
      ana.back(4000);
      await pass(1000);
    }
    const before = l.brokers.attempts;
    await pass(5 * 60_000);
    // once every half minute at the most, after the first quicker ones
    expect(l.brokers.attempts - before).toBeLessThanOrEqual(15);
    // and when it is not blocked any more, it is used
    l.brokers.blocked.clear();
    await pass(31_000);
    expect(l.brokers.listening(ana.page)).toBe(BROKERS.length);
  });
});

// Three people, and one thing after another going wrong in random order. However it went, a few seconds after it
// stops everyone is connected to everyone again, once, and nobody else is on screen. A sequence that fails: its seed
// is in the test's name, and the message has everyone's screen and what happened last.
describe('anything, in any order', () => {
  const NAMES = ['Ana', 'Ben', 'Cleo'];
  // (more of them, after a change to this code: SEQUENCES=2000 npx vitest run tests/unit/lesson.test.ts)
  const sequences = Number(process.env.SEQUENCES ?? 40);
  for (let seed = 1; seed <= sequences; seed++)
    it(`sequence ${seed}`, async () => {
      const l = new Lesson(seed);
      const random = seeded(seed * 7919);
      const upTo = (n: number) => Math.floor(random() * n);
      l.brokers.latency = 20 + upTo(150);
      l.paths.latency = 10 + upTo(100);
      // with room for exactly these three, or for anyone
      const limit = random() < 0.5 ? 3 : undefined;
      await l.enter(NAMES[0], { fresh: true, limit });
      await pass(upTo(2000));
      await l.enter(NAMES[1], { limit });
      await pass(upTo(2000));
      await l.enter(NAMES[2], { limit });
      await pass(upTo(5000));
      const things: [string, (p: Person) => unknown][] = [
        ['reloads', (p) => p.reload(true)],
        ['crashes and reloads', (p) => p.reload(false)],
        [
          'leaves and comes back',
          async (p) => {
            p.leave();
            await pass(upTo(3000));
            await p.enter();
          },
        ],
        [
          'sleeps',
          async (p) => {
            p.sleep();
            await pass(3000 + upTo(70_000));
            p.wake(upTo(3));
          },
        ],
        [
          'is offline',
          async (p) => {
            p.page.online = false;
            await pass(upTo(20_000));
            p.page.online = true;
          },
        ],
        [
          'changes networks',
          (p) => {
            l.paths.move(p.page);
            l.brokers.lose(p.page);
            // (most browsers notice, and say "online")
            if (random() < 0.7) p.page.run(() => p.relay.kick(true));
          },
        ],
        ['loses the brokers', (p) => l.brokers.drop(p.page)],
        ['switches apps', (p) => p.back(3000 + upTo(30_000))],
      ];
      for (let i = 0; i < 6; i++) {
        const [what, happens] = things[upTo(things.length)];
        const p = l.people.get(NAMES[upTo(NAMES.length)])!;
        l.log('***', p.name, what);
        await happens(p);
        await pass(upTo(6000));
      }
      l.log('*** quiet');
      // (what broke last takes a few seconds to be noticed: a connection 5 s, a broker's half a minute)
      await pass(8000);
      await l.until(() => l.whole(), 30_000);
      await pass(20_000);
      expect(l.whole(), l.describe()).toBe(true);
      for (const p of l.people.values()) {
        expect(p.room.phase).toBe('in');
        expect(l.brokers.listening(p.page), `${p.name}\n${l.describe()}`).toBe(BROKERS.length);
        expect(l.paths.of(p.page)).toHaveLength(2);
      }
    });
});
