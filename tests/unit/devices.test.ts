// The instrument in use: picked, waited for, unplugged, connected by Bluetooth (src/midi/devices.ts, ble.ts).

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BleMidiParser } from '../../src/midi/ble.ts';
import { MidiHub } from '../../src/midi/hub.ts';
import { MidiSender, NoteState } from '../../src/midi/wire.ts';

(globalThis as { requestAnimationFrame?: (f: () => void) => number }).requestAnimationFrame ??= () => 0;

/** A computer with MIDI ports to plug instruments into. */
function computer() {
  const inputs = new Map<string, MIDIInput>();
  const outputs = new Map<string, MIDIOutput>();
  const access = { inputs, outputs, onstatechange: null as (() => void) | null };
  const sent: number[][] = [];
  const port = (name: string, more: object) => ({ name, state: 'connected', open: async () => {}, ...more });
  vi.stubGlobal('navigator', { requestMIDIAccess: async () => access });
  return {
    sent,
    plug(name: string, ends: ('in' | 'out')[] = ['in', 'out']) {
      if (ends.includes('in')) inputs.set(name, port(name, { onmidimessage: null }) as unknown as MIDIInput);
      if (ends.includes('out'))
        outputs.set(name, port(name, { send: (m: number[]) => sent.push([...m]) }) as unknown as MIDIOutput);
      access.onstatechange?.();
    },
    unplug(name: string, ends: ('in' | 'out')[] = ['in', 'out']) {
      if (ends.includes('in')) inputs.delete(name);
      if (ends.includes('out')) outputs.delete(name);
      access.onstatechange?.();
    },
    play(name: string, m: number[]) {
      inputs.get(name)!.onmidimessage!({ data: new Uint8Array(m) } as unknown as MIDIMessageEvent);
    },
  };
}

/** A hub, what its instrument's comings and goings were announced as, and a teacher playing to it. */
function lesson() {
  const hub = new MidiHub();
  const told: string[] = [];
  hub.devices.onPresence = (on, name) => told.push(`${name} ${on ? 'connected' : 'disconnected'}`);
  const teacher = new MidiSender((p) => hub.fromPeer('teacher', p.slice().buffer as ArrayBuffer));
  return { hub, d: hub.devices, told, teacher };
}

afterEach(() => vi.unstubAllGlobals());

describe('MIDI that does not open', () => {
  for (const [name, says] of [
    ['InvalidStateError', 'failed'],
    ['NotSupportedError', 'failed'],
    ['NotAllowedError', 'denied'],
    ['SecurityError', 'denied'],
  ])
    it(`${name}: ${says === 'denied' ? 'to be allowed' : 'the computer’s, there is nothing to allow'}`, async () => {
      vi.stubGlobal('navigator', {
        requestMIDIAccess: async () => {
          throw new DOMException('no', name);
        },
      });
      const { d } = lesson();
      expect(await d.request()).toBe(false);
      expect(d.status.value).toBe(says);
    });
});

