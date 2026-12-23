// A phone lent as a camera lies beside the instrument: it films, and makes no sound of its own. (That it is seen by
// everyone, and takes no place in the room: session.test.ts.)

import { afterEach, expect, it } from 'vitest';
import type { Settings } from '../../src/app/settings.ts';
import { App, type Visitor } from './support/app.ts';
import { audioGlobals, FakeContext } from './support/audio.ts';
import { pass } from './support/pages.ts';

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

it('its owner’s microphone stays as it was: the piano still reaches a student who hears no MIDI', async () => {
  const app = new App();
  const ana = await app.enter('Ana');
  await app.enter('Ben', ana.code, { midi: { playOn: 'off' } as Settings['midi'] });
  await app.until(() => app.whole());
  ana.do((s) => {
    const port = { name: 'FP-30X', send() {} } as never;
    s.midi.devices.selected.value = { kind: 'port', key: 'port:fp-30x', name: 'FP-30X', input: port, output: port };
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
