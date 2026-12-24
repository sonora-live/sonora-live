// A phone lent as a camera lies beside the instrument: it films, and makes no sound of its own. (That it is seen by
// everyone, and takes no place in the room: session.test.ts.)

import { afterEach, describe, expect, it } from 'vitest';
import type { Settings } from '../../src/app/settings.ts';
import { App, type Visitor } from './support/app.ts';
import { audioGlobals, FakeContext } from './support/audio.ts';
import { pass, seeded } from './support/pages.ts';

afterEach(() => App.over());

/** Ana's phone films, in a browser with sound. */
async function filming(app: App, ana: Visitor): Promise<Visitor> {
  const phone = await app.phone('Ana’s phone', ana);
  phone.close();
  phone.tab.AudioContext = FakeContext;
  await phone.load();
  await app.until(() => phone.session.camState.peek() === 'live', 20_000);
  await pass(8000);
  return phone;
}

/** The code is scanned again: the page is loaded from the address in it. */
const scanned = (phone: Visitor) => {
  const at = phone.tab.location;
  expect(at.search).toContain('&filmed');
  at.search = at.search.replace('&filmed', '');
};

it('no note, no bell, nothing that makes the picture shake', async () => {
  audioGlobals();
  const app = new App();
  const ana = await app.enter('Ana');
  const ben = await app.enter('Ben', ana.code);
  await app.until(() => app.whole());
  const phone = await filming(app, ana);
  let notes = 0;
  phone.session.midi.piano.noteOn = () => void notes++;
  const before = FakeContext.nodes.length;
  for (const v of [ana, ben]) v.do((s) => s.midi.fromScreen([0x90, 60, 100]));
  ben.do((s) => s.sendChat('Hello'));
  await pass(1000);
  const cleo = await app.open('Cleo', ana.code);
  void cleo.do((s) => s.enter());
  await app.until(() => ana.session.knocks.peek().length === 1, 20_000);
  ben.do((s) => s.leave());
  await pass(10_000);
  expect([phone.session.midi.target, notes, FakeContext.nodes.length - before]).toEqual(['off', 0, 0]);
  expect(phone.session.knocks.peek()).toEqual([]);
  expect(phone.toasts).toEqual([]);
});

it('nobody sends it their picture, their sound or their notes: it films all lesson on its battery', async () => {
  const app = new App();
  const ana = await app.enter('Ana', '', { roomLimit: 6 });
  const ben = await app.enter('Ben', ana.code);
  await app.until(() => app.whole());
  const phone = await app.phone('phone 1', ana);
  await app.until(() => phone.session.camState.peek() === 'live', 20_000);
  const second = await app.phone('phone 2', ana);
  await app.until(() => second.session.camState.peek() === 'live', 20_000);
  await pass(10_000);
  const to = (from: Visitor, v: Visitor) => app.paths.of(from.page).filter((c) => c.far?.page === v.page);
  const sends = (from: Visitor, v: Visitor) =>
    to(from, v)
      .flatMap((c) => c.getTransceivers().map((t) => t.sender.track))
      .filter((t) => (t as MediaStreamTrack | null)?.readyState === 'live')
      .map((t) => t!.kind);
  const packets = (from: Visitor, v: Visitor) =>
    to(from, v)
      .flatMap((c) => c.channels.flatMap((ch) => ch.sent))
      .filter((m) => typeof m !== 'string').length;
  const films = () => {
    for (const p of [phone, second]) {
      for (const v of [ana, ben]) {
        expect(sends(v, p), `${v.name} to ${p.name}`).toEqual([]);
        expect(sends(p, v), `${p.name} to ${v.name}`).toEqual(['video']);
      }
      expect(sends(p, p === phone ? second : phone)).toEqual([]);
    }
    expect(sends(ana, ben)).toEqual(['audio', 'video']);
  };
  films();
  // nor when the camera, or the microphone, is another one from now on
  for (const on of [false, true]) {
    void ana.do((s) => s.media.setCamOn(on));
    await pass(3000);
  }
  films();
  const before = [packets(ben, phone), packets(ben, ana)];
  for (let i = 0; i < 50; i++) {
    ben.do((s) => s.midi.fromScreen([i % 2 ? 0x80 : 0x90, 60, 80]));
    await pass(20);
  }
  expect(packets(ben, phone)).toBe(before[0]);
  expect(packets(ben, ana)).toBeGreaterThan(before[1] + 40);
});

