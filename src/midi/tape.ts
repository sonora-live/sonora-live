// Everyone's playing over MIDI, as a recording has it. What a digital piano plays by itself, here (one's own, or this
// one sounding the others' notes), never passes through this device: a recording of two pianists would be two people
// talking. So each of them plays once more on a built-in piano that only the recording hears.
//
// A microphone may carry the instrument already (it is on, and nothing is taken out of it): the player's own, or the one
// here, beside the instrument that sounds the others' notes. Then not twice. Only the notes are left out: what is let go,
// and the pedals, always count, whatever changed since the key went down.

import { signal } from '@preact/signals';
import type { MidiHub, SoundsOn } from './hub.ts';
import { Piano } from './piano.ts';
import type { MidiBytes } from './wire.ts';

/** as loud as the built-in piano is before anyone moves its slider */
const LEVEL = 0.8;

export class MidiTape {
  /** those who have played so far ('local': this side), each on their own piano */
  readonly pianos = signal<ReadonlyMap<string, Piano>>(new Map());
  /** The others' notes sound on the instrument here: they come as they are heard, not as they are given to the speakers. */
  get onInstrument(): boolean {
    return this.hub.playsOn.value === 'instrument';
  }

  constructor(
    private hub: MidiHub,
    /** someone's microphone carries their instrument */
    private carried: (who: string) => boolean,
  ) {
    hub.onPlayed = (m, who, on) => this.hear(m, who, on);
  }

  private hear(m: MidiBytes, who: string, on: SoundsOn): void {
    const strikes = (m[0] & 0xf0) === 0x90 && m[2] > 0;
    if (strikes && (on === 'off' || (on === 'instrument' && (this.carried(who) || this.carried('local'))))) return;
    let piano = this.pianos.peek().get(who);
    if (strikes) {
      piano ??= this.sitDown(who);
      // (the slider is for what sounds here on the built-in piano: an instrument has its own)
      const { volume, reverb } = this.hub.piano.look;
      piano.setVolume(this.hub.target === 'piano' ? volume : LEVEL);
      piano.setReverb(reverb);
    }
    piano?.midi(m, who);
  }

  private sitDown(who: string): Piano {
    const piano = this.hub.piano.twin();
    // (its sound has a way out from now on)
    piano.context();
    // (the foot may have been on the pedal for long)
    const hands = who === 'local' ? this.hub.local : this.hub.remote.get(who)?.played;
    for (const m of hands?.pedalsDown() ?? []) piano.midi(m, who);
    this.pianos.value = new Map(this.pianos.peek()).set(who, piano);
    return piano;
  }

  close(): void {
    this.hub.onPlayed = () => {};
    for (const p of this.pianos.peek().values()) p.allOff();
    this.pianos.value = new Map();
  }
}
