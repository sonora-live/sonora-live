// MIDI instruments on this device: USB and system MIDI ports (Web MIDI: Chrome, Edge, Firefox, Opera; not Safari)
// and Bluetooth LE MIDI instruments connected straight from the browser (src/midi/ble.ts).
//
// An instrument usually appears as an input and an output port with the same (or a similar) name; they are shown
// as one instrument, so picking it is one tap.
//
// The instrument in use (MidiDevices.selected), changed in one place (`use`):
//
//   none ──select──► waiting ◄──not here: off, unplugged──► port (its input, its output, or both)
//     └────chosen in the Bluetooth chooser────► bluetooth (connected, or lost and looked for: src/midi/ble.ts)
//
// and back to none when it is deselected. `waiting` is how the instrument of the last lesson is picked up by itself
// when it is switched on after the page was opened. What was chosen (`wanted`) and the port in use (`key`) are two things:
// Windows gives a keyboard another name in another socket. The choice stays, so its own name comes first when it is back.

import { computed, signal } from '@preact/signals';
import { BleMidiDevice, chooseBluetooth, hasBluetooth, webBluetoothAvailable } from './ble.ts';

export interface Instrument {
  /** stable key (remembered to reconnect next time) */
  key: string;
  name: string;
  kind: 'usb' | 'bluetooth' | 'virtual';
  input: boolean;
  output: boolean;
}

/** What was chosen: the key it had then, and those of the same model that were seen beside it. They are other instruments,
 * and not this one in another socket. */
interface Choice {
  wanted: string;
  others: string[];
}

export type ChooserState =
  | { is: 'idle' }
  /** the browser's chooser is open, or the instrument chosen there is connecting (the one in use still is) */
  | { is: 'choosing' }
  /** the one chosen last did not connect */
  | { is: 'refused'; name: string }
  /** no chooser came: there is no Bluetooth here, or the browser may not use it */
  | { is: 'absent' };

export type InstrumentState =
  | { kind: 'none' }
  | { kind: 'waiting'; choice: Choice }
  | {
      kind: 'port';
      key: string;
      name: string;
      input: MIDIInput | null;
      output: MIDIOutput | null;
      choice: Choice;
    }
  | { kind: 'bluetooth'; key: string; name: string; ble: BleMidiDevice };

export type MidiStatus = 'idle' | 'asking' | 'ready' | 'denied' | 'failed' | 'unsupported';

