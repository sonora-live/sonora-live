// The microphone in the whole session (src/media/local.ts): lost and found again, chosen while another app has it,
// silenced by the system, listened to by the tuner, given to the sound check. What a musician would notice of it.

import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Settings } from '../../src/app/settings.ts';
import { App, type Visitor } from './support/app.ts';
import { audioGlobals, FakeContext } from './support/audio.ts';
import type { Track } from './support/browser.ts';
import { pass } from './support/pages.ts';

afterEach(() => App.over());

const LAPTOP = { deviceId: 'default', label: 'Laptop' };
const INTERFACE = { deviceId: 'interface', label: 'Interface' };
/** Chrome on a phone: everybody who opens the microphone shares one capture */
const PHONE: Partial<Visitor['tab']> = {
  userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 7) Chrome/140.0.0.0 Mobile Safari/537.36',
  oneCapture: true,
};

/** the speakers' delay is known: no sound check by itself in the middle of a test */
const KNOWN = { 'Speakers|Laptop': 0, 'Speakers|Interface': 0 };

async function alone(settings: Partial<Settings> = {}, browser: Partial<Visitor['tab']> = {}) {
  const app = new App();
  audioGlobals();
  const ana = await app.enter(
    'Ana',
    '',
    { calibration: KNOWN, ...settings },
    { AudioContext: FakeContext, mics: [LAPTOP], ...browser },
  );
  await pass(3000);
  return { app, ana, media: ana.session.media, tab: ana.tab };
}

/** (the canceller is compiled in real time, whatever the test's clock says) */
async function until(done: () => boolean): Promise<void> {
  for (let i = 0; i < 100 && !done(); i++) {
    await new Promise((r) => setImmediate(r));
    await pass(50);
  }
  expect(done()).toBe(true);
}

/** what the browser does to the microphone in use */
const cancelled = (v: Visitor) => v.tab.open.map((t) => t.settings.echoCancellation);
const names = (v: Visitor) => v.tab.open.map((t) => t.label);

describe('another microphone', () => {
  it('that another app has: the present one stays in use, and the reason is given', async () => {
    const { ana, media, tab } = await alone({ micId: 'interface' }, { mics: [LAPTOP, INTERFACE] });
    expect(names(ana)).toEqual(['Interface']);
    tab.mics.push({ deviceId: 'usb', label: 'USB', busy: true });
    let said: unknown;
    void ana.do((s) => s.media.setMicrophone('usb')).then((r) => (said = r));
    await pass(5000);
    expect(said).toBe('busy');
    expect(names(ana)).toEqual(['Interface']);
    expect(media.audioProblem.peek()).toBeNull();
  });

  it('that is unplugged: the computer’s own stands in, until it is back', async () => {
    const { ana, tab } = await alone({ micId: 'interface' }, { mics: [LAPTOP, INTERFACE] });
    const [track] = tab.open;
    tab.devices(ana.page, (t) => t.mics.pop());
    ana.page.run(() => track.end());
    await pass(1000);
    expect(names(ana)).toEqual(['Laptop']);
    tab.devices(ana.page, (t) => t.mics.push(INTERFACE));
    await pass(1000);
    expect(names(ana)).toEqual(['Interface']);
  });

  it('that is unplugged, and for a moment only says it cannot start: the computer’s own all the same', async () => {
    const { ana, media, tab } = await alone({ micId: 'interface' }, { mics: [LAPTOP, { ...INTERFACE }] });
    const [track] = tab.open;
    tab.mics[1].busy = true;
    ana.page.run(() => track.end());
    await pass(300);
    tab.devices(ana.page, (t) => t.mics.pop());
    await pass(500);
    expect(names(ana)).toEqual(['Laptop']);
    expect(media.audioProblem.peek()).toBeNull();
  });

  it('that is unplugged while the phone’s own cannot be opened for a second: it stands in all the same', async () => {
    const { ana, media, tab } = await alone({ micId: 'interface' }, { ...PHONE, mics: [LAPTOP, INTERFACE] });
    expect(names(ana)).toEqual(['Interface']);
    const [track] = tab.open;
    tab.lettingGoMs = 1000;
    tab.devices(ana.page, (t) => (t.mics = [LAPTOP]));
    await pass(100);
    ana.page.run(() => track.end());
    await pass(5000);
    expect(names(ana)).toEqual(['Laptop']);
    expect(media.audioProblem.peek()).toBeNull();
  });

  it('chosen last time, and another app has it now: said, and not another one in its place', async () => {
    const { ana, media } = await alone({ micId: 'interface' }, { mics: [LAPTOP, { ...INTERFACE, busy: true }] });
    expect(names(ana)).toEqual([]);
    expect(media.audioProblem.peek()).toBe('busy');
  });
});

