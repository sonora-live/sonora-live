// Lessons with everything but the screen: the whole session on every page (tests/unit/support/app.ts), each with a
// browser of its own. What a person would notice of how its parts work together: nobody is told twice, nothing is
// left on, what one wrote is there after a reload. How connections are made and repaired: participants.test.ts, both-call.test.ts.

import { afterEach, describe, expect, it } from 'vitest';
import { NoteState } from '../../src/midi/wire.ts';
import { PUBLIC_BROKERS } from '../../src/net/relay.ts';
import { App, type Visitor } from './support/app.ts';
import { audioGlobals, FakeContext } from './support/audio.ts';
import type { Tab } from './support/browser.ts';
import { pass, seeded } from './support/pages.ts';

afterEach(() => App.over());

/** Ana opened the room, Ben followed her link. */
async function pair(app: App): Promise<{ ana: Visitor; ben: Visitor }> {
  const ana = await app.enter('Ana');
  await pass(1000);
  const ben = await app.enter('Ben', ana.code);
  await app.until(() => app.whole());
  return { ana, ben };
}

/** Nothing of a lesson is left at `v`'s: no connection, nobody listening, microphone, camera and screen released. */
function expectNothingLeft(app: App, v: Visitor): void {
  expect(app.paths.of(v.page), 'connections').toEqual([]);
  expect(app.brokers.listening(v.page), 'brokers listened to').toBe(0);
  expect(v.tab.using, 'microphone and camera').toEqual([]);
  expect(v.tab.screenLocks, 'locks on the screen').toBe(0);
}

