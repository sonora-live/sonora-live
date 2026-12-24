// Who is in the room, who is at its door, and that nobody stays in a half of it: whole lessons (support/app.ts) in
// which people drop out, come back, reload and knock at the worst moments.

import { afterEach, describe, expect, it } from 'vitest';
import type { Settings } from '../../src/app/settings.ts';
import { newRoomCode } from '../../src/net/code.ts';
import { App, type Visitor } from './support/app.ts';
import { pass, seeded } from './support/pages.ts';

afterEach(() => App.over());

/** Someone presses Enter, whatever comes of it. */
async function comes(app: App, name: string, code: string, settings: Partial<Settings> = {}): Promise<Visitor> {
  const v = await app.open(name, code, settings);
  void v.do((s) => s.enter());
  return v;
}

async function pair(app: App, settings: Partial<Settings> = {}): Promise<[Visitor, Visitor]> {
  const ana = await app.enter('Ana', '', settings);
  await pass(1000);
  const ben = await app.enter('Ben', ana.code, settings);
  await app.until(() => app.whole());
  return [ana, ben];
}

const inside = (v: Visitor) => v.session.phase.peek() === 'room' && v.session.roomPhase.peek() === 'in';
/** the room as each of them sees it: everyone inside is connected to everyone inside, and to nobody else */
const oneRoom = (all: Visitor[]) => {
  const names = all.filter(inside).map((v) => v.name);
  const alone = (v: Visitor) => !v.session.peers.peek().some((p) => p.link === 'connected');
  return all.every((v) => (inside(v) ? v.sees(...names.filter((n) => n !== v.name)) : alone(v)));
};

describe('a room for two', () => {
  it('has no place for a third who comes while the second is connecting', async () => {
    for (let after = 0; after < 900; after += 60) {
      const app = new App();
      app.brokers.latency = 40;
      app.paths.latency = 80;
      const ana = await app.enter('Ana');
      await pass(1000);
      const ben = await comes(app, 'Ben', ana.code);
      await pass(after);
      const cleo = await comes(app, 'Cleo', ana.code);
      await pass(6000);
      expect(inside(cleo), `${after} ms after\n${app.describe()}`).toBe(false);
      expect(ana.sees('Ben') && ben.sees('Ana'), app.describe()).toBe(true);
      App.over();
    }
  });

  it('nor for someone at its door when the teacher reloads the page', async () => {
    for (let phase = 1000; phase < 1800; phase += 20) {
      const app = new App();
      app.brokers.latency = 100;
      app.paths.latency = 60;
      const [ana] = await pair(app);
      const cleo = await comes(app, 'Cleo', ana.code);
      await pass(6000 + phase);
      expect(cleo.session.roomPhase.peek()).toBe('knocking');
      await ana.reload();
      await pass(8000);
      expect(cleo.screen, `${phase} ms\n${app.describe()}`).toBe('room, knocking: nobody');
      App.over();
    }
  });

  it('someone who slept through it is at its door too, and lets nobody else in as if it were theirs', async () => {
    for (let phase = 0; phase < 3000; phase += 250) {
      const app = new App();
      const [ana, ben] = await pair(app);
      // the first student closes the laptop; the next one comes, and one more waits at the door
      const nap = ben.sleep(5 * 60_000);
      await pass(65_000);
      const cleo = await comes(app, 'Cleo', ana.code);
      await pass(100_000 + phase);
      expect(ana.sees('Cleo')).toBe(true);
      const dan = await comes(app, 'Dan', ana.code);
      await nap;
      await pass(60_000);
      expect(ana.sees('Cleo') && cleo.sees('Ana'), app.describe()).toBe(true);
      expect([ben.screen, dan.screen], app.describe()).toEqual(['room, knocking: nobody', 'room, knocking: nobody']);
      App.over();
    }
  });

  it('someone who was let in, and drops out on the way while it becomes one for two: inside or at the door, not half', async () => {
    for (let i = 0; i < 40; i++) {
      const [after, away] = [Math.floor(i / 10) * 200, 2000 + (i % 10) * 2000];
      const app = new App();
      app.brokers.latency = 100;
      app.paths.latency = 200;
      const [ana, ben] = await pair(app, { roomLimit: 3 });
      const cleo = await comes(app, 'Cleo', ana.code);
      await pass(after);
      cleo.page.online = false;
      ana.do((s) => s.setPolicy({ locked: true, limit: 2 }));
      await pass(away);
      cleo.page.online = true;
      cleo.tell('window', 'online');
      // (it took 25 s of "connecting" when the ones inside had let her in, and then refused her connections)
      await app.until(() => cleo.session.roomPhase.peek() === 'knocking' || cleo.sees('Ana', 'Ben'), 15_000);
      expect(oneRoom([ana, ben, cleo]), `${after} ms after, for ${away} ms\n${app.describe()}`).toBe(true);
      expect(inside(ana) && inside(ben)).toBe(true);
      App.over();
    }
  });

  it('two halves of it, one with a page of the release before: whoever gave way does not go back and forth', async () => {
    const app = new App();
    const [ana, ben] = await pair(app);
    // (back from a long sleep, that release does not ask who is here, does not hear them say it, and stays)
    const { room } = ben.session as unknown as { room: { phase: string; lost(): void; knock(why: string): void } };
    const knock = room.knock.bind(room);
    Object.assign(room, { lost() {}, onHere() {}, knock: (why: string) => room.phase !== 'in' && knock(why) });
    const nap = ben.sleep(5 * 60_000);
    await pass(65_000);
    const cleo = await comes(app, 'Cleo', ana.code);
    await pass(100_000);
    const dan = await comes(app, 'Dan', ana.code);
    await nap;
    await pass(5 * 60_000);
    expect(ana.sees('Cleo') && cleo.sees('Ana'), app.describe()).toBe(true);
    expect(dan.session.roomPhase.peek(), app.describe()).toBe('knocking');
    expect(app.paths.all.filter((c) => c.page === dan.page).length, app.describe()).toBeLessThan(4);
  });

  it('is open at once to the next student when the last one said goodbye', async () => {
    const app = new App();
    const [ana, ben] = await pair(app);
    ben.do((s) => s.leave());
    app.people.delete('Ben');
    await pass(300);
    const cleo = await comes(app, 'Cleo', ana.code);
    expect(await app.until(() => ana.sees('Cleo') && cleo.sees('Ana'))).toBeLessThan(1500);
  });
});