it('“Speakers” or “Headphones” in a browser that does not name its output: the echo is cancelled with the one, not with the other', async () => {
  const ana = await new App().enter('Ana', '', {}, { outputs: [] });
  await pass(1000);
  expect(ana.session.media.outputLabel.peek()).toBe('');
  for (const [here, cancelled] of [
    ['speakers', true],
    ['headphones', false],
    ['speakers', true],
  ] as const) {
    ana.do((s) => s.setListening(here));
    await pass(1500);
    expect(
      ana.tab.open.map((t) => t.settings.echoCancellation),
      here,
    ).toEqual([cancelled]);
  }
});

describe('a microphone that was lost', () => {
  it('its cable slipped, and the one in its place was refused (Firefox asks): plugged in again, it is heard', async () => {
    const mics = [{ ...LAPTOP, refused: true }, INTERFACE];
    const { ana, media, tab } = await alone({ micId: 'interface' }, { mics });
    expect(names(ana)).toEqual(['Interface']);
    const [track] = tab.open;
    tab.devices(ana.page, (t) => (t.mics = [mics[0]]));
    ana.page.run(() => track.end());
    await pass(5000);
    expect([names(ana), media.audioProblem.peek()]).toEqual([[], 'denied']);
    tab.devices(ana.page, (t) => (t.mics = mics));
    await pass(5000);
    expect([names(ana), media.audioProblem.peek()]).toEqual([['Interface'], null]);
  });

  it('a phone that needs a second to let go of it: heard again, without a word', async () => {
    const app = new App();
    audioGlobals();
    // (entering starts the app's own echo cancelling: the microphone is opened again, untouched)
    const browser = { ...PHONE, AudioContext: FakeContext, mics: [LAPTOP], lettingGoMs: 1000 };
    const ana = await app.open('Ana', '', { calibration: KNOWN }, browser);
    const told: unknown[] = [];
    ana.do((s) => s.media.audioProblem.subscribe((p) => told.push(p)));
    void ana.do((s) => s.enter());
    await pass(5000);
    expect(cancelled(ana)).toEqual([false]);
    expect(told).toEqual([null]);
  });

  it('taken by another app: said once it is sure, and the button offers to unmute', async () => {
    const { ana, media, tab } = await alone();
    const [track] = tab.open;
    tab.mics[0] = { ...LAPTOP, busy: true };
    ana.page.run(() => track.end());
    await pass(200);
    expect([media.audioProblem.peek(), media.micLive.peek()]).toEqual([null, true]); // (tried again in a moment)
    await pass(3000);
    expect([media.audioProblem.peek(), media.micLive.peek()]).toEqual(['busy', false]);
    tab.mics[0] = LAPTOP;
    ana.do((s) => s.media.setMicOn(true)); // the button
    await pass(500);
    expect(names(ana)).toEqual(['Laptop']);
    expect([media.audioProblem.peek(), media.micLive.peek()]).toEqual([null, true]);
  });

  it('lost after a choice that could not be had: tried again by itself as well', async () => {
    const { ana, tab } = await alone({}, { mics: [{ ...LAPTOP }, { deviceId: 'usb', label: 'USB', busy: true }] });
    void ana.do((s) => s.media.setMicrophone('usb'));
    await pass(1000);
    const [track] = tab.open;
    tab.mics[0].busy = true;
    ana.page.run(() => track.end());
    await pass(500);
    tab.mics[0].busy = false;
    await pass(2000);
    expect(names(ana)).toEqual(['Laptop']);
  });

  describe('blocked, in the app on the home screen, which has no address bar: it says where it is allowed', () => {
    const PIXEL = PHONE.userAgent!;
    const IPHONE =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148';
    it.each([
      ['Chrome on Android', PIXEL, 'Open this page in Chrome itself', 'settings of your device'],
      ['a computer', undefined, 'Open this page in Chrome itself', 'Open this page in the browser itself'],
      ['an iPhone', IPHONE, 'Try again', 'settings of your device'],
    ])('%s', async (_, userAgent, microphone, notifications) => {
      const { ana } = await alone({}, { installed: true, ...(userAgent && { userAgent }) });
      const { problemText } = await ana.page.run(() => import('../../src/ui/devices.ts'));
      const { howToAllow } = await ana.page.run(() => import('../../src/app/notify.ts'));
      const says = ana.page.run(() => [
        problemText('denied', 'microphone'),
        problemText('denied', 'camera'),
        howToAllow(),
      ]);
      for (const [i, how] of [microphone, microphone, notifications].entries()) expect(says[i]).toContain(how);
    });
    it('in the browser: from the icon in its address bar', async () => {
      const { ana } = await alone();
      const { problemText } = await ana.page.run(() => import('../../src/ui/devices.ts'));
      expect(ana.page.run(() => problemText('denied', 'microphone'))).toContain('from the icon in Chrome');
    });
  });

  it('blocked in Windows’ own settings: it says so, and is heard as soon as one is back from there', async () => {
    const { ana, media, tab } = await alone({}, { mics: [{ ...LAPTOP, blocked: true }] });
    expect(media.audioProblem.peek()).toBe('system');
    const { problemText } = await ana.page.run(() => import('../../src/ui/devices.ts'));
    expect(problemText('system', 'microphone')).toContain('Privacy & security → Microphone');
    // (its window did not hide the page)
    delete tab.mics[0].blocked;
    ana.page.run(() => window.dispatchEvent(new Event('focus')));
    await pass(1000);
    expect(names(ana)).toEqual(['Laptop']);
    expect(media.audioProblem.peek()).toBeNull();
  });

  it('blocked in Windows’ settings, and one comes back with a click on the red buttons: both are on', async () => {
    const { ana, media, tab } = await alone(
      { camOff: false },
      { mics: [{ ...LAPTOP, blocked: true }], cams: [{ deviceId: 'camera', label: 'video', blocked: true }] },
    );
    expect([media.audioProblem.peek(), media.videoProblem.peek()]).toEqual(['system', 'system']);
    delete tab.mics[0].blocked;
    delete tab.cams[0].blocked;
    const { turnCamera } = await ana.page.run(() => import('../../src/ui/devices.ts'));
    // (the click that brings the window to the front is one on the page as well)
    ana.page.run(() => window.dispatchEvent(new Event('focus')));
    await pass(80);
    ana.do(() => media.setMicOn(!media.micLive.peek()));
    ana.do(() => turnCamera(!media.camOn.peek()));
    await pass(2000);
    expect(media.micLive.peek()).toBe(true);
    expect(media.camOn.peek()).toBe(true);
    expect(ana.settings.peek().camOff).toBe(false);
  });

  it('is not asked for again and again', async () => {
    const { ana, tab } = await alone();
    const [track] = tab.open;
    tab.mics[0] = { ...LAPTOP, busy: true };
    let asked = 0;
    const devices = ana.page.run(() => navigator.mediaDevices);
    const real = devices.getUserMedia;
    devices.getUserMedia = (c) => (asked++, real(c));
    ana.page.run(() => track.end());
    await pass(60_000);
    expect(asked).toBe(2);
  });

  it('a headset comes or goes, and the devices change several times: still tried again by itself', async () => {
    const { ana, media, tab } = await alone();
    const [track] = tab.open;
    tab.mics[0] = { ...LAPTOP, busy: true };
    ana.page.run(() => track.end());
    await pass(300);
    tab.devices(ana.page, () => {});
    await pass(300);
    tab.mics[0] = LAPTOP;
    await pass(2000);
    expect(names(ana)).toEqual(['Laptop']);
    expect(media.audioProblem.peek()).toBeNull();
  });

  it('lost in one lesson, and for a moment in the lobby of the next: tried again by itself there', async () => {
    const { ana, tab } = await alone();
    const take = () => {
      tab.mics[0] = { ...LAPTOP, busy: true };
      ana.page.run(() => tab.open.forEach((t) => t.end()));
    };
    take();
    await pass(10_000);
    ana.do((s) => s.leave());
    await pass(1000);
    void ana.do((s) => {
      const { micId, camId, videoQuality: quality } = ana.settings.peek();
      return s.media.start({ mode: s.soundMode.peek(), micId, camId, quality, wantVideo: false });
    });
    await pass(500);
    tab.mics[0] = LAPTOP;
    await pass(3000);
    expect(names(ana)).toEqual(['Laptop']);
  });

  it('left in the moment before it is tried again: nothing opens', async () => {
    const { ana, tab } = await alone();
    const [track] = tab.open;
    tab.mics[0] = { ...LAPTOP, busy: true };
    ana.page.run(() => track.end());
    await pass(200);
    tab.mics[0] = LAPTOP;
    ana.do((s) => s.leave());
    await pass(5000);
    expect(tab.using).toEqual([]);
  });
});