describe('a lesson', () => {
  it('two people meet, talk, and leave: each is told once, and nothing is left on', async () => {
    const app = new App();
    const { ana, ben } = await pair(app);
    ben.do((s) => s.sendChat('Good morning'));
    await pass(1000);
    expect(ana.chat).toEqual(['Ben (Musician) joined the lesson', 'Ben: Good morning']);
    expect(ana.tab.using).toEqual(['audio', 'video']);
    expect(ana.tab.screenLocks).toBe(1);
    ben.do((s) => s.leave());
    app.people.delete('Ben');
    await pass(5000);
    expect(ana.chat.slice(2)).toEqual(['Ben left the lesson']);
    expect(ana.screen).toBe('room, in: nobody');
    ana.do((s) => s.leave());
    await pass(5000);
    for (const v of [ana, ben]) expectNothingLeft(app, v);
  });

  it('in a browser that keeps nothing for the page (cookies blocked), and refuses it a way to its other tabs', async () => {
    const app = new App();
    const ana = await app.enter('Ana', '', {}, { keepsNothing: true });
    expect(ana.session.phase.peek()).toBe('room');
  });

  it('left while it was still being entered, at whatever moment: as if never entered', async () => {
    for (const reachable of [true, false])
      for (const after of [0, 20, 100, 1000]) {
        const app = new App();
        const ana = await app.enter('Ana');
        const ben = await app.open('Ben', ana.code);
        await pass(500);
        // (without a broker, entering waits for one)
        if (!reachable) {
          for (const url of PUBLIC_BROKERS) app.brokers.blocked.add(url);
          app.brokers.drop(ben.page);
          await pass(500);
        }
        void ben.do((s) => s.enter());
        await pass(after);
        ben.do((s) => s.leave());
        app.people.delete('Ben');
        app.brokers.blocked.clear();
        await pass(20_000);
        expectNothingLeft(app, ben);
        expect(ben.session.phase.peek()).toBe('left');
        expect(ana.screen).toBe('room, in: nobody');
        App.over();
      }
  });

  it('left and entered again at once: in it, once', async () => {
    const app = new App();
    const { ana, ben } = await pair(app);
    ben.do((s) => s.leave());
    ben.comeBack();
    ben.do((s) => void s.enter()); // (pressed twice)
    await app.until(() => app.whole());
    await pass(10_000);
    expect(app.whole()).toBe(true);
    expect(app.paths.of(ben.page)).toHaveLength(1);
    expect(ana.chat).toEqual(['Ben (Musician) joined the lesson']);
  });

  it('a page reloaded: the same person, their words still there, and nobody else notices', async () => {
    const app = new App();
    const { ana, ben } = await pair(app);
    ana.do((s) => s.sendChat('Bar 12, please'));
    await pass(500);
    ben.do((s) => s.sendChat('From the start?'));
    await pass(500);
    const id = ben.session.selfId;
    await ben.reload();
    await app.until(() => app.whole());
    await pass(10_000);
    expect(ben.session.selfId).toBe(id);
    expect(ben.chat).toEqual(expect.arrayContaining(['Ana: Bar 12, please', 'Ben: From the start?']));
    expect(ana.chat).toEqual(['Ben (Musician) joined the lesson', 'Ana: Bar 12, please', 'Ben: From the start?']);
  });

  it('reloaded while the first in the room was out of reach: nobody is cut off once she is back', async () => {
    const app = new App();
    const ana = await app.enter('Ana', '', { roomLimit: 4 });
    const cleo = await app.enter('Cleo', ana.code);
    await app.until(() => app.whole());
    await pass(6000);
    ana.page.sleep();
    // (nobody lets Ben in at first: he tries once more)
    const ben = await app.enter('Ben', ana.code);
    await pass(2500);
    await ben.reload();
    await pass(5500);
    const link = app.paths.of(ben.page).filter((c) => c.connectionState === 'connected');
    expect(link).toHaveLength(1);
    // she hears it all now, also of the page that is no longer there
    ana.page.wake();
    await app.until(() => app.whole(), 30_000);
    await pass(20_000);
    expect(app.paths.of(ben.page)).toContain(link[0]);
    expect([...ben.chat, ...cleo.chat].filter((l) => /lost|left/.test(l))).toEqual([]);
  });

  it('a browser that gives up a connection while repairing it: a new one within seconds, and nothing is said', async () => {
    const app = new App();
    const ana = await app.enter('Ana', '', { roomLimit: 4 });
    const ben = await app.enter('Ben', ana.code);
    const cleo = await app.enter('Cleo', ana.code);
    await app.until(() => app.whole());
    await pass(10_000);
    const all = [ana, ben, cleo];
    const said = all.map((v) => v.chat.length);
    for (const [who, other] of [
      [ben, cleo],
      [cleo, ben],
    ]) {
      app.paths.giveUp(who.page, other.page);
      await pass(2000);
      expect(app.whole()).toBe(true);
    }
    // (both at once)
    app.paths.giveUp(ben.page, cleo.page);
    app.paths.giveUp(cleo.page, ben.page);
    await pass(4000);
    expect(app.whole()).toBe(true);
    await pass(10_000);
    expect(all.map((v) => v.chat.length)).toEqual(said);
  });

  it('a long text pasted into the chat arrives whole', async () => {
    const app = new App();
    const { ana, ben } = await pair(app);
    const plan = Array.from({ length: 2000 }, (_, i) => `Day ${i}: scales`).join('\n');
    ana.do((s) => s.sendChat(plan));
    await pass(2000);
    const got = (v: Visitor) => v.session.chat.messages.peek().filter((m) => m.kind === 'text');
    expect(got(ben).map((m) => m.text)).toEqual(got(ana).map((m) => m.text));
    expect(
      got(ben)
        .map((m) => m.text)
        .join('\n'),
    ).toBe(plan);
  });

  it('… and rings once', async () => {
    audioGlobals();
    const app = new App();
    const sound = { AudioContext: FakeContext as unknown as Tab['AudioContext'] };
    const ana = await app.enter('Ana', '', {}, sound);
    const ben = await app.enter('Ben', ana.code, {}, sound);
    await pass(6000);
    const rings = async (text: string) => {
      const before = FakeContext.nodes.length;
      ana.do((s) => s.sendChat(text));
      await pass(3000);
      return FakeContext.nodes.length - before;
    };
    const one = await rings('Bar 12');
    expect(one).toBeGreaterThan(0);
    expect(await rings('scales '.repeat(5000))).toBe(one);
    expect(ben.session.chat.messages.peek().filter((m) => m.kind === 'text').length).toBeGreaterThan(5);
  });

  it('Leave pressed by mistake while waiting, and back in: whoever made the room is not spoken to as its guest', async () => {
    const app = new App();
    const ana = await app.enter('Ana');
    await pass(3000);
    expect(ana.session.invited.peek()).toBe(false);
    ana.do((s) => s.leave());
    await pass(1000);
    ana.comeBack();
    await pass(5000);
    expect([ana.session.phase.peek(), ana.session.invited.peek()]).toEqual(['room', false]);
    // (and a guest stays one)
    const ben = await app.enter('Ben', ana.code);
    ben.do((s) => s.leave());
    await pass(1000);
    ben.comeBack();
    await pass(5000);
    expect([ben.session.phase.peek(), ben.session.invited.peek()]).toEqual(['room', true]);
  });

  it('the page loaded again in the lobby: a room made here is still one’s own, until the lesson; a guest stays a guest', async () => {
    const app = new App();
    const ana = await app.open('Ana');
    const { code } = ana;
    const own = (v: Visitor) => [v.code, v.session.fresh.peek()];
    await ana.reload();
    expect(own(ana)).toEqual([code, true]);
    const ben = await app.open('Ben', code);
    await ben.reload();
    expect(own(ben)).toEqual([code, false]);
    // another room's code typed, and one's own again
    ana.do((s) => s.useCode('kqzvbntm'));
    expect(ana.session.fresh.peek()).toBe(false);
    ana.do((s) => s.useCode(code));
    expect(own(ana)).toEqual([code, true]);
    for (const v of [ana, ben]) void v.do((s) => s.enter());
    await app.until(() => app.whole());
    // from now on somebody may be in it
    await ana.reload();
    expect(ana.session.fresh.peek()).toBe(false);
  });

  it('a link that lost a letter on its way: that is said, instead of a new room where nobody ever comes', async () => {
    const app = new App();
    for (const cut of ['K7Q2M', 'K0Q2MX', 'K7Q2MXY']) {
      const leo = await app.open('Leo', cut);
      expect(leo.session.noCode.peek()).toBe(cut);
      // corrected
      leo.do((s) => s.useCode('K7Q2MX'));
      expect([leo.session.noCode.peek(), leo.code, leo.session.fresh.peek()]).toEqual(['', 'K7Q2MX', false]);
      leo.close();
    }
    // a whole one, with the words that stood behind it in the message
    const mia = await app.open('Mia', 'K7Q2MX%20see%20you');
    expect([mia.session.noCode.peek(), mia.code]).toEqual(['', 'K7Q2MX']);
    // no code at all: a room of one's own
    const ana = await app.open('Ana');
    expect([ana.session.noCode.peek(), ana.session.fresh.peek()]).toEqual(['', true]);
  });

  it('the link of another room, opened in the page of this one', async () => {
    const app = new App();
    const { ana, ben } = await pair(app);
    const cleo = await app.enter('Cleo');
    const opens = async (v: Visitor, code: string) => {
      v.tab.location.hash = `#${code}`;
      v.tell('window', 'hashchange');
      await pass(3000);
      return [v.session.phase.peek(), v.code, v.tab.location.hash];
    };
    const [here, there] = [ana.code, cleo.code];
    // (in a lesson: one stays in it, and the address says so again)
    expect(await opens(ben, there)).toEqual(['room', here, `#${here}`]);
    expect(ben.toasts.at(-1)).toBe('To go to another room, leave this one first.');
    expect(ana.sees('Ben') && ben.sees('Ana')).toBe(true);
    // (waiting alone in the wrong one: not while a score with writing on it would be lost)
    const note = { kind: 'text' as const, id: 'n', by: 'c', page: 0, color: '#c00000', x: 0.1, y: 0.1, text: 'slower' };
    cleo.do((s) => (s.score.ink.value = [note]));
    expect(await opens(cleo, here)).toEqual(['room', there, `#${there}`]);
    cleo.do((s) => (s.score.ink.value = []));
    // (nor what was written for whoever comes)
    cleo.do((s) => s.sendChat('I am here already'));
    expect(await opens(cleo, here)).toEqual(['room', there, `#${there}`]);
    cleo.do((s) => s.chat.clear());
    expect(await opens(cleo, here)).toEqual(['lobby', here, `#${here}`]);
  });

  it('muted before a reload: still muted after it', async () => {
    const app = new App();
    const { ana, ben } = await pair(app);
    ben.do((s) => s.media.setMicOn(false));
    await pass(500);
    expect(ana.session.peers.peek()[0].remote?.mic).toBe(false);
    await ben.reload();
    await app.until(() => app.whole());
    expect(ben.session.media.micOn.peek()).toBe(false);
    expect(ana.session.peers.peek()[0].remote?.mic).toBe(false);
  });

  it('an interruption of someone’s Wi-Fi: nothing said before is sent again', async () => {
    const app = new App();
    const { ana, ben } = await pair(app);
    for (let i = 0; i < 20; i++) ana.do((s) => s.sendChat(`Note ${i}`));
    await pass(3000);
    const before = ana.sent;
    for (let i = 0; i < 3; i++) {
      ben.page.online = false;
      await app.until(() => ana.screen === 'room, in: Ben reconnecting');
      // (what is written meanwhile arrives when it is over)
      ana.do((s) => s.sendChat(`Are you there? ${i}`));
      ben.page.online = true;
      await app.until(() => app.whole());
      await pass(3000);
    }
    const again = ana.sent;
    // (who may use the tools, and how many come in, is said every few seconds anyway)
    for (const kind of ['history', 'state']) expect(again[kind], kind).toBe(before[kind]);
    expect(ben.chat.slice(-3)).toEqual(['Ana: Are you there? 0', 'Ana: Are you there? 1', 'Ana: Are you there? 2']);
  });

  for (const gone of [4000, 25_000])
    it(`the last words of someone who leaves reach a person who was out of touch for ${gone / 1000} s`, async () => {
      const app = new App();
      const ana = await app.enter('Ana', '', { roomLimit: 3 });
      const ben = await app.enter('Ben', ana.code);
      await app.enter('Cleo', ana.code);
      await app.until(() => app.whole());
      await pass(5000);
      ana.page.online = false;
      await pass(gone / 2);
      ben.do((s) => s.sendChat('Next week we start at five, not six'));
      await pass(1000);
      ben.do((s) => s.leave());
      app.people.delete('Ben');
      await pass(gone / 2);
      ana.page.online = true;
      ana.tell('window', 'online');
      await app.until(() => ana.sees('Cleo'), 90_000);
      await pass(5000);
      expect(ana.chat.filter((l) => l.startsWith('Ben:'))).toEqual(['Ben: Next week we start at five, not six']);
      // it is news, as if it had come at once
      expect(ana.session.chat.unread.peek()).toBe(1);
    });

  it('what was said before someone came is there to be read, and is no news', async () => {
    const app = new App();
    const { ana, ben } = await pair(app);
    ben.do((s) => s.sendChat('Good morning'));
    await pass(2000);
    await ana.reload();
    await app.until(() => app.whole());
    await pass(1000);
    expect(ana.chat).toContain('Ben: Good morning');
    expect(ana.session.chat.unread.peek()).toBe(0);
  });

  it('a full room: someone knocks, and is let in', async () => {
    const app = new App();
    const { ana } = await pair(app);
    ana.do((s) => s.setPolicy({ locked: true, limit: 2 }));
    await pass(500);
    const cleo = await app.enter('Cleo', ana.code);
    await app.until(() => cleo.session.denied.peek() === 'full');
    await app.until(() => ana.session.knocks.peek().length === 1);
    ana.do((s) => s.letIn(s.knocks.peek()[0]));
    await app.until(() => app.whole());
    expect(ana.session.knocks.peek()).toEqual([]);
    expect(cleo.session.denied.peek()).toBe(null);
  });
});

