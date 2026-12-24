// Pressed by mistake in a lesson (src/app/session.ts): what one wrong tap would take away can be had back. (The score,
// the track and the video: shared-tools.test.ts. The library: library.test.ts.)

import { afterEach, describe, expect, it } from 'vitest';
import { App, type Visitor } from './support/app.ts';
import { pass } from './support/pages.ts';

afterEach(() => App.over());

const file = (size = 900_000) =>
  new File([new Uint8Array(size)], 'the wrong one.jpg', { type: 'application/octet-stream' });
const files = (v: Visitor) =>
  v.session.chat.messages
    .peek()
    .filter((m) => m.file)
    .map((m) => ({ id: m.file!.id, state: m.file!.state }));
describe('at the door', () => {
  it('the ✕ instead of “Let in”: whoever knocked can still be let in', async () => {
    const app = new App();
    const ana = await app.enter('Ana');
    const ben = await app.enter('Ben', ana.code);
    await app.until(() => app.whole());
    void app.enter('Cleo', ana.code);
    await app.until(() => ana.session.knocks.peek().length === 1, 20_000);
    ana.do((s) => s.dismissKnock(s.knocks.peek()[0]));
    // (they go on knocking, every few seconds)
    let asked = 0;
    ana.do((s) => s.knocks.subscribe((k) => void (asked += k.length)));
    await pass(30_000);
    expect(asked).toBe(0);
    expect(ana.sees('Ben')).toBe(true);
    ana.press('Cleo stays outside');
    await app.until(() => ana.sees('Ben', 'Cleo') && ben.sees('Ana', 'Cleo'), 20_000);
  });
});

describe('the wrong file in the chat', () => {
  it('chosen while waiting: it is taken out again, and whoever comes does not get it', async () => {
    const app = new App();
    const ana = await app.enter('Ana');
    ana.do((s) => {
      s.sendFile(file());
      s.sendChat('Bars 12 to 20, please');
    });
    await pass(1000);
    expect(files(ana)).toMatchObject([{ state: 'waiting' }]);
    ana.do((s) => s.stopFile(files(ana)[0].id));
    expect(files(ana)).toEqual([]);
    const ben = await app.enter('Ben', ana.code);
    await app.until(() => app.whole());
    await pass(10_000);
    expect([files(ben), ben.chat.join().includes('Bars 12 to 20')]).toEqual([[], true]);
  });

  it('on its way: it does not arrive whole, both sides say so, and the next one does', async () => {
    const app = new App();
    const ana = await app.enter('Ana');
    const ben = await app.enter('Ben', ana.code);
    await app.until(() => app.whole());
    type Links = { links(): { file: { bufferedAmount: number } }[] };
    const { file: channel } = (ana.session as unknown as { parts: Links }).parts.links()[0];
    ana.do((s) => {
      // (a slow connection: what was given to the channel has not left yet)
      channel.bufferedAmount = 5_000_000;
      s.sendFile(file());
    });
    await pass(1000);
    expect(files(ana)).toMatchObject([{ state: 'moving' }]);
    ana.do((s) => s.stopFile(files(ana)[0].id));
    channel.bufferedAmount = 0;
    await pass(3000);
    expect([files(ana), files(ben)]).toMatchObject([[{ state: 'failed' }], [{ state: 'failed' }]]);
    ana.do((s) => s.sendFile(file(2000)));
    await pass(3000);
    expect(files(ben).map((f) => f.state)).toEqual(['failed', 'done']);
  });
});