describe('the app’s own echo cancelling on a phone', () => {
  /** entering, with the canceller still on its way: what is sent, looked at every 100 ms */
  async function slowly(seconds: number, browser: Partial<Visitor['tab']> = {}) {
    const app = new App();
    audioGlobals();
    let arrive = (): void => {};
    const wait = new Promise<void>((r) => (arrive = r));
    const real = fetch;
    vi.stubGlobal('fetch', async (u: string) => (await wait, real(u)));
    const ana = await app.enter(
      'Ana',
      '',
      { calibration: KNOWN },
      { ...PHONE, AudioContext: FakeContext, mics: [LAPTOP], ...browser },
    );
    const { media } = ana.session;
    let silent = 0;
    for (let i = 0; i < seconds * 10; i++) {
      await pass(100);
      if (media.sentAudio.peek()?.readyState !== 'live') silent++;
    }
    return { ana, media, silent, arrive };
  }

  it('is still being downloaded: the others hear the piano all the same, without an echo', async () => {
    const { ana, media, silent, arrive } = await slowly(60);
    expect(silent).toBeLessThan(3); // (the moment the microphone needs to open)
    expect(cancelled(ana)).toEqual([true]);
    arrive();
    await until(() => cancelled(ana)[0] === false);
    expect(media.sentAudio.peek()).toMatchObject({ readyState: 'live', label: 'processed' });
  });

  it('a track plays on its speakers with one sound for both, or half of it comes back; on headphones in stereo', async () => {
    const { ana, media } = await alone({}, { ...PHONE });
    await until(() => cancelled(ana)[0] === false);
    const { engine } = await ana.page.run(() => import('../../src/media/engine.ts'));
    expect(media.mono.peek()).toBe(true);
    expect(engine.out).toMatchObject({ channelCount: 1, channelCountMode: 'explicit' });
    ana.do((s) => s.setListening('headphones'));
    await until(() => !media.mono.peek());
    expect(engine.out).toMatchObject({ channelCount: 2, channelCountMode: 'max' });
    ana.do((s) => s.setListening('speakers'));
    await until(() => media.mono.peek());
    expect(engine.out).toMatchObject({ channelCount: 1, channelCountMode: 'explicit' });
  });

  it('headphones pulled out of a phone, which does not name them: it is told to learn the echo afresh', async () => {
    const { ana, tab } = await alone({}, { ...PHONE });
    const again = () =>
      FakeContext.nodes
        .filter((n) => n.kind === 'sonora-aec')
        .flatMap((n) => n.told.filter((m) => 'again' in Object(m)));
    await until(() => cancelled(ana)[0] === false);
    expect(again()).toHaveLength(0);
    // (a camera is plugged in: nothing to do with the sound)
    tab.devices(ana.page, () => {});
    await pass(1000);
    expect(again()).toHaveLength(0);
    tab.devices(ana.page, (t) => t.mics.push({ deviceId: 'wired', label: 'Wired headset' }));
    await pass(1000);
    expect(again()).toHaveLength(1);
    tab.devices(ana.page, (t) => t.mics.pop());
    await pass(1000);
    expect(again()).toHaveLength(2);
  });

  it('a webcam is plugged into a computer, and headphones are: only these are another way for the echo', async () => {
    // (Chrome names the system's output)
    const named = (name: string) => [
      { deviceId: 'default', label: `Default - ${name}` },
      { deviceId: name, label: name },
    ];
    const { ana, tab } = await alone({ canceller: 'music' }, { outputs: named('MacBook Speakers') });
    const again = () =>
      FakeContext.nodes
        .filter((n) => n.kind === 'sonora-aec')
        .flatMap((n) => n.told.filter((m) => 'again' in Object(m)));
    await until(() => cancelled(ana)[0] === false);
    tab.devices(ana.page, (t) => t.mics.push({ deviceId: 'webcam', label: 'Webcam' }));
    await pass(1000);
    tab.devices(ana.page, (t) => t.mics.pop());
    await pass(1000);
    expect(again()).toHaveLength(0);
    tab.devices(ana.page, (t) => (t.outputs = named('USB Audio')));
    await pass(1000);
    expect(again()).toHaveLength(1);
  });

  it('another app is looked at for a minute: the others go on hearing the piano', async () => {
    const { ana, media, tab } = await alone({}, { ...PHONE });
    expect(cancelled(ana)).toEqual([false]);
    // (a phone gives no microphone to a page in the background: it answers once the page is looked at)
    const devices = ana.page.run(() => navigator.mediaDevices);
    const real = devices.getUserMedia;
    let back = (): void => {};
    const looked = new Promise<void>((r) => (back = r));
    devices.getUserMedia = async (c) => (await looked, real(c));
    ana.hide();
    FakeContext.starts = 'never';
    FakeContext.engine.change('interrupted');
    await pass(60_000);
    expect(tab.open).toHaveLength(1);
    expect(media.sentAudio.peek()?.readyState).toBe('live');
    // back, and the sound is still not given back: now the browser’s echo cancelling stands in
    back();
    ana.back();
    await pass(4000);
    expect(cancelled(ana)).toEqual([true]);
    expect(media.sentAudio.peek()?.readyState).toBe('live');
    FakeContext.engine.change('running');
    await pass(1000);
    expect(cancelled(ana)).toEqual([false]);
  });
});

