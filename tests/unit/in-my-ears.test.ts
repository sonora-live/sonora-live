// How long the way from this page to one's ears is: 20 ms by cable, 200 ms with Bluetooth headphones. What sounds beside
// it, and what is said of the delay, must know.

import { afterEach, expect, it, vi } from 'vitest';
import { App, type Visitor } from './support/app.ts';
import { audioGlobals, FakeContext } from './support/audio.ts';
import { pass } from './support/pages.ts';
import { FakeConnection } from './support/webrtc.ts';

afterEach(() => {
  App.over();
  vi.restoreAllMocks();
});

/** a round trip of the network (s), as a browser measures it */
const TRIP = 0.03;

const plugIn = (v: Visitor, heard: number[]) =>
  v.do(
    (s) =>
      (s.midi.devices.selected.value = {
        kind: 'port',
        key: 'port:p',
        name: 'Clavinova',
        input: { state: 'connected' },
        output: { send: (m: number[]) => void ((m[0] & 0xf0) === 0x90 && heard.push(performance.now())) },
        choice: { wanted: 'port:p', others: [] },
      } as never),
  );

/** Clara hears Ben with headphones that take so long. */
async function lesson(headphones: number) {
  const stats = FakeConnection.prototype.getStats;
  vi.spyOn(FakeConnection.prototype, 'getStats').mockImplementation(async function (this: FakeConnection) {
    const r = await stats.call(this);
    const pair = r.get('pair') as object | undefined;
    if (pair) Object.assign(pair, { currentRoundTripTime: TRIP, responsesReceived: Math.round(performance.now()) });
    return r;
  });
  const app = new App();
  audioGlobals();
  const clara = await app.enter('Clara', '', { echo: 'off' }, { AudioContext: FakeContext });
  const ben = await app.enter('Ben', clara.code, { echo: 'off' }, { AudioContext: FakeContext });
  await app.until(() => app.whole());
  for (const c of FakeContext.all) Object.assign(c, { outputLatency: headphones });
  await pass(5000);
  const voice = () => clara.do((s) => s.heardAfter(s.peers.peek()[0])!);
  return { clara, ben, voice };
}

it.each([
  ['by cable', 0.02],
  ['with Bluetooth headphones', 0.2],
])('%s: his notes sound on her own piano when his voice is in her ears', async (_, headphones) => {
  const { clara, ben, voice } = await lesson(headphones);
  const heard: number[] = [];
  plugIn(clara, heard);
  await pass(5000);
  const struck = performance.now();
  ben.do((s) => s.midi.fromScreen([0x90, 67, 90]));
  await pass(1500);
  expect(heard).toHaveLength(1);
  expect(Math.abs(heard[0] - struck - voice())).toBeLessThan(30);
});

it('she plugs her piano in while he plays: the next note waits for his voice already', async () => {
  const { clara, ben, voice } = await lesson(0.2);
  const heard: number[] = [];
  plugIn(clara, heard);
  const struck = performance.now();
  ben.do((s) => s.midi.fromScreen([0x90, 67, 90]));
  await pass(800);
  expect(Math.abs(heard[0] - struck - voice())).toBeLessThan(30);
});

it('the delay shown beside someone has all of it: “it says 90 ms, so it can’t be my headphones”', async () => {
  const cable = await lesson(0.02);
  const short = cable.voice();
  App.over();
  vi.restoreAllMocks();
  const bluetooth = await lesson(0.2);
  expect(bluetooth.voice() - short).toBe(180);
  // (a microphone, a packet, half the network's round trip, the sound card's block)
  expect(short).toBeGreaterThan(50);
});