describe('someone leaves at the moment their connection is measured', () => {
  // (their notes wait as long as their sound needs, the picture gives way on a narrow line: both from what is measured)
  it.each([0, 100, 200, 300])('%i ms into it: the others are measured as before', async (into) => {
    const app = new App();
    const ana = await app.enter('Ana', '', { roomLimit: 3 });
    const ben = await app.enter('Ben', ana.code);
    await app.enter('Cleo', ana.code);
    await app.until(() => app.whole());
    app.paths.measuring = 400;
    const measured = () => ana.session.peers.peek().find((p) => p.info.name === 'Cleo')?.stats?.at ?? 0;
    // (just told: the next ones are asked for at the next full second)
    const last = measured();
    await app.until(() => measured() > last);
    await pass(600 + into);
    ben.do((s) => s.leave());
    await pass(5000);
    expect(Date.now() - measured()).toBeLessThan(2500);
  });
});

describe('what the screen says of the room', () => {
  it('someone waiting outside a full room is in it once everyone inside has left', async () => {
    const app = new App();
    const { ana, ben } = await pair(app);
    app.brokers.latency = 100;
    const cleo = await app.open('Cleo', ana.code);
    await pass(1000);
    void cleo.do((s) => s.enter());
    // (first the browser's other tabs are asked, for 150 ms)
    await app.until(() => cleo.session.roomPhase.peek() === 'joining', 300);
    await app.until(() => cleo.session.denied.peek() === 'full');
    expect(cleo.session.roomPhase.peek()).toBe('knocking');
    for (const v of [ana, ben]) {
      v.do((s) => s.leave());
      expect(v.session.roomPhase.peek()).toBe('idle');
      app.people.delete(v.name);
    }
    await app.until(() => cleo.session.roomPhase.peek() === 'in', 20_000);
    expect(cleo.session.denied.peek()).toBe(null);
  });

  it('that nobody can be reached: after five seconds without any broker, until there is one', async () => {
    const app = new App();
    const { ana } = await pair(app);
    await pass(10_000);
    ana.page.online = false;
    app.brokers.drop(ana.page);
    await pass(3000);
    expect(ana.session.relayFailed.peek()).toBe(false);
    await pass(3000);
    expect(ana.session.relayFailed.peek()).toBe(true);
    ana.page.online = true;
    ana.tell('window', 'online');
    // (an attempt that began without a network takes its time to fail)
    await app.until(() => ana.session.relayUp.peek() > 0);
    expect(ana.session.relayFailed.peek()).toBe(false);
  });

  it('its limit and its host stay the same when the only one in it reloads the page', async () => {
    const app = new App();
    const { ana, ben } = await pair(app);
    ana.do((s) => s.setPolicy({ locked: true, limit: 5 }));
    await pass(1000);
    ana.close(true);
    app.people.delete('Ana');
    // (nobody hears of it at once: whoever reloads now finds nobody who answers)
    await ben.reload();
    await app.until(() => ben.session.roomPhase.peek() === 'in');
    expect(ben.session.policy.peek()).toMatchObject({ limit: 5, host: ana.session.selfId });
    // left by the button, and entered again: a new lesson, with one's own rules
    ben.do((s) => s.leave());
    ben.comeBack();
    await app.until(() => ben.session.roomPhase.peek() === 'in');
    expect(ben.session.policy.peek()).toMatchObject({ limit: 2, host: ben.session.selfId });
  });
});