describe('back from another app on a phone', () => {
  it('whose sound comes back a moment later: the microphone is not cut', async () => {
    const { ana } = await alone({}, { ...PHONE });
    ana.hide();
    FakeContext.starts = 'never';
    FakeContext.engine.change('interrupted');
    await pass(10_000);
    let asked = 0;
    const devices = ana.page.run(() => navigator.mediaDevices);
    const real = devices.getUserMedia;
    devices.getUserMedia = (c) => (asked++, real(c));
    ana.back();
    await pass(500);
    FakeContext.engine.change('running');
    await pass(10_000);
    expect(asked).toBe(0);
    expect(cancelled(ana)).toEqual([false]);
  });
});

describe('a call comes in on a phone, over the lesson', () => {
  it('and takes the microphone: it is heard again as soon as the call is over', async () => {
    const { ana, media, tab } = await alone({}, { ...PHONE, mics: [{ ...LAPTOP }] });
    FakeContext.starts = 'never';
    FakeContext.engine.change('interrupted');
    tab.mics[0].busy = true;
    ana.page.run(() => tab.open[0].end());
    await pass(20_000);
    expect([names(ana), media.audioProblem.peek()]).toEqual([[], 'busy']);
    tab.mics[0].busy = false;
    FakeContext.engine.change('running');
    await pass(3000);
    expect([names(ana), media.audioProblem.peek()]).toEqual([['Laptop'], null]);
  });
});

