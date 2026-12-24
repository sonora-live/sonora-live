// What one lesson leaves for the next one in the same tab: a teacher opens the page in the morning and teaches all
// afternoon. What belonged to the student before (a place in the room, a choice about their sound, a message) is not
// there any more. (The chat, the files and the clock: next-lesson.test.ts.)

import { afterEach, describe, expect, it } from 'vitest';
import { App, type Visitor } from './support/app.ts';
import { audioGlobals, FakeContext } from './support/audio.ts';
import { pass } from './support/pages.ts';

afterEach(() => App.over());

const MINUTE = 60_000;
const leaves = (app: App, v: Visitor) => {
  v.do((s) => s.leave());
  app.people.delete(v.name);
};
const connected = (v: Visitor, n = 1) =>
  v.session.peers.peek().filter((p) => p.link === 'connected' && p.info.name !== '…').length === n;
const inside = (v: Visitor) => v.session.roomPhase.peek() === 'in';
const limit = (v: Visitor) => v.session.policy.peek().limit;

/** someone opens the link early, and is let in once they knock */
async function letIn(app: App, name: string, ana: Visitor, here: number): Promise<Visitor> {
  const v = await app.open(name, ana.code);
  void v.do((s) => s.enter());
  await app.until(() => ana.session.knocks.peek().length === 1, 20_000);
  ana.do((s) => s.letIn(s.knocks.peek()[0]));
  await app.until(() => connected(ana, here), 20_000);
  return v;
}

/** someone opens the link early: are they in, or at the door? */
async function comesEarly(app: App, ana: Visitor): Promise<Visitor> {
  const dan = await app.open('Dan', ana.code);
  void dan.do((s) => s.enter());
  await pass(20_000);
  return dan;
}