const pictures = (v: Visitor) => v.session.peers.peek().filter((p) => p.link === 'connected').length;

describe('the lesson’s time', () => {
  it('goes on through a reload or a crash, and starts anew in the next lesson', async () => {
    const app = new App();
    const ana = await app.enter('Ana');
    const began = () => ana.session.startedAt.peek();
    await pass(10_000);
    expect(began(), 'alone: not yet').toBe(0);
    const ben = await app.enter('Ben', ana.code);
    await app.until(() => app.whole());
    const start = began();
    expect(Date.now() - start).toBeLessThan(5000);
    await pass(20 * 60_000);
    for (const crash of [false, true]) {
      await ana.reload(crash);
      await app.until(() => app.whole());
      expect(began()).toBe(start);
    }
    // she starts it again (the lesson before ran late), and that holds too
    ana.do((s) => s.startClock());
    await ana.reload();
    await app.until(() => app.whole());
    expect(began()).toBeGreaterThan(start);
    ana.do((s) => s.leave());
    await pass(1000);
    ana.comeBack();
    await app.until(() => ana.sees('Ben') && ben.sees('Ana'));
    expect(Date.now() - began()).toBeLessThan(5000);
  });
});

describe('a phone used as a second camera', () => {
  it('set up before the lesson: the student who comes then sees it', async () => {
    const app = new App();
    const ana = await app.enter('Ana');
    await pass(1000);
    await app.phone('Ana’s phone', ana);
    await app.until(() => pictures(ana) === 1);
    const ben = await app.enter('Ben', ana.code);
    await app.until(() => pictures(ben) === 2, 5000);
    expect(pictures(ana)).toBe(2);
    // (two people and a phone: the room is for two)
    expect(ana.session.policy.peek()).toMatchObject({ locked: true, limit: 2 });
  });

  it('that came while the student’s network was gone for a moment: seen by them, once it is back', async () => {
    const app = new App();
    const { ana, ben } = await pair(app);
    await pass(10_000);
    ben.page.online = false;
    await pass(300);
    await app.phone('Ana’s phone', ana);
    await pass(8000);
    ben.page.online = true;
    ben.tell('window', 'online');
    await app.until(() => pictures(ben) === 2, 40_000);
    expect(ana.session.policy.peek()).toMatchObject({ locked: true, limit: 2 });
  });

  it('that is still connecting takes nobody’s place', async () => {
    const app = new App();
    const ana = await app.enter('Ana');
    await pass(1000);
    app.paths.blocked = true;
    await app.phone('Ana’s phone', ana);
    const ben = await app.open('Ben', ana.code);
    void ben.do((s) => s.enter());
    await pass(2000);
    expect(ben.screen).toMatch(/^room, in/);
    expect(ana.session.knocks.peek()).toEqual([]);
    app.paths.blocked = false;
    await app.until(() => pictures(ben) === 2, 20_000);
  });
});