describe('a microphone the system silences', () => {
  const silence = (v: Visitor, on: boolean) => v.page.run(() => v.tab.open[0].silence(on));

  it('for a moment: not a word; for longer: said, until it is given back', async () => {
    const { ana, media } = await alone();
    silence(ana, true);
    await pass(1000);
    silence(ana, false);
    await pass(5000);
    expect(media.micSilent.peek()).toBe(false);
    silence(ana, true);
    await pass(4000);
    expect(media.micSilent.peek()).toBe(true);
    silence(ana, false);
    expect(media.micSilent.peek()).toBe(false);
  });

  it('the teacher sees it too, and does not look for the fault in their own loudspeakers', async () => {
    const { app, ana } = await alone();
    const ben = await app.enter('Ben', ana.code);
    const heard = () => ben.session.peers.peek()[0]?.remote?.mic;
    await until(() => heard() === true);
    silence(ana, true);
    await pass(5000);
    expect(heard()).toBe(false);
    silence(ana, false);
    await pass(1000);
    expect(heard()).toBe(true);
  });

  it('while the page is in the background: only if it stays so once it is looked at', async () => {
    const { ana, media } = await alone();
    ana.hide();
    silence(ana, true);
    await pass(60_000);
    ana.back();
    await pass(1000);
    expect(media.micSilent.peek()).toBe(false);
    await pass(3000);
    expect(media.micSilent.peek()).toBe(true);
  });

  it('asked for again, it is another one, not a copy of the silent one', async () => {
    const { ana, media, tab } = await alone();
    const [track] = tab.open;
    silence(ana, true);
    await pass(4000);
    ana.do((s) => void s.media.retryMicrophone());
    await pass(500);
    expect(tab.open).toHaveLength(1);
    expect(tab.open[0]).not.toBe(track);
    expect(media.micSilent.peek()).toBe(false);
  });
});

