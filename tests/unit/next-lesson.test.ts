// A teacher stays in the room and one student follows the other: what belongs to the lesson before (its chat, its
// clock) is not the next one's. Whole lessons (support/app.ts); the rules are in src/app/lesson.ts, and tested without
// an app in lesson.test.ts.

import { afterEach, describe, expect, it } from 'vitest';
import { App, type Visitor } from './support/app.ts';
import { OnDisk } from './support/on-disk.ts';
import { pass } from './support/pages.ts';

afterEach(() => App.over());

const SECRET = 'Ben, your mother still owes me for March';
const LINE = 'What was written above is not shown to those who join now.';
const says = (v: Visitor, text: string) => v.do((s) => s.sendChat(text));
/** what the timer shows, in minutes */
const clock = (v: Visitor) => (Date.now() - v.session.startedAt.peek()) / 60_000;

/** A lesson, in which something was written that is nobody else's business. */
async function lesson(app: App, minutes = 5): Promise<[Visitor, Visitor]> {
  const ana = await app.enter('Ana', '', { roomLimit: 3 });
  const ben = await app.enter('Ben', ana.code);
  await app.until(() => ana.sees('Ben') && ben.sees('Ana'));
  says(ana, SECRET);
  says(ben, 'Sorry, I have been ill');
  await pass(minutes * 60_000);
  expect(clock(ana)).toBeGreaterThan(minutes - 0.1);
  return [ana, ben];
}

const connected = (v: Visitor, name: string) =>
  v.session.peers.peek().some((p) => p.info.name === name && p.link === 'connected');

/** They leave the lesson. */
const leaves = (app: App, v: Visitor) => {
  v.do((s) => s.leave());
  app.people.delete(v.name);
};

/** The teacher, with a tablet beside the laptop. */
async function withTablet(app: App, name = 'Ana'): Promise<[Visitor, Visitor]> {
  const ana = await app.enter(name, '', { roomLimit: 4 }, { lan: 'home' });
  const tablet = await app.enter('Tablet', ana.code, { name, roomLimit: 4 }, { lan: 'home' });
  await app.until(() => connected(tablet, name) && connected(ana, name));
  return [ana, tablet];
}

async function next(app: App, name: string, ana: Visitor): Promise<Visitor> {
  const v = await app.enter(name, ana.code);
  await app.until(() => v.session.peers.peek().some((p) => p.info.name === 'Ana' && p.link === 'connected'), 60_000);
  await pass(5000);
  return v;
}

