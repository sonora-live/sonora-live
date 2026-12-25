// When the audio engine (src/media/engine.ts) cannot do its work: what goes through it goes around it, so that
// everybody is still heard. In the whole session, with processors that fail when told (support/audio.ts).

import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Settings } from '../../src/app/settings.ts';
import { App, type Visitor } from './support/app.ts';
import { audioGlobals, FakeContext, type FakeWorkletNode } from './support/audio.ts';
import { pass, thisPage, type Page } from './support/pages.ts';

afterEach(() => App.over());

/** On a phone, the app cancels the echo itself: the microphone goes through the engine. */
const PHONE = { userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 7) Chrome/140.0.0.0 Mobile Safari/537.36' };
/** (no sound check by itself in the middle of a test) */
const KNOWN: Partial<Settings> = { calibration: { 'Speakers|audio': 0 } };

/** Ana (whose browser is `like` this) with Ben. */
async function pair(like: Partial<Visitor['tab']> = {}, settings: Partial<Settings> = {}, prepare = () => {}) {
  const app = new App();
  audioGlobals();
  prepare();
  const ana = await app.enter('Ana', '', { ...KNOWN, ...settings }, { AudioContext: FakeContext, ...like });
  const ben = await app.enter('Ben', ana.code);
  await app.until(() => app.whole());
  await pass(1000);
  return { app, ana, ben, media: ana.session.media };
}

const processors = (kind: string) => FakeContext.nodes.filter((n) => n.kind === kind) as FakeWorkletNode[];
const echoCancelled = (v: Visitor) => v.tab.open.map((t) => t.settings.echoCancellation);
const complaints = () => vi.mocked(console.warn).mock.calls.filter(([, why]) => / failed$/.test(String(why)));

describe('a processor that fails', () => {
  it('the echo canceller: the others hear the microphone, its echo cancelled by the browser', async () => {
    const { ana, media } = await pair(PHONE);
    expect(media.sentAudio.peek()).not.toBe(media.audio.peek());
    expect(echoCancelled(ana)).toEqual([false]);
    processors('sonora-aec').at(-1)!.die(ana.page);
    await pass(1000);
    expect(media.sentAudio.peek()).toBe(media.audio.peek());
    expect(echoCancelled(ana)).toEqual([true]);
    // not again
    const made = processors('sonora-aec').length;
    await pass(60_000);
    expect(processors('sonora-aec')).toHaveLength(made);
    expect(complaints()).toHaveLength(1);
  });

  it('the automatic level: the others hear the microphone as it is', async () => {
    const { ana, media } = await pair();
    expect(media.sentAudio.peek()).not.toBe(media.audio.peek());
    processors('sonora-level').at(-1)!.die(ana.page);
    await pass(1000);
    expect(media.sentAudio.peek()).toBe(media.audio.peek());
  });

  it('the noise reduction of someone’s sound: heard from their element again', async () => {
    const { ana } = await pair({}, { cleanNoise: ['Ben'] });
    expect(Object.values(ana.session.voices.states)).toEqual(['engine']);
    expect(ana.tab.heard).toEqual([]);
    processors('sonora-denoise').at(-1)!.die(ana.page);
    await pass(100);
    expect(Object.values(ana.session.voices.states)).toEqual(['playing']);
    expect(ana.tab.heard).toHaveLength(1);
  });

  it('noise reduction that cannot even be set up: heard from their element', async () => {
    const { ana } = await pair({}, { cleanNoise: ['Ben'] }, () =>
      vi.stubGlobal(
        'AudioWorkletNode',
        class {
          constructor() {
            throw new DOMException('no such processor', 'InvalidStateError');
          }
        },
      ),
    );
    expect(ana.tab.heard).toHaveLength(1);
  });

  it('the level’s worker, where the level needs no audio context: the audio context does its work', async () => {
    const workers = new Map<Page, { onerror?: (e: { message: string }) => void }>();
    const { ana, media } = await pair({}, {}, () => {
      vi.stubGlobal('MediaStreamTrackProcessor', class {});
      vi.stubGlobal(
        'MediaStreamTrackGenerator',
        class {
          readyState = 'live';
          stop() {}
        },
      );
      vi.stubGlobal(
        'Worker',
        class {
          onerror?: (e: { message: string }) => void;
          constructor() {
            workers.set(thisPage(), this);
          }
          postMessage() {}
          terminate() {}
        },
      );
    });
    const before = media.sentAudio.peek();
    ana.page.run(() => workers.get(ana.page)!.onerror!({ message: 'not found' }));
    await pass(1000);
    expect(media.sentAudio.peek()).not.toBe(before);
    expect(processors('sonora-level')).toHaveLength(1);
    // (every copy the worker read from is closed: only the microphone itself is open)
    expect(ana.tab.open).toHaveLength(1);
  });
});