describe('the tuner', () => {
  it('open on a phone while the echo cancelling changes: the lesson gets what it asked for, the tuner goes on', async () => {
    const { ana, tab } = await alone({ canceller: 'browser' }, PHONE);
    expect(cancelled(ana)).toEqual([true]);
    const given: (Track | null)[] = [];
    const end = ana.do((s) => s.media.listen((t) => given.push(t as unknown as Track | null)));
    ana.do((s) => s.setListening('headphones'));
    await pass(1000);
    expect(cancelled(ana)).toEqual([false, false]);
    expect(given.map((t) => t?.readyState)).toEqual(['ended', undefined, 'live']);
    ana.page.run(end);
    expect(tab.open).toHaveLength(1);
  });

  it('hears a muted microphone, and lets go of it when the lesson is left', async () => {
    const { ana, tab } = await alone();
    ana.do((s) => s.media.setMicOn(false));
    let heard: MediaStreamTrack | null = null;
    ana.do((s) => s.media.listen((t) => (heard = t)));
    expect(heard).toMatchObject({ readyState: 'live', enabled: true });
    ana.do((s) => s.leave());
    await pass(1000);
    expect(heard).toBeNull();
    expect(tab.using).toEqual([]);
  });
});

describe('the sound check on a phone', () => {
  /** the check opens the microphone for itself, unprocessed, and keeps it for two seconds */
  const check = (v: Visitor, seen: unknown[], fails = false) =>
    v.do((s) =>
      s.media.apart(async () => {
        const st = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false } });
        seen.push(st.getAudioTracks()[0].getSettings().echoCancellation);
        await new Promise((r) => setTimeout(r, 2000));
        st.getTracks().forEach((t) => t.stop());
        if (fails) throw new Error('no sound');
      }),
    );

  it('hears the speakers although the lesson’s microphone cancels their echo, which is as before afterwards', async () => {
    for (const fails of [false, true]) {
      const { ana } = await alone({ canceller: 'browser' }, PHONE);
      const seen: unknown[] = [];
      void check(ana, seen, fails).catch(() => {});
      await pass(1000);
      expect(seen).toEqual([false]);
      expect(cancelled(ana)).toEqual([false]);
      await pass(2000);
      expect(cancelled(ana)).toEqual([true]);
      App.over();
    }
  });

  it('the lesson left meanwhile: the microphone is not opened again', async () => {
    const { ana, tab } = await alone({ canceller: 'browser' }, PHONE);
    void check(ana, []).catch(() => {});
    await pass(1000);
    ana.do((s) => s.leave());
    await pass(5000);
    expect(tab.using).toEqual([]);
  });

  it('Firefox on Linux: beside the lesson’s, its microphone would be as late as that one, and the speakers be taken for slow', async () => {
    const userAgent = 'Mozilla/5.0 (X11; Linux x86_64; rv:157.0) Gecko/20100101 Firefox/157.0';
    const { ana, tab } = await alone({}, { userAgent });
    const [before] = tab.open;
    void check(ana, []).catch(() => {});
    let most = 0;
    for (let i = 0; i < 40; i++) {
      await pass(100);
      most = Math.max(most, tab.open.length);
    }
    expect(most).toBe(1);
    expect(tab.open).toHaveLength(1);
    expect(tab.open[0]).not.toBe(before);
    expect(ana.session.media.micLive.peek()).toBe(true);
  });

  it('on a computer, the others go on hearing the microphone', async () => {
    const { ana } = await alone({ canceller: 'browser' });
    void check(ana, []).catch(() => {});
    await pass(1000);
    expect(cancelled(ana)).toEqual([true, false]);
  });
});

