// What is heard of the others: an audio element for each sound (someone's microphone, someone's screen), what each
// of them does, and the output they all play on.
//
//   starting ──the browser plays it──► playing ◄──their noise is reduced here, or not──► engine
//     ▲   └──not before a tap──► blocked  └──────────────────────┬─────────────────────────┘
//     │                             │          a call, another app took the sound
//     │                             │                            ▼
//     └──a tap, back on the page────┴─────────────────────────  paused
//
// They play from plain elements, whatever else runs here (AGENTS.md, rule 1). `engine`: this listener reduces their
// noise, so it is the audio engine that is heard, and the element goes on playing, muted (Chrome delivers a remote
// stream to an audio context only then).
//
// A sound that stopped is never left at that: a browser that gives the sound back after a call often leaves the
// elements paused. They play again when the page is looked at again, at any tap, and when the audio engine, which
// stops and starts with them, runs again (`replay`). Until then `needsTap` offers a button. Nothing here answers a
// pause by playing at once: on a phone that would take the sound from the call.

import { computed, effect, signal, type ReadonlySignal, type Signal } from '@preact/signals';
import { engine } from '../media/engine.ts';
import { log } from './log.ts';

export type VoiceState = 'starting' | 'playing' | 'engine' | 'blocked' | 'paused';

interface Voice {
  readonly el: HTMLAudioElement;
  readonly state: Signal<VoiceState>;
  stream: MediaStream;
  /** counts the attempts to play it: only the answer to the latest counts */
  ask: number;
  /** it is on its way to another output */
  moving: boolean;
}

export interface VoicesHost {
  /** the output everything plays on ('' = the system's default; src/media/local.ts), looked at again each time the
   * devices change */
  output: () => string;
  /** does this listener reduce the noise in this sound? */
  cleans(key: string): boolean;
}

export class Voices {
  private readonly all = signal<ReadonlyMap<string, Voice>>(new Map());
  private place: HTMLElement | null = null;

  /** Someone's sound waits for a tap here: the browser wants one before it plays, or did not start it again. */
  readonly needsTap: ReadonlySignal<boolean> = computed(() =>
    [...this.all.value.values()].some((v) => v.state.value === 'blocked' || v.state.value === 'paused'),
  );

  constructor(private host: VoicesHost) {
    effect(() => {
      const id = this.host.output();
      for (const v of this.all.peek().values()) void this.move(v);
      void engine.setSink(id);
    });
    effect(() => {
      if (engine.running.value) this.replay();
    });
  }

  /** What each of them does now, by key. */
  get states(): Record<string, VoiceState> {
    return Object.fromEntries([...this.all.value].map(([key, v]) => [key, v.state.value]));
  }

  /** `stream` is heard from now on, in place of what `key` was before. */
  play(key: string, stream: MediaStream): void {
    let v = this.all.peek().get(key);
    if (v?.stream === stream) return;
    v ??= this.add(key, stream);
    v.stream = stream;
    v.el.srcObject = stream;
    this.choose(key, v);
    void this.move(v);
    this.start(v);
  }

  /** It is over (they left, their screen is no longer shared). */
  stop(key: string): void {
    engine.forget(key);
    const v = this.all.peek().get(key);
    if (!v) return;
    v.ask++;
    const rest = new Map(this.all.peek());
    rest.delete(key);
    this.all.value = rest;
    v.el.srcObject = null;
    v.el.remove();
  }

  /** Whose noise is reduced has changed, or the engine can do it now, or no longer. */
  route(): void {
    for (const [key, v] of this.all.peek()) this.choose(key, v);
  }

  /** Whatever stopped plays again, as far as the browser lets it. */
  replay(): void {
    // (the element knows best whether it plays)
    for (const v of this.all.peek().values()) if (v.el.paused && live(v)) this.start(v);
  }

  private add(key: string, stream: MediaStream): Voice {
    if (!this.place) {
      this.place = document.createElement('div');
      this.place.hidden = true;
      document.body.appendChild(this.place);
    }
    const el = document.createElement('audio');
    el.autoplay = true;
    el.setAttribute('playsinline', '');
    this.place.appendChild(el);
    const v: Voice = { el, stream, state: signal<VoiceState>('starting'), ask: 0, moving: false };
    // (the system may start it again by itself, too)
    el.addEventListener('playing', () => this.plays(v));
    el.addEventListener('pause', () => {
      // (a connection that closed ends its sound: there is nothing to play again)
      if (el.paused && live(v)) v.state.value = 'paused';
    });
    this.all.value = new Map(this.all.peek()).set(key, v);
    return v;
  }

  private start(v: Voice): void {
    const ask = ++v.ask;
    v.state.value = 'starting';
    v.el.play().then(
      () => {
        if (ask === v.ask) this.plays(v);
      },
      (e: unknown) => {
        // (interrupted by another sound in its place, or by its end: no refusal)
        if (ask !== v.ask) return;
        if ((e as { name?: string })?.name === 'NotAllowedError') v.state.value = 'blocked';
        else if (v.el.paused) v.state.value = 'paused';
      },
    );
  }

  private plays(v: Voice): void {
    if (!v.el.paused) v.state.value = v.el.muted ? 'engine' : 'playing';
  }

  /** From its element, or through the engine. */
  private choose(key: string, v: Voice): void {
    let through = false;
    try {
      through = engine.hear(key, v.stream, this.host.cleans(key));
    } catch (e) {
      // (whatever goes wrong there, their voice is heard)
      console.warn('[sonora] a voice plays without the engine', e);
    }
    v.el.muted = through;
    if (v.state.peek() === 'playing' || v.state.peek() === 'engine') this.plays(v);
  }

  /** To the output in use. One change at a time: two together could end in either order. */
  private async move(v: Voice): Promise<void> {
    const el = v.el as HTMLAudioElement & { sinkId?: string; setSinkId?(id: string): Promise<void> };
    // (Safari on a phone: the system alone decides)
    if (!el.setSinkId || v.moving) return;
    v.moving = true;
    for (let id: string | null = null; id !== this.host.output() && (el.sinkId ?? '') !== this.host.output(); ) {
      id = this.host.output();
      // refused, or unplugged this very moment: it plays where it did, and is asked again when the devices change
      await el.setSinkId(id).catch((e: unknown) => log('output refused', String(e)));
    }
    v.moving = false;
  }
}

/** Something can still come from it. */
const live = (v: Voice): boolean => v.stream.getTracks().some((t) => t.readyState === 'live');
