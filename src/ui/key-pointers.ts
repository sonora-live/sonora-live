// Fingers and the mouse on the on-screen keys: the note each one holds. Every note played here is stopped once,
// whatever happens to its finger, and sliding along the keys plays them one after the other (a glissando).
//
//   up ⇄ on a key: down puts a pointer on a key, move takes it to another, up lifts it

export interface Touch {
  note: number;
  vel: number;
}

export class KeyPointers {
  private readonly on = new Map<number, number>();

  constructor(
    private readonly play: (note: number, vel: number) => void,
    private readonly stop: (note: number) => void,
  ) {}

  /** Pointer `id` is pressed on a key (null: between or beside the keys). */
  down(id: number, at: Touch | null): void {
    // its last release may never have come (a menu opened under it)
    this.up(id);
    if (!at) return;
    this.on.set(id, at.note);
    this.play(at.note, at.vel);
  }

  /** A pressed pointer moved; past the keys' edge, it stays on the last one. */
  move(id: number, at: Touch | null): void {
    const note = this.on.get(id);
    if (note === undefined || !at || at.note === note) return;
    this.lift(id, note);
    this.on.set(id, at.note);
    this.play(at.note, at.vel);
  }

  /** Lifted, or taken away by the browser. */
  up(id: number): void {
    const note = this.on.get(id);
    if (note !== undefined) this.lift(id, note);
  }

  /** The keys go away under the fingers. */
  allUp(): void {
    for (const [id, note] of [...this.on]) this.lift(id, note);
  }

  private lift(id: number, note: number): void {
    this.on.delete(id);
    // another finger may be on the same key
    if (![...this.on.values()].includes(note)) this.stop(note);
  }
}