describe('an instrument on a cable', () => {
  it('is used in both directions once picked', async () => {
    const pc = computer();
    pc.plug('FP-30X');
    const { hub, d, teacher } = lesson();
    await d.request();
    d.select('port:fp-30x');
    expect([d.connected.value, d.hasOutput.value, d.currentName.value]).toEqual([true, true, 'FP-30X']);
    pc.play('FP-30X', [0x90, 60, 90]);
    expect(hub.local.heldCount).toBe(1);
    teacher.push([0x90, 48, 70]);
    expect(pc.sent).toEqual([[0x90, 48, 70]]);
  });

  it('the one of the last lesson is picked up when it is switched on later', async () => {
    const pc = computer();
    const { d, told } = lesson();
    await d.request();
    d.select('port:fp-30x');
    expect(d.selected.value.kind).toBe('waiting');
    expect([d.present.value, d.connected.value, d.hasOutput.value]).toEqual([false, false, false]);
    pc.plug('P-125'); // another one: not it
    expect(d.selected.value.kind).toBe('waiting');
    pc.plug('FP-30X');
    expect(d.connected.value).toBe(true);
    expect(told).toEqual(['FP-30X connected']);
  });

  it('unplugged and plugged in again: what it held is released, and it goes on', async () => {
    const pc = computer();
    pc.plug('FP-30X');
    const { hub, d, told } = lesson();
    await d.request();
    d.select('port:fp-30x');
    pc.play('FP-30X', [0x90, 60, 90]);
    pc.unplug('FP-30X');
    expect(hub.local.heldCount).toBe(0);
    expect(d.present.value).toBe(false);
    pc.plug('FP-30X');
    pc.play('FP-30X', [0x90, 62, 90]);
    expect(hub.local.held(0)).toEqual([62]);
    expect(told).toEqual(['FP-30X disconnected', 'FP-30X connected']);
  });

  it('in another socket of a Windows laptop, which then calls it "3- Impulse": it goes on; of two such, none is taken', async () => {
    const pc = computer();
    pc.plug('Impulse');
    const { hub, d, told } = lesson();
    await d.request();
    d.select('port:impulse');
    pc.unplug('Impulse');
    pc.plug('3- Impulse');
    pc.play('3- Impulse', [0x90, 62, 90]);
    expect(hub.local.held(0)).toEqual([62]);
    // (the list marks it; what is remembered for the next lesson is the choice)
    expect(d.current.value).toBe('port:3- impulse');
    expect(d.chosen.value).toBe('port:impulse');
    expect(d.instruments.value.map((i) => i.key)).toEqual(['port:3- impulse']);
    expect(told).toHaveLength(2);
    // back in the first socket
    pc.unplug('3- Impulse');
    pc.plug('Impulse');
    expect(d.current.value).toBe('port:impulse');
    // two of one model: which is meant is for the musician to say
    pc.unplug('Impulse');
    pc.plug('2- Impulse');
    d.select(null);
    pc.plug('4- Impulse');
    d.select('port:impulse');
    expect(d.selected.value.kind).toBe('waiting');
    pc.plug('Impulse');
    expect(d.current.value).toBe('port:impulse');
  });

  it('two of one model: one is switched off, and the other is not taken for it; it is played again once it is back', async () => {
    const pc = computer();
    pc.plug('USB MIDI');
    pc.plug('2- USB MIDI');
    const { hub, d, told } = lesson();
    await d.request();
    d.select('port:2- usb midi');
    pc.unplug('2- USB MIDI');
    expect(d.selected.value.kind).toBe('waiting');
    pc.plug('2- USB MIDI');
    pc.play('2- USB MIDI', [0x90, 62, 90]);
    expect(hub.local.held(0)).toEqual([62]);
    expect(told).toEqual(['2- USB MIDI disconnected', '2- USB MIDI connected']);
    // (and in a third socket)
    pc.unplug('2- USB MIDI');
    pc.plug('3- USB MIDI');
    expect(d.current.value).toBe('port:3- usb midi');
  });

  it('two of one model, the page opened while the chosen one is off: once it is on, it is the one, and that is said', async () => {
    const pc = computer();
    pc.plug('USB MIDI');
    const { d, told } = lesson();
    await d.request();
    d.select('port:2- usb midi');
    expect(d.chosen.value).toBe('port:2- usb midi');
    pc.plug('2- USB MIDI');
    expect(d.current.value).toBe('port:2- usb midi');
    expect(told).toEqual(['2- USB MIDI connected']);
  });

  it('played in another socket than last time, and a second one of its model is switched on: one plays on', async () => {
    const pc = computer();
    const { hub, d, told } = lesson();
    await d.request();
    d.select('port:usb midi'); // the last lesson's
    pc.plug('3- USB MIDI');
    pc.plug('4- USB MIDI');
    pc.play('3- USB MIDI', [0x90, 62, 90]);
    expect(hub.local.held(0)).toEqual([62]);
    expect(told).toEqual(['3- USB MIDI connected']);
    // it is the one that is meant from now on, in the next lesson too
    expect(d.chosen.value).toBe('port:3- usb midi');
    pc.unplug('3- USB MIDI');
    expect(d.selected.value.kind).toBe('waiting');
  });

  it('its cable moved to another socket while the laptop slept: it plays', async () => {
    const pc = computer();
    pc.plug('USB MIDI');
    const { hub, d } = lesson();
    await d.request();
    d.select('port:usb midi');
    // (as Chrome tells it: src/midi/devices.ts)
    pc.unplug('USB MIDI', ['in']);
    pc.plug('2- USB MIDI', ['in']);
    pc.unplug('USB MIDI', ['out']);
    pc.plug('2- USB MIDI', ['out']);
    pc.play('2- USB MIDI', [0x90, 62, 90]);
    expect(hub.local.held(0)).toEqual([62]);
    expect([d.connected.value, d.hasOutput.value]).toEqual([true, true]);
  });

  it('only what is played on it can no longer arrive: nothing stays held, and it no longer counts as playing', async () => {
    const pc = computer();
    pc.plug('FP-30X');
    const { hub, d } = lesson();
    await d.request();
    d.select('port:fp-30x');
    pc.play('FP-30X', [0x90, 60, 90]);
    pc.unplug('FP-30X', ['in']);
    expect(hub.local.heldCount).toBe(0);
    expect([d.present.value, d.connected.value, d.hasOutput.value]).toEqual([true, false, true]);
  });

  it('its output appearing a moment after its input does not cut what is held', async () => {
    const pc = computer();
    const { hub, d } = lesson();
    await d.request();
    d.select('port:fp-30x');
    pc.plug('FP-30X', ['in']);
    pc.play('FP-30X', [0x90, 60, 90]);
    pc.plug('FP-30X', ['out']);
    expect(hub.local.heldCount).toBe(1);
    expect(d.hasOutput.value).toBe(true);
  });

  it('deselected: released, and no longer waited for', async () => {
    const pc = computer();
    pc.plug('FP-30X');
    const { d, teacher } = lesson();
    await d.request();
    d.select('port:fp-30x');
    teacher.push([0x90, 48, 70]);
    d.select(null);
    expect(pc.sent.at(-1)).toEqual([0x80, 48, 64]);
    pc.unplug('FP-30X');
    pc.plug('FP-30X');
    expect(d.selected.value.kind).toBe('none');
  });
});

