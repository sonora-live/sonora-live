import { describe, expect, it, vi } from 'vitest';
import type { InstrumentState } from '../../src/midi/devices.ts';
import { MidiHub } from '../../src/midi/hub.ts';
import { MidiSender, NoteState } from '../../src/midi/wire.ts';

// the hub redraws the keys on the next frame (not part of these tests)
(globalThis as { requestAnimationFrame?: (f: () => void) => number }).requestAnimationFrame ??= () => 0;

/** An instrument that can only be played by others (its output), as the hub sees it; what it gets is recorded. */
function instrument(name = 'FP-30X') {
  const sent: number[][] = [];
  const output = { name, send: (m: number[]) => void sent.push(m.slice()) } as unknown as MIDIOutput;
  const key = `port:${name}`;
  const port: InstrumentState = { kind: 'port', key, name, input: null, output, choice: { wanted: key, others: [] } };
  return { sent, port };
}

/** What still sounds on an instrument, from everything it was sent. */
function hangs(sent: number[][]): number[][] {
  const st = new NoteState();
  for (const m of sent) st.apply(m);
  return st.releaseAll();
}

/** A hub with an instrument plugged in, receiving notes from peer "teacher". */
function setup() {
  const hub = new MidiHub();
  const { sent, port } = instrument();
  hub.devices.selected.value = port;
  hub.playOn.value = 'instrument';
  const packets: Uint8Array[] = [];
  const teacher = new MidiSender((p) => packets.push(p.slice()));
  const play = (m: number[]) => {
    teacher.push(m);
    for (const p of packets.splice(0)) hub.fromPeer('teacher', p.buffer as ArrayBuffer);
  };
  return { hub, sent, play };
}