it('it opens the lesson itself, in the same tab: a person like any other, who sees and hears everyone', async () => {
  for (const wait of [300, 15_000]) {
    const app = new App();
    const ana = await app.enter('Ana', '', { roomLimit: 4 });
    const ben = await app.enter('Ben', ana.code);
    await app.until(() => app.whole());
    const phone = await app.phone('phone', ana);
    await app.until(() => phone.session.camState.peek() === 'live', 20_000);
    await pass(8000);
    phone.close();
    await pass(wait);
    Object.assign(phone.tab.location, { search: '?relay=public', hash: `#${ana.code}` });
    await phone.load();
    void phone.do((s) => s.enter());
    await pass(40_000);
    const sent = (from: Visitor, v: Visitor) =>
      app.paths
        .of(from.page)
        .filter((c) => c.far?.page === v.page && c.connectionState !== 'closed')
        .flatMap((c) => c.getTransceivers().map((t) => t.sender.track as MediaStreamTrack | null))
        .filter((t) => t?.readyState === 'live')
        .map((t) => t!.kind);
    for (const v of [ana, ben]) {
      expect(sent(v, phone), `${v.name}, ${wait}`).toEqual(['audio', 'video']);
      expect(sent(phone, v), `to ${v.name}, ${wait}`).toEqual(['audio', 'video']);
    }
    App.over();
  }
});

it('its owner’s microphone stays as it was: the piano still reaches a student who hears no MIDI', async () => {
  const app = new App();
  const ana = await app.enter('Ana');
  await app.enter('Ben', ana.code, { midi: { playOn: 'off' } as Settings['midi'] });
  await app.until(() => app.whole());
  ana.do((s) => {
    const port = { name: 'FP-30X', send() {} } as never;
    const key = 'port:fp-30x';
    const name = 'FP-30X';
    s.midi.devices.selected.value = {
      kind: 'port',
      key,
      name,
      input: port,
      output: port,
      choice: { wanted: key, others: [] },
    };
  });
  await pass(8000);
  expect(ana.session.soundMode.peek()).toBe('pure');
  await filming(app, ana);
  expect(ana.session.soundMode.peek()).toBe('pure');
});

for (const how of ['tries again', 'comes back to the page once the other app is closed'])
  it(`the camera was still held by another app: whoever ${how} is seen`, async () => {
    const app = new App();
    const ana = await app.enter('Ana');
    const phone = await app.phone('Ana’s phone', ana);
    phone.close();
    phone.tab.cameraTaken = true;
    await phone.load();
    await pass(5000);
    expect(phone.session.camState.peek()).toBe('failed');
    phone.tab.cameraTaken = false;
    phone.do((s) => {
      if (how === 'tries again') void s.media.setCamOn(true);
      else document.dispatchEvent(new Event('visibilitychange'));
    });
    await app.until(() => phone.session.camState.peek() === 'live', 20_000);
    expect(
      ana.session.peers.peek().filter((p) => p.info.of === ana.session.selfId && p.link === 'connected'),
    ).toHaveLength(1);
  });

it('taken by another app in the middle of the lesson: the phone does not say “Live”, and films again once it can', async () => {
  const app = new App();
  const ana = await app.enter('Ana');
  const phone = await filming(app, ana);
  const said: string[] = [];
  phone.do((s) => s.camState.subscribe((x) => void said.push(x)));
  // (front and back: one camera after the other)
  phone.do((s) => s.flipCamera());
  await pass(3000);
  expect(said).toEqual(['live']);
  phone.tab.cameraTaken = true;
  phone.page.run(() => phone.tab.tracks.findLast((t) => t.kind === 'video')!.end());
  await pass(3000);
  expect(said.at(-1)).toBe('failed');
  phone.tab.cameraTaken = false;
  phone.do((s) => void s.media.setCamOn(true));
  await pass(3000);
  expect(said.slice(1)).toEqual(['failed', 'connecting', 'live']);
});

