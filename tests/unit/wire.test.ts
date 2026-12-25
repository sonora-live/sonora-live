import { describe, expect, it } from 'vitest';
import {
  LATE_NOTE_MS,
  MidiReceiver,
  MidiSender,
  NoteState,
  Playout,
  forwardable,
  type MidiBytes,
} from '../../src/midi/wire.ts';

/** A sender driven by a manual clock and timer queue, so loss and timing are deterministic. */
function rig() {
  let now = 1000;
  const timers: { at: number; fn: () => void; id: number }[] = [];
  let nextId = 1;
  const sent: Uint8Array[] = [];
  const sender = new MidiSender(
    (p) => sent.push(p.slice()),
    () => now,
    (fn, ms) => {
      const id = nextId++;
      timers.push({ at: now + ms, fn, id });
      return id;
    },
    (id) => {
      const i = timers.findIndex((t) => t.id === id);
      if (i >= 0) timers.splice(i, 1);
    },
  );
  const advance = (ms: number) => {
    const end = now + ms;
    for (;;) {
      timers.sort((a, b) => a.at - b.at);
      const t = timers[0];
      if (!t || t.at > end) break;
      timers.shift();
      now = t.at;
      t.fn();
    }
    now = end;
  };
  const got: MidiBytes[] = [];
  const receiver = new MidiReceiver((m) => got.push(m));
  return { sender, receiver, sent, got, advance, take: () => sent.splice(0) };
}

const on = (n: number, v = 80): MidiBytes => [0x90, n, v];
const off = (n: number): MidiBytes => [0x80, n, 64];