/** "MIDIIN2 (FP-30X)" / "MIDIOUT2 (FP-30X)" / "FP-30X:FP-30X MIDI 1 24:0" -> one key */
export function instrumentKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/\s\d+:\d+$/, '') // ALSA client:port
    .replace(/\b(midi ?in|midi ?out|midiin\d*|midiout\d*)\b/g, ' ')
    .replace(/\b(input|output)\b/g, ' ')
    .replace(/[()[\]]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** The same without the number that Windows puts in front of many names when the cable goes to another socket ("Impulse",
 * "3- Impulse"). It also tells two keyboards of one model apart, so it is part of the key itself. */
const inAnySocket = (key: string): string => key.replace(/^port:\d+- ?/, 'port:');

function kindOf(name: string): Instrument['kind'] {
  if (/bluetooth|\bble\b|\bbt\b|bt-midi|widi|md-bt|bridge/i.test(name)) return 'bluetooth';
  if (/loopmidi|\biac\b|virtual|loopback|rtpmidi|network/i.test(name)) return 'virtual';
  return 'usb';
}

const HIDDEN = /midi through|through port|^microsoft gs wavetable|wavetable synth/i;

export class MidiDevices {
  readonly status = signal<MidiStatus>('idle');
  readonly selected = signal<InstrumentState>({ kind: 'none' });
  private portList = signal<Instrument[]>([]);
  /** what can be picked, the Bluetooth instrument in use first */
  readonly instruments = computed<Instrument[]>(() => {
    const s = this.selected.value;
    if (s.kind !== 'bluetooth') return this.portList.value;
    return [{ key: s.key, name: s.name, kind: 'bluetooth', input: true, output: true }, ...this.portList.value];
  });
  /** key of the instrument in use, here or waited for */
  readonly current = computed(() => {
    const s = this.selected.value;
    return s.kind === 'none' ? null : s.kind === 'waiting' ? s.choice.wanted : s.key;
  });
  /** the one to look for next time: as it was chosen, whatever it is called in the socket it is in now */
  readonly chosen = computed(() => {
    const s = this.selected.value;
    return s.kind === 'none' ? null : s.kind === 'bluetooth' ? s.key : s.choice.wanted;
  });
  readonly currentName = computed(() => {
    const s = this.selected.value;
    return s.kind === 'port' || s.kind === 'bluetooth' ? s.name : '';
  });
  /** it is here, to play or to be played */
  readonly present = computed(() => {
    const s = this.selected.value;
    return s.kind === 'port' || (s.kind === 'bluetooth' && s.ble.link.value.at === 'ready');
  });
  /** what is played on it arrives here */
  readonly connected = computed(() => {
    const s = this.selected.value;
    return s.kind === 'port' ? !!s.input : this.present.value;
  });
  /** it can sound what the others play */
  readonly hasOutput = computed(() => {
    const s = this.selected.value;
    return s.kind === 'port' ? !!s.output : this.present.value;
  });
  /** what became of "Connect a Bluetooth instrument" */
  readonly ble = signal<ChooserState>({ is: 'idle' });
  /** (`at`: when it reached the computer, by the browser's clock, where it says so) */
  onMessage: (m: number[], at?: number) => void = () => {};
  /** the instrument in use appeared or went away by itself */
  onPresence: (present: boolean, name: string) => void = () => {};
  /** it, or one of its two directions, goes away (unplugged, switched off, another one picked): still wired if it is */
  onGone: () => void = () => {};

  private access: MIDIAccess | null = null;

  get webMidi(): boolean {
    return typeof navigator !== 'undefined' && 'requestMIDIAccess' in navigator;
  }

  get bluetooth(): boolean {
    return webBluetoothAvailable();
  }

  /** Was MIDI allowed on this site before (then it can be opened without a prompt)? */
  async granted(): Promise<boolean> {
    try {
      const p = await navigator.permissions.query({ name: 'midi' as PermissionName });
      return p.state === 'granted';
    } catch {
      return false;
    }
  }

  async request(): Promise<boolean> {
    if (!this.webMidi) {
      this.status.value = 'unsupported';
      return false;
    }
    if (this.access) return true;
    this.status.value = 'asking';
    try {
      this.access = await navigator.requestMIDIAccess({ sysex: false });
    } catch (e) {
      // (or the system's own MIDI does not start: there is nothing to allow)
      const { name } = e as DOMException;
      this.status.value = name === 'InvalidStateError' || name === 'NotSupportedError' ? 'failed' : 'denied';
      return false;
    }
    this.status.value = 'ready';
    this.access.onstatechange = () => this.refresh();
    this.refresh();
    return true;
  }

  private ports(): { inputs: MIDIInput[]; outputs: MIDIOutput[] } {
    const inputs: MIDIInput[] = [];
    const outputs: MIDIOutput[] = [];
    this.access?.inputs.forEach((p) => {
      if (p.state !== 'disconnected' && !HIDDEN.test(p.name ?? '')) inputs.push(p);
    });
    this.access?.outputs.forEach((p) => {
      if (p.state !== 'disconnected' && !HIDDEN.test(p.name ?? '')) outputs.push(p);
    });
    return { inputs, outputs };
  }

  refresh(): void {
    const { inputs, outputs } = this.ports();
    const map = new Map<string, Instrument>();
    const add = (name: string, dir: 'input' | 'output') => {
      const key = `port:${instrumentKey(name)}`;
      let i = map.get(key);
      if (!i) map.set(key, (i = { key, name: cleanName(name), kind: kindOf(name), input: false, output: false }));
      i[dir] = true;
    };
    for (const p of inputs) add(p.name ?? 'MIDI input', 'input');
    for (const p of outputs) add(p.name ?? 'MIDI output', 'output');
    this.portList.value = [...map.values()].sort(
      (a, b) => Number(b.input) - Number(a.input) || a.name.localeCompare(b.name),
    );
    // the instrument in use: unplugged, or (back) again
    const cur = this.selected.peek();
    if (cur.kind !== 'port' && cur.kind !== 'waiting') return;
    const next = this.find(cur.choice, cur.kind === 'port' ? cur.key : null);
    this.use(next);
    if (cur.kind === 'port' && next.kind !== 'port') this.onPresence(false, cur.name);
    // (or the one that was chosen is switched on, and another of its model stood in for it)
    if (next.kind === 'port' && (cur.kind !== 'port' || cur.key !== next.key)) this.onPresence(true, next.name);
  }

  /** Use instrument `key` (both directions), as soon as it is here; null: none. */
  select(key: string | null): void {
    if (key === this.current.peek()) return;
    this.use(key === null ? { kind: 'none' } : this.find({ wanted: key, others: [] }));
  }

  /** The ports of the instrument that was chosen, or that it is waited for. */
  private find({ wanted, others }: Choice, inUse: string | null = null): InstrumentState {
    const { inputs, outputs } = this.ports();
    const keys = (list: MIDIPort[]) => list.map((p) => `port:${instrumentKey(p.name ?? '')}`);
    const here = new Set([...keys(inputs), ...keys(outputs)]);
    const alike = [...here].filter((k) => k !== wanted && inAnySocket(k) === inAnySocket(wanted));
    // (beside it: both play, or both sound. A cable moved while the laptop slept is told in one go, its input gone, the new
    // input, its output gone, the new output: in between, the old output and the new input are both here)
    const beside = [keys(inputs), keys(outputs)].filter((list) => list.includes(wanted)).flat();
    const choice = { wanted, others: here.has(wanted) ? alike.filter((k) => beside.includes(k)) : others };
    // (in another socket than last time, where there is no doubt which one it is)
    const moved = alike.filter((k) => !others.includes(k));
    // (and then another of its model was switched on: the one that is played is the one that is meant)
    if (!here.has(wanted) && moved.length > 1 && inUse && moved.includes(inUse))
      return this.find({ wanted: inUse, others: [] });
    const key = !here.has(wanted) && moved.length === 1 ? moved[0] : wanted;
    const match = <T extends MIDIPort>(list: T[]) =>
      list
        .filter((p) => `port:${instrumentKey(p.name ?? '')}` === key)
        // "FP-30X" before "MIDIIN2 (FP-30X)": the main port of the instrument
        .sort(
          (a, b) => Number(/midi(in|out)\d/i.test(a.name ?? '')) - Number(/midi(in|out)\d/i.test(b.name ?? '')),
        )[0] ?? null;
    const input = match(inputs);
    const output = match(outputs);
    if (!input && !output) return { kind: 'waiting', choice };
    return { kind: 'port', key, name: cleanName(input?.name ?? output?.name ?? ''), input, output, choice };
  }

  /** The only place where the instrument in use changes: the old one is let go of, the new one wired. */
  private use(next: InstrumentState): void {
    this.forget();
    const prev = this.selected.peek();
    const was = prev.kind === 'port' ? prev : { input: null, output: null };
    const is = next.kind === 'port' ? next : { input: null, output: null };
    const ble = prev.kind === 'bluetooth' && !(next.kind === 'bluetooth' && next.ble === prev.ble) ? prev.ble : null;
    // a direction that ends: what is held through it is released, while the old one is still wired
    if (ble || (was.input && was.input !== is.input) || (was.output && was.output !== is.output)) this.onGone();
    ble?.close();
    if (was.input !== is.input) {
      if (was.input) was.input.onmidimessage = null;
      if (is.input)
        is.input.onmidimessage = (e) => {
          if (e.data?.length) this.onMessage(Array.from(e.data), e.timeStamp || undefined);
        };
    }
    if (is.output && was.output !== is.output) void is.output.open?.().catch(() => {});
    if (prev.kind === next.kind && this.same(prev, next)) return;
    this.selected.value = next;
  }

  /** What went wrong with Bluetooth is over: another instrument is in use, or that one after all. */
  private forget(): void {
    if (this.ble.peek().is !== 'choosing') this.ble.value = { is: 'idle' };
  }

  private same(a: InstrumentState, b: InstrumentState): boolean {
    if ((a.kind !== 'port' && a.kind !== 'waiting') || (b.kind !== 'port' && b.kind !== 'waiting')) return false;
    if (a.choice.wanted !== b.choice.wanted || a.choice.others.join() !== b.choice.others.join()) return false;
    if (a.kind === 'port' && b.kind === 'port')
      return a.key === b.key && a.name === b.name && a.input === b.input && a.output === b.output;
    return a.kind === b.kind;
  }

  /** Bluetooth chooser (Web Bluetooth). Must be called from a click. */
  async connectBluetooth(): Promise<boolean> {
    this.ble.value = { is: 'choosing' };
    let chosen: string | null = null;
    try {
      const device = await chooseBluetooth();
      if (!device) return false;
      chosen = device.name || 'Bluetooth instrument';
      const cur = this.selected.peek();
      if (cur.kind === 'bluetooth' && cur.ble.device.id === device.id) {
        // the one in use, picked again (as people do when it drops): the browser has one connection to it, and a
        // second one here would end with the first
        await inTime(cur.ble.connect());
        return true;
      }
      const ble = new BleMidiDevice(device);
      await inTime(ble.connect()).catch((e) => {
        ble.close();
        throw e;
      });
      ble.onMessage = (m) => this.onMessage(m);
      ble.onStatus = (on) => {
        if (on) this.forget();
        else this.onGone();
        this.onPresence(on, ble.name);
      };
      this.use({ kind: 'bluetooth', key: `ble:${ble.name}`, name: ble.name, ble });
      return true;
    } catch (e) {
      // The instrument refused the connection. Or the chooser was closed: nothing to say. Or there was none, since the
      // computer has no Bluetooth, which has the same name.
      if (chosen || (e as { name?: string })?.name !== 'NotFoundError') console.warn('[sonora] bluetooth', e);
      if (chosen) this.ble.value = { is: 'refused', name: chosen };
      else if (!(await hasBluetooth())) this.ble.value = { is: 'absent' };
      return false;
    } finally {
      if (this.ble.peek().is === 'choosing') this.ble.value = { is: 'idle' };
    }
  }

  /** Send messages to the instrument (over Bluetooth: in one packet, as far as they fit). */
  send(...ms: number[][]): void {
    const s = this.selected.peek();
    if (s.kind === 'bluetooth') return s.ble.send(...ms);
    if (s.kind !== 'port') return;
    try {
      for (const m of ms) s.output?.send(m);
    } catch {
      // port went away
    }
  }

  close(): void {
    this.use({ kind: 'none' });
  }
}

/** how long someone waits for a Bluetooth instrument (ms): browsers give up by themselves, except on a Mac */
const PATIENCE_MS = 20_000;
function inTime(connecting: Promise<void>): Promise<void> {
  let limit: ReturnType<typeof setTimeout>;
  const late = new Promise<void>((_, no) => (limit = setTimeout(() => no(new Error('no answer')), PATIENCE_MS)));
  return Promise.race([connecting, late]).finally(() => clearTimeout(limit));
}

function cleanName(name: string): string {
  const m = /^midi(?:in|out)\d*\s*\((.*)\)$/i.exec(name.trim());
  return (m ? m[1] : name).replace(/\s\d+:\d+$/, '').trim() || 'MIDI instrument';
}