describe('the wrong file, with the teacher’s own tablet in the room', () => {
  type Links = { links(): { file: { bufferedAmount: number } }[] };
  const links = (v: Visitor) => (v.session as unknown as { parts: Links }).parts.links();
  const withTablet = async (app: App) => {
    const ana = await app.enter('Ana', '', { roomLimit: 4 }, { lan: 'home' });
    const tablet = await app.enter('Tablet', ana.code, { name: 'Ana', roomLimit: 4 }, { lan: 'home' });
    await app.until(() => links(ana).length === 1);
    await pass(3000);
    return [ana, tablet];
  };

  it('which has it: it can still be kept from the student who comes later', async () => {
    const app = new App();
    const [ana, tablet] = await withTablet(app);
    ana.do((s) => s.sendFile(file()));
    await pass(3000);
    expect([files(ana), files(tablet)]).toMatchObject([[{ state: 'done' }], [{ state: 'done' }]]);
    // (what the ✕ is shown by)
    expect(ana.session.chat.messages.peek().find((m) => m.file)!.lesson).toBe('');
    ana.do((s) => s.stopFile(files(ana)[0].id));
    const ben = await app.enter('Ben', ana.code);
    await app.until(() => links(ana).length === 2);
    await pass(5000);
    expect([files(ana), files(ben)]).toEqual([[], []]);
  });

  it('goes to the tablet once, though its connection is lost and made again', async () => {
    const app = new App();
    const ana = await app.enter('Ana', '', { roomLimit: 4 }, { lan: 'home' });
    let sent = 0;
    const page = ana.session as unknown as { sendChatFile(...of: unknown[]): void };
    const { sendChatFile } = page;
    page.sendChatFile = (...of) => (sent++, sendChatFile.apply(page, of));
    ana.do((s) => s.sendFile(file()));
    const tablet = await app.enter('Tablet', ana.code, { name: 'Ana', roomLimit: 4 }, { lan: 'home' });
    await app.until(() => files(tablet).length === 1);
    await pass(3000);
    const first = links(ana)[0];
    app.paths.giveUp(ana.page, tablet.page);
    await pass(60_000);
    expect(links(ana)[0]).not.toBe(first);
    expect([ana.sees('Ana'), sent, files(tablet).length]).toEqual([true, 1, 1]);
  });

  it('which is still getting it when the student comes: it is stopped for both, and not said to be sent before', async () => {
    const app = new App();
    const [ana] = await withTablet(app);
    const slow = links(ana)[0].file;
    ana.do((s) => {
      slow.bufferedAmount = 5_000_000;
      s.sendFile(file());
    });
    await pass(1000);
    const ben = await app.open('Ben', ana.code);
    void ben.do((x) => x.enter());
    for (let i = 0; i < 3000 && links(ana).length < 2; i++) await pass(10);
    let full = 5_000_000;
    Object.defineProperty(links(ana).find((l) => l.file !== slow)!.file, 'bufferedAmount', {
      get: () => full,
      set() {},
    });
    await pass(5000);
    slow.bufferedAmount = 0;
    await pass(2000);
    expect(files(ana)).toMatchObject([{ state: 'moving' }]);
    ana.do((s) => s.stopFile(files(ana)[0].id));
    full = 0;
    await pass(3000);
    expect([files(ana), files(ben)]).toMatchObject([[{ state: 'failed' }], [{ state: 'failed' }]]);
  });
});

describe('leaving', () => {
  it('asks first while something written or chosen for whoever comes would be lost with it', async () => {
    const app = new App();
    const ana = await app.enter('Ana');
    expect(ana.session.onlyHere.peek()).toBe(false);
    ana.do((s) => s.sendChat('Your new piece is on page 12'));
    expect(ana.session.onlyHere.peek()).toBe(true);
    const ben = await app.enter('Ben', ana.code);
    await app.until(() => app.whole());
    await pass(3000);
    expect(ben.chat.join()).toContain('page 12');
    expect(ana.session.onlyHere.peek()).toBe(false);
  });
});

it('the lesson timer started again: it can go on from where it was, but not once the lesson is over', async () => {
  const app = new App();
  const ana = await app.enter('Ana');
  await app.enter('Ben', ana.code);
  await app.until(() => app.whole());
  await pass(20 * 60_000);
  const was = ana.session.startedAt.peek();
  expect(was).toBeGreaterThan(0);
  ana.do((s) => s.startClock());
  expect(ana.session.startedAt.peek()).toBeGreaterThan(was + 19 * 60_000);
  ana.do((s) => s.startClock(was));
  expect(ana.session.startedAt.peek()).toBe(was);
  ana.do((s) => s.leave());
  ana.do((s) => s.startClock(was));
  expect(ana.session.startedAt.peek()).toBe(0);
});