describe('the owner of a phone that was lent as a camera', () => {
  it('teaches from it the day after: from the front, and not muted', async () => {
    const app = new App();
    const ana = await app.enter('Ana');
    const phone = await app.phone('Ana’s phone', ana);
    await app.until(() => pictures(ana) === 1);
    expect(phone.session.media.facing.peek()).toBe('environment');
    phone.close();
    for (const code of [ana.code, 'XYZ789']) {
      Object.assign(phone.tab.location, { search: '?relay=public', hash: `#${code}` });
      phone.tab.location.href = `https://lesson.test/?relay=public#${code}`;
      await phone.load();
      const { facing, micOn } = phone.session.media;
      expect([facing.peek(), micOn.peek()], code).toEqual(['user', true]);
      phone.close();
    }
  });
});

describe('a blurred background that cannot be had', () => {
  it('is said: the others see the room', async () => {
    const app = new App();
    const ana = await app.enter('Ana', '', { blur: true });
    await pass(3000);
    expect(ana.session.media.blur.peek()).toBe('failed');
    expect(ana.toasts).toContain('Your background is not blurred');
    // (it is tried again in the next lesson)
    expect(ana.settings.peek().blur).toBe(true);
  });
});

describe('back after a crash', () => {
  it('long into the lesson: straight into it again', async () => {
    const app = new App();
    const ana = await app.enter('Ana');
    const ben = await app.enter('Ben', ana.code);
    await app.until(() => app.whole());
    await pass(25 * 60_000);
    await ben.reload(true);
    await app.until(() => ben.sees('Ana'), 20_000);
  });
});