describe('a place made for someone who knocked', () => {
  it('a parent was let in, an hour ago: whoever is early for the next lesson knocks again', async () => {
    const app = new App();
    const ana = await app.enter('Ana');
    const ben = await app.enter('Ben', ana.code);
    await app.until(() => connected(ana));
    const mum = await letIn(app, 'Mum', ana, 2);
    await pass(20 * MINUTE);
    expect(limit(ana)).toBe(3);
    leaves(app, mum);
    leaves(app, ben);
    await pass(10 * MINUTE);
    const cleo = await app.enter('Cleo', ana.code);
    await app.until(() => connected(ana), 20_000);
    ana.do((s) => s.sendChat('Cleo, your mother still owes me for March'));
    const dan = await comesEarly(app, ana);
    expect(inside(dan), app.describe()).toBe(false);
    expect(dan.chat).toEqual([]);
    expect(ana.session.knocks.peek().map((k) => k.name)).toEqual(['Dan']);
    // (the rules are the same on both sides, and nobody was told that Ana had changed them)
    expect([limit(ana), limit(cleo)]).toEqual([2, 2]);
    expect(cleo.toasts.filter((x) => x.startsWith('Room limited'))).toEqual([]);
  });

  it.each(['the student opened the link first', 'the teacher’s browser crashed, and they are back in a new tab'])(
    '%s: whoever is early later in the afternoon knocks, and hears nothing of the lesson before',
    async (how) => {
      const app = new App();
      const crashed = how.includes('crashed');
      let ana = await app.enter(crashed ? 'Ana' : 'Ben');
      let ben = await app.enter(crashed ? 'Ben' : 'Ana', ana.code);
      if (!crashed) [ana, ben] = [ben, ana];
      await app.until(() => connected(ana));
      if (crashed) {
        ana.close(true);
        app.people.delete('Ana');
        ana = await app.again('Ana', ana);
        await app.until(() => connected(ana), MINUTE);
      }
      expect(ana.session.isHost.peek()).toBe(false);
      await pass(20 * MINUTE);
      const cleo = await letIn(app, 'Cleo', ana, 2);
      await pass(2 * MINUTE);
      leaves(app, ben);
      await pass(15 * MINUTE);
      expect([limit(ana), limit(cleo)]).toEqual([2, 2]);
      ana.do((s) => s.sendChat('Cleo, your mother still owes me for March'));
      const dan = await comesEarly(app, ana);
      expect(inside(dan), app.describe()).toBe(false);
      expect(dan.chat).toEqual([]);
      expect(ana.session.knocks.peek().map((k) => k.name)).toEqual(['Dan']);
    },
  );

  it('the student before had only shut the laptop when the next one was let in: the one after that knocks too', async () => {
    const app = new App();
    const ana = await app.enter('Ana');
    const ben = await app.enter('Ben', ana.code);
    await app.until(() => connected(ana));
    await pass(5 * MINUTE);
    ben.page.sleep();
    app.people.delete('Ben');
    await pass(3000);
    const cleo = await app.open('Cleo', ana.code);
    void cleo.do((s) => s.enter());
    await app.until(() => ana.session.knocks.peek().length === 1, 20_000);
    ana.do((s) => s.letIn(s.knocks.peek()[0]));
    await pass(20 * MINUTE);
    const dan = await comesEarly(app, ana);
    expect([inside(cleo), inside(dan)], app.describe()).toEqual([true, false]);
  });

  it('is there for whoever closed the tab by mistake, or whose laptop went flat, and is back in three minutes', async () => {
    const app = new App();
    const ana = await app.enter('Ana');
    await app.enter('Ben', ana.code);
    await app.until(() => connected(ana));
    const cleo = await letIn(app, 'Cleo', ana, 2);
    await pass(5 * MINUTE);
    leaves(app, cleo);
    await pass(3 * MINUTE);
    const again = await app.enter('Cleo', ana.code);
    await app.until(() => inside(again) && connected(ana, 2), 20_000);
    expect(ana.session.knocks.peek()).toEqual([]);
    // … and a room that somebody made larger stays so
    ana.do((s) => s.setPolicy({ limit: 5 }));
    leaves(app, again);
    await pass(20 * MINUTE);
    expect(limit(ana)).toBe(5);
  });

  for (const how of ['the laptop starts again', 'Leave, then Rejoin', 'no internet'])
    it(`the teacher whose room it is comes back after eight minutes (${how}): not locked out of it`, async () => {
      const app = new App();
      const ana = await app.enter('Ana');
      const ben = await app.enter('Ben', ana.code);
      await app.until(() => connected(ana));
      const mum = await letIn(app, 'Mum', ana, 2);
      await pass(10 * MINUTE);
      if (how === 'the laptop starts again') {
        ana.close(true);
        await pass(8 * MINUTE);
        await ana.load();
      } else if (how === 'Leave, then Rejoin') {
        ana.do((s) => s.leave());
        await pass(8 * MINUTE);
        ana.comeBack();
      } else await ana.sleep(8 * MINUTE);
      await pass(30_000);
      expect([ana, ben, mum].map(inside), app.describe()).toEqual([true, true, true]);
    });

  it('a room made smaller by hand is told to the others, also when it had grown', async () => {
    const app = new App();
    const ana = await app.enter('Ana');
    const ben = await app.enter('Ben', ana.code);
    await app.until(() => connected(ana));
    const mum = await letIn(app, 'Mum', ana, 2);
    leaves(app, mum);
    await pass(5000);
    ana.do((s) => s.setPolicy({ limit: 2 }));
    await pass(1000);
    expect(ben.toasts.filter((x) => x.startsWith('Room limited to 2'))).toHaveLength(1);
  });
});

