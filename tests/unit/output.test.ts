// "Wearing headphones?": what was answered holds for what was meant, and never for the loudspeaker the week after
// (src/media/output-name.ts, `LocalMedia.checkOutput`).

import { afterEach, describe, expect, it } from 'vitest';
import type { Settings } from '../../src/app/settings.ts';
import { App, type Visitor } from './support/app.ts';
import { audioGlobals, FakeContext } from './support/audio.ts';
import type { Tab } from './support/browser.ts';
import { pass } from './support/pages.ts';

afterEach(() => App.over());

const ANDROID = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 Chrome/143.0.0.0 Mobile Safari/537.36';
const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 Version/18.5 Mobile/15E148 Safari/604.1';
const PHONE = [
  { deviceId: 'default', label: 'Default' },
  { deviceId: 'a', label: 'Speakerphone' },
  { deviceId: 'b', label: 'Headset earpiece' },
];
const WIRED = { deviceId: 'c', label: 'Wired headset' };
const WEBCAM = { deviceId: 'w', label: 'Webcam' };
const MIC = { deviceId: 'm', label: 'Microphone' };
const only = (label: string) => [{ deviceId: 'default', label }];

const enter = async (browser: Partial<Tab>, settings: Partial<Settings> = {}): Promise<Visitor> => {
  audioGlobals();
  const ana = await new App().enter('Ana', '', settings, { AudioContext: FakeContext, ...browser });
  await pass(3000);
  return ana;
};
const android = (...more: (typeof WIRED)[]) =>
  enter({ userAgent: ANDROID, outputs: only('Default'), mics: [...PHONE, ...more], oneCapture: true });
const on = (v: Visitor) => v.session.listening.peek();
/** a tap anywhere */
const taps = (v: Visitor) => v.do((s) => (s as unknown as { wake(): void }).wake());
const says = async (v: Visitor, what: 'headphones' | 'speakers') => {
  v.do((s) => s.setListening(what));
  expect(on(v)).toBe(what);
  await pass(1000);
  expect(on(v)).toBe(what);
};
const plugged = async (v: Visitor, change: (tab: Tab) => void) => {
  v.tab.devices(v.page, change);
  await pass(1000);
};
const nextDay = async (v: Visitor) => {
  await v.reload();
  await pass(3000);
};

describe('a phone with Android, whose output is called “Default” whatever it is', () => {
  it('headphones pulled out: the loudspeaker’s echo is cancelled again, and headphones are known when they are back', async () => {
    const ana = await android(WIRED);
    expect(on(ana)).toBe('speakers');
    await says(ana, 'headphones');
    await plugged(ana, (t) => (t.mics = PHONE));
    expect(on(ana)).toBe('speakers');
    await plugged(ana, (t) => (t.mics = [...PHONE, WIRED]));
    expect(on(ana)).toBe('headphones');
  });

  it('pulled out before the next lesson: the teacher does not hear themselves in it', async () => {
    const ana = await android(WIRED);
    await says(ana, 'headphones');
    ana.tab.mics = PHONE;
    await nextDay(ana);
    expect(on(ana)).toBe('speakers');
  });

  it('a Chrome that does not tell the page (before 145): noticed with the next tap', async () => {
    const ana = await android(WIRED);
    await says(ana, 'headphones');
    ana.tab.mics = PHONE;
    await pass(5000);
    taps(ana);
    await pass(1000);
    expect(on(ana)).toBe('speakers');
  });

  it('headphones it does not list (Bluetooth, not allowed to know): believed in this lesson, asked again in the next', async () => {
    const ana = await android();
    await says(ana, 'headphones');
    await pass(5000);
    taps(ana);
    await pass(1000);
    expect(on(ana)).toBe('headphones');
    await nextDay(ana);
    expect(on(ana)).toBe('speakers');
  });

  it('the delay measured on Bluetooth headphones does not delay what the loudspeaker plays', async () => {
    const ana = await android();
    const delay = () => (ana.session as unknown as { hearExtra(): number }).hearExtra();
    const key = (how: 'headphones' | 'speakers') =>
      (ana.session as unknown as { deviceKey(on: string): string }).deviceKey(how);
    await says(ana, 'headphones');
    const calibration = { [key('headphones')]: 180, [key('speakers')]: 20 };
    ana.do(() => (ana.settings.value = { ...ana.settings.peek(), calibration }));
    expect(delay()).toBe(180);
    await says(ana, 'speakers');
    expect(delay()).toBe(20);
  });
});

describe('an iPhone that lists no outputs', () => {
  it('“Yes” to headphones holds for this visit, not for the loudspeaker the week after', async () => {
    const ana = await enter({ userAgent: IPHONE, outputs: [], mics: [{ deviceId: 'i', label: 'iPhone Microphone' }] });
    await says(ana, 'headphones');
    await nextDay(ana);
    expect(on(ana)).toBe('speakers');
  });

  it('AirPods are remembered by their name', async () => {
    const own = { deviceId: 'i', label: 'iPhone Microphone' };
    const airpods = { deviceId: 'p', label: 'Ana’s AirPods' };
    const ana = await enter({ userAgent: IPHONE, outputs: [], mics: [airpods, own] });
    // (they may lie connected in their case: not guessed)
    expect(on(ana)).toBe('speakers');
    await says(ana, 'headphones');
    await nextDay(ana);
    expect(on(ana)).toBe('headphones');
    await plugged(ana, (t) => (t.mics = [own]));
    expect(on(ana)).toBe('speakers');
  });

  it('“Yes” of an earlier version, kept for ever by mistake: asked again', async () => {
    const ana = await enter({ userAgent: IPHONE, outputs: [] }, { echo: 'off', format: undefined });
    expect(ana.settings.peek().echo).toBe('auto');
    expect(on(ana)).toBe('speakers');
  });
});

describe('a computer', () => {
  it('whose loudspeakers and headphones have one name: nothing is taken for headphones, an answer holds for the visit', async () => {
    const ana = await enter({ outputs: only('Default - Speakers / Headphones (Realtek(R) Audio)'), mics: [MIC] });
    expect(on(ana)).toBe('speakers');
    await says(ana, 'headphones');
    await nextDay(ana);
    expect(on(ana)).toBe('speakers');
  });

  it('that does not name its output: a webcam plugged in takes nobody’s headphones off, something unplugged may have', async () => {
    const ana = await enter({ outputs: only('Default'), mics: [MIC] });
    await says(ana, 'headphones');
    await plugged(ana, (t) => t.mics.push(WEBCAM));
    expect(on(ana)).toBe('headphones');
    await plugged(ana, (t) => t.mics.pop());
    expect(on(ana)).toBe('speakers');
  });

  it('answered before the browser asked for the microphone: remembered for the output, once it has a name', async () => {
    const nameless = [{ deviceId: 'x', label: '' }];
    const ana = await enter({ outputs: nameless, mics: [{ deviceId: 'y', label: '' }] });
    await says(ana, 'headphones');
    await plugged(ana, (t) => ((t.outputs = only('Default - USB Audio')), (t.mics = [MIC])));
    expect(on(ana)).toBe('headphones');
    expect(ana.settings.peek().outputs).toEqual({ 'Default - USB Audio': 'headphones' });
  });

  it('“Headphones” chosen for every output in the settings stays as it is', async () => {
    const ana = await enter({ outputs: only('Default - Speakers') }, { echo: 'off', format: undefined });
    expect(ana.settings.peek().echo).toBe('off');
    expect(on(ana)).toBe('headphones');
  });
});