describe('the others play on one’s own digital piano', () => {
  it.each(['leaves', 'closes the tab', 'reloads'])(
    'with the pedal, and one %s: nothing goes on sounding there',
    async (how) => {
      const app = new App();
      const { ana, ben } = await pair(app);
      const piano = new NoteState();
      const input = { name: 'FP-30X', state: 'connected', open: async () => {}, onmidimessage: null };
      const output = {
        name: 'FP-30X',
        state: 'connected',
        open: async () => {},
        send: (m: number[]) => piano.apply(m),
      };
      await ben.page.run(async () => {
        const access = { inputs: new Map([['in', input]]), outputs: new Map([['out', output]]), onstatechange: null };
        Object.assign(navigator, { requestMIDIAccess: async () => access });
        await ben.session.midi.devices.request();
        ben.session.midi.devices.select('port:fp-30x');
      });
      await pass(500);
      const plays = (...notes: [number, number, number][]) => ana.do((s) => notes.forEach((m) => s.midi.fromScreen(m)));
      plays([0xb0, 64, 127], [0x90, 48, 80], [0x90, 55, 80]);
      await pass(1000);
      expect([piano.heldCount, piano.pedals[0]]).toEqual([2, 127]);
      if (how === 'leaves') ben.do((s) => s.leave());
      else if (how === 'reloads') void ben.reload();
      else ben.close();
      await pass(100);
      plays([0x80, 48, 0], [0x80, 55, 0], [0xb0, 64, 0]);
      await pass(10_000);
      expect([piano.heldCount, piano.pedals[0]]).toEqual([0, 0]);
    },
  );
});

describe('the settings of someone’s sound', () => {
  it('voice only for a while, then headphones: the piano’s sound is sent as before, also beside its MIDI', async () => {
    const ana = await new App().enter('Ana', '', { sound: 'pure' });
    const { update } = await ana.page.run(() => import('../../src/app/settings.ts'));
    for (const listening of ['headphones', 'speakers'] as const) {
      ana.do(() => update({ sound: 'voice' }));
      ana.do((s) => s.setListening(listening));
      expect(ana.settings.peek().sound).toBe('pure');
      await pass(1000);
      expect(ana.session.listening.peek()).toBe(listening);
    }
  });

  it('a loose cable, in again at once: that the microphone carries the voice only is not said again', async () => {
    const app = new App();
    const { ben } = await pair(app);
    const choice = { wanted: 'port:FP', others: [] };
    const output = { name: 'FP-30X', send() {} };
    const piano = { kind: 'port', key: 'port:FP', name: 'FP-30X', input: {}, output, choice };
    const plug = (x: unknown) => ben.do((s) => (s.midi.devices.selected.value = x as never));
    // (whenever something new is said: all that is on the screen, the newest last)
    const said = () => ben.toasts.splice(0).filter((x) => x.startsWith('Microphone: '));
    plug(piano);
    await pass(3000);
    expect(said().at(-1)).toBe('Microphone: voice only');
    plug({ kind: 'none' });
    await pass(1500);
    plug(piano);
    await pass(8000);
    expect(said()).toEqual([]);
    expect(ben.session.media.modeAsked).toBe('voice');
    // out for good: that is said
    plug({ kind: 'none' });
    await pass(8000);
    expect(said().at(-1)).toBe('Microphone: instrument and voice');
    expect(ben.session.media.modeAsked).toBe('pure');
  });

  it('someone sings at their digital piano: one tap, and the microphone is for music again', async () => {
    const app = new App();
    const { ben } = await pair(app);
    const { toasts } = await ben.page.run(() => import('../../src/app/notify.ts'));
    const { media } = ben.session;
    const choice = { wanted: 'port:FP', others: [] };
    const piano = { kind: 'port', key: 'port:FP', name: 'FP-30X', input: {}, output: { send() {} }, choice };
    ben.do((s) => (s.midi.devices.selected.value = piano as never));
    await pass(3000);
    expect(media.modeAsked).toBe('voice');
    const said = toasts.peek().find((x) => x.title === 'Microphone: voice only')!;
    expect(said.action?.label).toBe('Instrument and voice');
    ben.do(() => said.action!.run());
    await pass(3000);
    expect(media.modeAsked).toBe('pure');
    expect(ben.settings.peek().sound).toBe('pure');
    // (the piano goes out as MIDI all the same)
    expect(ben.session.midiCarriesInstrument.peek()).toBe(true);
  });

  it('“voice only” and back, pressed by the teacher: as the student had it', async () => {
    const app = new App();
    const ana = await app.enter('Ana');
    const ben = await app.enter('Ben', ana.code, { sound: 'pure' });
    await app.until(() => app.whole());
    for (const [sound, becomes] of [
      ['voice', 'voice'],
      ['auto', 'pure'],
      // (the switch of its own, "voice only while I play through MIDI")
      ['auto', 'auto'],
    ] as const) {
      ana.do((s) => s.setTheirSound(ben.session.selfId, { sound }));
      await pass(1000);
      expect(ben.settings.peek().sound).toBe(becomes);
    }
    expect(ben.toasts).toContain('Ana set your microphone to instrument and voice');
  });

  it('changed by the teacher: what is said is what happened', async () => {
    const app = new App();
    const { ana, ben } = await pair(app);
    await pass(8000);
    const said = async (change: Parameters<Visitor['session']['setTheirSound']>[1]) => {
      ana.do((s) => s.setTheirSound(ben.session.selfId, change));
      await pass(1000);
      return ben.toasts.at(-1);
    };
    expect(await said({ echo: 'on' })).toBe('Ana turned on echo cancelling on your microphone');
    expect(await said({ echo: 'auto' })).toBe('Ana set echo cancelling on your microphone to automatic');
    expect(await said({ playOn: 'piano' })).toBe('Ana chose where the others’ MIDI notes sound on your side');
    expect(await said({ playOn: 'off' })).toBe('Ana turned off the others’ MIDI notes on your side');
    expect(await said({ playOn: 'auto' })).toBe('Ana turned on the others’ MIDI notes on your side');
    const { autoLevel, midi } = ben.settings.peek();
    const now = () => [ben.settings.peek().autoLevel, ben.settings.peek().midi.send];
    expect([autoLevel, midi.send]).toEqual([true, true]);
    expect(await said({ autoLevel: false })).toBe('Ana turned off the automatic level of your microphone');
    expect(await said({ send: false })).toBe('Ana turned off sending your MIDI');
    expect(now()).toEqual([false, false]);
    expect(await said({ autoLevel: true })).toBe('Ana turned on the automatic level of your microphone');
    expect(await said({ send: true })).toBe('Ana turned on sending your MIDI');
    expect(now()).toEqual([true, true]);
  });

  it('an observer’s: the others see that they send no MIDI, until they do', async () => {
    const app = new App();
    const ana = await app.enter('Ana');
    const mum = await app.observer('Ben’s mother', ana.code);
    const sends = () => ana.session.peers.peek()[0]?.remote?.midiSend;
    await app.until(() => sends() !== undefined, 20_000);
    expect(sends()).toBe(false);
    mum.do((s) => void (s.observerPlays.value = true));
    await pass(2000);
    expect(sends()).toBe(true);
  });
});