describe('MIDI to this side’s instrument', () => {
  it('plays the others’ notes on the chosen output channel', () => {
    const { hub, sent, play } = setup();
    hub.setOutChannel(2);
    play([0x90, 60, 100]);
    expect(sent).toContainEqual([0x91, 60, 100]);
  });

  it('a new output channel releases what was sounding on the old one', () => {
    const { hub, sent, play } = setup();
    hub.setOutChannel(2);
    play([0xb0, 64, 127]);
    play([0x90, 60, 100]);
    sent.length = 0;
    hub.setOutChannel(3);
    expect(sent).toContainEqual([0x81, 60, 64]);
    expect(sent).toContainEqual([0xb1, 64, 0]);
  });

  it('moving the sound to the built-in piano releases on the channel the notes were sent on', () => {
    const { hub, sent, play } = setup();
    hub.setOutChannel(2);
    play([0x90, 64, 90]);
    sent.length = 0;
    hub.playOn.value = 'piano';
    expect(sent).toEqual([[0x81, 64, 64]]);
    // and only once
    sent.length = 0;
    hub.playOn.value = 'off';
    expect(sent).toEqual([]);
  });

  it('switching instrument releases the notes on the old one first', () => {
    const { hub, sent, play } = setup();
    play([0x90, 67, 80]);
    sent.length = 0;
    hub.devices.select(null);
    expect(sent).toContainEqual([0x80, 67, 64]);
  });

  it('whoever changes where the notes sound, none hangs in the old place', () => {
    const { hub, sent, play } = setup();
    play([0xb0, 64, 127]);
    play([0x90, 60, 100]);
    // the Sound tab, or the teacher from their side: only the setting changes
    hub.playOn.value = 'off';
    play([0x80, 60, 64]);
    play([0xb0, 64, 0]);
    expect(hangs(sent)).toEqual([]);
  });

  it('an instrument plugged in while the built-in piano sounds a note takes over without leaving it on', () => {
    const { hub, play } = setup();
    hub.devices.selected.value = { kind: 'none' };
    hub.playOn.value = 'auto';
    const silenced: (string | undefined)[] = [];
    hub.piano.midi = () => {};
    hub.piano.allOff = (id) => void silenced.push(id);
    play([0x90, 60, 100]);
    expect(silenced).toEqual([]);
    const next = instrument();
    hub.devices.selected.value = next.port;
    expect(silenced).toEqual(['teacher']);
    play([0x90, 64, 100]);
    expect(next.sent).toEqual([[0x90, 64, 100]]);
  });

  it('the test’s four notes sound, and end', () => {
    vi.useFakeTimers();
    try {
      const { hub, sent } = setup();
      hub.testInstrument();
      vi.advanceTimersByTime(2000);
      expect(sent.filter(([kind]) => kind === 0x90).map(([, note]) => note)).toEqual([60, 64, 67, 72]);
      expect(hangs(sent)).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('the test’s notes stop with the instrument they were played on', () => {
    vi.useFakeTimers();
    try {
      const { hub, sent } = setup();
      hub.testInstrument();
      vi.advanceTimersByTime(500); // the last, long one sounds
      expect(hangs(sent)).not.toEqual([]);
      const next = instrument('P-125');
      hub.devices.onGone();
      hub.devices.selected.value = next.port;
      vi.advanceTimersByTime(2000);
      expect(hangs(sent)).toEqual([]);
      expect(next.sent).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('two others play on this side’s instrument', () => {
  const two = () => {
    const hub = new MidiHub();
    const { sent, port } = instrument();
    hub.devices.selected.value = port;
    hub.playOn.value = 'instrument';
    const who = (id: string) => {
      const s = new MidiSender((p) => hub.fromPeer(id, p.slice().buffer as ArrayBuffer));
      return (m: number[]) => s.push(m);
    };
    /** what is held on the instrument */
    const held = () => {
      const st = new NoteState();
      for (const m of sent) st.apply(m);
      return { notes: st.held(0), pedal: st.pedals[0] };
    };
    return { hub, sent, anna: who('anna'), ben: who('ben'), held };
  };

  it('one lifts the pedal or the key: what the other holds stays down, until they let go as well', () => {
    const { anna, ben, held } = two();
    for (const play of [anna, ben]) {
      play([0xb0, 64, 127]);
      play([0x90, 60, 90]);
    }
    ben([0xb0, 64, 30]);
    ben([0x80, 60, 0]);
    expect(held()).toEqual({ notes: [60], pedal: 127 });
    anna([0x80, 60, 0]);
    anna([0xb0, 64, 0]);
    expect(held()).toEqual({ notes: [], pedal: 30 });
  });

  it('both strike the same key: an instrument that counts its note-ons is not left sounding', () => {
    const { sent, anna, ben, held } = two();
    for (const play of [anna, ben]) play([0x90, 60, 90]);
    // struck again, not left out
    expect(held().notes).toEqual([60]);
    for (const play of [anna, ben]) play([0x80, 60, 0]);
    const ons = sent.filter((m) => m[0] === 0x90 && m[2] > 0).length;
    const offs = sent.filter((m) => m[0] === 0x80 || (m[0] === 0x90 && m[2] === 0)).length;
    expect([ons, offs]).toEqual([2, 2]);
  });

  it('one leaves, or lets all notes go: only theirs stop', () => {
    const { hub, anna, ben, held } = two();
    anna([0xb0, 64, 127]);
    anna([0x90, 60, 90]);
    for (const n of [60, 64]) ben([0x90, n, 80]);
    ben([0xb0, 123, 0]);
    expect(held()).toEqual({ notes: [60], pedal: 127 });
    for (const n of [60, 64]) ben([0x90, n, 80]);
    hub.peerGone('ben');
    expect(held()).toEqual({ notes: [60], pedal: 127 });
    hub.peerGone('anna');
    expect(held()).toEqual({ notes: [], pedal: 0 });
  });

  it('on one output channel, their channels count together', () => {
    const { hub, anna, ben, held } = two();
    hub.setOutChannel(1);
    anna([0x93, 60, 90]);
    ben([0x90, 60, 80]);
    anna([0x83, 60, 0]);
    expect(held().notes).toEqual([60]);
    ben([0x80, 60, 0]);
    expect(held().notes).toEqual([]);
  });
});

describe('what is played here, sent to the others or not', () => {
  it('sending switched off and on with the foot on the pedal: the others have the pedal again', () => {
    const [me, other] = [new MidiHub(), new MidiHub()];
    me.broadcast = (p) => other.fromPeer('me', p.slice().buffer as ArrayBuffer);
    me.fromScreen([0xb0, 64, 127]);
    me.setSending(false);
    expect(other.sustainHeld().remote).toBe(false);
    me.setSending(true);
    expect(other.sustainHeld().remote).toBe(true);
  });
});

describe('MIDI in time with their sound', () => {
  it('waits the delay, keeps the order, and plays at once without one', () => {
    vi.useFakeTimers();
    try {
      const { hub, sent, play } = setup();
      hub.setDelay('teacher', 80);
      play([0x90, 60, 100]);
      play([0x80, 60, 0]);
      expect(sent).toEqual([]);
      // the keys wait too
      expect(hub.remote.get('teacher')?.played.notes[60] ?? 0).toBe(0);
      vi.advanceTimersByTime(79);
      expect(sent).toEqual([]);
      vi.advanceTimersByTime(2);
      expect(sent).toEqual([
        [0x90, 60, 100],
        [0x80, 60, 0],
      ]);
      hub.setDelay('teacher', 0);
      play([0x90, 62, 90]);
      expect(sent).toContainEqual([0x90, 62, 90]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a note waiting when they leave never sounds (no hanging note)', () => {
    vi.useFakeTimers();
    try {
      const { hub, sent, play } = setup();
      hub.setDelay('teacher', 100);
      play([0x90, 60, 100]);
      hub.peerGone('teacher');
      vi.advanceTimersByTime(200);
      expect(sent.filter((m) => m[0] === 0x90 && m[2] > 0)).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('MIDI in time: they stop, or play fast', () => {
  it('they stop sending while their releases still wait: nothing hangs, not even their pedal', () => {
    vi.useFakeTimers();
    try {
      const { hub, sent, play } = setup();
      hub.setDelay('teacher', 90);
      play([0xb0, 64, 127]);
      play([0x90, 60, 100]);
      vi.advanceTimersByTime(500);
      expect(hangs(sent).length).toBe(2);
      // "Send my playing" off, or their Bluetooth piano drops: the releases, then the message that they stopped
      play([0x80, 60, 64]);
      play([0xb0, 64, 0]);
      hub.peerGone('teacher');
      vi.advanceTimersByTime(5000);
      expect(hangs(sent)).toEqual([]);
      expect(hub.sustainHeld().remote).toBe(false);
      // and they can start again, still in time with their sound
      play([0x90, 62, 80]);
      expect(sent.at(-1)).not.toEqual([0x90, 62, 80]);
      vi.advanceTimersByTime(91);
      expect(sent.at(-1)).toEqual([0x90, 62, 80]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a fast repetition keeps its order: the key comes up, then goes down', () => {
    // a browser's clock (0.1 ms steps) and timers (their delay cut to a whole number of ms)
    let now = 1000;
    const timers = new Map<number, { at: number; fn: () => void }>();
    let id = 0;
    vi.stubGlobal('performance', { now: () => Math.floor(now * 10) / 10 });
    vi.stubGlobal('setTimeout', (fn: () => void, ms = 0) => {
      timers.set(++id, { at: now + Math.max(0, Math.trunc(ms)), fn });
      return id;
    });
    vi.stubGlobal('clearTimeout', (t: number) => void timers.delete(t));
    const run = (to: number) => {
      for (;;) {
        const [t, x] = [...timers].sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0] ?? [];
        if (!x || x.at > to) break;
        timers.delete(t!);
        now = Math.max(now, x.at);
        x.fn();
      }
      now = to;
    };
    try {
      const { hub, sent, play } = setup();
      hub.setDelay('teacher', 87);
      for (let k = 0; k < 100; k++) {
        play([0x90, 60, 80]);
        run(now + 150.37 + (k % 9) / 9);
        sent.length = 0;
        // both in one packet of their Bluetooth piano, a moment apart
        play([0x80, 60, 64]);
        now += 0.35;
        play([0x90, 60, 90]);
        run(now + 150 + (k % 7) / 7);
        expect(sent).toEqual([
          [0x80, 60, 64],
          [0x90, 60, 90],
        ]);
        play([0x80, 60, 64]);
        run(now + 150);
      }
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('the others’ pedal, held while their sound moves', () => {
  it('is down on the instrument plugged in meanwhile, on another one, and on another channel', () => {
    const { hub, sent, play } = setup();
    hub.playOn.value = 'auto';
    hub.devices.selected.value = { kind: 'none' };
    play([0xb0, 64, 127]);
    sent.length = 0;
    const first = instrument('P-45');
    hub.devices.selected.value = first.port;
    expect(first.sent).toEqual([[0xb0, 64, 127]]);
    hub.setOutChannel(3);
    expect(first.sent.slice(1)).toEqual([
      [0xb0, 64, 0],
      [0xb2, 64, 127],
    ]);
    const second = instrument('CLP-735');
    hub.devices.selected.value = second.port;
    expect(second.sent).toEqual([[0xb2, 64, 127]]);
  });

  it('and nothing is sent when nothing is held', () => {
    const { hub, play } = setup();
    play([0xb0, 64, 127]);
    play([0xb0, 64, 0]);
    const other = instrument('CLP-735');
    hub.devices.selected.value = other.port;
    expect(other.sent).toEqual([]);
  });
});

it('someone who leaves in the middle of a pitch bend does not leave the instrument out of tune', () => {
  const { hub, sent, play } = setup();
  play([0xe0, 0, 80]);
  hub.peerGone('teacher');
  expect(sent.at(-1)).toEqual([0xe0, 0, 64]);
});

describe('MIDI in time: hidden page and late messages', () => {
  it('when the page is hidden, what was waiting plays first, in order (no hanging note)', () => {
    vi.useFakeTimers();
    const doc = globalThis as unknown as { document?: { hidden: boolean } };
    const before = doc.document;
    try {
      const { hub, sent, play } = setup();
      hub.setDelay('teacher', 80);
      doc.document = { hidden: false };
      play([0x90, 60, 100]);
      doc.document = { hidden: true };
      play([0x80, 60, 0]);
      expect(sent).toEqual([
        [0x90, 60, 100],
        [0x80, 60, 0],
      ]);
      vi.advanceTimersByTime(200);
      expect(sent.length).toBe(2);
    } finally {
      doc.document = before;
      vi.useRealTimers();
    }
  });
});

describe('a student’s page that stands still for a moment while they play', () => {
  /** What the teacher's instrument is given of 24 notes, one every 100 ms (ms between them). `clock`: what the student's
   * browser says of the time a note was played, for the page's time. */
  function gaps(clock: (t: number) => number = (t) => t): number[] {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    try {
      const [student, teacher] = [new MidiHub(), new MidiHub()];
      const heard: number[] = [];
      const send = (m: number[]) => (m[0] & 0xf0) === 0x90 && heard.push(performance.now());
      const output = { name: 'FP', send } as unknown as MIDIOutput;
      const choice = { wanted: 'port:FP', others: [] };
      teacher.devices.selected.value = { kind: 'port', key: 'port:FP', name: 'FP', input: null, output, choice };
      teacher.playOn.value = 'instrument';
      teacher.setDelay('s', 120); // in time with their sound
      student.broadcast = (p) => void setTimeout(() => teacher.fromPeer('s', p.slice().buffer as ArrayBuffer), 20);
      const from = performance.now() + 1000;
      const busy = [
        [1040, 1130],
        [1540, 1610],
        [1840, 1960],
      ];
      for (let i = 0; i < 24; i++) {
        const at = i * 100;
        const until = busy.find(([a, b]) => at >= a && at < b)?.[1] ?? at;
        setTimeout(() => student.devices.onMessage([0x90, 40 + i, 80], clock(from + at)), 1000 + until);
      }
      vi.advanceTimersByTime(5000);
      expect(heard).toHaveLength(24);
      return heard.slice(1).map((t, i) => t - heard[i]);
    } finally {
      vi.useRealTimers();
    }
  }
  const uneven = (g: number[]) => Math.max(...g.map((x) => Math.abs(x - 100)));

  it('the teacher hears the rhythm that was played, not a chord at its end', () => {
    expect(uneven(gaps())).toBeLessThan(5);
  });

  it('also where the instrument’s driver has a clock of its own, that goes a little slower', () => {
    expect(uneven(gaps((t) => t * 0.9999 - 700))).toBeLessThan(5);
    expect(uneven(gaps((t) => t + 5000))).toBeLessThan(5);
  });

  it('nor are the notes after a long rest sent as older than they are, when that clock went slower meanwhile', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    const packets: Uint8Array[] = [];
    const sender = new MidiSender((p) => packets.push(p.slice()));
    /** how old the packet says its (only) note is */
    const age = () => new DataView(packets.at(-1)!.buffer).getUint16(6);
    sender.push([0x90, 60, 80], performance.now());
    vi.advanceTimersByTime(20 * 60_000);
    sender.push([0x90, 62, 80], performance.now() - 60);
    expect(age()).toBe(0);
    vi.useRealTimers();
  });
});
