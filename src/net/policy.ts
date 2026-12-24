// A room's rules: how many it is limited to, who its host is, and whether the host holds the shared controls. Every
// page in the room has a copy, changes it, and tells the others; there is no server to ask which copy is right. Copies
// meet again after any absence (a laptop that slept, a page that crashed, half a room without internet), from a page
// of today or of last week. agree() says what holds then, the same on both sides.
//
// What a copy says is about one opening of the room (its host, and when they opened it): the same code opened by
// someone else, who found nobody there, is another one. Within one opening, the last change counts; the controls have a
// count of their own, for only the host takes them or gives them back, whoever changes the limit meanwhile.

export interface Policy {
  /** limit the room to `limit` people */
  locked: boolean;
  limit: number;
  /** what somebody chose, while `limit` is more because one who knocked was let in: it comes down to this again once
   * their place has been empty for a while. (Pages of before 2027 do not say, and do not pass it on: it stays, there) */
  chosen?: number;
  /** version: the highest wins when members disagree (ties: the larger author id) */
  ver: number;
  by: string;
  /** who opened the room (whoever shared its code): the host, the same after a reload (a tab keeps its id) */
  host: string;
  /** the host holds the shared controls (the track, the metronome, recording, others' sound) while present */
  controls: boolean;
  /** when the host came in (their clock), once someone else has been there with them: before that, these are only the
   * defaults of someone who found nobody. Pages older than this (December 2026) do not say, nor pass it on */
  opened?: number;
  /** how often the host has taken the controls or given them back (the same pages do not say) */
  held?: number;
  /** said to whoever comes in, by a phone lent as a camera that nobody is with: the rules of people who have left (or
   * its own defaults, and a phone is no host). Whoever comes opens the room again. (Older pages take them for the
   * room's rules, as they always did.) */
  stale?: boolean;
}

/** Which of two policies wins (the most recent change). */
export function newerPolicy(a: Policy, b: Policy): Policy {
  if (a.ver !== b.ver) return a.ver > b.ver ? a : b;
  return a.by >= b.by ? a : b;
}

/**
 * What holds, of the rules here and those someone else has. `here`: is the host each of them names there to say so (in
 * the room with us, or the one who tells us)? Returns `mine` itself when nothing changes.
 */
export function agree(mine: Policy, theirs: Policy, here: { mine: boolean; theirs: boolean }): Policy {
  if (mine.host !== theirs.host) {
    // the host who is here counts; when both are, the one who opened it first
    if (here.mine !== here.theirs) return here.mine ? mine : theirs;
    const [a, b] = [mine.opened ?? Infinity, theirs.opened ?? Infinity];
    const first = a < b || (a === b && mine.host < theirs.host) ? mine : theirs;
    if (here.mine && a !== b) return first;
    return mine.ver === theirs.ver && mine.by === theirs.by ? first : newerPolicy(mine, theirs);
  }
  // everyone left, and the host opened it again: what someone still has of the time before is over
  if (mine.opened && theirs.opened && mine.opened !== theirs.opened) return mine.opened > theirs.opened ? mine : theirs;
  const next = newerPolicy(mine, theirs);
  const counted = mine.held !== undefined && theirs.held !== undefined;
  const word = counted
    ? theirs.held! > mine.held!
    : // a page that does not count: believed when the host says it, or made that change
      here.theirs || (next === theirs && theirs.by === theirs.host);
  const { controls } = word ? theirs : mine;
  const opened = mine.opened ?? theirs.opened;
  const held = counted ? Math.max(mine.held!, theirs.held!) : (mine.held ?? theirs.held);
  if (next === mine && controls === mine.controls && opened === mine.opened && held === mine.held) return mine;
  return { ...next, controls, opened, held };
}

/** how many people a room may be for */
export const size = (n: number): number => Math.max(2, Math.min(12, Math.round(n)));

const count = (x: unknown): number | undefined => (typeof x === 'number' && x >= 0 && x < Infinity ? x : undefined);

/** What someone else's page says, if it is a policy: checked and cut to size. */
export function validPolicy(x: unknown): Policy | null {
  const p = x as Policy;
  if (!p || typeof p.locked !== 'boolean' || typeof p.limit !== 'number' || typeof p.ver !== 'number') return null;
  return {
    locked: p.locked,
    limit: size(p.limit),
    chosen: count(p.chosen) && size(p.chosen!),
    ver: p.ver,
    by: String(p.by ?? ''),
    host: String(p.host ?? p.by ?? ''),
    controls: p.controls === true,
    opened: count(p.opened),
    held: count(p.held),
    ...(p.stale === true && { stale: true }),
  };
}