it('stopped while the camera is being tried again: it stays stopped', async () => {
  const app = new App();
  const ana = await app.enter('Ana');
  const phone = await app.phone('Ana’s phone', ana);
  phone.close();
  phone.tab.cameraTaken = true;
  await phone.load();
  await pass(5000);
  phone.tab.cameraTaken = false;
  phone.do((s) => {
    void s.media.setCamOn(true);
    s.leaveCamera();
  });
  await pass(20_000);
  expect([phone.session.camState.peek(), phone.session.phase.peek()]).toEqual(['stopped', 'left']);
  expect(phone.session.media.cam.peek().is).toBe('off');
});

/** What `v` is sent of the phone's picture. */
const picture = (app: App, v: Visitor, phone: Visitor) => {
  const p = v.session.peers.peek().find((x) => x.id === phone.session.selfId);
  if (!p) return 'nothing';
  const link = app.paths.of(phone.page).find((c) => c.far?.page === v.page)!;
  const sent = link.getTransceivers().some((t) => t.sender.track?.kind === 'video');
  expect(p.remote?.cam).toBe(sent);
  return sent ? 'filmed' : 'camera off';
};

it('its owner presses Leave: the phone films for nobody any more, and says that it is stopped', async () => {
  const app = new App();
  const ana = await app.enter('Ana', '', { roomLimit: 4 });
  const ben = await app.enter('Ben', ana.code);
  const phone = await filming(app, ben);
  expect(picture(app, ana, phone)).toBe('filmed');
  ben.do((s) => s.leave());
  await pass(1000);
  expect(phone.session.camState.peek()).toBe('stopped');
  expect(phone.tab.tracks.every((t) => t.readyState === 'ended')).toBe(true);
  expect(picture(app, ana, phone)).toBe('nothing');
});

it('its owner’s page is gone without a word: no picture until they are back, and in the end the camera is off', async () => {
  const app = new App();
  const ana = await app.enter('Ana', '', { roomLimit: 4 });
  const ben = await app.enter('Ben', ana.code);
  const phone = await filming(app, ben);
  // (a reload is no reason)
  await ben.reload();
  await app.until(() => ben.session.peers.peek().filter((p) => p.link === 'connected').length === 2, 20_000);
  await pass(20_000);
  expect([picture(app, ana, phone), picture(app, ben, phone)]).toEqual(['filmed', 'filmed']);
  ben.close();
  await pass(90_000);
  expect(picture(app, ana, phone)).toBe('camera off');
  await ben.load();
  await app.until(() => ben.session.peers.peek().filter((p) => p.link === 'connected').length === 2, 20_000);
  await pass(20_000);
  expect([picture(app, ana, phone), picture(app, ben, phone)]).toEqual(['filmed', 'filmed']);
  ben.close();
  await pass(22 * 60_000);
  expect([phone.session.camState.peek(), picture(app, ana, phone)]).toEqual(['stopped', 'nothing']);
});

