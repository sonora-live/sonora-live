// Bluetooth LE MIDI, straight from the browser (Web Bluetooth: Chrome and Edge on Windows, macOS, Android and
// ChromeOS; Linux behind a flag; Bluefy on iPhone and iPad). No pairing in the system settings, no driver: the
// browser lists the instruments that advertise the MIDI service, you pick yours, it plays.
//
// The connection (BleMidiDevice.link):
//
//   connecting ──────► ready ──out of range, switched off──► lost ──back (tried after 1, 2, 4 … 15 s)──► ready
//       │ fails          │ close()                             │ close()
//       ▼                ▼                                     │
//     closed ◄──────── closing (its last releases go out) ◄────┘ (nothing to send: closed at once)
//
// Packet format (MIDI Association, "Specification for MIDI over Bluetooth Low Energy"):
//   [header 1tHHHHHH] then messages, each preceded by a timestamp byte [1tLLLLLLL]; running status allowed;
//   SysEx F0 ... [ts] F7 may span packets. Timestamps (13 bits, ms) are ignored here: we play on arrival.

import { batch, signal } from '@preact/signals';

export const BLE_MIDI_SERVICE = '03b80e5a-ede8-4b33-a751-6ce34ec4c700';
export const BLE_MIDI_CHARACTERISTIC = '7772e5db-3868-4112-a1a9-f2669d106bf3';

function dataLength(status: number): number {
  const t = status & 0xf0;
  if (t === 0xc0 || t === 0xd0) return 1;
  if (t >= 0x80 && t < 0xf0) return 2;
  switch (status) {
    case 0xf1:
    case 0xf3:
      return 1;
    case 0xf2:
      return 2;
    default:
      return 0;
  }
}

/** Parse one BLE-MIDI packet into MIDI messages (System Exclusive is skipped). */
export class BleMidiParser {
  private running = 0;
  private inSysex = false;

  parse(p: Uint8Array): number[][] {
    const out: number[][] = [];
    if (p.length < 2 || !(p[0] & 0x80)) return out;
    let i = 1;
    while (i < p.length) {
      let b = p[i];
      if (this.inSysex) {
        // skip SysEx data (and the timestamp of a further packet) until a timestamp and a status byte
        const status = b & 0x80 ? (p[i + 1] ?? 0) : 0;
        if (status >= 0xf8) {
          // real-time: allowed in the middle of a SysEx, which goes on after it
          out.push([status]);
          i += 2;
          continue;
        }
        if (status === 0xf7) {
          this.inSysex = false;
          i += 2;
          continue;
        }
        if (b === 0xf7) {
          // the end without its timestamp (some instruments)
          this.inSysex = false;
          i++;
          continue;
        }
        if (!(status & 0x80)) {
          i++;
          continue;
        }
        // any other status ends it too (a lost F7 must not swallow everything after it): parse it below
        this.inSysex = false;
      }
      if (b & 0x80) {
        // timestamp byte; a status byte or running-status data follows
        i++;
        if (i >= p.length) break;
        b = p[i];
      }
      if (b & 0x80) {
        if (b === 0xf0) {
          this.inSysex = true;
          this.running = 0;
          i++;
          continue;
        }
        if (b >= 0xf8) {
          out.push([b]); // real-time: does not change running status
          i++;
          continue;
        }
        const n = dataLength(b);
        const msg = [b];
        for (let k = 1; k <= n; k++) {
          const d = p[i + k];
          if (d === undefined || d & 0x80) return out;
          msg.push(d);
        }
        out.push(msg);
        this.running = b < 0xf0 ? b : 0;
        i += 1 + n;
      } else {
        // running status
        if (!this.running) {
          i++;
          continue;
        }
        const n = dataLength(this.running);
        const msg = [this.running];
        for (let k = 0; k < n; k++) {
          const d = p[i + k];
          if (d === undefined || d & 0x80) return out;
          msg.push(d);
        }
        out.push(msg);
        i += n;
      }
    }
    return out;
  }
}

/** Encode MIDI messages into one BLE-MIDI packet. */
export function encodeBleMidi(messages: number[][], nowMs = performance.now()): Uint8Array<ArrayBuffer> {
  const ts = Math.floor(nowMs) & 0x1fff;
  const header = 0x80 | ((ts >> 7) & 0x3f);
  const low = 0x80 | (ts & 0x7f);
  const bytes: number[] = [header];
  for (const m of messages) bytes.push(low, ...m);
  return new Uint8Array(bytes);
}