describe('what everyone shares stays the same for everyone', () => {
  it('and whoever watches the tools sees them free again, once the host gives them back or leaves', async () => {
    for (const how of ['gives back', 'leaves']) {
      const app = new App();
      const { ana, ben } = await pair(app);
      const seen: boolean[] = [];
      ben.do((s) => s.mayChange.subscribe((x) => void seen.push(x)));
      ana.do((s) => s.setPolicy({ ...s.policy.peek(), controls: true }));
      await pass(1000);
      ana.do((s) => (how === 'leaves' ? s.leave() : s.setPolicy({ ...s.policy.peek(), controls: false })));
      await pass(5000);
      expect(seen, how).toEqual([true, false, true]);
      App.over();
    }
  });

  const metronome = (v: Visitor) => {
    const { running, bpm } = v.session.metronome.shared.peek();
    return { running, bpm };
  };

  it('when someone changes the tempo on a page that has just reloaded, and does not know yet that it runs', async () => {
    const app = new App();
    const ana = await app.enter('Ana');
    const ben = await app.enter('Ben', ana.code);
    await app.until(() => app.whole());
    ana.do((s) => s.metronome.start());
    await pass(3000);
    app.brokers.latency = 150;
    app.paths.latency = 60;
    await ana.reload();
    ana.do((s) => s.metronome.setBpm(72));
    await app.until(() => app.whole());
    await pass(10_000);
    expect(metronome(ben)).toEqual(metronome(ana));
  });

  for (const then of ['leaves', 'reloads'] as const)
    it(`when whoever changes it ${then} while someone’s connection is down`, async () => {
      const app = new App();
      const ana = await app.enter('Ana', '', { roomLimit: 3 });
      const ben = await app.enter('Ben', ana.code);
      const cleo = await app.enter('Cleo', ana.code);
      await app.until(() => app.whole());
      await pass(3000);
      ben.page.online = false;
      await pass(500);
      ana.do((s) => s.metronome.start());
      await pass(500);
      if (then === 'reloads') await ana.reload();
      else {
        ana.do((s) => s.leave());
        app.people.delete('Ana');
      }
      ben.page.online = true;
      ben.tell('window', 'online');
      await app.until(() => app.whole(), 90_000);
      await pass(15_000);
      expect(metronome(cleo).running).toBe(true);
      expect(metronome(ben)).toEqual(metronome(cleo));
    });

  it('when the host leaves while out of touch and comes back: both agree on who holds the controls', async () => {
    for (const back of [2500, 3000, 3500]) {
      const app = new App();
      app.brokers.latency = 80;
      app.paths.latency = 60;
      const { ana, ben } = await pair(app);
      ana.do((s) => s.setPolicy({ locked: true, limit: 2, controls: true }));
      await pass(3000);
      ana.page.online = false;
      await pass(5000);
      ana.do((s) => s.leave());
      await pass(300);
      ana.comeBack();
      await pass(back);
      ana.page.online = true;
      ana.tell('window', 'online');
      await pass(60_000);
      expect(app.whole(), app.describe()).toBe(true);
      expect(ben.session.policy.peek().controls, `${back}`).toBe(ana.session.policy.peek().controls);
      App.over();
    }
  });

  it('when the host takes the controls as someone else changes the size of the room', async () => {
    // (which of the two changes counts is decided by who has the larger id: both ways)
    const larger = new Set<boolean>();
    for (let seed = 1; larger.size < 2; seed++) {
      const app = new App(seed);
      const ana = await app.enter('Ana');
      const ben = await app.enter('Ben', ana.code);
      await app.until(() => app.whole());
      larger.add(ana.session.selfId > ben.session.selfId);
      ana.do((s) => s.setPolicy({ locked: true, limit: 2, controls: true }));
      ben.do((s) => s.setPolicy({ locked: true, limit: 4 }));
      await pass(10_000);
      expect(ana.session.policy.peek().controls).toBe(true);
      expect(ben.session.policy.peek()).toEqual(ana.session.policy.peek());
      App.over();
    }
  });
});