describe('its owner is back in a new tab', () => {
  it('the phone is theirs again, seen and taken away by them', async () => {
    const app = new App();
    const ana = await app.enter('Ana', '', { roomLimit: 4 });
    const ben = await app.enter('Ben', ana.code);
    const phone = await filming(app, ben);
    ben.close();
    await pass(5000);
    const again = await app.again('Ben, again', ben);
    await pass(90_000);
    expect([picture(app, ana, phone), phone.session.camState.peek()]).toEqual(['filmed', 'live']);
    const theirs = (v: Visitor) => v.session.peers.peek().find((p) => p.id === phone.session.selfId)?.info.of;
    expect([theirs(ana), theirs(again)]).toEqual([again.session.selfId, again.session.selfId]);
    await pass(25 * 60_000);
    expect(picture(app, ana, phone)).toBe('filmed');
    again.do((s) => s.stopPhoneCam(phone.session.selfId));
    await pass(1000);
    expect(phone.session.camState.peek()).toBe('taken');
  });

  it('the phone comes after them into a room for two: let in, and nobody has to open the door', async () => {
    const app = new App();
    const ana = await app.enter('Ana');
    const ben = await app.enter('Ben', ana.code);
    const phone = await filming(app, ana);
    for (const v of [ana, ben, phone]) v.close();
    await pass(60 * 60_000);
    scanned(phone);
    const [a, b] = [await app.again('Ana, again', ana), await app.again('Ben, again', ben)];
    await pass(15_000);
    await phone.load();
    await app.until(() => phone.session.camState.peek() === 'live', 20_000);
    await pass(5000);
    expect([picture(app, a, phone), picture(app, b, phone)]).toEqual(['filmed', 'filmed']);
    for (const v of [a, b]) expect([v.session.knocks.peek(), v.session.policy.peek().limit]).toEqual([[], 2]);
  });

  it.each([1000, 10_000, 60_000, 19 * 60_000])(
    'only the phone was there meanwhile, %d ms: the room is theirs again',
    async (ms) => {
      const app = new App();
      const ana = await app.enter('Ana', '', { holdControls: true, roomLimit: 3 });
      const ben = await app.enter('Ben', ana.code);
      await filming(app, ana);
      ben.do((s) => s.leave());
      await pass(5000);
      ana.close();
      await pass(ms);
      const again = await app.again('Ana, again', ana);
      await pass(20_000);
      ben.comeBack();
      await pass(20_000);
      expect([again.session.isHost.peek(), ben.session.controlsHeld.peek()]).toEqual([true, true]);
    },
  );
});

it.each(['', 'Anna'])(
  'its owner closed the page, and the student has the same name (“%s”): it films for nobody',
  async (name) => {
    const app = new App();
    const ana = await app.enter('The teacher', '', { name });
    const ben = await app.enter('The student', ana.code, { name });
    const phone = await filming(app, ana);
    ana.close();
    await pass(90_000);
    expect(picture(app, ben, phone)).toBe('camera off');
    await pass(25 * 60_000);
    expect(phone.session.camState.peek()).toBe('stopped');
  },
);

/** They see a phone's picture. */
const seen = (v: Visitor) => v.session.peers.peek().some((p) => !!p.info.of && p.remote?.cam === true);

// (a phone's browser puts away the tabs nobody looks at, and loads them again when somebody opens it for something else)
describe('the phone’s browser loads the page again by itself', () => {
  const stopped = async (phone: Visitor) => {
    await phone.load();
    await pass(20_000);
    expect([phone.session.camState.peek(), phone.tab.using]).toEqual(['stopped', []]);
  };

  it.each(['stopped on the phone', 'taken away', 'the lesson was over'])('%s: it does not film again', async (how) => {
    const app = new App();
    const ana = await app.enter('Ana');
    const ben = await app.enter('Ben', ana.code);
    const phone = await filming(app, ana);
    if (how === 'taken away') ana.do((s) => s.stopPhoneCam(phone.session.selfId));
    else if (how === 'the lesson was over') ana.do((s) => s.leave());
    else phone.do((s) => s.leaveCamera());
    await pass(10_000);
    phone.close();
    await pass(10 * 60_000);
    if (how === 'the lesson was over') ana.comeBack();
    await pass(10_000);
    await stopped(phone);
    expect(ben.sees('Ana')).toBe(true);
    // its own button is another matter
    phone.do((s) => s.filmAgain());
    await phone.reload();
    await app.until(() => seen(ben), 20_000);
  });

  it('in the next lesson, a day later, when it never heard that the last one was over', async () => {
    const app = new App();
    const ana = await app.enter('Ana');
    const ben = await app.enter('Ben', ana.code);
    const phone = await filming(app, ana);
    phone.close(true);
    for (const v of [ana, ben]) v.do((s) => s.leave());
    await pass(24 * 60 * 60_000);
    for (const v of [ana, ben]) v.comeBack();
    await pass(10_000);
    await stopped(phone);
    expect(ben.sees('Ana')).toBe(true);
  });

  it('in the middle of a long lesson, because it crashed: it goes on filming', async () => {
    const app = new App();
    const ana = await app.enter('Ana');
    const ben = await app.enter('Ben', ana.code);
    const phone = await filming(app, ana);
    await pass(50 * 60_000);
    await phone.reload(true);
    await app.until(() => seen(ben), 20_000);
  });
});

