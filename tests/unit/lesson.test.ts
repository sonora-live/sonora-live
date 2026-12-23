// Which lesson goes on when people meet (src/app/lesson.ts): on both sides the same one, whatever the network does.

import { describe, expect, it } from 'vitest';
import { ALONE_MS, goOn, Lesson, validWord, type LessonState, type LessonWord } from '../../src/app/lesson.ts';
import { seeded } from './support/pages.ts';

/** People, and what is on its way between each two of them (it arrives in the order it was said). */
class Room {
  now = 0;
  said = 0;
  people = new Map<string, Person>();
  private ids = 0;
  /** `inStep`: what is said first arrives first, wherever it goes, as between computers equally far from each other.
   * (Otherwise only what one says to another arrives in order.) */
  constructor(
    readonly random: () => number,
    private readonly inStep = false,
  ) {}

  newId = () => `lesson${this.random().toString(36).slice(2, 8)}-${++this.ids}`;

  add(id: string, lesson?: string): Person {
    const p = new Person(this, id, lesson);
    this.people.set(id, p);
    return p;
  }

  connect(a: Person, b: Person): void {
    for (const [x, y] of [
      [a, b],
      [b, a],
    ]) {
      const link = { id: y.id, on: true, queue: [] as FakeLink['queue'] };
      const old = x.links.get(y.id);
      if (old) old.on = false;
      x.links.set(y.id, link);
      x.lesson.connected(link);
      x.lesson.introduced(link);
    }
  }

  part(a: Person, b: Person): void {
    a.links.delete(b.id);
    b.links.delete(a.id);
  }

  /** One thing that was said arrives. false: nothing is on its way */
  arrive(): boolean {
    const busy = [...this.people.values()].flatMap((p) =>
      [...p.links.values()].filter((l) => l.queue.length).map((l) => ({ p, l })),
    );
    if (!busy.length) return false;
    const { p, l } = this.inStep
      ? busy.reduce((a, b) => (b.l.queue[0].at < a.l.queue[0].at ? b : a))
      : busy[Math.floor(this.random() * busy.length)];
    const { word } = l.queue.shift()!;
    const to = this.people.get(l.id)!;
    const back = to.links.get(p.id);
    if (back) to.lesson.hear(back, word);
    return true;
  }

  settle(): void {
    for (let n = 0; this.arrive(); n++) if (n > 1000) throw new Error('they never agree');
  }

  /** half a minute, in which everyone says something to everyone */
  wait(ms: number): void {
    for (; ms > 0; ms -= 30_000) {
      this.now += Math.min(ms, 30_000);
      for (const p of this.people.values()) for (const l of p.links.values()) (p.lesson.heard(l.id), p.lesson.tell(l));
      this.settle();
    }
  }
}

interface FakeLink {
  id: string;
  on: boolean;
  queue: { at: number; word: LessonWord }[];
}

class Person {
  links = new Map<string, FakeLink>();
  lesson: Lesson<FakeLink>;
  /** the lessons they have come into, and whether the clock went on */
  begun: [string, boolean][] = [];
  handed: string[] = [];
  id: string;
  name?: string;
  /** where they are ('': nobody else is there) */
  home = '';
  /** those whose connection is being repaired, as seen from here */
  shaky = new Set<string>();

  constructor(room: Room, id: string, lesson?: string) {
    this.id = id;
    this.lesson = new Lesson<FakeLink>({
      self: () => id,
      newId: room.newId,
      now: () => room.now,
      links: () => [...this.links.values()],
      name: () => this.name ?? '',
      present: (who) => this.links.has(who),
      inReach: (who) => !this.shaky.has(who),
      nearby: (who) => !!this.home && this.links.has(who) && room.people.get(who)?.home === this.home,
      say: (to, word) => to.queue.push({ at: room.said++, word: { ...word, name: this.name } }),
      begins: (next, _from, clock) => this.begun.push([next, clock]),
      handOver: (to) => this.handed.push(to.id),
    });
    this.lesson.start(lesson);
  }
}

const together = (...people: Person[]) => {
  expect(new Set(people.map((p) => p.lesson.kept)).size, people.map((p) => p.lesson.kept).join()).toBe(1);
  expect(people[0].lesson.kept).toBeTruthy();
};

