// The music tools on the screen: which of them show, and who gets the Space bar.
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { browserGlobals, loadTab, Tab } from './support/browser.ts';
import { Page } from './support/pages.ts';

browserGlobals();
const page = new Page('Leo');
const { window } = loadTab(new Tab('https://lesson.test/?relay=public#ABC234'), page) as unknown as {
  window: EventTarget & Record<string, unknown>;
};
window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
const inPage = (f: () => Promise<void> | void) => () => page.run(f);

type Strip = typeof import('../../src/ui/Music.tsx');
type Session = (typeof import('../../src/app/session.ts'))['session'];
let strip: Strip;
let session: Session;
beforeAll(
  inPage(async () => {
    strip = await import('../../src/ui/Music.tsx');
    ({ session } = await import('../../src/app/session.ts'));
  }),
);

describe('a tool opened by hand', () => {
  it(
    'stays when the metronome is stopped (to set another tempo), or the track taken away',
    inPage(async () => {
      const { metroOpen, trackOpen } = await import('../../src/ui/state.ts');
      const { shared } = session.metronome;
      const run = (running: boolean) => (shared.value = { ...shared.value, running });
      run(false);
      metroOpen.value = true;
      run(true);
      run(false);
      expect(strip.shown.value.metronome).toBe(true);
      const track = session.backing.shared;
      trackOpen.value = true;
      track.value = { ...track.value, id: 'etude' };
      track.value = { ...track.value, id: null };
      expect(strip.shown.value.track).toBe(true);
      strip.closeMusic();
      // started by someone else, it goes with them
      run(true);
      expect(strip.shown.value.metronome).toBe(true);
      run(false);
      expect(strip.shown.value.metronome).toBe(false);
    }),
  );
});

describe('a tempo typed in a metronome someone else started', () => {
  it(
    'keeps the metronome, and not the panel of a track that is taken away',
    inPage(() => {
      const metronome = session.metronome.shared;
      const track = session.backing.shared;
      track.value = { ...track.value, id: 'etude' };
      metronome.value = { ...metronome.value, running: true };
      const field = { tagName: 'INPUT', type: 'number', closest: (what: string) => (what === '.metro' ? {} : null) };
      strip.keep({ target: field as unknown as EventTarget });
      track.value = { ...track.value, id: null };
      metronome.value = { ...metronome.value, running: false };
      expect(strip.shown.value).toMatchObject({ metronome: true, track: false });
      strip.closeMusic();
    }),
  );
});

describe('the strip, once closed', () => {
  const metronome = (running: boolean) => {
    const { shared } = session.metronome;
    shared.value = { ...shared.value, running };
  };
  beforeEach(
    inPage(() => {
      metronome(true);
      strip.closeMusic();
      expect(strip.stripShown.value).toBe(false);
    }),
  );

  it(
    'comes out again when the metronome is started again, by anyone',
    inPage(() => {
      metronome(false);
      expect(strip.stripShown.value).toBe(false);
      metronome(true);
      expect(strip.shown.value.metronome).toBe(true);
    }),
  );

  it(
    'and for a new track, or a video, not for the same one',
    inPage(() => {
      const { shared } = session.backing;
      shared.value = { ...shared.value, id: 'etude' } as typeof shared.value;
      expect(strip.shown.value.track).toBe(true);
      strip.closeMusic();
      shared.value = { ...shared.value, playing: true };
      expect(strip.shown.value.track).toBe(false);
      const video = session.video.shared;
      video.value = { ...video.value, id: 'dQw4w9WgXcQ' } as typeof video.value;
      expect(strip.shown.value.track).toBe(true);
    }),
  );
});

it(
  'the piano keys, switched on or off: they do as asked, at once',
  inPage(() => {
    strip.setKeys(true);
    expect(strip.shown.value.keys).toBe(true);
    strip.setKeys(false);
    expect(strip.shown.value.keys).toBe(false);
  }),
);

describe('Space, with a track loaded', () => {
  const box = {
    tagName: 'INPUT',
    type: 'checkbox',
    closest: () => null,
    matches: (s: string) => s.includes('[type=checkbox]'),
  } as unknown as HTMLElement;
  const event = (type: string, more: object) => Object.assign(new Event(type), more);
  const focus = () => {
    const e = event('focusin', {});
    Object.defineProperty(e, 'target', { value: box });
    window.dispatchEvent(e);
  };
  const space = async () => {
    const { handleKey } = await import('../../src/ui/Shortcuts.tsx');
    return handleKey({
      key: ' ',
      code: 'Space',
      target: box,
      composedPath: () => [box],
    } as unknown as KeyboardEvent);
  };
  beforeEach(
    inPage(() => {
      vi.spyOn(session.backing.track, 'peek').mockReturnValue({} as never);
      vi.spyOn(session.backing, 'play').mockImplementation(() => {});
      vi.spyOn(session.backing, 'pause').mockImplementation(() => {});
    }),
  );

  it(
    'ticks the box reached with the Tab key',
    inPage(async () => {
      window.dispatchEvent(event('keydown', { key: 'Tab' }));
      focus();
      expect(await space()).toBe(false);
    }),
  );

  it(
    'plays the track after a click on a box, also once a letter was typed',
    inPage(async () => {
      window.dispatchEvent(event('keydown', { key: 'Tab' }));
      window.dispatchEvent(event('pointerdown', {}));
      focus();
      window.dispatchEvent(event('keydown', { key: 'a' }));
      expect(await space()).toBe(true);
    }),
  );
});