it('“Voice only” and then “Headphones”: the microphone carries the instrument at once', async () => {
  const app = new App();
  const ana = await app.enter('Ana');
  const choose = async (sound: 'voice' | 'auto') => {
    ana.do(() => (ana.settings.value = { ...ana.settings.peek(), sound }));
    await pass(1000);
    return ana.session.media.mode.peek();
  };
  expect([await choose('voice'), await choose('auto')]).toEqual(['voice', 'pure']);
});

it('the host’s rules hold on an older page too, which goes by the version alone', async () => {
  const app = new App();
  const { ana, ben } = await pair(app);
  await pass(6000);
  // (Ben’s page found the room empty once, while Ana was out of reach, and is a day old: it does not say when)
  const old = { locked: true, limit: 2, ver: 4, by: ben.session.selfId, host: ben.session.selfId, controls: false };
  let told: { ver: number; host: string } | null = null;
  ben.do((s) => (s.policy.value = old));
  ben.session.policy.subscribe((p) => (told = p));
  ben.do((s) => {
    const { parts } = s as unknown as { parts: { links(): { sendControl(m: unknown): void }[] } };
    for (const l of parts.links()) l.sendControl({ t: 'policy', policy: old });
  });
  await pass(1000);
  expect(ana.session.isHost.peek()).toBe(true);
  expect(told).toMatchObject({ ver: 5, host: ana.session.selfId });
});

describe('anything, in any order, with the whole app', () => {
  const NAMES = ['Ana', 'Ben', 'Cleo'];
  const sequences = Number(process.env.SEQUENCES ?? 8);
  const from = Number(process.env.FROM ?? 1);
  for (let seed = from; seed < from + sequences; seed++)
    it(`sequence ${seed}`, async () => {
      const app = new App(seed);
      const random = seeded(seed * 104_729);
      const upTo = (n: number) => Math.floor(random() * n);
      app.brokers.latency = 20 + upTo(150);
      app.paths.latency = 10 + upTo(100);
      // (each of them may find the room empty at some moment, and open it again with their own rules)
      const settings = { roomLimit: NAMES.length };
      const { code } = await app.enter(NAMES[0], '', settings);
      for (const name of NAMES.slice(1)) {
        await pass(upTo(3000));
        await app.enter(name, code, settings);
      }
      const things: [string, (v: Visitor) => unknown][] = [
        ['reloads', (v) => v.reload()],
        ['crashes and reloads', (v) => v.reload(true)],
        [
          'leaves and comes back',
          async (v) => {
            v.do((s) => s.leave());
            await pass(upTo(3000));
            v.comeBack();
          },
        ],
        ['sleeps', (v) => v.sleep(3000 + upTo(70_000))],
        [
          'is offline',
          async (v) => {
            v.page.online = false;
            await pass(upTo(20_000));
            v.page.online = true;
            v.tell('window', 'online');
          },
        ],
        [
          'changes networks',
          (v) => {
            app.paths.move(v.page);
            app.brokers.lose(v.page);
          },
        ],
        ['writes', (v) => v.do((s) => s.sendChat(`from ${v.name} at ${Date.now()}`))],
        ['mutes', (v) => v.do((s) => void s.media.setMicOn(!s.media.micOn.peek()))],
      ];
      for (let i = 0; i < 8; i++) {
        const [what, happens] = things[upTo(things.length)];
        const v = app.people.get(NAMES[upTo(NAMES.length)])!;
        app.log('***', v.name, what);
        await happens(v);
        await pass(upTo(6000));
      }
      app.log('*** quiet');
      await pass(8000);
      await app.until(() => app.whole(), 40_000);
      await pass(20_000);
      expect(app.whole(), app.describe()).toBe(true);
      const all = [...app.people.values()];
      for (const v of all) {
        expect(app.paths.of(v.page)).toHaveLength(NAMES.length - 1);
        // what each of them says of itself is what the others see
        const mic = v.session.media.micOn.peek();
        for (const o of all)
          if (o !== v) {
            const seen = o.session.peers.peek().find((p) => p.info.name === v.name)!;
            expect(seen.remote?.mic, `${v.name} as ${o.name} sees them\n${app.describe()}`).toBe(mic);
          }
      }
      for (const v of all) v.do((s) => s.leave());
      await pass(10_000);
      for (const v of all) expectNothingLeft(app, v);
    });
});