describe('the interface', () => {
  /** As browsers do: a microphone that is not there is refused at once, one that is takes a while to open. */
  const opensIn = (v: Visitor, ms: number) => {
    const devices = v.page.run(() => navigator.mediaDevices);
    const real = devices.getUserMedia;
    devices.getUserMedia = async (want) => {
      const { exact } = ((want?.audio as MediaTrackConstraints)?.deviceId ?? {}) as { exact?: string };
      if (exact && !v.tab.mics.some((m) => m.deviceId === exact))
        throw new DOMException('gone', 'OverconstrainedError');
      await new Promise((r) => setTimeout(r, ms));
      return real(want);
    };
  };

  it.each([300, 1000])('on a loose cable, back after %i ms: heard again, not the laptop beside it', async (gone) => {
    const { ana, tab } = await alone({ micId: 'interface' }, { mics: [LAPTOP, INTERFACE], mediaMs: 0 });
    opensIn(ana, 400);
    const [track] = tab.open;
    tab.devices(ana.page, (t) => t.mics.pop());
    ana.page.run(() => track.end());
    await pass(gone);
    tab.devices(ana.page, (t) => t.mics.push(INTERFACE));
    await pass(5000);
    expect(names(ana)).toEqual(['Interface']);
  });

  it('plugged in while the browser asks for the microphone: it is the one that is taken', async () => {
    const app = new App();
    audioGlobals();
    const ana = await app.open(
      'Ana',
      '',
      { calibration: KNOWN, micId: 'interface' },
      { AudioContext: FakeContext, mics: [LAPTOP], mediaMs: 0 },
    );
    ana.do((s) => s.media.stopAll());
    opensIn(ana, 8000);
    void ana.do((s) => s.media.start({ mode: 'pure', micId: 'interface', camId: '', quality: 'hd', wantVideo: false }));
    await pass(5000);
    ana.tab.devices(ana.page, (t) => t.mics.push(INTERFACE));
    await pass(30_000);
    expect(names(ana)).toEqual(['Interface']);
  });
});

it('the tuner, opened while another microphone is tried that cannot be had: it hears the one that stays', async () => {
  const { ana } = await alone({}, { mics: [LAPTOP, { ...INTERFACE, busy: true }], mediaMs: 1000 });
  void ana.do((s) => s.media.setMicrophone('interface'));
  await pass(300);
  let heard: MediaStreamTrack | null = null;
  ana.do((s) => s.media.listen((t) => (heard = t)));
  await pass(10_000);
  expect((heard as MediaStreamTrack | null)?.readyState).toBe('live');
});

it('Firefox on Linux, and all stood still for a moment: the microphone, late from then on, is closed and opened again', async () => {
  const userAgent = 'Mozilla/5.0 (X11; Linux x86_64; rv:157.0) Gecko/20100101 Firefox/157.0';
  const { app, ana, tab } = await alone({}, { userAgent });
  let stood = 0;
  Object.defineProperty(FakeContext.engine, 'currentTime', { get: () => (performance.now() - stood) / 1000 });
  const ben = await app.enter('Ben', ana.code);
  await app.until(() => ana.sees('Ben') && ben.sees('Ana'), 20_000);
  await pass(60_000);
  const [before] = tab.open;
  expect(tab.open).toEqual([before]);
  stood = 120;
  // (never two at once: beside the old one, the new one would be as late)
  let most = 0;
  for (let i = 0; i < 100; i++) {
    await pass(100);
    most = Math.max(most, tab.open.length);
  }
  expect(most).toBe(1);
  expect(tab.open[0]).not.toBe(before);
  const [after] = tab.open;
  await pass(120_000);
  expect(tab.open).toEqual([after]);
  expect(ana.session.media.micLive.peek()).toBe(true);
});