describe('which lesson goes on', () => {
  const states = ['new', 'on', 'over'] as const;

  it('is the same on both sides', () => {
    const now = (id: string, is: LessonState) => ({ id, is: id.endsWith('z') ? ('new' as const) : is });
    for (const a of states)
      for (const b of states)
        for (const [m, n] of [
          [1, 1],
          [1, 7],
          [7, 1],
        ]) {
          let [x, y] = [
            { id: `${m}.x`, is: a },
            { id: `${n}.y`, is: b },
          ];
          const when = `${x.id} ${a}, ${y.id} ${b}`;
          const [first, second] = [x, y];
          for (let i = 0; i < 2; i++)
            [x, y] = [
              now(
                goOn(x, y, () => 'z'),
                a,
              ),
              now(
                goOn(y, x, () => 'z'),
                b,
              ),
            ];
          expect(x.id, when).toBe(y.id);
          for (const [w, other] of [
            [first, second],
            [second, first],
          ]) {
            const name = w.id.slice(2);
            // nobody comes into a lesson that is over
            if (w.is === 'over') expect(x.id.slice(2), when).not.toBe(name);
            // and one with people in it is not left for one without
            if (w.is === 'on' && other.is !== 'on') expect(x.id.slice(2), when).toBe(name);
          }
        }
  });

  it('believes only what makes sense', () => {
    expect(validWord({ id: '1.x', is: 'on', name: 'B'.repeat(100) })).toEqual({
      id: '1.x',
      is: 'on',
      name: 'B'.repeat(40),
    });
    for (const x of [
      null,
      'x',
      {},
      { id: '', is: 'on' },
      { id: 'x' },
      { id: 'x', is: 'toString' },
      { id: 7, is: 'on' },
    ])
      expect(validWord(x)).toBeNull();
    expect(validWord({ id: '1.' + 'x'.repeat(41), is: 'on' })).toBeNull();
  });
});

