// The camera in the whole session (src/media/local.ts): chosen while another app has the usual one, while it is off, or
// by its name on a phone, whose two sides are also one button. And what a shared tab sounds like in a recording.

import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Settings } from '../../src/app/settings.ts';
import { App, type Visitor } from './support/app.ts';
import { Track } from './support/browser.ts';
import { audioGlobals, FakeContext } from './support/audio.ts';
import { pass } from './support/pages.ts';

/** how long each blur takes to start, one after the other (ms) */
const blurs: number[] = [];
vi.mock('../../src/media/blur.ts', async (real) => ({
  ...(await real<object>()),
  Blurred: {
    async create(of: Track) {
      await new Promise((r) => setTimeout(r, blurs.shift() ?? 0));
      return { track: new Track('video', `${of.label}, blurred`), stop() {} };
    },
  },
}));

afterEach(() => App.over());

const BUILT_IN = { deviceId: 'built-in', label: 'Built-in' };
const WEBCAM = { deviceId: 'webcam', label: 'Webcam' };
const FRONT = { deviceId: 'front', label: 'Front', facing: 'user' as const };
const BACK = { deviceId: 'back', label: 'Back', facing: 'environment' as const };

async function alone(settings: Partial<Settings> = {}, browser: Partial<Visitor['tab']> = {}) {
  const ana = await new App().enter('Ana', '', settings, browser);
  await pass(3000);
  return { ana, media: ana.session.media, tab: ana.tab };
}
/** the cameras that are on, by name */
const films = (v: Visitor) =>
  v.tab.tracks.filter((t) => t.kind === 'video' && t.readyState === 'live').map((t) => t.label);

describe('a camera chosen from the list', () => {
  it('while another app has the one asked for before: the free one is opened', async () => {
    // (one camera alone would be opened in place of the other: here the browser knows only the one by now)
    const { ana, media, tab } = await alone({ camId: 'built-in' }, { cams: [{ ...BUILT_IN, busy: true }] });
    expect(media.videoProblem.peek()).toBe('busy');
    tab.cams.push(WEBCAM);
    void ana.do((s) => s.media.restartVideo('webcam'));
    await pass(1000);
    expect([films(ana), media.camOn.peek(), media.videoProblem.peek()]).toEqual([['Webcam'], true, null]);
  });

  it('that another app has: the other one goes on, and why is told', async () => {
    const { ana, tab } = await alone({}, { cams: [BUILT_IN, { ...WEBCAM, busy: true }] });
    let said: unknown;
    void ana.do((s) => s.media.restartVideo('webcam')).then((why) => (said = why));
    await pass(1000);
    expect([said, films(ana)]).toEqual(['busy', ['Built-in']]);
    void ana.do((s) => s.media.addCamera('webcam')).then((why) => (said = why));
    said = null;
    await pass(1000);
    expect(said).toBe('busy');
    tab.cams[1].busy = false;
    void ana.do((s) => s.media.addCamera('webcam')).then((why) => (said = why));
    await pass(1000);
    expect([said, films(ana)]).toEqual([null, ['Built-in', 'Webcam']]);
  });

  it('while the camera is off: it is the one shown as chosen, and the one that opens', async () => {
    const { ana, media, tab } = await alone({}, { cams: [BUILT_IN, WEBCAM] });
    void ana.do((s) => s.media.setCamOn(false));
    const asked = tab.camAsked;
    void ana.do((s) => s.media.restartVideo('webcam'));
    await pass(1000);
    expect([ana.do((s) => s.media.cameraId), films(ana), tab.camAsked]).toEqual(['webcam', [], asked]);
    void ana.do((s) => s.media.setCamOn(true));
    await pass(1000);
    expect([films(ana), media.camOn.peek()]).toEqual([['Webcam'], true]);
  });
});

it('another camera is chosen while the blur of the first one still starts: the others see the second', async () => {
  const { ana, media } = await alone({ camId: 'built-in' }, { cams: [BUILT_IN, WEBCAM] });
  blurs.push(5000, 1000);
  ana.do((s) => s.media.setBlur(true));
  await pass(500);
  void ana.do((s) => s.media.restartVideo('webcam'));
  await pass(10_000);
  expect((media.sentVideo.peek() as unknown as Track).label).toBe('Webcam, blurred');
});

describe('the two cameras of a phone', () => {
  const phone = { cams: [FRONT, BACK] };

  it('the back one chosen by name: it is no mirror, and the button goes to the front', async () => {
    const { ana } = await alone({}, phone);
    expect([films(ana), ana.session.mirrored.peek()]).toEqual([['Front'], true]);
    void ana.do((s) => s.media.restartVideo('back'));
    await pass(1000);
    expect([films(ana), ana.session.mirrored.peek()]).toEqual([['Back'], false]);
    ana.do((s) => s.flipCamera());
    await pass(1000);
    expect([films(ana), ana.session.mirrored.peek()]).toEqual([['Front'], true]);
  });

  it('turned to the back in one lesson, it is the back one that opens in the next', async () => {
    const { ana } = await alone({ camId: 'front' }, phone);
    expect(films(ana)).toEqual(['Front']);
    ana.do((s) => s.flipCamera());
    await pass(1000);
    expect(films(ana)).toEqual(['Back']);
    await ana.reload();
    await pass(1000);
    expect(films(ana)).toEqual(['Back']);
  });
});

it('a shared tab’s sound is in a recording once: from the audio engine, or by itself, never both', async () => {
  audioGlobals();
  const { ana } = await alone({}, { AudioContext: FakeContext });
  const twice: boolean[] = [];
  ana.do((s) =>
    s.media.screenAudio.subscribe((a) => {
      // (what the recorder takes it for at this moment: src/app/session.ts, screenSound)
      if (a) twice.push(!s.media.screenThroughEngine);
    }),
  );
  void ana.do((s) => s.media.shareScreen());
  await pass(1000);
  expect(twice).toEqual([false]);
  expect(ana.session.media.screenThroughEngine).toBe(true);
});

it('the whole screen shared with its sound: the others do not hear themselves come back, and music stays music', async () => {
  const { ana } = await alone();
  void ana.do((s) => s.media.shareScreen());
  await pass(1000);
  expect(ana.tab.screenAsked?.audio).toMatchObject({
    restrictOwnAudio: true,
    echoCancellation: false,
    noiseSuppression: false,
    autoGainControl: false,
    channelCount: 2,
  });
});