describe('MIDI wire protocol', () => {
  it('delivers events in order, once', () => {
    const r = rig();
    r.sender.push(on(60));
    r.sender.push(off(60));
    for (const p of r.take()) r.receiver.receive(p);
    expect(r.got).toEqual([on(60), off(60)]);
    // duplicates (the tail resend) change nothing
    r.advance(50);
    for (const p of r.take()) r.receiver.receive(p);
    expect(r.got).toEqual([on(60), off(60)]);
  });

  it('repairs a lost packet with the next one', () => {
    const r = rig();
    r.sender.push(on(60));
    r.take(); // lost
    r.advance(10);
    r.sender.push(on(64));
    for (const p of r.take()) r.receiver.receive(p);
    expect(r.got).toEqual([on(60), on(64)]);
    expect(r.receiver.counters.recovered).toBe(1);
  });

  it('repairs a lost final note-off with the tail resend', () => {
    const r = rig();
    r.sender.push(on(60));
    for (const p of r.take()) r.receiver.receive(p);
    r.advance(100);
    r.sender.push(off(60));
    r.take(); // the note-off packet is lost
    r.advance(40); // tail resend
    for (const p of r.take()) r.receiver.receive(p);
    expect(r.got.at(-1)).toEqual(off(60));
    expect(r.receiver.state.heldCount).toBe(0);
  });

  it('a snapshot releases a note whose every packet was lost', () => {
    const r = rig();
    r.sender.push(on(60));
    r.sender.push(on(64));
    for (const p of r.take()) r.receiver.receive(p);
    r.advance(500);
    r.sender.push(off(60));
    r.advance(31); // tail resend happens...
    r.take(); // ...but everything is lost
    r.advance(130); // trailing snapshot? 64 is still held, so the next is the 1 s snapshot
    r.advance(1000);
    for (const p of r.take()) r.receiver.receive(p);
    expect(r.receiver.state.heldCount).toBe(1);
    expect(r.got).toContainEqual([0x80, 60, 64]);
  });

  it('snapshots after release clean up a lost pedal release', () => {
    const r = rig();
    r.sender.push([0xb0, 64, 127]);
    for (const p of r.take()) r.receiver.receive(p);
    r.advance(300);
    r.sender.push([0xb0, 64, 0]);
    r.advance(35);
    r.take(); // lost, with its resend
    r.advance(200); // snapshot 120 ms after release
    for (const p of r.take()) r.receiver.receive(p);
    expect(r.receiver.state.pedals[0]).toBe(0);
    expect(r.got.at(-1)).toEqual([0xb0, 64, 0]);
  });

  it('handles reordering: a stale packet after a newer one is ignored', () => {
    const r = rig();
    r.sender.push(on(60));
    const p1 = r.take();
    r.advance(5);
    r.sender.push(off(60));
    const p2 = r.take();
    for (const p of p2) r.receiver.receive(p);
    for (const p of p1) r.receiver.receive(p);
    expect(r.got).toEqual([on(60), off(60)]);
  });

  it('skips a note recovered too late but still delivers releases safely', () => {
    const r = rig();
    r.sender.push(on(60));
    r.take(); // lost
    r.advance(LATE_NOTE_MS + 50);
    // history only keeps 250 ms, so build the late case by hand: an event with a large age
    const late = new Uint8Array([1, 0, 0, 0, 9, 1, 0x02, 0x00, 3, 0x90, 61, 90]);
    r.receiver.receive(late);
    expect(r.receiver.counters.skippedLate).toBe(1);
    expect(r.got).toEqual([]);
    // its release is dropped too (we never sounded it)
    r.receiver.receive(new Uint8Array([1, 0, 0, 0, 10, 1, 0, 0, 3, 0x80, 61, 64]));
    expect(r.got).toEqual([]);
  });

  it('a lost release is repaired within about a second while they play on', () => {
    const r = rig();
    const deliver = (lost: boolean) => {
      for (const p of r.take()) if (!lost) r.receiver.receive(p);
    };
    r.sender.push(on(40)); // a bass note, held
    deliver(false);
    // sixteenths without a rest; from 3 s on, 320 ms of dropout swallow the bass note's release
    let t = 0;
    let released = Infinity;
    const play = (ms: number) => {
      for (let i = 0; i < ms; i += 20) {
        r.advance(20);
        t += 20;
        deliver(t >= 3000 && t < 3320);
        if (!r.receiver.state.notes[40]) released = Math.min(released, t);
      }
    };
    for (let k = 0; t < 8000; k++) {
      if (t === 3000) r.sender.push(off(40));
      r.sender.push(on(60 + (k % 12)));
      play(80);
      r.sender.push(off(60 + (k % 12)));
      play(40);
    }
    expect(released).toBeGreaterThanOrEqual(3320);
    expect(released).toBeLessThan(3320 + 1100);
  });

  it('sends about one snapshot a second while they play, legato or staccato', () => {
    for (const hold of [110, 30]) {
      const r = rig();
      for (let k = 0; k < 80; k++) {
        r.sender.push(on(60 + (k % 12)));
        r.advance(hold);
        r.sender.push(off(60 + (k % 12)));
        r.advance(120 - hold);
      }
      // 9.6 s of playing
      const snapshots = r.take().filter((p) => p[0] === 2).length;
      expect(snapshots, `held ${hold} ms`).toBeGreaterThanOrEqual(8);
      expect(snapshots, `held ${hold} ms`).toBeLessThanOrEqual(12);
    }
  });

  it('a pedal left half down is repaired too when its last move is lost', () => {
    const r = rig();
    r.sender.push([0xb0, 64, 45]);
    for (const p of r.take()) r.receiver.receive(p);
    r.advance(5000);
    r.sender.push([0xb0, 64, 0]);
    r.advance(100);
    r.take(); // lost, with its resend
    r.advance(1000);
    for (const p of r.take()) r.receiver.receive(p);
    expect(r.receiver.state.pedals[0]).toBe(0);
  });

  it('keeps the instrument’s sound and volume, whatever a newer version sends', () => {
    const r = rig();
    const packet = (seq: number, m: number[]) => new Uint8Array([1, 0, 0, 0, seq, 1, 0, 0, m.length, ...m]);
    r.receiver.receive(packet(1, [0xc0, 19])); // another sound
    r.receiver.receive(packet(2, [0xb0, 122, 0])); // local control off: its own keys would fall silent
    r.receiver.receive(packet(3, [0xb0, 7, 0])); // volume 0
    r.receiver.receive(packet(4, [0x90, 60, 200])); // not MIDI
    expect(r.got).toEqual([]);
    r.receiver.receive(packet(5, on(60)));
    expect(r.got).toEqual([on(60)]);
  });

  it('survives 30% random loss without stuck notes', () => {
    const r = rig();
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const deliver = () => {
      for (const p of r.take()) if (rnd() > 0.3) r.receiver.receive(p);
    };
    for (let bar = 0; bar < 40; bar++) {
      const n = 48 + ((bar * 7) % 24);
      r.sender.push(on(n, 40 + bar));
      deliver();
      r.advance(90);
      deliver();
      if (bar % 4 === 0) {
        r.sender.push([0xb0, 64, bar % 8 ? 0 : 127]);
        deliver();
      }
      r.sender.push(off(n));
      deliver();
      r.advance(60);
      deliver();
    }
    r.sender.push([0xb0, 64, 0]);
    deliver();
    // the trailing snapshots (sent twice) fix whatever was lost
    for (let i = 0; i < 30; i++) {
      r.advance(100);
      for (const p of r.take()) if (rnd() > 0.3 || i > 20) r.receiver.receive(p);
    }
    expect(r.receiver.state.heldCount).toBe(0);
    expect(r.receiver.state.pedals[0]).toBe(0);
  });

  it('only forwards notes, piano pedals, pitch bend and all-notes-off', () => {
    expect(forwardable([0x90, 60, 100])).toBe(true);
    expect(forwardable([0x80, 60, 0])).toBe(true);
    expect(forwardable([0xb0, 64, 127])).toBe(true);
    expect(forwardable([0xb0, 67, 127])).toBe(true);
    expect(forwardable([0xb0, 7, 100])).toBe(false); // volume would mute the other piano
    expect(forwardable([0xc0, 5])).toBe(false); // program change would switch its sound
    expect(forwardable([0xfe])).toBe(false); // active sensing
    expect(forwardable([0xf8])).toBe(false); // clock
    expect(forwardable([0xe0, 0, 64])).toBe(true);
  });

  it('NoteState treats note-on velocity 0 as note-off', () => {
    const s = new NoteState();
    s.apply([0x91, 60, 90]);
    expect(s.heldCount).toBe(1);
    s.apply([0x91, 60, 0]);
    expect(s.heldCount).toBe(0);
    expect(s.empty).toBe(true);
  });
});