describe('at the door', () => {
  it('whoever gives up takes their card away, and nobody else gets in through it', async () => {
    const app = new App();
    const [ana] = await pair(app);
    const cleo = await comes(app, 'Cleo', ana.code);
    const knocks = () => ana.session.knocks.peek().length;
    await app.until(() => knocks() === 1, 20_000);
    cleo.do((s) => s.leave());
    await pass(1000);
    expect(knocks()).toBe(0);
    // (and is there again at once when they come back)
    cleo.comeBack();
    await app.until(() => knocks() === 1, 5000);
    await cleo.reload();
    await app.until(() => knocks() === 1, 5000);
  });

  const knocks = (v: Visitor) => v.session.knocks.peek();
  const named = (v: Visitor, name: string) => knocks(v).find((k) => k.name === name)!;

  it('“Let in” lets in the one it was said of, not whoever knocks next', async () => {
    for (let i = 0; i < 20; i++) {
      const app = new App(i + 1);
      const [ana, ben] = await pair(app);
      const cleo = await comes(app, 'Cleo', ana.code);
      await pass(i * 130);
      const dan = await comes(app, 'Dan', ana.code);
      await app.until(() => knocks(ana).length === 2, 20_000);
      // (said by either of them: Ana answers newcomers, Ben does not)
      const who = i % 2 ? ben : ana;
      await app.until(() => knocks(who).length === 2, 20_000);
      who.do((s) => s.dismissKnock(named(who, 'Dan')));
      await pass(1000 + i * 110);
      who.do((s) => s.letIn(named(who, 'Cleo')));
      await pass(6000);
      expect([cleo, dan].map(inside), app.describe()).toEqual([true, false]);
      App.over();
    }
  });

  it('a browser that crashed: whoever opens the link again in a new tab is back in their lesson, not at the door', async () => {
    for (const who of ['Ben', 'Ana']) {
      const app = new App();
      const [ana, ben] = await pair(app);
      await pass(3000);
      const [gone, stays] = who === 'Ben' ? [ben, ana] : [ana, ben];
      gone.close(true);
      app.people.delete(who);
      // (what a browser needs to start again, and one to find the link)
      await pass(12_000);
      const back = await app.again(`${who} again`, gone);
      await app.until(() => inside(back), 8000);
      expect(inside(back), app.describe()).toBe(true);
      expect(knocks(stays)).toEqual([]);
      // the tab that is gone is not shown beside them, to either side
      await app.until(() => stays.sees(who) && back.sees(stays.name), 5000);
      expect(stays.sees(who) && back.sees(stays.name), app.describe()).toBe(true);
      // (as after a reload: nobody has left, nobody has come)
      await pass(5000);
      expect(stays.chat.filter((x) => x.startsWith(who))).toEqual([`${who} (Musician) joined the lesson`]);
      // and it is their place, not one more: a stranger still knocks
      const eva = await comes(app, 'Eva', stays.code);
      await pass(10_000);
      expect(inside(eva)).toBe(false);
      App.over();
    }
  });

  it('a second tab of someone who is here takes a place like anybody', async () => {
    const app = new App();
    const [ana, ben] = await pair(app);
    await pass(3000);
    const twice = await app.again('Ben again', ben);
    await pass(10_000);
    expect(inside(twice)).toBe(false);
    expect(knocks(ana).length).toBe(1);
  });

  it('a second tab does not slip in while the first is out of touch for a moment, and nobody is here twice', async () => {
    for (const what of ['his network changes', 'her network changes', 'the way breaks for some seconds']) {
      const app = new App();
      const [ana, ben] = await pair(app);
      await pass(3000);
      const twice = await app.again('Ben again', ben);
      await pass(10_000);
      ana.do((s) => knocks(ana).forEach((k) => s.dismissKnock(k)));
      await pass(5 * 60_000);
      if (what === 'the way breaks for some seconds') {
        app.paths.blocked = true;
        await pass(9000);
        app.paths.blocked = false;
      } else app.paths.move((what === 'his network changes' ? ben : ana).page);
      await pass(60_000);
      const at = `${what}\n${app.describe()}`;
      expect(inside(twice), at).toBe(false);
      expect(ana.sees('Ben') && ben.sees('Ana'), at).toBe(true);
      App.over();
    }
  });

  it('impatient: the link opened again while the first tab goes over to the phone’s network', async () => {
    for (const away of [6000, 12_000, 20_000])
      for (const early of [2000, 0, -1000, -2000]) {
        const app = new App();
        const [ana, ben] = await pair(app);
        await pass(30_000);
        ben.page.online = false;
        await pass(away - Math.max(0, early));
        const back = () => {
          ben.page.online = true;
          app.paths.move(ben.page);
          app.brokers.lose(ben.page);
          ben.tell('window', 'online');
        };
        if (early < 0) back();
        await pass(Math.max(0, -early));
        const twice = await app.again('Ben again', ben);
        await pass(Math.max(0, early));
        if (early >= 0) back();
        await pass(70_000);
        const at = `gone ${away} ms, opened ${early} ms before he was back\n${app.describe()}`;
        expect(inside(twice), at).toBe(false);
        expect(inside(ben) && ana.sees('Ben'), at).toBe(true);
        App.over();
      }
  });

  it('two let in one right after the other both come in', async () => {
    for (const gap of [300, 500, 1000, 2000, 3000]) {
      const app = new App();
      const [ana] = await pair(app);
      await comes(app, 'Cleo', ana.code);
      await comes(app, 'Dan', ana.code);
      await app.until(() => knocks(ana).length === 2, 20_000);
      for (const k of [...knocks(ana)]) {
        ana.do((s) => s.letIn(k));
        await pass(gap);
      }
      await app.until(() => app.whole(), 8000);
      expect(ana.session.policy.peek().limit).toBe(4);
      App.over();
    }
  });

  it('two people let in at the same moment, one by each of those inside: both come in at once, and nobody is asked again', async () => {
    for (let i = 0; i < 12; i++) {
      const app = new App(i + 1);
      const [ana, ben] = await pair(app);
      const cleo = await comes(app, 'Cleo', ana.code);
      const dan = await comes(app, 'Dan', ana.code);
      await app.until(() => knocks(ana).length === 2 && knocks(ben).length === 2, 20_000);
      const [first, second] = i % 2 ? [ana, ben] : [ben, ana];
      first.do((s) => s.letIn(named(first, 'Cleo')));
      await pass(i % 3 ? 10 : 0);
      second.do((s) => s.letIn(named(second, 'Dan')));
      await app.until(() => app.whole(), 8000);
      expect([cleo, dan].map(inside), app.describe()).toEqual([true, true]);
      expect([ana, ben].map((v) => v.session.policy.peek().limit)).toEqual([4, 4]);
      expect([...knocks(ana), ...knocks(ben)]).toEqual([]);
      App.over();
    }
  });

  it('someone let in who has gone keeps nobody else out for long', async () => {
    const app = new App();
    const [ana] = await pair(app);
    const cleo = await comes(app, 'Cleo', ana.code);
    await app.until(() => knocks(ana).length === 1, 20_000);
    cleo.close(true);
    app.people.delete('Cleo');
    ana.do((s) => s.letIn(named(ana, 'Cleo')));
    const dan = await comes(app, 'Dan', ana.code);
    await app.until(() => inside(dan) && app.whole(), 30_000);
  });

  it('of one half of a room, after two halves met: let in one after the other, they come in at once', async () => {
    const app = new App();
    const ana = await app.enter('Ana', '', { roomLimit: 4 });
    const cleo = await app.enter('Cleo', ana.code, { roomLimit: 4 });
    await pass(1000);
    const dan = await app.enter('Dan', ana.code, { roomLimit: 4 });
    const ben = await app.enter('Ben', ana.code, { roomLimit: 4 });
    await app.until(() => app.whole());
    await ana.reload();
    await pass(5000);
    for (const v of [ana, ben, cleo, dan]) {
      v.page.lan = v === ana || v === ben ? 'one' : 'two';
      v.page.online = false;
    }
    await pass(60_000);
    ana.do((s) => s.setPolicy({ locked: true, limit: 2 }));
    for (const v of [ana, ben, cleo, dan]) {
      v.page.online = true;
      v.tell('window', 'online');
      if (v === ben) await pass(3000);
    }
    await app.until(() => knocks(ana).length === 2, 60_000);
    ana.do((s) => s.letIn(named(ana, 'Cleo')));
    await pass(6000);
    ana.do((s) => s.letIn(named(ana, 'Dan')));
    // (Cleo has been here longest, and answers now: Dan took her for one of those left behind)
    await app.until(() => app.whole(), 5000);
  });
});