it('Firefox on Linux, her microphone was asked for before any sound ran: opened again once, before anybody is there', async () => {
  const userAgent = 'Mozilla/5.0 (X11; Linux x86_64; rv:157.0) Gecko/20100101 Firefox/157.0';
  const app = new App();
  audioGlobals();
  const ana = await app.enter(
    'Ana',
    '',
    { calibration: KNOWN },
    { AudioContext: FakeContext, mics: [LAPTOP], userAgent },
  );
  const { tab } = ana;
  Object.defineProperty(FakeContext.engine, 'currentTime', { get: () => performance.now() / 1000 });
  const [first] = tab.open;
  await pass(5000);
  const [second] = tab.open;
  expect(second).not.toBe(first);
  await pass(300_000);
  expect(tab.open).toEqual([second]);
  expect(ana.session.media.micLive.peek()).toBe(true);
});

it('Firefox on Linux, on a sound output that sleeps while nothing else plays: silence keeps it awake, and she is in time', async () => {
  const userAgent = 'Mozilla/5.0 (X11; Linux x86_64; rv:157.0) Gecko/20100101 Firefox/157.0';
  const { ana, tab } = await alone({}, { userAgent });
  // the sound stands for four seconds with each microphone that is opened, unless something else plays there
  const [context, others] = [FakeContext.engine, FakeContext.all.length];
  const awake = () => FakeContext.all.slice(others).some((c) => c.state === 'running');
  let [stood, at, last] = [performance.now(), 0, tab.open[0]];
  Object.defineProperty(context, 'currentTime', { get: () => (performance.now() - stood) / 1000 });
  const opened: unknown[] = [];
  const seconds = async (n: number) => {
    for (let i = 0; i < n * 10; i++) {
      await pass(100);
      if (tab.open[0] && tab.open[0] !== last) {
        opened.push((last = tab.open[0]));
        if (!awake()) at = performance.now();
      }
      if (performance.now() - at < 4000 && opened.length && !awake()) stood += 100;
    }
  };
  void ana.do((s) => s.media.apart(async () => {}));
  await seconds(300);
  // (that one, and one more once it was known; at another rate: with the same one Firefox makes one stream of both)
  expect(opened).toHaveLength(2);
  expect(FakeContext.all.slice(others).map((c) => c.sampleRate !== context.sampleRate)).toEqual([true]);
  expect(tab.open).toEqual([opened[1]]);
  expect(ana.session.media.micLive.peek()).toBe(true);
});

it('Firefox on Linux, and it stood still a second or two after her microphone was opened: noticed all the same', async () => {
  const userAgent = 'Mozilla/5.0 (X11; Linux x86_64; rv:157.0) Gecko/20100101 Firefox/157.0';
  for (const at of [1100, 1500, 1900, 2500]) {
    const { ana, tab } = await alone({}, { userAgent });
    let stood = 0;
    Object.defineProperty(FakeContext.engine, 'currentTime', { get: () => (performance.now() - stood) / 1000 });
    ana.do((s) => void s.media.setMicOn(true));
    // (the one opened before any sound ran goes first)
    await pass(10_000);
    void ana.do((s) => s.media.apart(async () => {}));
    let [last] = tab.open;
    while (!tab.open.length || tab.open[0] === last) await pass(10);
    [last] = tab.open;
    await pass(at);
    stood = 150;
    await pass(15_000);
    expect(tab.open, `after ${at} ms`).toHaveLength(1);
    expect(tab.open[0], `after ${at} ms`).not.toBe(last);
    App.over();
  }
});

it('Firefox on Linux, and it stood still while she waited alone: she is in time for whoever comes', async () => {
  const userAgent = 'Mozilla/5.0 (X11; Linux x86_64; rv:157.0) Gecko/20100101 Firefox/157.0';
  const { app, ana, tab } = await alone({}, { userAgent });
  let stood = 0;
  Object.defineProperty(FakeContext.engine, 'currentTime', { get: () => (performance.now() - stood) / 1000 });
  await pass(30_000);
  const [before] = tab.open;
  stood = 120;
  await pass(30_000);
  const [after] = tab.open;
  expect(after).not.toBe(before);
  const ben = await app.enter('Ben', ana.code);
  await app.until(() => ana.sees('Ben') && ben.sees('Ana'), 20_000);
  await pass(120_000);
  expect(tab.open).toEqual([after]);
});
