// Two people call each other at the same moment (both laptops open again after lunch, both back from the same outage):
// one connection comes of it, at once, and then there is nothing more to agree on.
//
// It was not so: whoever gave way kept their own connection with its offer taken back, and the browser asked to negotiate
// what was left of it, for ever: up to a hundred offers a second for the rest of the lesson, and sometimes no connection.

import { afterEach, expect, it } from 'vitest';
import { App, type Visitor } from './support/app.ts';
import { pass } from './support/pages.ts';

afterEach(() => App.over());

const lives = (app: App, v: Visitor) => app.paths.of(v.page).filter((c) => c.connectionState === 'connected').length;

/** Both replace their connection with a new one of their own, the one `later` ms after the other. */
async function bothCall(ana: Visitor, ben: Visitor, later: number): Promise<void> {
  const call = (v: Visitor) =>
    v.do((s) => {
      const { parts } = s as unknown as {
        parts: {
          people: Map<string, { info: { id: string } }>;
          drop(p: unknown): void;
          open(i: unknown, first: boolean): unknown;
        };
      };
      for (const p of parts.people.values()) {
        parts.drop(p);
        void parts.open(p.info, true);
      }
    });
  void call(later < 0 ? ben : ana);
  if (later) await pass(Math.abs(later));
  void call(later < 0 ? ana : ben);
}

it.each([0, 1, 5, 20, 60, -1, -5, -20, -60])('both call at once (one %i ms after the other)', async (later) => {
  const app = new App();
  const ana = await app.enter('Ana');
  const ben = await app.enter('Ben', ana.code);
  await app.until(() => app.whole());
  await pass(3000);
  await bothCall(ana, ben, later);
  await pass(1);
  await app.until(() => app.whole(), 3000);
  await pass(1000);
  const before = [ana, ben].map((v) => v.sent.sig ?? 0);
  await pass(10_000);
  expect([ana, ben].map((v, i) => (v.sent.sig ?? 0) - before[i])).toEqual([0, 0]);
  expect([ana, ben].map((v) => lives(app, v))).toEqual([1, 1]);
  expect(app.whole()).toBe(true);
});