describe('the host', () => {
  const rules = (v: Visitor) => {
    const { host, controls, limit } = v.session.policy.peek();
    return { host, controls, limit };
  };

  it('stays the host when they reload, or their browser crashed, after the student came in anew without them', async () => {
    for (const crash of [false, true])
      for (const controls of [true, false]) {
        const app = new App();
        const [ana, ben] = await pair(app);
        const host = ana.session.selfId;
        ana.do((s) => s.setPolicy({ locked: true, limit: 3, controls }));
        await pass(3000);
        ana.page.online = false;
        await pass(6000);
        ben.do((s) => s.leave());
        await pass(1000);
        ben.comeBack();
        await pass(12_000);
        await ana.reload(crash);
        await pass(30_000);
        expect(app.whole(), app.describe()).toBe(true);
        for (const v of [ana, ben]) expect(rules(v), app.describe()).toEqual({ host, controls, limit: 3 });
        App.over();
      }
  });

  it('is never shut out of their own lesson by someone who took their place while they were out of touch', async () => {
    // (several seeds: in what order the messages of all three arrive decides who learns what first)
    for (const [leaves, away, seed] of [false, true].flatMap((l) =>
      [20_000, 50_000, 70_000].flatMap((a) => [1, 2, 3, 4].map((s) => [l, a, s] as const)),
    )) {
      const app = new App(seed);
      const [ana, ben] = await pair(app);
      const host = ana.session.selfId;
      // (the next student is early, and waits at the door)
      const cleo = await comes(app, 'Cleo', ana.code);
      await pass(5000);
      ana.page.online = false;
      if (leaves) {
        await pass(8000);
        ben.do((s) => s.leave());
        await pass(1500);
        ben.comeBack();
      }
      await pass(away - (leaves ? 9500 : 0));
      ana.page.online = true;
      ana.tell('window', 'online');
      await pass(30_000);
      const at = `he left: ${leaves}, she was away for ${away} ms, seed ${seed}\n${app.describe()}`;
      expect(inside(ana) && inside(ben) && oneRoom([ana, ben, cleo]), at).toBe(true);
      for (const v of [ana, ben]) expect(rules(v).host, at).toBe(host);
      App.over();
    }
  });

  // (the teacher has one link for all lessons, the student was there first and is the host)
  const standing = async (app: App) => {
    const tea = await app.open('Teacher', newRoomCode());
    const anna = await app.enter('Anna', tea.code);
    await pass(20_000);
    void tea.do((s) => s.enter());
    await app.until(() => app.whole());
    expect(anna.session.isHost.peek()).toBe(true);
    await pass(60_000);
    return { tea, anna };
  };

  it('of the lesson before does not walk into the next one: they pressed Leave, or shut the laptop', async () => {
    for (const how of ['Leave', 'laptop']) {
      const app = new App();
      const { tea, anna } = await standing(app);
      if (how === 'Leave') anna.do((s) => s.leave());
      else {
        anna.hide();
        anna.page.sleep();
      }
      await pass(120_000);
      const bob = await app.enter('Bob', tea.code);
      await app.until(() => tea.sees('Bob') && bob.sees('Teacher'), 30_000);
      await pass(how === 'Leave' ? 30_000 : 240_000);
      if (how === 'Leave') anna.comeBack();
      else {
        anna.page.wake();
        anna.back();
        // (nobody notices)
        for (let s = 0; s < 45; s++) {
          await pass(1000);
          expect(bob.sees('Teacher') && tea.sees('Bob'), app.describe()).toBe(true);
        }
      }
      await pass(30_000);
      expect(inside(bob) && inside(tea) && oneRoom([tea, bob, anna]), `${how}\n${app.describe()}`).toBe(true);
      expect(inside(anna), how).toBe(false);
      expect(tea.session.knocks.peek().map((k) => k.name)).toEqual(['Anna']);
      App.over();
    }
  });

  it('who left, and waits at the door of the full room, comes in when it is opened, and it stays open', async () => {
    const app = new App();
    const [ana, ben] = await pair(app);
    ana.do((s) => s.setPolicy({ locked: true, limit: 2, controls: true }));
    await pass(1000);
    ana.do((s) => s.leave());
    await pass(3000);
    const cleo = await app.enter('Cleo', ana.code);
    await app.until(() => ben.sees('Cleo'));
    ana.comeBack();
    const dan = await comes(app, 'Dan', ana.code);
    await app.until(() => cleo.session.knocks.peek().length === 2, 20_000);
    ben.do((s) => s.setPolicy({ locked: false, limit: 12 }));
    await app.until(() => app.whole(), 20_000);
    await pass(10_000);
    for (const v of [ana, ben, cleo, dan])
      expect(v.session.policy.peek(), app.describe()).toMatchObject({ locked: false, host: ana.session.selfId });
  });

  it('of yesterday’s lesson, whose laptop slept since, is a guest in today’s', async () => {
    const app = new App();
    const { tea, anna } = await standing(app);
    anna.hide();
    anna.page.sleep();
    await pass(120_000);
    tea.do((s) => s.leave());
    await pass(16 * 3600_000);
    tea.comeBack();
    await pass(20_000);
    const bob = await app.enter('Bob', tea.code);
    await app.until(() => tea.sees('Bob') && bob.sees('Teacher'), 30_000);
    tea.do((s) => s.setPolicy({ locked: true, limit: 4, controls: true }));
    await pass(10_000);
    const now = rules(tea);
    expect(now).toEqual({ host: tea.session.selfId, controls: true, limit: 4 });
    anna.page.wake();
    anna.back();
    await app.until(() => app.whole(), 60_000);
    await pass(10_000);
    for (const v of [tea, bob, anna]) expect(rules(v), app.describe()).toEqual(now);
  });

  it('what they set while the student was out of reach holds when the student is back', async () => {
    for (const crash of [false, true])
      for (const away of [20_000, 40_000, 70_000]) {
        const app = new App();
        const [ana, ben] = await pair(app);
        await pass(3000);
        ben.page.online = false;
        await pass(5000);
        await ana.reload(crash);
        await pass(8000);
        ana.do((s) => s.setPolicy({ locked: true, limit: 4, controls: true }));
        await pass(away - 13_000);
        ben.page.online = true;
        ben.tell('window', 'online');
        await pass(40_000);
        expect(app.whole(), app.describe()).toBe(true);
        for (const v of [ana, ben])
          expect(rules(v), app.describe()).toEqual({ host: ana.session.selfId, controls: true, limit: 4 });
        App.over();
      }
  });

  it('who took the controls while someone was out of reach is not said to have given them back', async () => {
    const app = new App();
    const ana = await app.enter('Ana', '', { roomLimit: 4 });
    const cleo = await app.enter('Cleo', ana.code);
    const ben = await app.enter('Ben', ana.code);
    await app.until(() => app.whole());
    // Ben and Cleo are in one house, whose way out is gone for him
    ben.page.lan = cleo.page.lan = 'home';
    await pass(4000);
    ben.page.online = false;
    await pass(14_000);
    ana.do((s) => s.setPolicy({ locked: true, limit: 4, controls: true }));
    await pass(12_000);
    const seen: boolean[] = [];
    ben.session.policy.subscribe((p) => void seen.push(p.controls));
    ben.page.online = true;
    ben.tell('window', 'online');
    await pass(20_000);
    expect(app.whole(), app.describe()).toBe(true);
    expect(seen.at(-1)).toBe(true);
    expect(seen.lastIndexOf(false), 'free again, after they were taken').toBeLessThanOrEqual(seen.indexOf(true));
  });

  it('stays the host when the student leaves and comes back while their internet is gone', async () => {
    for (const held of [true, false])
      for (let i = 0; i < 24; i++) {
        const [gone, leaves] = [8000 + 4000 * (i >> 1), i % 2 ? 6000 : 4000 * (i >> 1) + 5000];
        const app = new App();
        app.brokers.latency = 60;
        app.paths.latency = 40;
        const [ana, ben] = await pair(app);
        await pass(3000);
        if (held) ana.do((s) => s.setPolicy({ ...s.policy.peek(), controls: true }));
        await pass(3000);
        ana.page.online = false;
        await pass(leaves);
        ben.do((s) => s.leave());
        await pass(1000);
        ben.comeBack();
        await pass(Math.max(0, gone - leaves - 1000));
        ana.page.online = true;
        ana.tell('window', 'online');
        await pass(60_000);
        const at = `gone for ${gone} ms, he left after ${leaves}\n${app.describe()}`;
        expect(app.whole(), at).toBe(true);
        const rules = [ana, ben].map((v) => v.session.policy.peek());
        expect(
          rules.map((p) => [p.host, p.controls]),
          at,
        ).toEqual(rules.map(() => [ana.session.selfId, held]));
        App.over();
      }
  });

  it('back from half an hour with the laptop shut does not put the old limit back', async () => {
    for (const minutes of [10, 25]) {
      const app = new App();
      const [ana, ben] = await pair(app);
      await pass(60_000);
      const nap = ana.sleep(minutes * 60_000);
      await pass(120_000);
      ben.do((s) => s.setPolicy({ locked: false, limit: 12 }));
      const cleo = await app.enter('Cleo', ana.code);
      await nap;
      await app.until(() => app.whole(), 60_000);
      await pass(20_000);
      for (const v of [ana, ben, cleo])
        expect(v.session.policy.peek(), `${minutes} min\n${app.describe()}`).toMatchObject({
          locked: false,
          host: ana.session.selfId,
        });
      // still their lesson: a dropout does not shut them out of it
      expect(ana.session.policy.peek().opened).toBeGreaterThan(0);
      App.over();
    }
  });

  it('whoever was let in during such an absence is still in the lesson after a dropout of their own', async () => {
    for (const seed of [1, 2, 3]) {
      const app = new App(seed);
      const small = { roomLimit: 3 };
      const ana = await app.enter('Ana', '', small);
      const ben = await app.enter('Ben', ana.code, small);
      await app.enter('Cleo', ana.code, small);
      await app.until(() => app.whole(), 30_000);
      await pass(60_000);
      const nap = ana.sleep(25 * 60_000);
      await pass(120_000);
      ben.do((s) => s.setPolicy({ locked: true, limit: 4 }));
      const dan = await app.enter('Dan', ana.code, small);
      await nap;
      await app.until(() => app.whole(), 60_000);
      await pass(20_000);
      await dan.sleep(120_000);
      await app.until(() => app.whole(), 120_000);
      expect(inside(dan), app.describe()).toBe(true);
      expect(ana.session.policy.peek()).toMatchObject({ limit: 4, host: ana.session.selfId });
      App.over();
    }
  });

  it('knows the limit someone set while they were out of reach, even when that person has left since', async () => {
    const app = new App();
    const [ana, ben] = await pair(app, { roomLimit: 3 });
    const cleo = await comes(app, 'Cleo', ana.code);
    await app.until(() => app.whole());
    await pass(3000);
    ana.page.online = false;
    await pass(1000);
    ben.do((s) => s.setPolicy({ locked: false, limit: 12 }));
    await pass(1000);
    ben.do((s) => s.leave());
    app.people.delete('Ben');
    await pass(2000);
    ana.page.online = true;
    ana.tell('window', 'online');
    await app.until(() => ana.sees('Cleo') && cleo.sees('Ana'), 90_000);
    await pass(15_000);
    expect(cleo.session.policy.peek().locked).toBe(false);
    expect(ana.session.policy.peek(), app.describe()).toEqual(cleo.session.policy.peek());
  });
});