describe('the next student', () => {
  it('does not read what was written with the one before, however that one left; and the clock starts anew', async () => {
    for (const how of ['says goodbye', 'shuts the laptop', 'crashes'] as const)
      // (six seconds after the lid went down, the teacher still sees them here)
      for (const later of [how === 'says goodbye' ? 0.1 : 1.5, 8, 40]) {
        const app = new App();
        const [ana, ben] = await lesson(app);
        if (how === 'says goodbye') ben.do((s) => s.leave());
        else if (how === 'crashes') ben.close(true);
        else ben.page.sleep();
        app.people.delete('Ben');
        await pass(later * 60_000);
        const cleo = await next(app, 'Cleo', ana);
        const when = `Ben ${how}, ${later} minutes later`;
        expect(cleo.chat, when).toEqual(['Ana (Musician) joined the lesson']);
        expect(clock(ana), when).toBeLessThan(1);
        // the teacher still has it, and is told where the others’ chat begins
        expect(ana.chat, when).toContain(`Ana: ${SECRET}`);
        expect(ana.chat.at(-2), when).toBe(LINE);
        App.over();
      }
  });

  it('at the door already when the one before leaves: nothing of it either', async () => {
    const app = new App();
    const ana = await app.enter('Ana');
    const ben = await app.enter('Ben', ana.code);
    await app.until(() => ana.sees('Ben'));
    const cleo = await app.open('Cleo', ana.code);
    void cleo.do((s) => s.enter());
    await pass(20_000);
    says(ana, SECRET);
    says(ben, 'I will tell her. Goodbye!');
    ben.do((s) => s.leave());
    await app.until(() => ana.sees('Cleo'), 60_000);
    await pass(10_000);
    expect(cleo.chat).toEqual(['Ana (Musician) joined the lesson']);
  });

  it('reads what the teacher wrote for them while waiting', async () => {
    const app = new App();
    const [ana, ben] = await lesson(app);
    ben.do((s) => s.leave());
    app.people.delete('Ben');
    await pass(60_000);
    says(ana, 'Cleo, warm up with the scales, I am getting a coffee');
    await pass(60_000);
    const cleo = await next(app, 'Cleo', ana);
    expect(cleo.chat[0]).toBe('Ana: Cleo, warm up with the scales, I am getting a coffee');
    expect(cleo.chat.join()).not.toContain('March');
    // (the line is above it)
    expect(ana.chat.indexOf(LINE)).toBe(ana.chat.findIndex((x) => x.includes('coffee')) - 1);
  });

  it('the teacher’s laptop and tablet both show where the chat begins that this one sees', async () => {
    for (const written of ['laptop', 'tablet']) {
      const app = new App();
      const [ana, tablet] = await withTablet(app);
      await pass(3000);
      // (nothing else is written in Ben's lesson)
      says(written === 'laptop' ? ana : tablet, 'Ben, warm up with the scales');
      await pass(2000);
      const ben = await next(app, 'Ben', ana);
      expect(ben.chat.join()).toContain('scales');
      leaves(app, ben);
      await pass(30_000);
      const cleo = await next(app, 'Cleo', ana);
      expect(cleo.chat.join()).not.toContain('scales');
      expect(
        [ana, tablet].map((v) => v.chat.includes(LINE)),
        `written on the ${written}`,
      ).toEqual([true, true]);
      App.over();
    }
  });

  it('nor when the one before has only just shut the laptop, and the teacher lets the next one in at the door', async () => {
    for (const later of [6, 20, 45]) {
      const app = new App();
      const ana = await app.enter('Ana');
      const ben = await app.enter('Ben', ana.code);
      await app.until(() => connected(ana, 'Ben') && connected(ben, 'Ana'));
      says(ana, SECRET);
      await pass(20 * 60_000);
      const cleo = await app.open('Cleo', ana.code);
      void cleo.do((s) => s.enter());
      await app.until(() => ana.session.knocks.peek().length > 0, 30_000);
      ben.hide();
      ben.page.sleep();
      await pass(later * 1000);
      expect(ana.screen).toBe('room, in: Ben reconnecting');
      ana.do((s) => s.letIn(s.knocks.peek()[0]));
      await app.until(() => connected(cleo, 'Ana'), 60_000);
      await pass(5000);
      expect.soft(cleo.chat.join(), `${later} s after`).not.toContain('March');
      expect.soft(clock(ana), `${later} s after`).toBeLessThan(1);
      App.over();
    }
  });

  it('nor a brother or sister, on the same laptop', async () => {
    const app = new App();
    const ana = await app.enter('Ana');
    const ben = await app.enter('Ben', ana.code);
    await app.until(() => connected(ben, 'Ana'));
    says(ana, SECRET);
    await pass(30 * 60_000);
    ben.do((s) => s.leave());
    await pass(60_000);
    ben.page.run(() => (ben.settings.value = { ...ben.settings.peek(), name: 'Leo' }));
    ben.comeBack();
    await app.until(() => connected(ben, 'Ana') && connected(ana, 'Leo'), 60_000);
    await pass(10_000);
    expect.soft(ben.chat.join()).not.toContain('March');
    expect.soft(clock(ana)).toBeLessThan(1);
  });

  for (const where of ['in a second tab', 'on a tablet'] as const)
    it(`nor while the teacher has the room open ${where} as well`, async () => {
      const app = new App();
      const lan = 'home';
      const ana = await app.enter('Ana', '', { roomLimit: 4 }, { lan });
      const browser = where === 'on a tablet' ? { lan } : { lan, localStorage: ana.tab.localStorage };
      const again = await app.enter('Ana again', ana.code, { name: 'Ana', roomLimit: 4 }, browser);
      const ben = await app.enter('Ben', ana.code);
      await app.until(() => connected(ben, 'Ana') && connected(again, 'Ben'));
      says(ana, SECRET);
      await pass(30 * 60_000);
      ben.do((s) => s.leave());
      app.people.delete('Ben');
      await pass(10 * 60_000);
      const cleo = await app.enter('Cleo', ana.code);
      await app.until(() => connected(cleo, 'Ana'), 60_000);
      await pass(10_000);
      expect.soft(cleo.chat.join()).not.toContain('March');
      expect.soft(clock(ana)).toBeLessThan(1);
    });

  it('(a teacher with a tablet reloads the page in between) nor then; what was written for them meanwhile, they read', async () => {
    const app = new App();
    const [ana, tablet] = await withTablet(app);
    const ben = await app.enter('Ben', ana.code);
    await app.until(() => connected(ben, 'Ana') && connected(ana, 'Ben') && connected(tablet, 'Ben'));
    says(ana, SECRET);
    await pass(20 * 60_000);
    ben.do((s) => s.leave());
    app.people.delete('Ben');
    await pass(30_000);
    await ana.reload();
    await app.until(() => connected(ana, 'Ana'), 60_000);
    await pass(5 * 60_000);
    says(ana, 'Cleo, warm up with the scales');
    const cleo = await app.enter('Cleo', ana.code);
    await app.until(() => connected(cleo, 'Ana'), 60_000);
    await pass(10_000);
    expect.soft(cleo.chat.join()).not.toContain('March');
    expect.soft(cleo.chat.join()).toContain('warm up');
  });

  // (the lesson had begun with the tablet, and the timer rang in the middle of theirs)
  it('the clock starts with them, not with the teacher’s own tablet', async () => {
    const app = new App();
    const [ana, tablet] = await withTablet(app);
    await pass(30 * 60_000);
    const ben = await next(app, 'Ben', ana);
    expect.soft(clock(ana), 'Ben').toBeLessThan(1);
    expect.soft(clock(tablet), 'Ben, on the tablet').toBeLessThan(1);
    // the tablet is opened again between two students
    leaves(app, tablet);
    await pass(60_000);
    leaves(app, ben);
    await pass(60_000);
    await app.enter('Tablet 2', ana.code, { name: 'Ana', roomLimit: 4 }, { lan: 'home' });
    await pass(20 * 60_000);
    await next(app, 'Cleo', ana);
    expect.soft(clock(ana), 'Cleo').toBeLessThan(1);
  });

  // (a page knows its public address, by which two devices are told to be in one home, only once a server has told it)
  for (const [asked, hides] of [
    [0, false],
    [300, false],
    [300, true],
  ] as const)
    it(`nor when the one before had the teacher’s name, and the teacher a tablet (addresses after ${asked} ms${hides ? ', the path hidden' : ''})`, async () => {
      const app = new App();
      app.paths.asked = asked;
      app.paths.hides = hides;
      const [t] = await withTablet(app, 'Maria');
      await pass(30 * 60_000);
      const s = await app.enter('S', t.code, { name: 'Maria' });
      await app.until(() => t.session.peers.peek().filter((p) => p.link === 'connected').length === 2, 60_000);
      await pass(10_000);
      expect.soft(clock(t), 'Maria').toBeLessThan(1);
      expect.soft(clock(s), 'Maria, on her side').toBeLessThan(1);
      says(t, SECRET);
      await pass(20 * 60_000);
      leaves(app, s);
      await pass(5 * 60_000);
      const anna = await app.enter('Anna', t.code);
      await app.until(() => connected(anna, 'Maria') && connected(t, 'Anna'), 60_000);
      await pass(10_000);
      expect.soft(anna.chat.join()).not.toContain('March');
      expect.soft(clock(t), 'Anna').toBeLessThan(1);
      // and once more a Maria
      leaves(app, anna);
      await pass(3 * 60_000);
      await app.enter('S2', t.code, { name: 'Maria' });
      await app.until(() => t.session.peers.peek().filter((p) => p.link === 'connected').length === 2, 60_000);
      await pass(10_000);
      expect.soft(clock(t), 'Maria again').toBeLessThan(1);
    });

  for (const [asked, hides] of [
    [0, false],
    [40, false],
    [100, false],
    [300, false],
    [Infinity, false],
    // (Firefox, in a school that lets no server answer)
    [Infinity, true],
  ] as const)
    it(`finds what the teacher wrote, and only that, when their tablet came in between (addresses after ${asked} ms${hides ? ', the path hidden' : ''})`, async () => {
      const app = new App();
      app.paths.asked = asked;
      app.paths.hides = hides;
      app.brokers.latency = 20;
      app.paths.latency = 5;
      const ana = await app.enter('Ana', '', { roomLimit: 4 }, { lan: 'home' });
      const ben = await next(app, 'Ben', ana);
      says(ana, SECRET);
      await pass(20 * 60_000);
      leaves(app, ben);
      await pass(3 * 60_000);
      says(ana, 'Cleo, this is your new piece');
      ana.do((s) => s.sendFile(new File([new Uint8Array(2000)], 'etude.pdf', { type: 'application/pdf' })));
      const tablet = await app.enter('Tablet', ana.code, { name: 'Ana', roomLimit: 4 }, { lan: 'home' });
      await app.until(() => connected(tablet, 'Ana') && connected(ana, 'Ana'));
      await pass(60_000);
      const cleo = await next(app, 'Cleo', ana);
      await pass(20_000);
      const file = (v: Visitor) => v.session.chat.messages.peek().find((m) => m.file)?.file?.state;
      expect.soft(cleo.chat.join()).toContain('new piece');
      expect.soft(cleo.chat.join()).not.toContain('March');
      expect.soft([file(cleo), file(tablet)]).toEqual(['done', 'done']);
      expect.soft(clock(ana)).toBeLessThan(1);
    });

  it('finds it also when the teacher has reloaded the page since, with their tablet in the room', async () => {
    const app = new App();
    const [ana, tablet] = await withTablet(app);
    says(ana, 'Cleo, this is your new piece');
    await pass(60_000);
    await ana.reload();
    await app.until(() => connected(tablet, 'Ana') && connected(ana, 'Ana'), 60_000);
    await pass(60_000);
    expect.soft(ana.chat.join()).toContain('new piece');
    const cleo = await next(app, 'Cleo', ana);
    await pass(20_000);
    expect.soft(cleo.chat.join()).toContain('new piece');
    says(ana, SECRET);
    leaves(app, cleo);
    await pass(3 * 60_000);
    // and the one after Cleo does not
    const dan = await next(app, 'Dan', ana);
    await pass(20_000);
    expect.soft(dan.chat.join()).not.toMatch(/new piece|March/);
  });

  it('gets the file the teacher chose for them, though it was exported again on the teacher’s disk since', async () => {
    const app = new App();
    const ana = await app.enter('Ana', '', { roomLimit: 4 });
    const etude = new OnDisk([new Uint8Array(2000)], 'etude.pdf', { type: 'application/pdf' });
    ana.do((s) => s.sendFile(etude));
    await pass(60_000);
    etude.gone = true;
    const cleo = await next(app, 'Cleo', ana);
    await pass(20_000);
    const file = (v: Visitor) => v.session.chat.messages.peek().find((m) => m.file)?.file;
    expect([file(cleo)?.state, file(ana)?.state]).toEqual(['done', 'done']);
  });

  for (const tablet of ['', ', with a tablet of the teacher’s in the room', ', that tablet reloads meanwhile'])
    it(`finds what the teacher wrote, and the file shared, between two students${tablet}`, async () => {
      const app = new App();
      const [ana, other] = tablet ? await withTablet(app) : [await app.enter('Ana', '', { roomLimit: 4 })];
      const ben = await next(app, 'Ben', ana);
      await pass(20 * 60_000);
      leaves(app, ben);
      await pass(3 * 60_000);
      says(ana, 'Cleo, this is your new piece');
      ana.do((s) => s.sendFile(new File([new Uint8Array(2000)], 'etude.pdf', { type: 'application/pdf' })));
      await pass(60_000);
      const file = (v: Visitor) => v.session.chat.messages.peek().find((m) => m.file)?.file;
      // (the tablet is the teacher's: it has everything at once)
      expect(file(ana)?.state).toBe(tablet ? 'done' : 'waiting');
      if (other) expect([file(other)?.state, other.chat.join().includes('new piece')]).toEqual(['done', true]);
      if (tablet.includes('reloads')) await other!.reload();
      await pass(60_000);
      const cleo = await next(app, 'Cleo', ana);
      await pass(20_000);
      expect.soft(cleo.chat.join()).toContain('new piece');
      expect.soft(file(cleo)?.state).toBe('done');
      expect.soft(file(ana)?.state).toBe('done');
      // (the line that says what they are not shown stands above it, wherever the teacher looks)
      for (const v of [ana, other])
        if (v)
          expect
            .soft(v.chat.slice(v.chat.findIndex((m) => m.includes('new piece'))).join(), v.name)
            .not.toContain(LINE);
      if (other) {
        expect(other.chat.join(), 'on the tablet').toContain('new piece');
        const files = other.session.chat.messages.peek().filter((m) => m.file);
        expect(files.length, 'on the tablet').toBe(tablet.includes('reloads') ? 0 : 1);
      }
    });

  it('nor from the phone that films the teacher’s hands', async () => {
    const app = new App();
    const ana = await app.enter('Ana', '', { roomLimit: 3 });
    const phone = await app.phone('phone', ana);
    const ben = await app.enter('Ben', ana.code);
    await app.until(() => ana.session.peers.peek().filter((p) => p.link === 'connected').length === 2);
    says(ana, SECRET);
    await pass(60_000);
    expect(phone.chat.join()).not.toContain('March');
    // (nor is it sent there: a page of the release before keeps what it gets, and hands it to whoever comes)
    expect(ana.sent.chat).toBe(1);
    ben.do((s) => s.leave());
    app.people.delete('Ben');
    await pass(60_000);
    const cleo = await next(app, 'Cleo', ana);
    const kept = { id: 'kept', from: ana.session.selfId, name: 'Ana', ts: Date.now(), kind: 'text', text: SECRET };
    phone.do((s) => s['parts'].links().forEach((l) => l.sendControl({ t: 'history', messages: [kept] })));
    await pass(10_000);
    expect(cleo.chat.join()).not.toContain('March');
  });

  it('nor from the one before, who opens the laptop again in the middle of their lesson', async () => {
    for (const minutes of [3, 10, 30]) {
      const app = new App();
      const [ana, ben] = await lesson(app);
      ben.hide();
      ben.page.sleep();
      await pass(100_000);
      const cleo = await next(app, 'Cleo', ana);
      says(ana, 'Cleo, that was lovely');
      await pass((minutes - 2) * 60_000);
      ben.page.wake();
      ben.back();
      await app.until(() => ben.sees('Ana', 'Cleo') && cleo.sees('Ana', 'Ben'), 120_000);
      await pass(10_000);
      expect(cleo.chat.join(), `${minutes} minutes`).not.toContain('March');
      // (whoever is in the lesson now reads what is written in it, and keeps what they had)
      expect(ben.chat, `${minutes} minutes`).toEqual(
        expect.arrayContaining([`Ana: ${SECRET}`, 'Ana: Cleo, that was lovely']),
      );
      App.over();
    }
  });

  it('nor who comes after that one, or comes back: whoever was away does not bring the old chat along', async () => {
    for (const how of ['shut the laptop', 'left'] as const)
      for (const then of ['Cleo reloads', 'Dan joins', 'Cleo is offline for a minute'] as const) {
        const app = new App();
        const [ana, ben] = await lesson(app);
        if (how === 'left') ben.do((s) => s.leave());
        else {
          ben.hide();
          ben.page.sleep();
        }
        app.people.delete('Ben');
        await pass(100_000);
        const cleo = await next(app, 'Cleo', ana);
        await pass(60_000);
        app.people.set('Ben', ben);
        if (how === 'left') ben.comeBack();
        else {
          ben.page.wake();
          ben.back();
        }
        await app.until(() => ben.sees('Ana', 'Cleo') && cleo.sees('Ana', 'Ben'), 120_000);
        await pass(10_000);
        ana.do((s) => s.setPolicy({ locked: false, limit: 4 }));
        let reader = cleo;
        if (then === 'Dan joins') reader = await app.enter('Dan', ana.code);
        else if (then === 'Cleo reloads') await cleo.reload();
        else {
          cleo.page.online = false;
          await pass(70_000);
          cleo.page.online = true;
          cleo.tell('window', 'online');
        }
        await app.until(() => reader.sees('Ana', 'Ben', ...(reader === cleo ? [] : ['Cleo'])), 120_000);
        await pass(10_000);
        for (const v of [cleo, reader]) expect(v.chat.join(), `Ben ${how}, ${then}`).not.toContain('March');
        App.over();
      }
  });

  it('nor when the one before slept through a whole lesson, and finds the teacher alone', async () => {
    const app = new App();
    const [ana, ben] = await lesson(app);
    ben.hide();
    ben.page.sleep();
    app.people.delete('Ben');
    await pass(100_000);
    const cleo = await next(app, 'Cleo', ana);
    says(ana, 'Cleo, that was lovely');
    cleo.do((s) => s.leave());
    app.people.delete('Cleo');
    await pass(60_000);
    app.people.set('Ben', ben);
    ben.page.wake();
    ben.back();
    await app.until(() => ben.sees('Ana') && ana.sees('Ben'), 120_000);
    await pass(10_000);
    // neither lesson goes on: Ben reads nothing of hers, and hands nothing of his to whoever comes next
    expect(ben.chat.join()).not.toContain('lovely');
    says(ben, 'I fell asleep');
    const dan = await app.enter('Dan', ana.code);
    await app.until(() => dan.sees('Ana', 'Ben'), 60_000);
    await pass(10_000);
    expect(dan.chat.join()).not.toContain('March');
    expect(dan.chat.join()).not.toContain('lovely');
    expect(dan.chat).toContain('Ben: I fell asleep');
  });

  it('has a clock of their own after the teacher has reloaded the page between the lessons too', async () => {
    const app = new App();
    const [ana, ben] = await lesson(app);
    ben.do((s) => s.leave());
    app.people.delete('Ben');
    await pass(60_000);
    await ana.reload();
    await pass(60_000);
    const cleo = await next(app, 'Cleo', ana);
    expect(clock(ana)).toBeLessThan(1);
    expect(cleo.chat).toEqual(['Ana (Musician) joined the lesson']);
  });
});

