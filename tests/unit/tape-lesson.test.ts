// Whose notes a recording's own pianos play, in a whole lesson: with the microphones as they really are (the rest is in
// tape.test.ts).
import { afterEach, expect, it, vi } from 'vitest';
import type { Settings } from '../../src/app/settings.ts';
import type { MidiTape } from '../../src/midi/tape.ts';
import { App, type Visitor } from './support/app.ts';
import { audioGlobals, FakeContext } from './support/audio.ts';
import { pass } from './support/pages.ts';

afterEach(() => {
  App.over();
  vi.restoreAllMocks();
});

const plugIn = (v: Visitor, name: string, sounds: string[]) =>
  v.do(
    (s) =>
      (s.midi.devices.selected.value = {
        kind: 'port',
        key: `port:${name}`,
        name,
        input: { state: 'connected' },
        output: { send: (m: number[]) => void ((m[0] & 0xf0) === 0x90 && sounds.push(`Ben ${m[1]}`)) },
        choice: { wanted: `port:${name}`, others: [] },
      } as never),
  );

/** Clara has a digital piano, and records. `taped`: what the recording's own pianos play; `sounds`: hers */
async function lesson(clara: Partial<Settings>, ben: Partial<Settings>, benHasPiano: boolean) {
  const app = new App();
  audioGlobals();
  const a = await app.enter('Clara', '', { echo: 'off', ...clara }, { AudioContext: FakeContext });
  const b = await app.enter('Ben', a.code, { echo: 'off', ...ben }, { AudioContext: FakeContext });
  await app.until(() => app.whole());
  const sounds: string[] = [];
  plugIn(a, 'Disklavier', sounds);
  if (benHasPiano) plugIn(b, 'P-125', []);
  await pass(12_000);
  const taped: string[] = [];
  a.do((s) => {
    const tape = (s.recorder as unknown as { host: { tape(): MidiTape } }).host.tape() as unknown as {
      sitDown(who: string): { midi(m: number[], who: string): void };
    };
    const sitDown = tape.sitDown.bind(tape);
    tape.sitDown = (who) => {
      const piano = sitDown(who);
      const midi = piano.midi.bind(piano);
      piano.midi = (m, w) => {
        if ((m[0] & 0xf0) === 0x90 && m[2]) taped.push(`${w === 'local' ? 'Clara' : 'Ben'} ${m[1]}`);
        midi(m, w);
      };
      return piano;
    };
  });
  return { b, sounds, taped };
}

it('Ben’s notes on Clara’s piano, which her microphone hears: they are in the recording once', async () => {
  // (he does not want hers on his piano: her microphone stays as it is, for the piano in the room)
  const one = await lesson({}, { midi: { playOn: 'off' } } as never, true);
  one.b.do((s) => s.midi.devices.onMessage([0x90, 67, 90], performance.now()));
  await pass(500);
  expect(one).toMatchObject({ sounds: ['Ben 67'], taped: [] });
});

it('Ben has no instrument and plays the keys on his screen, which sound on Clara’s piano: they are in it too', async () => {
  const { b, sounds, taped } = await lesson({}, {}, false);
  b.do((s) => s.midi.fromScreen([0x90, 67, 90]));
  await pass(500);
  expect(sounds).toEqual(['Ben 67']);
  expect(taped).toEqual(['Ben 67']);
});

it('alone, a tab is shared with its sound, and then the whole screen: the second sound is in the recording too', async () => {
  const app = new App();
  audioGlobals();
  const ana = await app.enter('Clara', '', { echo: 'off' }, { AudioContext: FakeContext });
  const { effect } = await ana.page.run(() => import('@preact/signals'));
  let taken: unknown = null;
  // (what a recording does with it: src/app/take.ts)
  ana.do((s) => {
    const { host } = s.recorder as unknown as { host: { screenSound(): unknown } };
    effect(() => void (taken = host.screenSound()));
  });
  for (const all of [false, true]) {
    ana.tab.sharesAll = all;
    ana.do((s) => void s.media.shareScreen());
    await pass(3000);
    // (a tab's comes through the engine, with everything that is heard here)
    expect(!!ana.session.media.screenAudio.peek()).toBe(true);
    expect(!!taken).toBe(all);
    ana.do((s) => s.media.stopExtra());
    await pass(3000);
    expect(taken).toBe(null);
  }
});
