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
  await app.enter('Ben', ana.code);
  await app.until(() => app.whole());
  await pass(1000);
  return { ana, media: ana.session.media };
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
  it('in Firefox at the card’s own rate: no microphone could be used at another', async () => {
    expect(await rateFor('Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0')).toBe(192_000);
  });
});