describe('what was said of the student before', () => {
  it('less noise from one who typed no name: not from the next one without a name', async () => {
    const app = new App();
    const ana = await app.enter('Ana');
    const only = () => ana.session.peers.peek()[0];
    const one = await app.enter('one', ana.code, { name: '' });
    await app.until(() => connected(ana));
    ana.do((s) => s.setCleanNoise(only().id, true));
    // (it is so for as long as they are here, also when they load the page again)
    await one.reload();
    await pass(10_000);
    expect(ana.do((s) => s.cleansNoise(only().id))).toBe(true);
    leaves(app, one);
    await pass(MINUTE);
    const two = await app.enter('two', ana.code, { name: '' });
    await app.until(() => connected(ana));
    expect(only().info.name).toBe('Musician');
    expect(ana.do((s) => s.cleansNoise(only().id))).toBe(false);
    leaves(app, two);
    await pass(MINUTE);
    // who has a name is known again
    const ben = await app.enter('Ben', ana.code);
    await app.until(() => connected(ana));
    ana.do((s) => s.setCleanNoise(only().id, true));
    leaves(app, ben);
    await pass(MINUTE);
    app.people.delete('Ben');
    await app.enter('Ben', ana.code);
    await app.until(() => connected(ana));
    expect(ana.do((s) => s.cleansNoise(only().id))).toBe(true);
  });

  it('a parent’s “Play along”, and why a recording did not start: over with the lesson', async () => {
    const app = new App();
    const ana = await app.enter('Ana');
    const mum = await app.observer('Mum', ana.code);
    await pass(5000);
    mum.do((s) => (s.observerPlays.value = true));
    ana.do((s) => void s.recorder.start());
    await pass(3000);
    expect(ana.session.recorder.error.peek()).toBeTruthy();
    ana.do((s) => s.leave());
    mum.do((s) => s.leave());
    await pass(5000);
    ana.comeBack();
    mum.comeBack();
    await pass(5000);
    expect([ana.session.recorder.error.peek(), mum.session.observerPlays.peek()]).toEqual([null, false]);
  });
});

describe('the speakers’ delay', () => {
  it('could not be measured in one lesson (the volume was down): tried again in the next, once in each', async () => {
    audioGlobals();
    const app = new App();
    const ana = await app.enter('Ana', '', { echo: 'on' }, { AudioContext: FakeContext });
    const said = () => ana.toasts.filter((x) => x === 'Measuring your speakers’ delay').length;
    await pass(5 * MINUTE);
    expect(said()).toBe(1);
    ana.do((s) => s.leave());
    await pass(10_000);
    ana.comeBack();
    await pass(5 * MINUTE);
    expect(said()).toBe(2);
  });

  it('is measured with sweeps that the others hear: not while the sound of a shared screen is on, anyone’s', async () => {
    for (const who of ['Ana', 'Ben']) {
      audioGlobals();
      const app = new App();
      const ana = await app.enter('Ana', '', { echo: 'on' }, { AudioContext: FakeContext });
      ana.do((s) => void s.media.setMicOn(false));
      const ben = await app.enter('Ben', ana.code);
      await app.until(() => app.whole());
      const said = () => ana.toasts.filter((x) => x === 'Measuring your speakers’ delay').length;
      const sharer = who === 'Ana' ? ana : ben;
      sharer.do((s) => void s.media.shareScreen());
      await pass(20_000);
      expect([!!ana.session.media.screenAudio.peek(), !!ana.session.peers.peek()[0]?.remote?.screenSound]).toEqual([
        who === 'Ana',
        who === 'Ben',
      ]);
      ana.do((s) => void s.media.setMicOn(true));
      await pass(20_000);
      expect(said(), who).toBe(0);
      // and once it is over
      sharer.do((s) => s.media.stopExtra());
      await pass(MINUTE);
      expect(said(), who).toBe(1);
      App.over();
    }
  });
});

describe('muted in one lesson, and the code of another one typed in its lobby', () => {
  it('the other one starts with the microphone on; unless it was turned off in the lobby', async () => {
    for (const byHand of [false, true]) {
      const app = new App();
      const ben = await app.enter('Ben');
      const ana = await app.enter('Ana', ben.code);
      await app.until(() => connected(ben));
      ben.do((s) => void s.media.setMicOn(false));
      await pass(3000);
      ben.do((s) => s.leave());
      const { mic } = ben.do((s) => {
        s.toLobby(s.code.peek());
        s.restoreMute();
        return { mic: s.media.micOn };
      });
      expect(mic.peek()).toBe(false);
      if (byHand)
        ben.do((s) => {
          s.media.setMicOn(true);
          s.useCode('ABCDEF');
          s.media.setMicOn(false);
          s.useCode('GHJKLM');
        });
      else ben.do((s) => s.useCode('ABCDEF'));
      expect(mic.peek(), `by hand: ${byHand}`).toBe(!byHand);
      // and back in the code of the one before: as it was left there
      ben.do((s) => s.useCode(ana.code));
      expect(mic.peek()).toBe(false);
      App.over();
    }
  });
});