it('a student who is early does not see what the teacher’s phone films at home', async () => {
  const app = new App();
  const ana = await app.enter('Ana');
  const ben = await app.enter('Ben', ana.code);
  const phone = await filming(app, ana);
  phone.close();
  ana.do((s) => s.leave());
  await pass(60 * 60_000);
  scanned(phone);
  await phone.load();
  for (let s = 0; s < 40; s++) {
    await pass(500);
    expect(seen(ben)).toBe(false);
  }
  ana.comeBack();
  await app.until(() => seen(ben), 20_000);
});

describe('the phone is there first, before the next lesson', () => {
  /** The lesson is over, and the phone, stopped with it, is started again from its button (its page is loaded anew). */
  const over = async (app: App, ana: Visitor, ...others: Visitor[]) => {
    const phone = await filming(app, ana);
    for (const v of [ana, ...others]) v.do((s) => s.leave());
    await pass(60_000);
    expect(phone.session.camState.peek()).toBe('stopped');
    phone.do((s) => s.filmAgain());
    await phone.reload();
    await pass(10_000);
    ana.comeBack();
    await pass(10_000);
    return phone;
  };

  it('the teacher who holds the shared controls still does', async () => {
    const app = new App();
    const ana = await app.enter('Ana', '', { holdControls: true });
    const ben = await app.enter('Ben', ana.code);
    await over(app, ana, ben);
    ben.comeBack();
    await pass(20_000);
    expect([ana.session.isHost.peek(), ana.session.hostName.peek()]).toEqual([true, 'Ana']);
    expect(ben.session.controlsHeld.peek()).toBe(true);
  });

  it('a trio is still one: the third is let in', async () => {
    const app = new App();
    const ana = await app.enter('Ana', '', { roomLimit: 3 });
    await over(app, ana);
    const ben = await app.enter('Ben', ana.code);
    const cleo = await app.enter('Cleo', ana.code);
    await app.until(() => ben.sees('Cleo', 'Ana', 'Ana') && cleo.sees('Ben', 'Ana', 'Ana'), 30_000);
    expect(ana.session.policy.peek().limit).toBe(3);
  });
});