describe('a room in two halves', () => {
  /** Two at a school, two elsewhere, and the school’s internet is gone for two minutes: each half goes on. */
  async function split(app: App, limit: number): Promise<Visitor[]> {
    const ana = await app.enter('Ana', '', { roomLimit: limit });
    const all = [ana];
    for (const name of ['Ben', 'Cleo', 'Dan']) all.push(await app.enter(name, ana.code, { roomLimit: limit }));
    await app.until(() => app.whole());
    const school = all.slice(2);
    for (const v of school) {
      v.page.lan = 'school';
      v.page.online = false;
    }
    await pass(120_000);
    expect(all.map((v) => v.sees({ Ana: 'Ben', Ben: 'Ana', Cleo: 'Dan', Dan: 'Cleo' }[v.name]!))).toEqual([
      true,
      true,
      true,
      true,
    ]);
    for (const v of school) {
      v.page.online = true;
      v.tell('window', 'online');
    }
    return all;
  }

  it('is one again soon after the internet is back', async () => {
    const app = new App();
    await split(app, 4);
    expect(await app.until(() => app.whole(), 60_000)).toBeLessThan(40_000);
  });

  it('the teacher’s, whose phone is their camera, is no half: back from a dropout they are in the lesson again', async () => {
    const app = new App();
    const ana = await app.enter('Teacher');
    await app.enter('Ben', ana.code);
    await app.until(() => app.whole());
    const phone = await app.phone('Phone', ana);
    await app.until(() => phone.session.camState.peek() === 'live', 20_000);
    await pass(5000);
    const cleo = await comes(app, 'Cleo', ana.code);
    // the internet at home is away, the Wi-Fi is not. Ben, alone, lets in the next student
    for (const v of [ana, phone]) {
      v.page.lan = 'home';
      v.page.online = false;
    }
    await pass(100_000);
    expect(inside(cleo), app.describe()).toBe(true);
    for (const v of [ana, phone]) {
      v.page.online = true;
      v.tell('window', 'online');
    }
    const others = () => ana.session.peers.peek().filter((p) => p.link === 'connected' && !p.info.of);
    await app.until(() => others().length === 2, 60_000);
    expect(ana.session.isHost.peek()).toBe(true);
  });

  it('that has no place for all of them any more: the host’s half stays, the others are at the door', async () => {
    const app = new App();
    const all = await split(app, 4);
    all[0].do((s) => s.setPolicy({ locked: true, limit: 2 }));
    await pass(40_000);
    expect(all.map(inside), app.describe()).toEqual([true, true, false, false]);
    expect(oneRoom(all), app.describe()).toBe(true);
    // and they come in when it is opened
    all[0].do((s) => s.setPolicy({ locked: false, limit: 12 }));
    await app.until(() => app.whole(), 10_000);
  });

  it('two who do not see each other while a third sees both: connected, even where the limit was lowered since', async () => {
    const app = new App();
    const ana = await app.enter('Ana', '', { roomLimit: 3 });
    const ben = await app.enter('Ben', ana.code);
    const cleo = await app.enter('Cleo', ana.code);
    await app.until(() => app.whole());
    ana.do((s) => s.setPolicy({ locked: true, limit: 2 }));
    await pass(2000);
    // (their connection is given up on both sides)
    ben.do((s) => s['parts'].lost(s['parts'].link(cleo.session.selfId)!));
    cleo.do((s) => s['parts'].lost(s['parts'].link(ben.session.selfId)!));
    await app.until(() => app.whole(), 40_000);
  });
});