describe('the next student, of a teacher who left and is in the room again', () => {
  it('has a clock of their own', async () => {
    const app = new App();
    const [ana, ben] = await lesson(app);
    for (const v of [ben, ana]) v.do((s) => s.leave());
    app.people.delete('Ben');
    await pass(60_000);
    ana.comeBack();
    await pass(2 * 60_000);
    const cleo = await next(app, 'Cleo', ana);
    for (const v of [ana, cleo]) expect(clock(v), v.name).toBeLessThan(1);
    expect(cleo.chat.join()).not.toContain('March');
  });
});

describe('the same lesson', () => {
  it('someone who tries the app with two devices of their own: a file and the chat are there at once', async () => {
    const app = new App();
    const [laptop, phone] = await withTablet(app, 'Leo');
    says(laptop, 'Does this work?');
    laptop.do((s) => s.sendFile(new File([new Uint8Array(2000)], 'etude.pdf', { type: 'application/pdf' })));
    await pass(5000);
    expect(phone.chat).toEqual(expect.arrayContaining(['Leo: Does this work?', 'Leo: etude.pdf']));
    expect(laptop.session.chat.messages.peek().find((m) => m.file)?.file?.state).toBe('done');
    await phone.reload();
    await app.until(() => connected(phone, 'Leo'), 60_000);
    await pass(5000);
    expect(phone.chat).toContain('Leo: Does this work?');
    expect(clock(laptop)).toBeGreaterThan(0.1);
  });

  it('nor does it matter that the file was shared before the second device was opened', async () => {
    const app = new App();
    const laptop = await app.enter('Leo', '', { roomLimit: 4 }, { lan: 'home' });
    laptop.do((s) => s.sendFile(new File([new Uint8Array(2000)], 'etude.pdf', { type: 'application/pdf' })));
    await pass(60_000);
    const phone = await app.enter('Phone', laptop.code, { name: 'Leo', roomLimit: 4 }, { lan: 'home' });
    await app.until(() => connected(phone, 'Leo'));
    await pass(10_000);
    for (const v of [laptop, phone])
      expect.soft(v.session.chat.messages.peek().find((m) => m.file)?.file?.state, v.name).toBe('done');
  });

  // (each took the other one for herself on another device, and their lesson for over: with the student's mother
  // another one began, in the middle of it)
  for (const reloads of ['nobody', 'the teacher', 'the student'])
    it(`Maria teaches Maria, and somebody else joins them: it goes on (${reloads} reloaded the page before)`, async () => {
      const app = new App();
      const t = await app.enter('T', '', { name: 'Maria', roomLimit: 3 });
      const s = await app.enter('S', t.code, { name: 'Maria' });
      await app.until(() => connected(t, 'Maria') && connected(s, 'Maria'));
      says(t, 'Bar 12: left hand alone');
      await pass(20 * 60_000);
      if (reloads !== 'nobody') await (reloads === 'the teacher' ? t : s).reload();
      await app.until(() => connected(t, 'Maria') && connected(s, 'Maria'), 60_000);
      await pass(5 * 60_000);
      const mother = await app.enter('Mamma', t.code);
      await app.until(() => [t, s].every((v) => connected(v, 'Mamma')), 60_000);
      await pass(10_000);
      expect.soft(clock(t)).toBeGreaterThan(24);
      expect.soft(mother.chat.join()).toContain('Bar 12');
      expect.soft(t.chat).not.toContain(LINE);
    });

  it('Maria teaches Maria: her mother looks in and leaves, her father comes; then the next student', async () => {
    const app = new App();
    const t = await app.enter('T', '', { name: 'Maria', roomLimit: 4 });
    const s = await app.enter('S', t.code, { name: 'Maria' });
    await app.until(() => connected(t, 'Maria') && connected(s, 'Maria'));
    says(t, 'Bar 12: left hand alone');
    await pass(10 * 60_000);
    for (const name of ['Mamma', 'Papa']) {
      const parent = await app.enter(name, t.code);
      await app.until(() => [t, s].every((v) => connected(v, name)), 60_000);
      await pass(5 * 60_000);
      expect.soft(parent.chat.join(), name).toContain('Bar 12');
      leaves(app, parent);
      await pass(60_000);
      says(t, SECRET);
    }
    expect.soft(clock(t)).toBeGreaterThan(20);
    expect.soft(t.chat).not.toContain(LINE);
    leaves(app, s);
    await pass(2 * 60_000);
    const cleo = await app.enter('Cleo', t.code);
    await app.until(() => connected(cleo, 'Maria') && connected(t, 'Cleo'), 60_000);
    await pass(10_000);
    expect.soft(cleo.chat.join()).not.toContain('March');
    expect.soft(clock(t)).toBeLessThan(1);
  });

  const goesOn = (ana: Visitor, ben: Visitor, why: string) => {
    expect(ben.chat, why).toEqual(expect.arrayContaining([`Ana: ${SECRET}`, 'Ben: Sorry, I have been ill']));
    expect(clock(ana), why).toBeGreaterThan(5);
    expect(ana.chat, why).not.toContain(LINE);
  };

  it('goes on for a student who drops out or reloads and comes back', async () => {
    const app = new App();
    const [ana, ben] = await lesson(app);
    await ben.reload();
    await app.until(() => ana.sees('Ben') && ben.sees('Ana'), 60_000);
    goesOn(ana, ben, 'reload');
    await ben.reload(true);
    await app.until(() => ana.sees('Ben') && ben.sees('Ana'), 60_000);
    goesOn(ana, ben, 'crash');
    ben.do((s) => s.leave());
    await pass(60_000);
    ben.comeBack();
    await app.until(() => ana.sees('Ben') && ben.sees('Ana'), 60_000);
    await pass(3000);
    goesOn(ana, ben, 'left and came back');
    ben.page.online = false;
    await pass(5 * 60_000);
    ben.page.online = true;
    ben.tell('window', 'online');
    await app.until(() => ana.sees('Ben') && ben.sees('Ana'), 60_000);
    goesOn(ana, ben, 'five minutes without a network');
  });

  it('and for one who closed the tab by mistake, and opens the link again in a new one', async () => {
    const app = new App();
    const [ana, ben] = await lesson(app);
    ben.close();
    app.people.delete('Ben');
    await pass(90_000);
    const again = await app.enter('Ben', ana.code, {}, { localStorage: ben.tab.localStorage });
    await app.until(() => ana.sees('Ben') && again.sees('Ana'), 60_000);
    await pass(3000);
    expect(again.session.selfId).not.toBe(ben.session.selfId);
    goesOn(ana, again, 'a new tab');
  });

  it('the lesson’s time goes on for whoever closed the tab, whose browser crashed, or who left by mistake', async () => {
    for (const who of ['the teacher', 'the student'])
      for (const how of ['closed the tab', 'crashed', 'pressed Leave, and Rejoin']) {
        const app = new App();
        const [ana, ben] = await lesson(app, 25);
        const [gone, stays] = who === 'the teacher' ? [ana, ben] : [ben, ana];
        let back = gone;
        if (how.startsWith('pressed')) {
          gone.do((s) => s.leave());
          await pass(30_000);
          gone.comeBack();
        } else {
          gone.close(how === 'crashed');
          app.people.delete(gone.name);
          await pass(30_000);
          back = await app.again(gone.name, gone);
        }
        await app.until(() => stays.sees(gone.name) && back.sees(stays.name), 60_000);
        await pass(5000);
        for (const v of [back, stays]) expect(clock(v), `${who} ${how}: ${v.name}'s`).toBeGreaterThan(25);
        App.over();
      }
  });

  it('(not when they tried the connection, and meet for the lesson later, one of them early or not)', async () => {
    for (const early of [0, 2, 15, 58])
      for (const first of ['Ana', 'Ben']) {
        const app = new App();
        const both = await lesson(app);
        for (const v of both) v.do((s) => s.leave());
        await pass((60 - early) * 60_000);
        const [a, b] = first === 'Ana' ? both : [...both].reverse();
        a.comeBack();
        await pass(early * 60_000);
        b.comeBack();
        await app.until(() => a.sees(b.name) && b.sees(a.name), 60_000);
        await pass(5000);
        for (const v of both) expect(clock(v), `${first} is ${early} minutes early: ${v.name}'s`).toBeLessThan(2);
        App.over();
      }
  });

  it('(nor when they meet again later, and the teacher’s tablet was in the room all the while)', async () => {
    for (const after of [25, 60])
      for (const between of ['nothing', 'the teacher reloads the page']) {
        const app = new App();
        const [ana, tablet] = await withTablet(app);
        const ben = await next(app, 'Ben', ana);
        await pass(5 * 60_000);
        expect(clock(ana)).toBeGreaterThan(5);
        ben.do((s) => s.leave());
        await pass((after - 5) * 60_000);
        if (between !== 'nothing') await ana.reload();
        await pass(5 * 60_000);
        ben.comeBack();
        await app.until(() => connected(ben, 'Ana') && connected(ana, 'Ben'), 60_000);
        await pass(5000);
        for (const v of [ana, tablet, ben])
          expect.soft(clock(v), `${after} minutes, ${between}: ${v.name}'s`).toBeLessThan(1);
        App.over();
      }
  });

  it('from another device: the clock goes on, but a name alone is no proof, so not the chat', async () => {
    const app = new App();
    const [ana, ben] = await lesson(app);
    ben.do((s) => s.leave());
    app.people.delete('Ben');
    await pass(60_000);
    const laptop = await next(app, 'Ben', ana);
    expect(clock(ana)).toBeGreaterThan(5);
    expect(laptop.chat.join()).not.toContain('March');
    expect(ana.chat).toContain(LINE);
    // (both at once, the usual way: it is one lesson, and all of it is there)
    laptop.do((s) => s.leave());
    app.people.delete('Ben');
    await pass(60_000);
    const [phone, tablet] = [await next(app, 'Emma', ana), await next(app, 'Emma', ana)];
    says(ana, 'Emma, the left hand alone');
    phone.do((s) => s.leave());
    await tablet.reload();
    await app.until(() => tablet.sees('Ana'), 60_000);
    await pass(5000);
    expect(tablet.chat).toContain('Ana: Emma, the left hand alone');
  });

  it('whoever joins in the middle of it reads what was written so far, also from a teacher who dropped out', async () => {
    const app = new App();
    const [ana, ben] = await lesson(app);
    ana.page.online = false;
    await pass(3 * 60_000);
    ana.page.online = true;
    ana.tell('window', 'online');
    await app.until(() => ana.sees('Ben') && ben.sees('Ana'), 60_000);
    says(ana, 'Here I am again');
    await pass(60_000);
    const dan = await next(app, 'Dan', ana);
    await app.until(() => dan.sees('Ana', 'Ben'), 60_000);
    expect(dan.chat).toEqual(expect.arrayContaining([`Ana: ${SECRET}`, 'Ana: Here I am again']));
    expect(clock(ana)).toBeGreaterThan(5);
    expect(clock(ben)).toBeGreaterThan(5);
  });
});