/** the instruments picked, and by whom last: the browser has one connection to each, whoever asks for it */
const holders = new WeakMap<BtDevice, BleMidiDevice>();

export const webBluetoothAvailable = (): boolean =>
  typeof navigator !== 'undefined' &&
  'bluetooth' in navigator &&
  !!(navigator as Navigator & { bluetooth?: unknown }).bluetooth;

// Minimal Web Bluetooth typings (not in the standard DOM library)
interface BtCharacteristic extends EventTarget {
  value: DataView | null;
  startNotifications(): Promise<BtCharacteristic>;
  writeValueWithoutResponse?(v: BufferSource): Promise<void>;
  writeValue(v: BufferSource): Promise<void>;
}
interface BtServer {
  connected: boolean;
  connect(): Promise<BtServer>;
  disconnect(): void;
  getPrimaryService(uuid: string): Promise<{ getCharacteristic(uuid: string): Promise<BtCharacteristic> }>;
}
export interface BtDevice extends EventTarget {
  id: string;
  name?: string;
  gatt?: BtServer;
}
interface BtApi {
  requestDevice(o: unknown): Promise<BtDevice>;
  getAvailability?(): Promise<boolean>;
}

function api(): BtApi | null {
  return webBluetoothAvailable() ? ((navigator as Navigator & { bluetooth: BtApi }).bluetooth ?? null) : null;
}

/** Show the browser's Bluetooth chooser, filtered to MIDI instruments. Must run from a click. */
export async function chooseBluetooth(): Promise<BtDevice | null> {
  return (await api()?.requestDevice({ filters: [{ services: [BLE_MIDI_SERVICE] }] })) ?? null;
}

/** Is there Bluetooth in this device, for the browser to use? (Yes, too, while it is only turned off: the browser's
 * chooser says that itself. And where the browser does not tell.) */
export async function hasBluetooth(): Promise<boolean> {
  return (
    (await api()
      ?.getAvailability?.()
      .catch(() => true)) ?? true
  );
}

export type BleLinkState =
  /** for the first time: when it fails, it is closed (nothing reconnects behind the player's back) */
  | { at: 'connecting' }
  | { at: 'ready'; ch: BtCharacteristic }
  /** it dropped, and is looked for again by itself */
  | { at: 'lost'; tries: number }
  | { at: 'closing'; ch: BtCharacteristic }
  | { at: 'closed' };

/** how long closing waits for the last writes (ms) */
const DRAIN_MS = 300;

/** One Bluetooth LE MIDI instrument. */
export class BleMidiDevice {
  readonly device: BtDevice;
  readonly link = signal<BleLinkState>({ at: 'connecting' });
  onMessage: (m: number[]) => void = () => {};
  /** the connection dropped, or is back */
  onStatus: (connected: boolean) => void = () => {};
  private parser = new BleMidiParser();
  private queue: number[][] = [];
  /** the writes going on, until the queue is empty */
  private writing: Promise<void> | null = null;
  /** the attempt to connect going on (one at a time) */
  private attempt: Promise<void> | null = null;
  private retry: ReturnType<typeof setTimeout> | null = null;

  constructor(device: BtDevice) {
    this.device = device;
    holders.set(device, this);
    device.addEventListener('gattserverdisconnected', this.onDrop);
  }

  get name(): string {
    return this.device.name || 'Bluetooth instrument';
  }

  private onValue = (e: Event): void => {
    const v = (e.target as BtCharacteristic).value;
    if (!v) return;
    for (const m of this.parser.parse(new Uint8Array(v.buffer, v.byteOffset, v.byteLength))) this.onMessage(m);
  };

  private onDrop = (): void => {
    // while connecting, the attempt fails by itself
    if (this.link.peek().at !== 'ready') return;
    // what was waiting is stale now (a note-on whose note-off is lost would hang once reconnected)
    this.queue = [];
    this.lost(0);
    this.onStatus(false);
  };

  private lost(tries: number): void {
    this.link.value = { at: 'lost', tries };
    this.retry = setTimeout(() => void this.connect().catch(() => {}), Math.min(15_000, 1000 * 2 ** tries));
  }

  /** Connect: the first time, or at once instead of at the next try. Throws when it cannot. */
  connect(): Promise<void> {
    if (this.link.peek().at === 'ready') return Promise.resolve();
    if (this.retry) clearTimeout(this.retry);
    this.attempt ??= this.open().finally(() => (this.attempt = null));
    return this.attempt;
  }