describe('timing (sender clock stamps)', () => {
  it('stamps packets with the sender clock, and tells each event its own moment', () => {
    const r = rig();
    const at: (number | undefined)[] = [];
    const receiver = new MidiReceiver(
      (_m, _late, t) => at.push(t),
      () => 0,
    );
    r.sender.push(on(60));
    r.advance(40);
    r.sender.push(off(60));
    for (const p of r.take()) receiver.receive(p);
    // the note at 1000, its release at 1040 (sender clock), whichever packet carried them
    expect(at).toEqual([1000, 1040]);
  });

  it('plays at the usual transit, whatever the jitter of each packet', () => {
    const p = new Playout();
    // packets sent every 10 ms, transit 50 ms ± up to 30 ms, local clock 5000 ms ahead of the sender's
    let s = 1;
    const rand = () => (s = (s * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 60; i++) p.add(5000 + i * 10 + 50 + rand() * 30, i * 10);
    const off = p.offset()!;
    expect(off).toBeGreaterThan(5050);
    expect(off).toBeLessThan(5080);
    // an event played at 1000 on the sender's clock, 40 ms after its usual arrival
    expect(p.due(1000, 40)).toBe(1000 + off + 40);
  });

  it('knows nothing before the first packet, and starts over when the sender restarts', () => {
    const p = new Playout();
    expect(p.due(0, 10)).toBeNull();
    p.add(100, 0);
    // from the first packet: its own transit (as playing at arrival would)
    expect(p.due(0, 10)).toBe(110);
    for (let i = 1; i < 6; i++) p.add(100 + i, i);
    expect(p.offset()).toBe(100);
    // a reload: its clock starts from zero again
    p.add(900_000, 5);
    expect(p.offset()).toBe(900_000 - 5);
  });

  it('after this device slept, notes do not wait as long as it slept', () => {
    const p = new Playout();
    let i = 0;
    for (; i < 100; i++) p.add(1000 + i * 100 + 40, i * 100);
    // asleep for 6 s: this side's clock stood still, the sender's went on
    const now = () => 1000 + i * 100 + 40 - 6000;
    for (; i < 160; i++) {
      p.add(now(), i * 100);
      expect(p.due(i * 100, 80)! - now()).toBeLessThanOrEqual(80);
    }
  });

  it('a network that stalled for a moment does not disturb the timing after it', () => {
    const p = new Playout();
    for (let i = 0; i < 50; i++) p.add(1000 + i * 100 + 40, i * 100);
    // one packet two seconds late: played as it arrives, and the usual transit stays
    p.add(1000 + 5000 + 2040, 5000);
    expect(p.offset()).toBe(1040);
  });

  it.each([100, -100])(
    '40 minutes of talking, their clocks %i ppm apart: the first notes after it are in time',
    (ppm) => {
      const p = new Playout();
      const theirs = (now: number) => now * (1 + ppm / 1e6) + 5000;
      const late = (from: number) => {
        const all: number[] = [];
        for (let now = from; now < from + 24_000; now += 250) {
          p.add(now + 30, theirs(now));
          all.push(Math.abs(p.due(theirs(now), 0)! - (now + 30)));
        }
        return Math.max(...all);
      };
      expect(late(1000)).toBeLessThan(3);
      expect(late(2_400_000)).toBeLessThan(3);
    },
  );

  it('an older packet without a stamp still plays (no moment given)', () => {
    const r = rig();
    const at: (number | undefined)[] = [];
    const receiver = new MidiReceiver((_m, _late, t) => at.push(t));
    r.sender.push(on(60));
    const p = r.take()[0];
    receiver.receive(p.subarray(0, p.length - 4));
    expect(at).toEqual([undefined]);
  });
});

describe('snapshots', () => {
  it('a note lost just before one still sounds, when the next packet repeats it', () => {
    const r = rig();
    const play = () => r.take().forEach((p) => r.receiver.receive(p));
    r.sender.push([0xb0, 64, 127]);
    play();
    r.advance(990);
    play();
    r.sender.push(on(60));
    r.take(); // lost
    r.advance(10); // the snapshot of this second
    play();
    expect(r.got.filter((m) => m[0] === 0x90)).toEqual([]);
    r.advance(25); // the same note again
    play();
    expect(r.got.at(-1)).toEqual(on(60));
  });

  it('no note is lost for them, with packets lost and out of order, while the pedal is down', () => {
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const r = rig();
    const way: { at: number; p: Uint8Array }[] = [];
    let now = 0;
    const step = (ms: number) => {
      for (let k = 0; k < ms; k++) {
        r.advance(1);
        now++;
        // (never two in a row: what is lost can always be repaired)
        for (const p of r.take()) if (rnd() > 0.02) way.push({ at: now + rnd() * 5, p });
        way.sort((a, b) => a.at - b.at);
        while (way.length && way[0].at <= now) r.receiver.receive(way.shift()!.p);
      }
    };
    r.sender.push([0xb0, 64, 127]);
    const notes = 1500;
    for (let i = 0; i < notes; i++) {
      r.sender.push(on(40 + (i % 40)));
      step(60);
      r.sender.push(off(40 + (i % 40)));
      step(40 + Math.floor(rnd() * 60));
    }
    step(3000);
    // (at 2 % each, a note's two or more packets are all lost once in thousands of notes)
    expect(r.got.filter((m) => m[0] === 0x90).length).toBeGreaterThanOrEqual(notes - 1);
    expect(r.receiver.state.heldCount).toBe(0);
  });

  it('a note released before one does not come back with a packet that was overtaken', () => {
    const r = rig();
    r.sender.push(on(64));
    for (const p of r.take()) r.receiver.receive(p);
    r.advance(300);
    r.sender.push(on(60));
    const late = r.take().at(-1)!; // on its way for long (before it: the first note, said again)
    r.sender.push(off(60));
    r.advance(35);
    r.take(); // the release, and its repetition: lost
    r.advance(1000);
    for (const p of r.take()) r.receiver.receive(p);
    r.receiver.receive(late);
    expect(r.receiver.state.held(0)).toEqual([64]);
  });

  it('a chord held is not cut by an older picture of it that comes late', () => {
    const r = rig();
    r.sender.push(on(60));
    for (const p of r.take()) r.receiver.receive(p);
    r.advance(1100);
    const late = r.take().at(-1)!; // what is held, sent before the next note, and on its way for long
    r.sender.push(on(64));
    for (const p of r.take()) r.receiver.receive(p);
    r.receiver.receive(late);
    expect(r.receiver.state.held(0)).toEqual([60, 64]);
  });

  it('the network gone while the last chord is released: it ends once the network is back', () => {
    for (const gone of [300, 800, 2500, 6000]) {
      const r = rig();
      r.sender.push(on(60));
      r.sender.push([0xb0, 64, 127]);
      for (const p of r.take()) r.receiver.receive(p);
      r.advance(400);
      r.sender.push(off(60));
      r.sender.push([0xb0, 64, 0]);
      r.advance(gone);
      r.take(); // nothing arrives
      r.advance(16_000);
      for (const p of r.take()) r.receiver.receive(p);
      expect(r.receiver.state.empty, `${gone} ms`).toBe(true);
    }
  });

  const bends = (got: MidiBytes[]) => got.filter((m) => (m[0] & 0xf0) === 0xe0);
  /** a phrase bent, the wheel let go while the network is gone, and the next phrase */
  const letGo = (r: ReturnType<typeof rig>, gone: number, arrives: (p: Uint8Array) => Uint8Array = (p) => p) => {
    const pass = () => r.take().forEach((p) => r.receiver.receive(arrives(p)));
    r.sender.push(on(60));
    r.sender.push([0xe0, 0, 90]);
    pass();
    r.advance(300);
    r.sender.push([0xe0, 0, 64]);
    r.advance(gone);
    r.take(); // nothing arrives
    r.advance(500);
    r.sender.push(off(60));
    for (let i = 0; i < 4; i++) {
      r.sender.push(on(62));
      r.advance(250);
      r.sender.push(off(62));
      r.advance(250);
    }
    pass();
  };

  it('the network gone while the pitch wheel is let go: the next phrase is in tune', () => {
    for (const gone of [35, 100, 400, 1000]) {
      const r = rig();
      letGo(r, gone);
      expect(bends(r.got).at(-1), `${gone} ms`).toEqual([0xe0, 0, 64]);
    }
  });

  it('a pitch that is bent stays so', () => {
    const r = rig();
    r.sender.push(on(60));
    r.sender.push([0xe0, 0, 90]);
    r.advance(5000);
    for (const p of r.take()) r.receiver.receive(p);
    expect(bends(r.got)).toEqual([[0xe0, 0, 90]]);
  });

  it('one from a page of the version before says nothing of the pitch: nothing is done about it', () => {
    const r = rig();
    // (it ends after the channels: here one channel at most, and no bend listed at the end)
    letGo(r, 400, (p) => (p[0] === 2 ? p.slice(0, p.length - 1) : p));
    expect(bends(r.got)).toEqual([[0xe0, 0, 90]]);
    expect(r.receiver.state.empty).toBe(true);
  });

  it('end with the playing: nothing is sent for ever', () => {
    const r = rig();
    r.sender.push(on(60));
    r.sender.push(off(60));
    r.advance(60_000);
    r.take();
    r.advance(3_600_000);
    expect(r.take()).toEqual([]);
  });
});