describe('“Join and message sounds”', () => {
  it.each([true, false])('%s: a message, and someone who leaves', async (joinSound) => {
    const { ana, ben } = await pair({}, { joinSound });
    const bells = () => FakeContext.nodes.filter((n) => n.kind === 'Oscillator').length;
    let before = bells();
    ben.do((s) => s.sendChat('Again from bar 12?'));
    await pass(1000);
    expect(ana.chat.at(-1)).toBe('Ben: Again from bar 12?');
    expect(bells() > before).toBe(joinSound);
    before = bells();
    ben.do((s) => s.leave());
    await pass(10_000);
    expect(bells() > before).toBe(joinSound);
  });
});

/** Chrome: the automatic level works on the microphone's frames, in a worker (its messages, and a way to answer). */
function frames() {
  class Worker {
    static all: Worker[] = [];
    readonly page = thisPage();
    told: { gainDb?: number }[] = [];
    onmessage?: (e: { data: { gainDb: number } }) => void;
    constructor() {
      Worker.all.push(this);
    }
    postMessage(m: { gainDb?: number }) {
      this.told.push(m);
    }
    terminate() {}
  }
  class Levelled {
    label = 'levelled';
    readyState = 'live';
    enabled = true;
    stop() {
      this.readyState = 'ended';
    }
  }
  vi.stubGlobal('Worker', Worker);
  vi.stubGlobal('MediaStreamTrackProcessor', class {});
  vi.stubGlobal('MediaStreamTrackGenerator', Levelled);
  return Worker;
}

describe('a metronome started and stopped (on speakers, its clicks are taken out of the microphone)', () => {
  const startsAt = (n: FakeWorkletNode) => (n.made[0] as { processorOptions: { gainDb?: number } }).processorOptions;

  it('the quiet microphone that was brought up stays as loud for the others', async () => {
    const { ana } = await pair();
    const { engine, metronome } = ana.session;
    const level = processors('sonora-level').at(-1)!;
    ana.page.run(() => (level.port.onmessage as (e: unknown) => void)({ data: { gainDb: 17 } }));
    expect(engine.levelDb.peek()).toBe(17);
    for (const _ of ['started', 'stopped']) {
      const before = processors('sonora-level').length;
      ana.do(() => metronome.toggle());
      await pass(3000);
      expect(processors('sonora-level').length).toBeGreaterThan(before);
      expect(startsAt(processors('sonora-level').at(-1)!)).toEqual({ gainDb: 17 });
    }
  });

  it('the same in Chrome, where the level moves from a worker to the audio context and back', async () => {
    let made!: ReturnType<typeof frames>;
    const { ana } = await pair({}, {}, () => (made = frames()));
    const mine = () => made.all.filter((w) => w.page === ana.page).at(-1)!;
    ana.page.run(() => mine().onmessage!({ data: { gainDb: 17 } }));
    ana.do((s) => s.metronome.toggle());
    await pass(3000);
    expect(startsAt(processors('sonora-level').at(-1)!)).toEqual({ gainDb: 17 });
    ana.do((s) => s.metronome.toggle());
    await pass(3000);
    expect(mine().told[0].gainDb).toBe(17);
  });

  it('the metronome started many times, on speakers: no canceller that is over is held on to', async () => {
    const { ana } = await pair();
    for (let i = 0; i < 10; i++) {
      ana.do((s) => s.metronome.toggle());
      await pass(i % 2 ? 400 : 3000);
    }
    ana.do((s) => s.metronome.toggle());
    await pass(3000);
    const [last, ...before] = processors('sonora-aec').reverse();
    expect(before.length).toBeGreaterThan(3);
    // (a port that is open, or listened to, keeps its node in memory for as long as the page is open)
    const held = (n: FakeWorkletNode) => n.port.open || !!n.port.onmessage || !!n.onprocessorerror;
    expect(before.filter(held)).toEqual([]);
    expect(before.every((n) => n.told.some((m) => (m as { stop?: boolean }).stop))).toBe(true);
    expect(held(last)).toBe(true);
  });

  it('and while what the audio context works with is still downloading', async () => {
    const { ana, media } = await pair({}, {}, () => {
      frames();
      const real = fetch;
      vi.stubGlobal('fetch', async (url: string) => (await new Promise((r) => setTimeout(r, 2000)), real(url)));
    });
    const sent = () => media.sentAudio.peek();
    const levelled = sent();
    expect(levelled).not.toBe(media.audio.peek());
    ana.do((s) => s.metronome.toggle());
    for (let i = 0; i < 30; i++) {
      await pass(100);
      expect(sent()).not.toBe(media.audio.peek());
    }
    // its own work by now
    expect(sent()).not.toBe(levelled);
  });
});