describe('anything, in any order, with someone at the door', () => {
  const sequences = Number(process.env.SEQUENCES ?? 12);
  const from = Number(process.env.FROM ?? 1);
  // (7057: two of them each took the other for the host, for good)
  const known = process.env.FROM ? [] : [7057];
  for (const seed of [...Array.from({ length: sequences }, (_, i) => from + i), ...known])
    it(`sequence ${seed}`, { timeout: 60_000 }, async () => {
      const app = new App(seed);
      const random = seeded(seed * 31_337);
      const upTo = (n: number) => Math.floor(random() * n);
      const pick = <T>(a: T[]) => a[upTo(a.length)];
      app.brokers.latency = 20 + upTo(150);
      app.paths.latency = 10 + upTo(100);
      const all = [await app.enter('Ana')];
      for (const name of ['Ben', 'Cleo', 'Dan'].slice(0, 2 + upTo(2))) {
        await pass(upTo(3000));
        all.push(await comes(app, name, all[0].code));
      }
      const limit = (n: number) => (v: Visitor) =>
        inside(v) && v.do((s) => s.setPolicy({ ...s.policy.peek(), locked: true, limit: n }));
      const things: [string, (v: Visitor) => unknown][] = [
        ['reloads', (v) => v.reload()],
        ['crashes and reloads', (v) => v.reload(true)],
        [
          'leaves and comes back',
          async (v) => {
            v.do((s) => s.leave());
            await pass(upTo(5000));
            v.comeBack();
          },
        ],
        ['sleeps', (v) => v.sleep(3000 + upTo(60_000))],
        [
          'is offline',
          async (v) => {
            v.page.online = false;
            await pass(upTo(30_000));
            v.page.online = true;
            v.tell('window', 'online');
          },
        ],
        ['lets in', (v) => v.do((s) => s.knocks.peek().length && s.letIn(pick(s.knocks.peek())))],
        [
          'takes the controls, or gives them back',
          (v) => inside(v) && v.do((s) => s.setPolicy({ ...s.policy.peek(), controls: !s.policy.peek().controls })),
        ],
        ['makes it a room for two', limit(2)],
        ['makes it a room for three', limit(3)],
      ];
      for (let i = 0; i < 12; i++) {
        const [what, happens] = pick(things);
        const v = pick(all);
        app.log('***', v.name, what);
        await happens(v);
        await pass(upTo(3) ? upTo(6000) : upTo(200));
      }
      app.log('*** quiet');
      // (reloaded before they were in: they press Enter again)
      for (const v of all) if (v.session.phase.peek() === 'lobby') void v.do((s) => s.enter());
      await pass(60_000);
      await app.until(() => oneRoom(all), 90_000);
      // the door opens: everyone comes in
      // (opened by whoever may: the host may hold the controls)
      const doorman = all.find((v) => inside(v) && v.session.mayControl(v.session.selfId))!;
      doorman.do((s) => s.setPolicy({ locked: false, limit: 12 }));
      await app.until(() => app.whole(), 40_000);
      await pass(12_000);
      expect(new Set(all.map((v) => JSON.stringify(v.session.policy.peek()))).size, app.describe()).toBe(1);
    });
});
