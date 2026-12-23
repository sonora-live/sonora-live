// Which lesson is this? A teacher stays in the room all afternoon and one student follows the other; people drop out,
// sleep, reload and come back; three play together. The chat and the clock of one lesson are none of the next one's
// business, and nobody can tell from their own side alone where one ended: whoever slept for ten minutes does not know
// that another student was here meanwhile.
//
// So a lesson has an id, the same for everyone in it, and people who meet compare theirs. The same one: it goes on, for
// whoever was away too. Two different ones: it depends on what each of them is (LessonState).
//
//   new ──someone comes──► on ──everyone else has gone──► over
//    (nobody has been         ◄──one of them is back──     │
//     in it yet)                                           └──someone else comes──► the next one, new or theirs
//
//   the other's:      new              on               over
//   ours:  new        the later        theirs           ours
//          on         ours             the later        ours
//          over       theirs           theirs           neither: whoever has the later one begins another
//
// Both sides read the same table. Which of two is later is a number: a lesson that wins against a later one puts itself
// after it, and everyone goes to whatever is later, never back; so all of them end up in the same one, in whatever
// order things reach them. (It also decides between two that seem to be on: someone whose laptop was closed for half a
// minute believes that theirs is, and the one that began meanwhile is the later one.)
//
// Once two are in the same one, each hands the other what was written in it. A page keeps the id over a reload, and for
// a few hours in this browser: whoever closed the tab and opens the link again is back in their lesson. From another
// device they are not, whatever name they give (two students called Emma may follow each other): the clock goes on for
// them, but they are not handed the chat.
//
// Our own tablet, or a second tab, is in the room all afternoon as we are, and keeps no lesson going: it is not somebody
// else. What tells it from a student who has our name (Maria is taught by Maria) is that it is on our network.
//
// Whoever is out of reach just then, as the one before is who shut the laptop a moment ago, does not keep ours `on`: should
// they come back, it is the same one still, unless somebody else came meanwhile.
//
// Phones lent as cameras are in no lesson; the caller leaves them out. No browser API here: tests/unit/lesson.test.ts,
// and in the whole app tests/unit/next-lesson.test.ts.

/** what a lesson is to one of the people in it: is anyone else there? */
export type LessonState = 'new' | 'on' | 'over';

/** What someone says of their lesson. (`on`: also when it is with nobody but the one they say it to. Were that `over`,
 * three people could go after each other from one lesson to the next, each finding the one they came from deserted) */
export interface LessonWord {
  /** its number and its name: "3.k2f9x0" */
  id: string;
  is: LessonState;
  /** the name they gave themselves, if any */
  name?: string;
}

/** someone in the lesson who has not been heard for this long is gone (everyone says something every half minute) */
export const ALONE_MS = 60_000;

const RANK: Record<LessonState, number> = { on: 2, new: 1, over: 0 };

const number = (id: string): number => parseInt(id, 10);
const key = (id: string): string => id.slice(id.indexOf('.') + 1);
const isLater = (a: string, b: string): boolean => (number(a) === number(b) ? key(a) > key(b) : number(a) > number(b));

/** Two people meet: the lesson each of them goes on in, by the table above. `another()`: a new one. */
export function goOn(ours: LessonWord, theirs: LessonWord, another: () => string): string {
  const behind = isLater(theirs.id, ours.id);
  const after = 1 + Math.max(number(ours.id), number(theirs.id));
  if (key(ours.id) === key(theirs.id)) return behind ? theirs.id : ours.id;
  const wins = RANK[ours.is] - RANK[theirs.is];
  // (where theirs wins and is not the later one yet, it is about to be: we wait for their word)
  if (wins > 0) return behind ? `${after}.${key(ours.id)}` : ours.id;
  if (wins < 0 || ours.is !== 'over') return behind ? theirs.id : ours.id;
  return behind ? ours.id : `${after}.${another()}`;
}