/** A Bluetooth piano: takes 7 ms per packet, and remembers what it was sent. */
function bluetoothPiano(name = 'FP-30X') {
  const parser = new BleMidiParser();
  const notes = new NoteState();
  let ch: (EventTarget & { value?: DataView }) | null = null;
  const piano = Object.assign(new EventTarget(), {
    id: name,
    name,
    notes,
    /** connections asked for */
    asked: 0,
    /** switched on and near */
    near: true,
    /** has the MIDI service */
    midi: true,
    /** picked on a Mac: a connection asked for while it is off is there once it is on, however late */
    mac: false,
    waiting: [] as (() => void)[],
    back() {
      piano.near = true;
      for (const on of piano.waiting.splice(0)) on();
    },
    /** switched off, or out of range */
    drop() {
      piano.near = false;
      piano.gatt.disconnect();
    },
    gatt: {
      connected: false,
      async connect() {
        piano.asked++;
        if (!piano.near && piano.mac) await new Promise<void>((on) => piano.waiting.push(on));
        if (!piano.near) throw new Error('out of range');
        this.connected = true;
        ch ??= Object.assign(new EventTarget(), {
          startNotifications: async () => {},
          async writeValueWithoutResponse(v: Uint8Array) {
            await new Promise((r) => setTimeout(r, 7));
            if (!piano.gatt.connected) throw new Error('disconnected');
            for (const m of parser.parse(v)) notes.apply(m);
          },
        });
        return this;
      },
      disconnect() {
        if (!this.connected) return;
        this.connected = false;
        ch = null;
        piano.dispatchEvent(new Event('gattserverdisconnected'));
      },
      async getPrimaryService() {
        if (!piano.midi) throw new Error('no such service');
        return { getCharacteristic: async () => ch };
      },
    },
  });
  return piano;
}