describe('people who meet', () => {
  it('are in one lesson, and each is handed what the other has of it', () => {
    const room = new Room(seeded(1));
    const [ana, ben] = [room.add('ana'), room.add('ben')];
    expect(ana.lesson.is()).toBe('new');
    room.connect(ana, ben);
    room.settle();
    together(ana, ben);
    expect([ana.handed, ben.handed]).toEqual([['ben'], ['ana']]);
    expect(ana.lesson.is()).toBe('on');
    room.part(ana, ben);
    expect(ana.lesson.is()).toBe('over');
  });

  it('go on with it after any absence, and begin the next one with anybody else', () => {
    const room = new Room(seeded(2));
    const [ana, ben] = [room.add('ana'), room.add('ben')];
    room.connect(ana, ben);
    room.settle();
    const first = ana.lesson.kept;
    room.part(ana, ben);
    room.wait(600_000);
    // (a reload: the page remembers only its id)
    const again = room.add('ben', ben.lesson.kept);
    room.connect(ana, again);
    room.settle();
    together(ana, again);
    expect(ana.lesson.kept).toBe(first);
    room.part(ana, again);
    const cleo = room.add('cleo');
    room.connect(ana, cleo);
    room.settle();
    together(ana, cleo);
    expect(ana.lesson.kept).not.toBe(first);
    // Ben comes into hers, and she into none of his
    const mine = cleo.begun.length;
    room.connect(ana, again);
    room.connect(cleo, again);
    room.settle();
    together(ana, again, cleo);
    expect(again.lesson.kept).not.toBe(first);
    expect(cleo.begun.length).toBe(mine);
  });

  it('begin another one when each has been in a different one since, whoever they are', () => {
    for (const [a, b] of [
      ['ana', 'ben'],
      ['zoe', 'ben'],
    ]) {
      const room = new Room(seeded(3));
      const [ana, ben] = [room.add(a, '3.cleo'), room.add(b, '2.ana')];
      room.connect(ana, ben);
      room.settle();
      together(ana, ben);
      expect(['3.cleo', '2.ana']).not.toContain(ana.lesson.kept);
    }
  });

  it('from another device: the clock goes on, in a lesson of its own', () => {
    const room = new Room(seeded(4));
    const [ana, phone] = [room.add('ana'), room.add('phone')];
    phone.name = 'Ben';
    room.connect(ana, phone);
    room.settle();
    const first = ana.lesson.kept;
    room.part(ana, phone);
    const laptop = room.add('laptop');
    laptop.name = 'Ben';
    room.connect(ana, laptop);
    room.settle();
    expect(ana.lesson.kept).not.toBe(first);
    expect(ana.begun.at(-1)).toEqual([laptop.lesson.name, true]);
    // nobody gave a name: no reason to think so
    room.part(ana, laptop);
    room.connect(ana, room.add('someone'));
    room.settle();
    expect(ana.begun.at(-1)![1]).toBe(false);
  });

  it('someone not heard for a minute has gone, also when the connection says nothing of it', () => {
    const room = new Room(seeded(5));
    const [ana, ben] = [room.add('ana'), room.add('ben')];
    room.connect(ana, ben);
    room.settle();
    const first = ana.lesson.kept;
    room.now += ALONE_MS;
    expect(ana.lesson.is()).toBe('over');
    const cleo = room.add('cleo');
    room.connect(ana, cleo);
    room.settle();
    // (Ben, whose laptop wakes up now, was told on the connection he still has)
    together(ana, ben, cleo);
    expect(ana.lesson.kept).not.toBe(first);
  });

  it('nor does someone out of reach keep it going (what is written now is for them all the same), nor our own tablet', () => {
    const room = new Room(seeded(7));
    const [ana, ben, tablet] = [room.add('ana'), room.add('ben'), room.add('tablet')];
    [ana.name, ben.name, tablet.name] = ['Ana', 'Ben', 'Ana'];
    ana.home = tablet.home = 'Ana’s';
    room.connect(ana, ben);
    room.connect(ana, tablet);
    room.connect(ben, tablet);
    room.settle();
    together(ana, ben, tablet);
    const first = ana.lesson.kept;
    ana.shaky.add('ben');
    expect([ana.lesson.is(), ana.lesson.company]).toEqual(['over', true]);
    // it was the network: the same lesson
    ana.shaky.clear();
    room.wait(30_000);
    expect([ana.lesson.is(), ana.lesson.kept]).toEqual(['on', first]);
    for (const p of [ana, tablet]) room.part(p, ben);
    expect([ana.lesson.is(), tablet.lesson.is()]).toEqual(['over', 'over']);
    // (what is written now, between two students, is for the next one)
    expect(ana.lesson.company).toBe(false);
    const cleo = room.add('cleo');
    for (const p of [ana, tablet]) room.connect(p, cleo);
    room.settle();
    together(ana, cleo, tablet);
    expect(ana.lesson.kept).not.toBe(first);
  });

  it('a page that does not speak of lessons is in the one it was last seen in', () => {
    const room = new Room(seeded(6));
    const ana = room.add('ana');
    const old = { id: 'old', on: true, queue: [] };
    const come = () => {
      const link = { ...old, queue: [] };
      ana.links.set('old', link);
      ana.lesson.connected(link);
      ana.lesson.introduced(link);
      ana.lesson.hearOld(link);
      return link;
    };
    come();
    const first = ana.lesson.kept;
    expect(ana.lesson.is()).toBe('on');
    expect(ana.handed).toEqual(['old']);
    ana.links.delete('old');
    expect(ana.lesson.is()).toBe('over');
    come();
    expect(ana.lesson.kept).toBe(first);
    ana.links.delete('old');
    const cleo = room.add('cleo');
    room.connect(ana, cleo);
    room.settle();
    const second = ana.lesson.kept;
    expect(second).not.toBe(first);
    // back in the middle of hers: in hers
    come();
    expect(ana.lesson.kept).toBe(second);
    room.part(ana, cleo);
    ana.links.delete('old');
    room.settle();
    come();
    expect(ana.lesson.kept).toBe(second);
  });

  it('whoever comes, goes and drops out, in whatever order it reaches them: soon all are in the same one', () => {
    for (let seed = 1; seed <= Number(process.env.SEQUENCES ?? 3000); seed++) {
      const random = seeded(seed * 7919);
      const room = new Room(random, seed % 2 === 0);
      const upTo = (n: number) => Math.floor(random() * n);
      const names = ['a', 'b', 'c', 'd', 'e'].slice(0, 2 + upTo(4));
      const kept = new Map<string, string | undefined>();
      for (let step = 0; step < 25; step++) {
        const id = names[upTo(names.length)];
        const p = room.people.get(id);
        if (!p) {
          const come = room.add(id, upTo(2) ? kept.get(id) : undefined);
          // (sometimes the same person on two devices, or two of the same name)
          if (!upTo(3)) come.name = 'Ana';
          for (const other of room.people.values()) if (other !== come) room.connect(come, other);
        } else if (upTo(3) === 0) {
          kept.set(id, p.lesson.kept);
          for (const other of [...room.people.values()]) if (other !== p) room.part(p, other);
          room.people.delete(id);
        } else if (upTo(2)) {
          // the connection of two of them is replaced
          const other = [...room.people.values()][upTo(room.people.size)];
          if (other !== p) room.connect(p, other);
        } else if (upTo(2)) {
          // one of two connected people sees that the other is out of reach, or is back
          const other = names[upTo(names.length)];
          if (!p.shaky.delete(other)) p.shaky.add(other);
        } else room.now += upTo(2 * ALONE_MS);
        for (let n = upTo(12); n > 0; n--) room.arrive();
      }
      for (const p of room.people.values()) p.shaky.clear();
      room.settle();
      room.wait(60_000);
      const here = [...room.people.values()];
      if (here.length > 1) expect(new Set(here.map((p) => p.lesson.kept)).size, `seed ${seed}`).toBe(1);
      // and everyone was handed it by everyone
      for (const p of here) for (const o of here) if (p !== o) expect(p.lesson.has(o.id), `seed ${seed}`).toBe(true);
    }
  });
});