/** What someone else's page says, if it is that: checked and cut to size. */
export function validWord(x: unknown): LessonWord | null {
  const w = x as LessonWord;
  if (!w || typeof w.id !== 'string' || !/^\d{1,9}\.[\w-]{1,40}$/.test(w.id) || !Object.hasOwn(RANK, w.is)) return null;
  return { id: w.id, is: w.is, name: typeof w.name === 'string' ? w.name.slice(0, 40) : undefined };
}

export interface LessonHost<L> {
  /** our own id in the room */
  self(): string;
  /** the name we gave ourselves, if any */
  name(): string;
  /** a random one for a lesson */
  newId(): string;
  now(): number;
  /** the connections to people (no phones) */
  links(): L[];
  /** they are in the room, or about to be back (their connection is being repaired, they reload the page) */
  present(id: string): boolean;
  /** and nothing is wrong with their connection */
  inReach(id: string): boolean;
  /** their device is on our network, in the same home (undefined: not known, or not yet) */
  nearby(id: string): boolean | undefined;
  /** say it to them */
  say(to: L, word: LessonWord): void;
  /** another lesson begins for us, with `from`: `name`, the same for everyone in it. `clock`: they were in the one
   * before, on another device: its clock goes on */
  begins(name: string, from: L, clock: boolean): void;
  /** they have come into our lesson: hand them what was written in it */
  handOver(to: L): void;
}

export class Lesson<L extends { readonly id: string }> {
  private current = '';
  /** someone else has been in it */
  private shared = false;
  /** the names of those who have, as far as this page knows (not our own) */
  private names = new Set<string>();
  /** those who have our name: is their device on our network, and so ours? Once that is known it stays, also while the
   * connection is being repaired */
  private ours = new Map<string, boolean>();
  /** the lesson each person was in when they last said so, and when they were last heard. (`old`: a page of before
   * December 2026 does not speak of lessons: it is in ours, and comes along into the next) */
  private said = new Map<string, { id: string; at: number; on: L; old?: boolean; name?: string }>();
  /** what we last said of ours, on each connection */
  private told = new WeakMap<L, string>();
  /** the connections on which we have introduced ourselves, and the lesson we handed over there ('': none yet) */
  private handed = new WeakMap<L, string>();

  constructor(private readonly host: LessonHost<L>) {}

  /** The page comes into the room: back in the lesson it was in a moment ago (`id`), or with none. */
  start(id?: string): void {
    this.current = id || `0.${this.host.newId()}`;
    this.shared = !!id;
    this.names.clear();
    this.ours.clear();
    this.said.clear();
  }

  /** What it is called, the same for everyone in it. */
  get name(): string {
    return key(this.current);
  }

  /** Its id, for this page to come back to after a reload (none: nobody else has been in it). */
  get kept(): string | undefined {
    return this.shared ? this.current : undefined;
  }

  /** Is that ourselves, on the tablet or in a second tab, which stay in the room all afternoon as we do? Whoever has our
   * name and is in our home. (The name alone does not say it: Maria is taught by Maria. For the seconds in which the
   * other thing is not known yet, it is ourselves: what is said to be somebody else's cannot be taken back.) */
  private ourselves(id: string, name?: string): boolean {
    if (!name || name !== this.host.name()) return false;
    const near = this.host.nearby(id);
    if (near !== undefined && !this.ours.get(id)) this.ours.set(id, near);
    return this.ours.get(id) ?? true;
  }

  /** The same, by what they said of themselves. */
  isOurs(id: string): boolean {
    return this.ourselves(id, this.said.get(id)?.name);
  }

  /**
   * What our lesson is now. Two do not keep it going: we ourselves, on another device, and someone out of reach (their
   * connection may be repaired; but whoever shut the laptop at the end looks the same for a minute, and the next student
   * is at the door).
   */
  is(): LessonState {
    for (const [id, s] of this.said)
      if (this.has(id) && this.host.inReach(id) && !this.ourselves(id, s.name)) return 'on';
    return this.shared ? 'over' : 'new';
  }

