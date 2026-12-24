// What a recording has of the pianos played over MIDI (src/midi/tape.ts): every note once, whatever sounds it here.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

/** A pretend audio context: whatever is made in it takes everything. */
const { ctx } = vi.hoisted(() => {
  const any = (more: object = {}): unknown =>
    new Proxy(more, {
      get: (t, p) =>
        p in t ? (t as Record<PropertyKey, unknown>)[p] : p === 'connect' ? (x: unknown) => x : any(() => {}),
      apply: () => undefined,
    });
  const ctx = new Proxy({ state: 'running', currentTime: 0, sampleRate: 8000 } as Record<PropertyKey, unknown>, {
    get: (t, p) =>
      p in t
        ? t[p]
        : p === 'createBuffer'
          ? (_: number, n: number) => ({ getChannelData: () => new Float32Array(n) })
          : () => any({}),
  });
  return { ctx };
});
vi.mock('../../src/media/engine.ts', () => ({ engine: { ensure: () => ctx, out: { name: 'speakers' } } }));

import { MidiHub } from '../../src/midi/hub.ts';
import { Piano } from '../../src/midi/piano.ts';
import { MidiTape } from '../../src/midi/tape.ts';
import { MidiSender } from '../../src/midi/wire.ts';

let hub: MidiHub;
let carried: string[];
let tape: MidiTape;
/** what sounds in the recording: who, note */
let notes: string[];
const instrument = (played: number[][] = []) =>
  (hub.devices.selected.value = {
    kind: 'port',
    key: 'port:p',
    name: 'FP-30X',
    input: { state: 'connected' },
    output: { send: (m: number[]) => void played.push(m) },
    choice: { wanted: 'port:p', others: [] },
  } as never);
const key = (...m: number[]) => hub.devices.onMessage(m, performance.now());
/** Leo plays it, on his side */
let leo: MidiSender;

beforeEach(() => {
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', () => {});
  vi.stubGlobal('navigator', { userAgent: 'test' });
  vi.spyOn(Piano.prototype, 'load').mockResolvedValue(undefined);
  hub = new MidiHub();
  notes = [];
  carried = [];
  const strike = Piano.prototype.noteOn;
  vi.spyOn(Piano.prototype, 'noteOn').mockImplementation(function (this: Piano, n, v, who) {
    if (this !== hub.piano) notes.push(`${who} ${n}`);
    strike.call(this, n, v, who);
  });
  tape = new MidiTape(hub, (who) => carried.includes(who));
  leo = new MidiSender((p) => hub.fromPeer('leo', p.slice().buffer as ArrayBuffer));
});
afterEach(() => {
  leo.dispose();
  hub.dispose();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('two digital pianos: both are in the recording', () => {
  instrument();
  key(0x90, 60, 90);
  key(0x80, 60, 64);
  leo.push([0x90, 67, 90]);
  leo.push([0x80, 67, 64]);
  expect(notes).toEqual(['local 60', 'leo 67']);
  expect([...tape.pianos.value.keys()]).toEqual(['local', 'leo']);
  for (const p of tape.pianos.value.values()) expect(p.output()).toBeTruthy();
});

it('a piano that is in someone’s microphone already is not in it twice', () => {
  instrument();
  carried = ['local', 'leo'];
  key(0x90, 60, 90);
  leo.push([0x90, 67, 90]);
  expect(notes).toEqual([]);
  // the keys on the screen, and what sounds here on the built-in piano, are in no microphone
  hub.fromScreen([0x90, 62, 90]);
  hub.playOn.value = 'piano';
  leo.push([0x90, 69, 90]);
  expect(notes).toEqual(['local 62', 'leo 69']);
});

it('their notes on the instrument here, which the microphone beside it hears: once', () => {
  instrument();
  carried = ['local'];
  leo.push([0x90, 67, 90]);
  expect(notes).toEqual([]);
});

it('one’s own notes leave for the others before the recording does anything with them', () => {
  instrument();
  const order: string[] = [];
  hub.broadcast = () => void order.push('sent');
  hub.sending.value = true;
  const hear = hub.onPlayed;
  hub.onPlayed = (...a) => (order.push('recorded'), hear(...a));
  key(0x90, 60, 90);
  expect(order.slice(0, 2)).toEqual(['sent', 'recorded']);
});

it('what one chose not to hear is not in it', () => {
  hub.playOn.value = 'off';
  leo.push([0x90, 67, 90]);
  expect(notes).toEqual([]);
});

it('a pedal held since before the recording holds the first note', () => {
  tape.close();
  instrument();
  key(0xb0, 64, 127);
  tape = new MidiTape(hub, () => false);
  const sustained = vi.spyOn(Piano.prototype, 'midi');
  key(0x90, 60, 90);
  expect(sustained.mock.calls.map(([m]) => m)).toEqual([
    [0xb0, 64, 127],
    [0x90, 60, 90],
  ]);
});

it('a key let go after the microphone took over is let go in the recording too', () => {
  instrument();
  key(0x90, 60, 90);
  const twin = tape.pianos.value.get('local')!;
  const off = vi.spyOn(twin, 'noteOff');
  carried = ['local'];
  key(0x80, 60, 64);
  expect(off).toHaveBeenCalledWith(60, 'local');
});

it('is as loud as the slider says where the built-in piano is heard, and never silent beside an instrument', () => {
  hub.piano.setVolume(0.2);
  leo.push([0x90, 67, 90]);
  expect(tape.pianos.value.get('leo')!.look.volume).toBe(0.2);
  instrument();
  leo.push([0x90, 69, 90]);
  expect(tape.pianos.value.get('leo')!.look.volume).toBe(0.8);
});

it('is over with the recording', () => {
  tape.close();
  leo.push([0x90, 67, 90]);
  expect(tape.pianos.value.size).toBe(0);
});
