// What is heard of the others (src/app/voices.ts), in the whole session: on the output in use, whatever is plugged
// in or pulled out, and again after a call, or once the browser allows it.

import { afterEach, describe, expect, it } from 'vitest';
import { App, type Visitor } from './support/app.ts';
import { audioGlobals, FakeContext } from './support/audio.ts';
import { pass } from './support/pages.ts';

afterEach(() => App.over());

const USB = { deviceId: 'usb', label: 'USB Headphones' };

/** Ana (whose browser is `like` this) and Ben, who hear each other. */
async function pair(
  like: Partial<Visitor['tab']> = {},
  speakerId = '',
): Promise<{ app: App; ana: Visitor; ben: Visitor }> {
  const app = new App();
  audioGlobals();
  const ana = await app.enter('Ana', '', { speakerId }, { AudioContext: FakeContext, ...like });
  const ben = await app.enter('Ben', ana.code);
  await app.until(() => app.whole());
  await pass(500);
  return { app, ana, ben };
}

const states = (v: Visitor) => Object.values(v.session.voices.states);
/** where the engine plays (the track, the metronome, the piano) */
const engineOn = () => FakeContext.engine.sinkId;

describe('the output in use', () => {
  it('unplugged in the lesson: the voices and the engine go on, on the system’s own', async () => {
    const { ana } = await pair({ outputs: [{ deviceId: 'default', label: 'Speakers' }, USB] }, 'usb');
    expect(ana.tab.heard).toEqual(['usb']);
    expect(engineOn()).toBe('usb');
    ana.tab.devices(ana.page, (t) => t.outputs.pop());
    await pass(100);
    expect(ana.tab.heard).toEqual(['']);
    expect(engineOn()).toBe('');
    expect(ana.session.media.outputLabel.peek()).toBe('Speakers');
  });

  it('the engine, which the browser stops with its output, starts again on the next one', async () => {
    const { ana } = await pair({ outputs: [{ deviceId: 'default', label: 'Speakers' }, USB] }, 'usb');
    const ctx = FakeContext.engine;
    FakeContext.starts = 'never'; // (on an output that is gone)
    ctx.change('suspended');
    await pass(1000);
    FakeContext.starts = 'at once';
    ana.tab.devices(ana.page, (t) => t.outputs.pop());
    await pass(100);
    expect(ctx.state).toBe('running');
  });

  it('plugged in again: everything goes back to it', async () => {
    const { ana } = await pair({ outputs: [{ deviceId: 'default', label: 'Speakers' }, USB] }, 'usb');
    for (const there of [false, true, false, true])
      ana.tab.devices(ana.page, (t) => (there ? t.outputs.push(USB) : t.outputs.pop()));
    await pass(100);
    expect(ana.tab.heard).toEqual(['usb']);
    expect(engineOn()).toBe('usb');
    expect(ana.session.media.headphones.peek()).toBe(true);
  });

  it('missing from the start: heard on the system’s own, until it is plugged in', async () => {
    const { ana } = await pair({}, 'usb');
    expect(ana.tab.heard).toEqual(['']);
    ana.tab.devices(ana.page, (t) => t.outputs.push(USB));
    await pass(100);
    expect(ana.tab.heard).toEqual(['usb']);
  });
});

describe('an output the browser does not give', () => {
  const outputs = [{ deviceId: 'default', label: 'Speakers' }, USB];

  it('refused: heard where it was, and asked for again only when the devices change', async () => {
    const { ana } = await pair({ outputs, moves: 'refused' }, 'usb');
    await pass(10_000);
    expect(ana.tab.heard).toEqual(['']);
    expect(ana.tab.moved).toBe(1);
    ana.tab.moves = 'yes';
    ana.tab.devices(ana.page, () => {});
    await pass(100);
    expect(ana.tab.heard).toEqual(['usb']);
  });

  it('no choice at all (Safari on a phone): heard', async () => {
    const { ana } = await pair({ outputs, moves: 'never' }, 'usb');
    expect(ana.tab.heard).toEqual(['']);
  });
});

describe('sound that stopped', () => {
  it('a browser that wants a tap first: a button says so, and any tap will do', async () => {
    const { ana } = await pair({ wantsTap: true });
    expect(states(ana)).toEqual(['blocked']);
    expect(ana.session.needsTap.peek()).toBe(true);
    ana.tab.wantsTap = false;
    ana.tell('window', 'touchend');
    await pass(10);
    expect(ana.tab.heard).toHaveLength(1);
    expect(ana.session.needsTap.peek()).toBe(false);
  });

  it('after a phone call: heard again as soon as the page is looked at', async () => {
    const { ana } = await pair();
    ana.hide();
    ana.page.run(() => ana.tab.audio.forEach((e) => e.pause()));
    expect(ana.tab.heard).toEqual([]);
    ana.back();
    await pass(10);
    expect(ana.tab.heard).toHaveLength(1);
    expect(ana.session.needsTap.peek()).toBe(false);
  });

  it('a call taken with the lesson on the screen: heard again when it is over, and not a moment before', async () => {
    const { ana } = await pair();
    const ctx = FakeContext.engine;
    ctx.resumed = 0;
    ctx.change('interrupted');
    ana.page.run(() => ana.tab.audio.forEach((e) => e.pause()));
    await pass(30_000);
    expect(ctx.resumed).toBe(0);
    expect(ana.tab.heard).toEqual([]);
    expect(ana.session.needsTap.peek()).toBe(true);
    ctx.change('suspended'); // over, and the system starts nothing
    await pass(500);
    expect(ctx.state).toBe('running');
    expect(ana.tab.heard).toHaveLength(1);
    expect(ana.session.needsTap.peek()).toBe(false);
  });

  it('someone leaves while their sound is held back: no button for a sound that is over', async () => {
    const { app, ana, ben } = await pair({ wantsTap: true });
    ben.do((s) => s.leave());
    app.people.delete('Ben');
    await pass(5000);
    expect(ana.session.needsTap.peek()).toBe(false);
  });
});