  /** Is anybody in it with us? Also someone out of reach: what is written now is for them. (With nobody but our own tablet
   * here, it is for whoever comes next.) */
  get company(): boolean {
    for (const [id, s] of this.said) if (this.has(id) && !this.ourselves(id, s.name)) return true;
    return false;
  }

  /** Is this person in our lesson, and here? */
  has(id: string): boolean {
    const s = this.said.get(id);
    return !!s && key(s.id) === key(this.current) && this.host.now() - s.at < ALONE_MS && this.host.present(id);
  }

  /** They said something, whatever it was. (We may have taken them for gone.) */
  heard(id: string): void {
    const s = this.said.get(id);
    if (s && s.at !== -Infinity) s.at = this.host.now();
  }

  /** On a new connection, before anything else: what ours is. What they said on an earlier one no longer counts. */
  connected(to: L): void {
    const s = this.said.get(to.id);
    if (s && s.on !== to) s.at = -Infinity;
    this.tell(to);
  }

  private get word(): LessonWord {
    return { id: this.current, is: this.is() };
  }

  /** Say what ours is (now and then to everyone). */
  tell(to: L): void {
    this.told.set(to, JSON.stringify(this.word));
    this.host.say(to, this.word);
  }

  /** It is not what they were told. (Those who were told nothing yet are about to be.) */
  private correct(to: L): void {
    if (this.told.has(to) && this.told.get(to) !== JSON.stringify(this.word)) this.tell(to);
  }

  /** We have introduced ourselves on this connection: they can be handed something. */
  introduced(to: L): void {
    if (!this.handed.has(to)) this.handed.set(to, '');
    this.handOver();
  }

  /** What they say of theirs. */
  hear(from: L, theirs: LessonWord): void {
    this.said.set(from.id, { id: theirs.id, at: this.host.now(), on: from, name: theirs.name });
    this.meet(from, theirs);
  }

  /**
   * Someone whose page does not speak of lessons is in the one we last saw them in. One we never saw begins one with
   * us, named after them (a tab keeps its id over a reload, so we find it again), unless ours is going on.
   */
  hearOld(from: L): void {
    const { id, old } = this.said.get(from.id) ?? {};
    const is = this.is();
    let theirs: LessonWord = { id: `${is === 'on' ? 0 : number(this.current) + 1}.${from.id}`, is: 'new' };
    if (key(this.current) === from.id) theirs = { id: this.current, is: 'over' };
    else if (old && id) theirs = { id, is: 'over' };
    this.said.set(from.id, { id: theirs.id, at: this.host.now(), on: from, old: true });
    this.meet(from, theirs);
  }

  private meet(from: L, theirs: LessonWord): void {
    const next = goOn(this.word, theirs, this.host.newId);
    // (a new page with the name of someone who was in it: they go on from another device)
    this.go(next, from, theirs.is === 'new' && !!theirs.name && this.names.has(theirs.name));
    const s = this.said.get(from.id)!;
    if (s.old) s.id = this.current;
    if (this.has(from.id)) {
      this.shared = true;
      // (our own tablet's name is not one of them: the next student may have it)
      if (theirs.name && !this.ourselves(from.id, theirs.name)) this.names.add(theirs.name);
    }
    // they come over to ours, once they know what it is now
    else this.correct(from);
    this.handOver();
  }

  private go(next: string, from: L, clock: boolean): void {
    const before = this.current;
    if (next === before) return;
    for (const [who, s] of this.said) if (s.old && this.has(who)) s.id = next;
    this.current = next;
    // (the same one, with a later number)
    if (key(next) !== key(before)) {
      this.shared = false;
      if (!clock) this.names.clear();
      this.host.begins(key(next), from, clock);
    }
    for (const l of this.host.links()) this.correct(l);
  }

  /** Whoever has come into our lesson is handed what was written in it, once on each connection. */
  private handOver(): void {
    for (const l of this.host.links()) {
      const handed = this.handed.get(l);
      if (handed === undefined || handed === key(this.current) || !this.has(l.id)) continue;
      this.handed.set(l, key(this.current));
      this.host.handOver(l);
    }
  }
}