describe('what is said while the connection is still being made', () => {
  const links = (v: Visitor) => v.session['parts'].links().length;

  it('a message is part of the lesson: no line cuts it off, and it is there after a reload', async () => {
    for (let seed = 1; seed <= 6; seed++)
      for (const who of ['Ana', 'Cleo'] as const) {
        const app = new App(seed);
        const ana = await app.enter('Ana');
        const cleo = await app.open('Cleo', ana.code);
        void cleo.do((s) => s.enter());
        const [writer, reader] = who === 'Ana' ? [ana, cleo] : [cleo, ana];
        // (written as the first sign of them is there)
        for (let i = 0; i < 20_000 && !links(writer); i++) await pass(1);
        says(writer, 'Good morning!');
        await app.until(() => connected(cleo, 'Ana') && connected(ana, 'Cleo'), 60_000);
        await pass(3000);
        expect.soft(reader.chat, `${who} writes, seed ${seed}`).not.toContain(LINE);
        await writer.reload();
        await app.until(() => connected(cleo, 'Ana') && connected(ana, 'Cleo'), 60_000);
        await pass(5000);
        expect.soft(writer.chat, `${who} reloads, seed ${seed}`).toContain(`${who}: Good morning!`);
        App.over();
      }
  });

  it('the metronome is in time for whoever comes, however long the connection took', async () => {
    const beat = (v: Visitor) =>
      v.page.run(() => {
        const s = v.session.metronome.shared.peek();
        return s.beat + ((performance.now() - s.anchor) * s.bpm) / 60_000;
      });
    const app = new App();
    const ana = await app.enter('Ana', '', { roomLimit: 4 });
    const ben = await app.enter('Ben', ana.code);
    await app.until(() => connected(ben, 'Ana'));
    ana.do((s) => {
      s.metronome.setBpm(60);
      s.metronome.start();
    });
    await pass(3000);
    ana.do((s) => s.leave());
    await pass(20_000);
    app.paths.blocked = true;
    const cleo = await app.enter('Cleo', ana.code);
    await pass(7000);
    app.paths.blocked = false;
    await app.until(() => connected(cleo, 'Ben'), 60_000);
    await pass(20_000);
    expect(Math.abs(beat(ben) - beat(cleo))).toBeLessThan(0.1);
  });
});