  private async open(): Promise<void> {
    let ch: BtCharacteristic;
    try {
      const server = await this.device.gatt!.connect();
      if (this.link.peek().at === 'closed') {
        // (a connection not made yet cannot be called off: it is there once the instrument is switched on, and nobody
        // else could use it)
        this.letGo();
        throw new Error('closed while connecting');
      }
      const service = await server.getPrimaryService(BLE_MIDI_SERVICE);
      ch = await service.getCharacteristic(BLE_MIDI_CHARACTERISTIC);
      // a fresh parser (a dropped connection may have cut a message), one listener even if the object is reused
      this.parser = new BleMidiParser();
      ch.removeEventListener('characteristicvaluechanged', this.onValue);
      ch.addEventListener('characteristicvaluechanged', this.onValue);
      await ch.startNotifications();
      if (!this.device.gatt!.connected) throw new Error('dropped while connecting');
    } catch (e) {
      const link = this.link.peek();
      if (link.at === 'lost') this.lost(link.tries + 1);
      else this.close();
      throw e;
    }
    const link = this.link.peek();
    if (link.at === 'closed') {
      ch.removeEventListener('characteristicvaluechanged', this.onValue);
      throw new Error('closed while connecting');
    }
    // back after a drop: releases sent meanwhile were lost, so nothing may stay held. (One step for whoever watches the
    // link: the hub sends the pedal that is held right now as soon as it is ready, which must come after this)
    batch(() => {
      this.link.value = { at: 'ready', ch };
      if (link.at !== 'lost') return;
      for (let c = 0; c < 16; c++) for (const cc of [64, 66, 67, 123]) this.send([0xb0 | c, cc, 0]);
    });
    if (link.at === 'lost') this.onStatus(true);
  }

  /** Send messages, together; those queued while a write is in flight go in the next packet. */
  send(...ms: number[][]): void {
    if (this.link.peek().at !== 'ready') return;
    this.queue.push(...ms);
    this.writing ??= this.flush().finally(() => (this.writing = null));
  }

  /** The characteristic to write to, while there is a connection (it may be closing). */
  private get out(): BtCharacteristic | null {
    const l = this.link.peek();
    return (l.at === 'ready' || l.at === 'closing') && this.device.gatt?.connected ? l.ch : null;
  }

  private async flush(): Promise<void> {
    while (this.queue.length && this.out) {
      // BLE packets carry at least 20 bytes (default MTU); keep packets small
      const batch: number[][] = [];
      let size = 1;
      while (this.queue.length && size + 1 + this.queue[0].length <= 20) {
        const m = this.queue.shift()!;
        batch.push(m);
        size += 1 + m.length;
      }
      if (!batch.length) batch.push(this.queue.shift()!);
      const pkt = encodeBleMidi(batch);
      // a busy GATT queue rejects the write: try again shortly (a lost release would leave a note sounding)
      for (let attempt = 0; attempt < 6; attempt++) {
        const ch = this.out;
        if (!ch) break;
        try {
          if (ch.writeValueWithoutResponse) await ch.writeValueWithoutResponse(pkt);
          else await ch.writeValue(pkt);
          break;
        } catch {
          await new Promise((r) => setTimeout(r, 8 * (attempt + 1)));
        }
      }
    }
  }

  private letGo(): void {
    if (holders.get(this.device) !== this) return;
    try {
      this.device.gatt?.disconnect();
    } catch {
      // ignore
    }
  }

  /** Give the instrument back, once what is queued has gone out (the releases of what it sounds). */
  close(): void {
    const link = this.link.peek();
    if (link.at === 'closing' || link.at === 'closed') return;
    if (this.retry) clearTimeout(this.retry);
    this.onMessage = () => {};
    this.onStatus = () => {};
    const end = () => {
      this.link.value = { at: 'closed' };
      this.queue = [];
      this.device.removeEventListener('gattserverdisconnected', this.onDrop);
      if (link.at === 'ready') link.ch.removeEventListener('characteristicvaluechanged', this.onValue);
      this.letGo();
    };
    if (link.at === 'ready' && this.writing) {
      this.link.value = { at: 'closing', ch: link.ch };
      void Promise.race([this.writing, new Promise((r) => setTimeout(r, DRAIN_MS))]).then(end);
    } else end();
  }
}