describe('the automatic level', () => {
  it('waits while the others play: it does not bring up what is left of their sound', async () => {
    const { app, ana } = await pair();
    const level = processors('sonora-level').at(-1)!;
    const waits = () => level.told.flatMap((m) => (m as { far?: boolean }).far ?? []).at(-1);
    const theirs = app.paths.all.filter((c) => c.page === ana.page && !c.closed).flatMap((c) => c.getReceivers());
    let loud = 0.1;
    for (const r of theirs) r.getSynchronizationSources = () => [{ audioLevel: loud }] as never;
    await pass(1000);
    expect(waits()).toBe(true);
    // (between two notes as well)
    loud = 0;
    await pass(300);
    expect(waits()).toBe(true);
    await pass(500);
    expect(waits()).toBe(false);
  });

  it('switched off on a phone, where the app cancels the echo: the others go on hearing the microphone', async () => {
    const { ana, media } = await pair(PHONE);
    const [aec, level] = [processors('sonora-aec').at(-1)!, processors('sonora-level').at(-1)!];
    expect(aec.to[0] === level).toBe(true);
    ana.do(() => (ana.settings.value = { ...ana.settings.peek(), autoLevel: false }));
    await pass(1000);
    expect(media.sentAudio.peek()).not.toBe(media.audio.peek());
    expect(processors('sonora-aec').at(-1) === aec).toBe(true);
    expect(aec.to.map((n) => n.kind)).toEqual(['MediaStreamDestination']);
  });
});

describe('processors that cannot be downloaded', () => {
  it('the browser cancels the echo; and the app does, when they arrive after all', async () => {
    const { ana, media } = await pair(PHONE, {}, () => (FakeContext.offline = true));
    expect(echoCancelled(ana)).toEqual([true]);
    expect(media.sentAudio.peek()).toBe(media.audio.peek());
    FakeContext.offline = false;
    await pass(30_000);
    expect(echoCancelled(ana)).toEqual([false]);
    expect(processors('sonora-aec').length).toBeGreaterThan(0);
    expect(media.sentAudio.peek()).not.toBe(media.audio.peek());
  });

  it('are asked for once more, not for ever', async () => {
    const asked = vi.fn();
    await pair(PHONE, {}, () => {
      FakeContext.offline = true;
      const get = fetch;
      vi.stubGlobal('fetch', (url: string) => {
        if (url.includes('aec.wasm')) asked();
        return get(url);
      });
    });
    await pass(10 * 60_000);
    expect(asked).toHaveBeenCalledTimes(2);
  });
});

describe('a sound card at 192 kHz', () => {
  const rateFor = async (userAgent: string) => {
    await pair({ userAgent }, {}, () => (FakeContext.deviceRate = 192_000));
    return FakeContext.engine.sampleRate;
  };
  it('the engine runs at 48 kHz, which its echo canceller has time for, and leaves no other running', async () => {
    expect(await rateFor(PHONE.userAgent)).toBe(48_000);
    const engines = FakeContext.all.filter((c) => c.options?.latencyHint);
    expect(engines.filter((c) => c.sampleRate !== 48_000).map((c) => c.state)).toEqual(['closed']);
  });
  it('in Firefox before 148 at the card’s own rate: no microphone could be used at another', async () => {
    const firefox = (v: number) => `Mozilla/5.0 (X11; Linux x86_64; rv:${v}.0) Gecko/20100101 Firefox/${v}.0`;
    expect(await rateFor(firefox(147))).toBe(192_000);
    App.over();
    expect(await rateFor(firefox(148))).toBe(48_000);
  });
});

it('the lesson entered with Bluetooth headphones on, at a telephone’s 24 kHz: taken off, the piano and the track are not dull', async () => {
  await pair(PHONE, {}, () => (FakeContext.deviceRate = 24_000));
  expect(FakeContext.engine.sampleRate).toBe(48_000);
});

describe('a piano in stereo on an audio interface, in Safari, which never says how many channels a microphone has', () => {
  const safari = (system: string) => ({
    userAgent: `Mozilla/5.0 (${system}) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15`,
  });
  const channels = () =>
    (processors('sonora-aec').at(-1)!.made[0] as { outputChannelCount: number[] }).outputChannelCount[0];

  it('on a Mac, on its speakers: still in stereo once the echo is cancelled, and nothing is claimed about it', async () => {
    const { media, ben } = await pair(safari('Macintosh; Intel Mac OS X 10_15_7'));
    expect(channels()).toBe(2);
    expect(media.channels.peek()).toBeNull();
    expect(ben.session.peers.peek()[0].remote?.stereo).toBe(false);
  });

  it('elsewhere what the browser says counts', async () => {
    const { media } = await pair(PHONE);
    expect(media.channels.peek()).toBe(1);
    expect(channels()).toBe(1);
  });
});
