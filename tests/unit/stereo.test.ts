// A piano is wide: who can hear both sides of it hears both sides (src/net/sdp.ts, src/net/peer.ts).
//
// Chromium and Safari played everything in mono, whatever arrived, because our own description did not say stereo. Mono
// is right in one case only: while the app's own canceller takes the others' sound out of the microphone
// (src/media/mic-plan.ts).

import { afterEach, describe, expect, it } from 'vitest';
import { App, type Visitor } from './support/app.ts';
import { audioGlobals, FakeContext } from './support/audio.ts';
import { pass } from './support/pages.ts';

afterEach(() => App.over());

/** how many channels each connection of someone sends, and plays of what arrives */
const channels = (app: App, v: Visitor) =>
  app.paths
    .of(v.page)
    .filter((c) => c.connectionState === 'connected')
    .map((c) => ({ sends: c.encodes, plays: c.decodes }));

async function lesson(his: object = {}) {
  const app = new App();
  audioGlobals();
  const ana = await app.enter('Ana', '', { echo: 'off' });
  const ben = await app.enter('Ben', ana.code, { echo: 'off', ...his }, { AudioContext: FakeContext });
  await app.until(() => app.whole());
  await pass(3000);
  return { app, ana, ben };
}

describe('two channels', () => {
  it('a stereo piano is heard in stereo, on both sides', async () => {
    const { app, ana, ben } = await lesson();
    expect(channels(app, ana)).toEqual([{ sends: 2, plays: 2 }]);
    expect(channels(app, ben)).toEqual([{ sends: 2, plays: 2 }]);
    expect(app.whole()).toBe(true);
  });

  it('on a phone’s speakers it is heard in mono, with headphones in stereo, and they are asked for no more than once', async () => {
    const { app, ana, ben } = await lesson({ echo: 'auto', canceller: 'music' });
    expect(channels(app, ben)).toEqual([{ sends: 2, plays: 1 }]);
    expect(channels(app, ana)).toEqual([{ sends: 1, plays: 2 }]);
    let before = [ana, ben].map((v) => v.sent.sig ?? 0);
    const asked = () => {
      const now = [ana, ben].map((v) => v.sent.sig ?? 0);
      const n = now.map((x, i) => x - before[i]);
      before = now;
      return n;
    };
    for (const [listening, heard] of [
      ['headphones', 2],
      ['speakers', 1],
    ] as const) {
      ben.do((s) => s.setListening(listening));
      await pass(10_000);
      expect(channels(app, ben), listening).toEqual([{ sends: 2, plays: heard }]);
      expect(channels(app, ana), listening).toEqual([{ sends: heard, plays: 2 }]);
      // one offer, one answer
      expect(asked(), listening).toEqual([1, 1]);
    }
    expect(app.whole()).toBe(true);
  });

  it('both plug their headphones in at the same moment, or change their minds at once', async () => {
    const { app, ana, ben } = await lesson({ echo: 'on', canceller: 'music' });
    for (const v of [ana, ben]) v.do((s) => (s.media.mono.value = true));
    await pass(5000);
    expect([ana, ben].map((v) => channels(app, v))).toEqual([[{ sends: 1, plays: 1 }], [{ sends: 1, plays: 1 }]]);
    for (const later of [0, 1, 5, 40]) {
      for (const mono of [false, true, false, true, false]) {
        ana.do((s) => (s.media.mono.value = mono));
        await pass(later);
        ben.do((s) => (s.media.mono.value = mono));
      }
      await pass(8000);
      expect([ana, ben].map((v) => channels(app, v))).toEqual([[{ sends: 2, plays: 2 }], [{ sends: 2, plays: 2 }]]);
      expect(app.whole()).toBe(true);
      for (const v of [ana, ben]) v.do((s) => (s.media.mono.value = true));
      await pass(8000);
    }
  });

  it('said while the connection is still being made', async () => {
    const app = new App();
    const ana = await app.enter('Ana', '', { echo: 'off' });
    const ben = await app.enter('Ben', ana.code, { echo: 'off' });
    for (let i = 0; i < 40 && !app.whole(); i++) {
      ben.do((s) => (s.media.mono.value = !s.media.mono.peek()));
      await pass(70);
    }
    await app.until(() => app.whole());
    ben.do((s) => (s.media.mono.value = true));
    await pass(8000);
    expect(channels(app, ben)).toEqual([{ sends: 2, plays: 1 }]);
    expect(channels(app, ana)).toEqual([{ sends: 1, plays: 2 }]);
  });
});
