// Someone's device goes from one network to another in the middle of a lesson, or the internet behind their router is gone
// for a while: how long nobody hears anybody.

import { afterEach, describe, expect, it } from 'vitest';
import { App, type Visitor } from './support/app.ts';
import { pass } from './support/pages.ts';

afterEach(() => App.over());

async function lesson(seed: number) {
  const app = new App(seed);
  const ana = await app.enter('Ana');
  const ben = await app.enter('Ben', ana.code);
  await app.until(() => ana.sees('Ben') && ben.sees('Ana'), 20_000);
  await pass(20_000 + seed * 337);
  return { app, ana, ben, who: seed % 2 ? ana : ben };
}
/** How long until they hear each other (ms). */
const heard = (app: App, ana: Visitor, ben: Visitor) =>
  app.until(
    () => ana.sees('Ben') && ben.sees('Ana') && [ana, ben].every((v) => app.paths.of(v.page).every((c) => c.reaches)),
    90_000,
  );
/** `who` is on another network, `gap` ms after the first is gone. */
async function goes(app: App, who: Visitor, gap: number) {
  who.page.online = false;
  await pass(gap);
  app.paths.move(who.page);
  app.brokers.lose(who.page);
  who.page.online = true;
}

describe('a phone goes from the Wi-Fi to the mobile network', () => {
  for (const gap of [0, 2000, 4000])
    it(`${gap / 1000} s without any: they hear each other within a second of the browser being online`, async () => {
      for (let seed = 1; seed <= 6; seed++) {
        const { app, ana, ben, who } = await lesson(seed);
        await goes(app, who, gap);
        who.tell('window', 'online');
        expect(await heard(app, ana, ben), `seed ${seed}`).toBeLessThan(1000);
        App.over();
      }
    });

  it('an iPhone goes over without a gap, and no page is told: within four seconds', async () => {
    for (let seed = 1; seed <= 6; seed++) {
      const { app, ana, ben, who } = await lesson(seed);
      await goes(app, who, 0);
      expect(await heard(app, ana, ben), `seed ${seed}`).toBeLessThan(4000);
      App.over();
    }
  });
});

it('one is in Firefox: they find each other again however often the network of either changes', async () => {
  const app = new App(5);
  const ana = await app.enter('Ana');
  app.paths.firefox = (page) => page.name === 'Ben';
  const ben = await app.enter('Ben', ana.code);
  await app.until(() => ana.sees('Ben') && ben.sees('Ana'), 20_000);
  await pass(20_000);
  for (const who of [ana, ben, ana]) {
    await goes(app, who, 2000);
    who.tell('window', 'online');
    expect(await heard(app, ana, ben)).toBeLessThan(1000);
    await pass(20_000);
    expect(app.paths.of(ana.page)[0].signalingState).toBe('stable');
  }
});

for (const browser of ['Chrome', 'Firefox'])
  it(`while they hear each other, a network that comes and goes changes nothing (${browser})`, async () => {
    const { app, ana, ben } = await lesson(1);
    app.paths.firefox = () => browser === 'Firefox';
    const [before] = app.paths.of(ana.page);
    const said = before.localDescription?.sdp;
    ana.tell('window', 'online');
    await pass(60_000);
    expect(await heard(app, ana, ben)).toBe(0);
    expect(app.paths.of(ana.page)).toEqual([before]);
    expect(before.localDescription?.sdp).toBe(said);
  });

it('the internet behind the router is gone for five minutes, and no browser notices: back within seconds of it', async () => {
  const waits: number[] = [];
  for (let seed = 1; seed <= 6; seed++) {
    const { app, ana, ben, who } = await lesson(seed);
    who.page.online = false;
    await pass(5 * 60_000 + seed * 1313);
    app.brokers.lose(who.page);
    who.page.online = true;
    waits.push(await heard(app, ana, ben));
    App.over();
  }
  expect(Math.max(...waits)).toBeLessThan(20_000);
});