describe('a Bluetooth instrument', () => {
  let chosen: ReturnType<typeof bluetoothPiano>;
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    chosen = bluetoothPiano();
    vi.stubGlobal('navigator', { bluetooth: { requestDevice: async () => chosen } });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('switching to another one releases the whole chord it sounds, then gives it back', async () => {
    const { d, teacher } = lesson();
    expect(await d.connectBluetooth()).toBe(true);
    for (const n of [48, 60, 64, 67]) teacher.push([0x90, n, 90]);
    await vi.advanceTimersByTimeAsync(200);
    const piano = chosen;
    expect(piano.notes.heldCount).toBe(4);
    d.select(null);
    expect(d.instruments.value).toEqual([]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(piano.notes.heldCount).toBe(0);
    expect(piano.gatt.connected).toBe(false);
  });

  it('one that does not connect is named; a chooser closed again is not', async () => {
    const { d } = lesson();
    chosen.near = false;
    expect(await d.connectBluetooth()).toBe(false);
    expect(d.ble.value).toEqual({ is: 'refused', name: 'FP-30X' });
    // (it answers like a chooser that was closed: it has no such service)
    chosen.near = true;
    chosen.midi = false;
    await d.connectBluetooth();
    expect(d.ble.value).toEqual({ is: 'refused', name: 'FP-30X' });
    chosen.midi = true;
    expect(await d.connectBluetooth()).toBe(true);
    expect(d.ble.value.is).toBe('idle');
    vi.stubGlobal('navigator', {
      bluetooth: { requestDevice: () => Promise.reject(new DOMException('User cancelled', 'NotFoundError')) },
    });
    await d.connectBluetooth();
    expect(d.ble.value.is).toBe('idle');
  });

  it('a computer without Bluetooth, where no list comes up: it is said', async () => {
    const { d } = lesson();
    // (as Chrome answers, by the same name as when its list is closed)
    const refuse = () => Promise.reject(new DOMException('Bluetooth adapter not available.', 'NotFoundError'));
    vi.stubGlobal('navigator', { bluetooth: { requestDevice: refuse, getAvailability: async () => false } });
    expect(await d.connectBluetooth()).toBe(false);
    expect(d.ble.value).toEqual({ is: 'absent' });
    // one plugged in, and its list closed again
    vi.stubGlobal('navigator', { bluetooth: { requestDevice: refuse, getAvailability: async () => true } });
    await d.connectBluetooth();
    expect(d.ble.value).toEqual({ is: 'idle' });
  });

  it('one that did not connect and then comes back by itself: nothing is said to be wrong any more', async () => {
    const { d } = lesson();
    await d.connectBluetooth();
    chosen.drop();
    expect(await d.connectBluetooth()).toBe(false);
    expect(d.ble.value).toEqual({ is: 'refused', name: 'FP-30X' });
    chosen.near = true;
    await vi.advanceTimersByTimeAsync(60_000);
    expect([d.connected.value, d.ble.value.is]).toEqual([true, 'idle']);
  });

  it('switched off, on a Mac, where the browser waits for ever: it is said, and it can be tried again', async () => {
    const { d } = lesson();
    chosen.mac = true;
    chosen.near = false;
    void d.connectBluetooth();
    await vi.advanceTimersByTimeAsync(15_000);
    expect(d.ble.value.is).toBe('choosing');
    await vi.advanceTimersByTimeAsync(6000);
    expect(d.ble.value).toEqual({ is: 'refused', name: 'FP-30X' });
    // switched on later: this page does not keep it from a tablet
    chosen.back();
    await vi.advanceTimersByTimeAsync(1000);
    expect([chosen.gatt.connected, d.selected.value.kind]).toEqual([false, 'none']);
    // tried again before that: the old attempt does not take it away from the new one
    chosen.near = false;
    void d.connectBluetooth();
    await vi.advanceTimersByTimeAsync(21_000);
    void d.connectBluetooth();
    await vi.advanceTimersByTimeAsync(1000);
    chosen.back();
    await vi.advanceTimersByTimeAsync(1000);
    expect([d.connected.value, chosen.gatt.connected, d.ble.value.is]).toEqual([true, true, 'idle']);
    // dropped, and picked by hand while it is off: said too, and it comes back by itself all the same
    chosen.drop();
    await vi.advanceTimersByTimeAsync(3000);
    void d.connectBluetooth();
    await vi.advanceTimersByTimeAsync(21_000);
    expect(d.ble.value).toEqual({ is: 'refused', name: 'FP-30X' });
    chosen.back();
    await vi.advanceTimersByTimeAsync(1000);
    expect([d.connected.value, d.ble.value.is]).toEqual([true, 'idle']);
    // off again, and another instrument chosen meanwhile: it is not held on to when it is switched on
    chosen.drop();
    await vi.advanceTimersByTimeAsync(3000);
    d.select(null);
    chosen.back();
    await vi.advanceTimersByTimeAsync(1000);
    expect(chosen.gatt.connected).toBe(false);
  });

  it('picked again while it is connected, it stays connected', async () => {
    const { d, told } = lesson();
    await d.connectBluetooth();
    expect(await d.connectBluetooth()).toBe(true);
    await vi.advanceTimersByTimeAsync(5000);
    expect(d.connected.value).toBe(true);
    expect([told, chosen.asked]).toEqual([[], 1]);
  });

  it('dropped: what it held is released, it comes back by itself, and nothing stays held on it', async () => {
    const { hub, d, told, teacher } = lesson();
    await d.connectBluetooth();
    d.onMessage([0x90, 60, 90]);
    teacher.push([0x90, 48, 70]);
    await vi.advanceTimersByTimeAsync(100);
    chosen.drop();
    expect(hub.local.heldCount).toBe(0);
    expect([d.connected.value, d.hasOutput.value, hub.target]).toEqual([false, false, 'piano']);
    teacher.push([0x80, 48, 64]); // lost for the piano
    await vi.advanceTimersByTimeAsync(4000);
    chosen.near = true;
    await vi.advanceTimersByTimeAsync(5000);
    expect(d.connected.value).toBe(true);
    expect(chosen.notes.heldCount).toBe(0);
    expect(told).toEqual(['FP-30X disconnected', 'FP-30X connected']);
  });

  it('dropped and back while the teacher holds the pedal: it is down on it, and one lifted meanwhile is up', async () => {
    const { hub, d, teacher } = lesson();
    for (const setting of ['auto', 'instrument'] as const) {
      hub.playOn.value = setting;
      chosen = bluetoothPiano();
      await d.connectBluetooth();
      for (const pedal of [64, 66]) teacher.push([0xb0, pedal, 127]);
      await vi.advanceTimersByTimeAsync(300);
      const pedals = () => [...chosen.notes.pedals].slice(0, 2);
      expect(pedals()).toEqual([127, 127]);
      chosen.drop();
      teacher.push([0xb0, 66, 0]);
      await vi.advanceTimersByTimeAsync(500);
      chosen.near = true;
      await vi.advanceTimersByTimeAsync(3000);
      expect(d.connected.value).toBe(true);
      expect(pedals(), setting).toEqual([127, 0]);
      for (const pedal of [64, 66]) teacher.push([0xb0, pedal, 0]);
      d.select(null);
      await vi.advanceTimersByTimeAsync(1000);
    }
  });

  it('dropped, then picked again by hand: at once, not at the next try', async () => {
    const { d } = lesson();
    await d.connectBluetooth();
    chosen.drop();
    await vi.advanceTimersByTimeAsync(8000); // the tries are 8 s apart now
    chosen.near = true;
    await d.connectBluetooth();
    expect(d.connected.value).toBe(true);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(d.connected.value).toBe(true);
  });

  it('one that connects but is no MIDI instrument is given back, and not tried again', async () => {
    const { d } = lesson();
    chosen.midi = false;
    expect(await d.connectBluetooth()).toBe(false);
    expect(chosen.gatt.connected).toBe(false);
    const asked = chosen.asked;
    chosen.midi = true;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(chosen.asked).toBe(asked);
    expect(d.selected.value.kind).toBe('none');
    expect(d.ble.value).toEqual({ is: 'refused', name: 'FP-30X' });
  });
});
