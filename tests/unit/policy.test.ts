import { describe, expect, it } from 'vitest';
import { agree, validPolicy, type Policy } from '../../src/net/policy.ts';
import { seeded } from './support/pages.ts';

const rules = (p: Partial<Policy> = {}): Policy => ({
  locked: true,
  limit: 2,
  ver: 0,
  by: 'ana',
  host: 'ana',
  controls: false,
  opened: 1000,
  held: 0,
  ...p,
});
const both = { mine: true, theirs: true };
const neither = { mine: false, theirs: false };

describe('the room’s rules, when two copies of them meet', () => {
  it('the last change counts, and nothing changes when nothing is new', () => {
    const mine = rules({ ver: 1 });
    expect(agree(mine, rules({ ver: 3, limit: 4, by: 'ben' }), both)).toMatchObject({ limit: 4, ver: 3 });
    expect(agree(mine, rules({ limit: 4 }), both)).toBe(mine);
    expect(agree(mine, rules({ ver: 1 }), both)).toBe(mine);
  });

  it('the controls are the host’s: whoever changed the limit since, and whatever they had heard of', () => {
    const held = rules({ ver: 1, controls: true, held: 1 });
    // Ben changed the limit twice without knowing that Ana had taken the controls
    const limit = rules({ ver: 2, by: 'ben', limit: 5 });
    for (const next of [agree(held, limit, both), agree(limit, held, both)])
      expect(next).toMatchObject({ limit: 5, ver: 2, controls: true, held: 1 });
    // what she had said before that, late: no news
    expect(agree(held, rules(), both)).toBe(held);
  });

  it('two openings of one room: the one whose host is here, or the first of two; its rules, whatever the versions', () => {
    const first = rules({ limit: 4, controls: true, held: 1 });
    const second = rules({ host: 'ben', by: 'ben', opened: 2000, ver: 7 });
    expect(agree(first, second, both)).toBe(first);
    expect(agree(second, first, both)).toBe(first);
    expect(agree(first, second, { mine: false, theirs: true })).toBe(second);
    // the same host again, later: what someone still has of the time before is over
    const again = rules({ opened: 3000 });
    expect(agree(again, first, both)).toBe(again);
    expect(agree(first, again, neither)).toBe(again);
  });

  it('a page of the release before says neither when it was opened nor how often the controls were taken', () => {
    const old = (p: Partial<Policy>) =>
      validPolicy(JSON.parse(JSON.stringify({ ...rules(p), opened: undefined, held: undefined })))!;
    const mine = rules({ ver: 1, controls: true, held: 1 });
    // Ben, there, changes the limit: the rest stays as it is known here
    expect(agree(mine, old({ ver: 2, by: 'ben', limit: 3 }), { mine: true, theirs: false })).toEqual(
      rules({ ver: 2, by: 'ben', limit: 3, controls: true, held: 1 }),
    );
    // Ana, there, takes the controls and gives them back
    const his = old({});
    const taken = agree(his, old({ ver: 1, controls: true }), both);
    expect(taken.controls).toBe(true);
    expect(agree(taken, old({ ver: 2 }), both).controls).toBe(false);
  });

  it('is the same on both sides, in any order', () => {
    const random = seeded(7);
    const pick = <T>(a: T[]) => a[Math.floor(random() * a.length)];
    for (let i = 0; i < 5000; i++) {
      // each opening has one host, who counts what they do with the controls; anyone changes the limit
      const taken = { ana: [false, true, false], ben: [true, false, true] };
      const one = (): Policy => {
        const host = pick(['ana', 'ben'] as const);
        const held = pick([0, 1, 2]);
        const [ver, by] = [pick([0, 1, 2, 3]), pick(['ana', 'ben', 'cleo'])];
        const limit = 2 + ((ver * 3 + by.length + by.charCodeAt(0)) % 6);
        return rules({ host, by, ver, limit, held, controls: taken[host][held], opened: host === 'ana' ? 1000 : 2000 });
      };
      const [a, b] = [one(), one()];
      const here = pick([both, neither, { mine: true, theirs: false }]);
      expect(agree(a, b, here)).toEqual(agree(b, a, { mine: here.theirs, theirs: here.mine }));
    }
  });
});
