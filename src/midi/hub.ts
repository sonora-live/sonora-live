// Where MIDI goes. Notes played here (instrument, on-screen keys, computer keyboard) go to every peer; notes from a
// peer go to this side's instrument, or to the built-in piano when there is none.
//
//   instrument in ──► echo filter ──► keyboard display ──► sender ──► peers
//   on-screen keys ─► built-in piano ─┘
//   peer ──► receiver (redundancy, stuck-note repair) ──► (in time with their sound) ──► keyboard display
//            └──────────── one PeerPlayback each ────────────────────┘                   ──► instrument out
//                                                                                              or  built-in piano
//
// In time with their sound: MIDI arrives before the sound of the same moment (it skips the microphone, the audio
// frames and the jitter buffer), so the keys would light up, and the notes sound, before the voice and the
// microphone's piano they belong to. Each peer's notes can wait that difference (setDelay), in order.
//
// Where the others' notes sound (`target`: the instrument, the built-in piano, nowhere) follows the setting and what
// is plugged in. Whatever changes it, the old place is silenced at that moment, here and nowhere else, and the new one
// is told where the others' pedals are (held for a whole phrase, they may not move again for long).

import { computed, effect, signal, untracked } from '@preact/signals';
import { MidiDevices } from './devices.ts';
import { EchoFilter } from './echo.ts';
import { Piano } from './piano.ts';
import { PeerPlayback } from './playback.ts';
import { MidiSender, NoteState, PEDAL_CC, forwardable, type MidiBytes } from './wire.ts';

export type PlayOn = 'auto' | 'instrument' | 'piano' | 'off';
/** where notes sound here: on the instrument, on the built-in piano, nowhere */
export type SoundsOn = 'instrument' | 'piano' | 'off';

export class MidiHub {
  readonly devices = new MidiDevices();
  readonly piano = new Piano();
  /** send what is played here to the others */
  readonly sending = signal(true);
  /** where the others' notes sound */
  readonly playOn = signal<PlayOn>('auto');
  /** MIDI channel for the instrument output (0: as played, 1–16) */
  readonly outChannel = signal(0);
  /** bumps when the keyboard display should redraw */
  readonly version = signal(0);
  /** last time a note was played here / received (performance.now) */
  readonly lastLocal = signal(0);
  readonly lastRemote = signal(0);
  /** notes held here */
  readonly local = new NoteState();
  /** each other person's playing, by peer id (kept while the page lives: they may come back) */
  readonly remote = new Map<string, PeerPlayback>();
  /** packets for every peer */
  broadcast: (packet: Uint8Array) => void = () => {};
  /** everything played, by whom ('local': here) and where it sounds, as it sounds (a recording listens: tape.ts) */
  onPlayed: (m: MidiBytes, who: string, on: SoundsOn) => void = () => {};

  private echo = new EchoFilter();
  private sender: MidiSender;
  /** what the instrument sounds of the others' playing, as sent to it (output channel applied) */
  private sounding = new NoteState();
  /** the test's notes still to come */
  private test: ReturnType<typeof setTimeout>[] = [];
  private raf = 0;
  /** where the others' notes sound now */
  readonly playsOn = computed<SoundsOn>(() => {
    const p = this.playOn.value;
    return p === 'off' || p === 'piano' ? p : this.devices.hasOutput.value ? 'instrument' : 'piano';
  });
  /** the instrument that can sound the others' notes, if there is one: another object, another instrument */
  private output = computed<object | null>(() => {
    const s = this.devices.selected.value;
    if (!this.devices.hasOutput.value) return null;
    return s.kind === 'port' ? s.output : s.kind === 'bluetooth' ? s.ble : null;
  });
  private unwatch: () => void;

  constructor() {
    this.sender = new MidiSender((p) => this.broadcast(p));
    this.devices.onMessage = (m, at) => this.fromInstrument(m, at);
    this.devices.onGone = () => {
      this.releaseLocal();
      // the others' notes it was sounding: released while it is still wired (a switch), forgotten if it is gone
      this.releaseInstrument();
      this.echo.reset();
    };
    // the setting (here, or changed by someone else), an instrument plugged in or gone: the old place falls silent
    let was = this.playsOn.peek();
    let on = this.output.peek();
    this.unwatch = effect(() => {
      const now = this.playsOn.value;
      const output = this.output.value;
      const moved = now !== was;
      const other = now === 'instrument' && output !== on;
      was = now;
      on = output;
      untracked(() => {
        if (moved) {
          this.releaseInstrument();
          for (const id of this.remote.keys()) this.piano.allOff(id);
        }
        if (moved || other) this.carryPedals();
      });
    });
  }

