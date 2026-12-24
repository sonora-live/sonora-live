// What the app says by itself in a lesson is so, for the one who reads it (src/app/session.ts): of the instrument that
// goes to the others as MIDI, of the microphone beside it, of a file that reached only some of them.

import { afterEach, describe, expect, it } from 'vitest';
import type { Settings } from '../../src/app/settings.ts';
import { App, type Visitor } from './support/app.ts';
import { pass } from './support/pages.ts';

afterEach(() => App.over());

const plug = (v: Visitor, name: string) =>
  v.do((s) => {
    s.midi.devices.selected.value = {
      kind: 'port',
      key: `port:${name}`,
      name,
      input: {},
      output: { name, send() {} },
      choice: { wanted: `port:${name}`, others: [] },
    } as never;
  });
const midi = (v: Visitor, x: Partial<Settings['midi']>) =>
  v.do(() => {
    const s = v.settings.peek();
    v.settings.value = { ...s, midi: { ...s.midi, ...x } };
  });

/** the messages shown to `v` from now on, title and text */
async function listen(v: Visitor): Promise<string[]> {
  const { toasts } = await v.page.run(() => import('../../src/app/notify.ts'));
  const said: string[] = [];
  let seen = new Set<number>();
  toasts.subscribe((l) => {
    for (const x of l) if (!seen.has(x.id)) said.push([x.title, x.body].filter(Boolean).join(' | '));
    seen = new Set(l.map((x) => x.id));
  });
  said.length = 0;
  return said;
}

/** a teacher and a student */
async function lesson() {
  const app = new App();
  const ana = await app.enter('Ana');
  const toAna = await listen(ana);
  const ben = await app.enter('Ben', ana.code);
  const toBen = await listen(ben);
  await app.until(() => app.whole());
  await pass(1000);
  const quiet = () => (toAna.length = toBen.length = 0);
  quiet();
  return { app, ana, ben, toAna, toBen, quiet };
}

describe('a teacher with a digital piano', () => {
  it('whose student leaves: nothing is said of a piano that is still there', async () => {
    const { ana, ben, toAna, quiet } = await lesson();
    plug(ana, 'FP-30X');
    await pass(10_000);
    quiet();
    ben.do((s) => s.leave());
    await pass(15_000);
    expect(ana.session.midi.devices.connected.peek()).toBe(true);
    expect(toAna.filter((x) => /MIDI|Microphone/.test(x))).toEqual([]);
    expect(ana.session.soundMode.peek()).toBe('pure');
    expect(ana.session.media.modeAsked).toBe('pure');
  });

  it('whose student does not want the notes any more: it does not say that MIDI is off', async () => {
    const { ana, ben, toAna, quiet } = await lesson();
    plug(ana, 'FP-30X');
    await pass(10_000);
    quiet();
    midi(ben, { playOn: 'off' });
    await pass(15_000);
    expect(toAna).toEqual([
      'Microphone: instrument and voice | Your playing no longer reaches the others as MIDI, so your microphone sends your instrument again.',
    ]);
  });

  it('is announced when it is connected, not when it sends again after a pause; and that it is heard, if it is', async () => {
    const { ana, ben, toBen, quiet } = await lesson();
    midi(ben, { playOn: 'off' });
    await pass(1000);
    plug(ana, 'FP-30X');
    await pass(3000);
    expect(toBen).toEqual(['Ana connected FP-30X']);
    midi(ben, { playOn: 'auto' });
    midi(ana, { send: false });
    await pass(3000);
    quiet();
    midi(ana, { send: true });
    await pass(3000);
    expect(toBen).toEqual([]);
  });
});

it('a sheet sent to two students, one of whom loses the connection meanwhile: the teacher reads who has not got it', async () => {
  const { app, ana } = await lesson();
  ana.do((s) => s.setPolicy({ locked: true, limit: 3 }));
  await pass(500);
  const cid = await app.enter('Cid', ana.code);
  await app.until(() => app.whole());
  type Links = { links(): { id: string; file: { readyState: string } }[] };
  const { parts } = ana.session as unknown as { parts: Links };
  ana.do((s) => {
    s.sendFile(new File([new Uint8Array(900_000)], 'etude.pdf', { type: 'application/pdf' }));
    parts.links().find((l) => l.id === cid.session.selfId)!.file.readyState = 'closed';
  });
  await pass(5000);
  const chat = ana.session.chat.messages.peek();
  expect(chat.find((m) => m.kind === 'file')?.file?.state).toBe('done');
  expect(chat.filter((m) => m.kind === 'system').map((m) => m.text)).toContain('“etude.pdf” did not reach Cid.');
});

it('the teacher leaves while a slow student still gets a sheet: the next lesson’s chat does not begin with that', async () => {
  const { app, ana } = await lesson();
  ana.do((s) => s.setPolicy({ locked: true, limit: 3 }));
  await pass(500);
  const cid = await app.enter('Cid', ana.code);
  await app.until(() => app.whole());
  type Links = { links(): { id: string; file: { bufferedAmount: number } }[] };
  const { parts } = ana.session as unknown as { parts: Links };
  ana.do((s) => {
    // (what was given to their channel does not get away)
    parts.links().find((l) => l.id === cid.session.selfId)!.file.bufferedAmount = 300_000;
    s.sendFile(new File([new Uint8Array(900_000)], 'etude.pdf', { type: 'application/pdf' }));
  });
  await pass(3000);
  ana.do((s) => s.leave());
  await pass(3000);
  expect(ana.session.chat.messages.peek().map((m) => m.text ?? m.file?.name)).toEqual([]);
});

for (const how of ['refused', 'busy', 'blocked'] as const)
  it(`a parent who watches presses Unmute, and there is no microphone (${how}): why is said`, async () => {
    const app = new App();
    const ana = await app.enter('Ana');
    const mum = await app.observer('Mum', ana.code);
    await app.until(() => ana.sees('Observer') && mum.sees('Ana'));
    await pass(3000);
    mum.tab.mics = [{ deviceId: 'default', label: 'audio', [how]: true }];
    mum.page.run(() => mum.tab.open.forEach((t) => t.end()));
    await pass(5000);
    const before = mum.toasts.length;
    const { turnMicrophone } = await mum.page.run(() => import('../../src/ui/devices.ts'));
    mum.do(() => void turnMicrophone(true));
    await pass(5000);
    const said = () => [...new Set(mum.toasts.slice(before))].filter((x) => x !== 'Ana joined');
    expect(said()).toHaveLength(1);
    expect(said()[0]).toMatch({ refused: /blocked/, busy: /used by another app/, blocked: /does not let/ }[how]);
    // muting says nothing
    mum.do(() => void turnMicrophone(false));
    await pass(5000);
    expect(said()).toHaveLength(1);
  });

it('the background that could not be blurred is spoken of once, and not again in another language', async () => {
  const { ana, toAna } = await lesson();
  ana.do(() => (ana.settings.value = { ...ana.settings.peek(), blur: true }));
  ana.do((s) => (s.media.blur.value = 'failed'));
  await pass(1000);
  const said = () => toAna.filter((x) => /blur/i.test(x) || /arrière-plan/.test(x));
  expect(said()).toHaveLength(1);
  await pass(20 * 60_000);
  ana.do(() => (ana.settings.value = { ...ana.settings.peek(), language: 'fr' }));
  await pass(5000);
  expect(said()).toHaveLength(1);
});