// (SEQUENCES=500 FROM=1000 for more of them, and others)
describe('three people and a phone: anything, in any order, several things at a time', () => {
  const NAMES = ['Ana', 'Ben', 'Cleo'];
  const from = Number(process.env.FROM ?? 1);
  for (let seed = from; seed < from + Number(process.env.SEQUENCES ?? 8); seed++)
    it(`sequence ${seed}`, { timeout: 60_000 }, async () => {
      const app = new App(seed);
      const random = seeded(seed * 7919);
      const upTo = (n: number) => Math.floor(random() * n);
      app.brokers.latency = 20 + upTo(150);
      app.paths.latency = 10 + upTo(100);
      const settings = { roomLimit: NAMES.length };
      const { code } = await app.enter(NAMES[0], '', settings);
      for (const name of NAMES.slice(1)) {
        await pass(upTo(3000));
        await app.enter(name, code, settings);
      }
      const people = NAMES.map((n) => app.people.get(n)!);
      const owns = upTo(3);
      await pass(upTo(6000));
      const phone = await app.phone('Phone', people[owns]);
      await pass(upTo(6000));
      /** the phone was told that its owner has left */
      let left = false;
      /** what begins, and how it ends a while later */
      const away: [string, (v: Visitor) => () => unknown][] = [
        ['closes the page', (v) => (v.close(random() < 0.5), () => v.load())],
        [
          'leaves',
          (v) => {
            if (v === phone) return () => {};
            left ||= v === people[owns];
            v.do((s) => s.leave());
            return async () => {
              v.comeBack();
              // (join is pressed before anything else happens to the page)
              await pass(1000);
            };
          },
        ],
        ['sleeps', (v) => (v.hide(), v.page.sleep(), () => (v.page.wake(), v.back()))],
        ['is offline', (v) => ((v.page.online = false), () => ((v.page.online = true), v.tell('window', 'online')))],
      ];
      let tabs = 0;
      const things: [string, (v: Visitor) => unknown][] = [
        ['reloads', (v) => v.reload(random() < 0.5)],
        [
          'opens it in a new tab',
          async (v) => {
            if (v === phone) return;
            v.close();
            await pass(upTo(20_000));
            const i = people.indexOf(v);
            people[i] = await app.open(`${NAMES[i]}, tab ${++tabs}`, code, v.settings.peek(), {
              localStorage: v.tab.localStorage,
            });
            void people[i].do((s) => s.enter());
          },
        ],
        ['changes networks', (v) => (app.paths.move(v.page), app.brokers.lose(v.page))],
        ['gives up a connection', (v) => app.paths.giveUp(v.page, people[upTo(3)].page)],
      ];
      const ends = new Map<Visitor, { at: number; end: () => unknown }>();
      const wait = async (ms: number) => {
        for (let t = 0; t < ms; t += 200) {
          await pass(200);
          for (const [v, e] of [...ends])
            if (Date.now() >= e.at) {
              ends.delete(v);
              app.log('***', v.name, 'is back');
              await e.end();
            }
        }
      };
      for (let i = 0; i < 14; i++) {
        const v = [...people, phone][upTo(4)];
        if (!ends.has(v)) {
          const [what, begins] = random() < 0.6 ? away[upTo(away.length)] : things[upTo(things.length)];
          app.log('***', v.name, what);
          const end = begins(v);
          if (typeof end === 'function')
            ends.set(v, { at: Date.now() + upTo(random() < 0.7 ? 15_000 : 90_000), end: end as () => unknown });
          else await end;
        }
        await wait(upTo(5000));
      }
      while (ends.size) await wait(500);
      app.log('*** quiet');
      const stopped = () => phone.session.camState.peek() === 'stopped';
      const whole = () => {
        const here = [...people, ...(stopped() ? [] : [phone])];
        return here.every((v) => {
          const seen = v.session.peers.peek();
          return seen.length === here.length - 1 && seen.every((p) => p.link === 'connected' && p.remote);
        });
      };
      // (a closed tab that could not be reached is on the list for two minutes: it takes no place)
      await app.until(whole, 180_000);
      await pass(25_000);
      expect(whole(), app.describe()).toBe(true);
      // the room is one of the three, with the rules it was opened with
      const rules = people.map((v) => v.session.policy.peek());
      expect(new Set(rules.map((r) => `${r.host} ${r.limit}`)).size, app.describe()).toBe(1);
      expect(rules[0].limit, app.describe()).toBe(3);
      // (the host's closed tab was the host, not their new one: the shared controls are everyone's then)
      if (!tabs)
        expect(
          people.map((v) => v.session.selfId),
          app.describe(),
        ).toContain(rules[0].host);
      // the phone films for all of them, unless its owner said that they were leaving
      if (stopped()) expect(left, app.describe()).toBe(true);
      else {
        expect(phone.session.camState.peek(), app.describe()).toBe('live');
        expect(people.map((v) => picture(app, v, phone))).toEqual(['filmed', 'filmed', 'filmed']);
      }
    });
});