  /**
   * Release what the instrument is sounding of the others' playing, exactly as it was sent (on the output channel
   * chosen then), and stop the test: before the output changes (another channel, another instrument, the built-in
   * piano instead).
   */
  private releaseInstrument(): void {
    for (const t of this.test.splice(0)) clearTimeout(t);
    for (const m of this.sounding.releaseAll()) this.toInstrument(m);
  }

  /** The only way to the instrument: what it sounds is known, and its echo recognised. */
  private toInstrument(m: MidiBytes): void {
    this.sounding.apply(m);
    this.echo.sent(m);
    this.devices.send(m);
  }

  /** Send the others' notes on another channel (the ones sounding are released first). */
  setOutChannel(ch: number): void {
    if (ch === this.outChannel.peek()) return;
    this.releaseInstrument();
    this.outChannel.value = ch;
    this.carryPedals();
  }

  /** The others' pedals, where their notes sound from now on. */
  private carryPedals(): void {
    for (const [id, { played }] of this.remote) for (const m of played.pedalsDown()) this.route(m, id);
  }

  /** The instrument went away mid-phrase: its key and pedal releases will never come, so send them now. */
  private releaseLocal(): void {
    for (const m of this.local.releaseAll()) this.played(m, 'instrument');
  }

  /** Where the others' notes sound right now. */
  get target(): SoundsOn {
    return this.playsOn.value;
  }

  private bump(): void {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      this.version.value = this.version.peek() + 1;
    });
  }

  private fromInstrument(m: number[], at?: number): void {
    if (!forwardable(m)) return;
    const type = m[0] & 0xf0;
    const release = type === 0x80 || (type === 0x90 && m[2] === 0);
    // the player's own release of a key they hold always goes through
    const heldHere = release && this.local.notes[(m[0] & 15) * 128 + m[1]] > 0;
    if (!heldHere && this.echo.isEcho(m, performance.now(), at)) return;
    this.played(m, 'instrument', at);
  }

  /** On-screen keys / computer keyboard: they make no sound of their own, so the built-in piano plays them. */
  fromScreen(m: MidiBytes): void {
    this.piano.midi(m, 'local');
    this.played(m, 'piano');
  }

  private played(m: MidiBytes, on: SoundsOn, at?: number): void {
    this.local.apply(m);
    if ((m[0] & 0xf0) === 0x90 && m[2] > 0) this.lastLocal.value = performance.now();
    this.bump();
    if (this.sending.peek()) this.sender.push(m, at);
    this.onPlayed(m, 'local', on);
  }

  private peer(id: string): PeerPlayback {
    let p = this.remote.get(id);
    if (!p) {
      p = new PeerPlayback((m) => {
        if ((m[0] & 0xf0) === 0x90 && m[2] > 0) this.lastRemote.value = performance.now();
        this.bump();
        this.route(m, id);
        this.onPlayed(m, id, this.playsOn.peek());
      });
      this.remote.set(id, p);
    }
    return p;
  }

  /** A packet from peer `id`'s MIDI channel. */
  fromPeer(id: string, packet: ArrayBuffer): void {
    this.peer(id).receive(packet);
  }

  private route(m: MidiBytes, id: string): void {
    const place = this.playsOn.peek();
    if (place === 'piano') {
      this.piano.midi(m, id);
    } else if (place === 'instrument') {
      const out = m.slice();
      const ch = this.outChannel.peek();
      if (ch >= 1 && ch <= 16) out[0] = (out[0] & 0xf0) | (ch - 1);
      this.together(out);
    }
  }

  /**
   * One instrument plays for all of them: a key comes up when the last one lets it go (and for a moment when another one
   * strikes it: some instruments sound a note as often as it was struck, until each is let go), and a pedal is as deep as
   * the deepest foot. (Two students on the teacher's piano cut each other's notes off, and lifted each other's pedal.)
   * `played` already has what this message does to its player's hands.
   */
  private together(m: MidiBytes): void {
    const type = m[0] & 0xf0;
    const ch = m[0] & 0x0f;
    const everyChannel = this.outChannel.peek() > 0;
    const most = (of: (hands: NoteState, ch: number) => number) => {
      let v = 0;
      for (const { played } of this.remote.values())
        for (let c = 0; c < 16; c++) if (everyChannel || c === ch) v = Math.max(v, of(played, c));
      return v;
    };
    const held = (note: number) => most((hands, c) => hands.notes[c * 128 + note]) > 0;
    const pedal = type === 0xb0 ? PEDAL_CC.indexOf(m[1]) : -1;
    if (type === 0x80 || (type === 0x90 && m[2] === 0)) {
      if (!held(m[1])) this.toInstrument(m);
    } else if (type === 0x90) {
      if (this.sounding.notes[ch * 128 + m[1]]) this.toInstrument([0x80 | ch, m[1], 64]);
      this.toInstrument(m);
    } else if (pedal >= 0) this.toInstrument([m[0], m[1], most((hands, c) => hands.pedals[c * 3 + pedal])]);
    // (all notes off: theirs)
    else if (type === 0xb0 && most((hands, c) => hands.held(c).length))
      for (const n of this.sounding.held(ch)) held(n) || this.toInstrument([0x80 | ch, n, 64]);
    else this.toInstrument(m);
  }

  /** Snapshot for a peer that just connected (it learns what is held, e.g. the pedal). */
  helloPacket(): Uint8Array {
    return this.sender.hello();
  }

  /** Delay peer `id`'s notes by `ms` (0: as they arrive), to keep them in time with their sound. */
  setDelay(id: string, ms: number): void {
    this.peer(id).setDelay(ms);
  }

  delayOf(id: string): number {
    return this.remote.get(id)?.delayMs ?? 0;
  }

  /** Peer `id` left, turned MIDI off or is out of reach: release whatever it was holding. */
  peerGone(id: string): void {
    this.remote.get(id)?.stop();
    // and what still rings by itself (under their pedal, or without dampers)
    this.piano.allOff(id);
    this.bump();
  }

  /**
   * The page is about to go: nobody else releases what the others hold on the instrument here, and it would go on
   * sounding. Over Bluetooth only one packet is sure to leave still, four messages: first the pedal and all keys at once.
   */
  goodbye(): void {
    const all: MidiBytes[] = [];
    for (let ch = 0; ch < 16; ch++) {
      if (this.sounding.pedals[ch * 3]) all.push([0xb0 | ch, 64, 0]);
      if (this.sounding.held(ch).length) all.push([0xb0 | ch, 123, 0]);
    }
    if (all.length) this.devices.send(...all);
    // (each of them too: an instrument may not know "all keys")
    for (const id of this.remote.keys()) this.peerGone(id);
  }

  /** Send what is played here, or stop: what the others hold of ours is released. */
  setSending(on: boolean): void {
    if (on === this.sending.peek()) return;
    // (and on again: a foot that stayed on the pedal says nothing more)
    for (const m of on ? this.local.pedalsDown() : this.local.releaseAll()) this.sender.push(m);
    this.sending.value = on;
  }

  /** A short C–E–G–C on the instrument, to check that it plays what it receives. */
  testInstrument(): void {
    const ch = Math.max(0, this.outChannel.peek() - 1);
    const at = (ms: number, m: MidiBytes) => this.test.push(setTimeout(() => this.toInstrument(m), ms));
    [60, 64, 67, 72].forEach((n, i, notes) => {
      at(i * 160, [0x90 | ch, n, 90]);
      at(i * 160 + (i === notes.length - 1 ? 700 : 150), [0x80 | ch, n, 64]);
    });
  }

  /** Is note `n` held on any side? (for the keyboard display) */
  holder(n: number): { local: boolean; remote: string | null } {
    let local = false;
    for (let ch = 0; ch < 16 && !local; ch++) if (this.local.notes[ch * 128 + n]) local = true;
    let remote: string | null = null;
    for (const [id, { played }] of this.remote) {
      for (let ch = 0; ch < 16; ch++) {
        if (played.notes[ch * 128 + n]) {
          remote = id;
          break;
        }
      }
      if (remote) break;
    }
    return { local, remote };
  }

  /** Whose sustain pedal is down: ours, and the first of the others whose is. */
  sustainHeld(): { local: boolean; remote: boolean; by: string | null } {
    const down = (st: NoteState) => {
      for (let ch = 0; ch < 16; ch++) if (st.pedals[ch * 3] >= 64) return true;
      return false;
    };
    let by: string | null = null;
    for (const [id, { played }] of this.remote) if (by === null && down(played)) by = id;
    return { local: down(this.local), remote: by !== null, by };
  }

  dispose(): void {
    this.unwatch();
    this.sender.dispose();
    this.devices.close();
    this.piano.allOff();
  }
}
