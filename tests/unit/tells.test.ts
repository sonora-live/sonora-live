// What one side knows and the other cannot see: a camera or a microphone that gives nothing, a sound that waits for a tap,
// a video that does not play, a track still on its way. Whoever is not told looks for the fault at themselves, or plays on.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { App, type Visitor } from './support/app.ts';
import { audioGlobals, FakeContext } from './support/audio.ts';
import { pass } from './support/pages.ts';

vi.mock('../../src/media/stretch.ts', () => ({
  NotLoaded: class NotLoaded extends Error {},
  StretchPlayer: class {
    duration = 240;
    playing = false;
    static create = async () => new this();
    earliest = () => performance.now() + 100;
    toPerf = (at: number) => at;
    positionAt = () => null;
    play() {}
    stop() {}
    setVolume() {}
    dispose() {}
  },
}));
vi.mock('../../src/media/track-length.ts', () => ({ MAX_TRACK_MINUTES: 15, lengthOf: async () => 240 }));

afterEach(() => App.over());

const MEASURED = { calibration: { 'Speakers|Laptop': 0 } };

async function two(browser: Partial<Visitor['tab']> = {}) {
  const app = new App();
  audioGlobals();
  const ana = await app.enter('Ana', '', MEASURED, { AudioContext: FakeContext });
  const ben = await app.enter('Ben', ana.code, MEASURED, { AudioContext: FakeContext, ...browser });
  await app.until(() => ana.sees('Ben') && ben.sees('Ana'));
  await pass(4000);
  /** what Ben says of himself, as Ana's page has it */
  const told = () => ana.session.peers.peek().find((p) => p.info.name === 'Ben')?.remote;
  return { app, ana, ben, told };
}

describe('the student’s phone', () => {
  const silence = (v: Visitor, kind: string, on: boolean) =>
    v.page.run(() => v.tab.tracks.filter((t) => t.kind === kind).forEach((t) => t.silence(on)));

  it('goes to another app, which stops its camera and microphone: the teacher sees both off at once, and on again', async () => {
    const { ben, told } = await two();
    ben.hide();
    for (const kind of ['audio', 'video']) silence(ben, kind, true);
    await pass(500);
    expect(told()).toMatchObject({ mic: false, cam: false });
    // (nothing was said on that phone, which nobody looked at)
    ben.back();
    await pass(1000);
    expect(ben.session.media.micSilent.peek()).toBe(false);
    for (const kind of ['audio', 'video']) silence(ben, kind, false);
    await pass(500);
    expect(told()).toMatchObject({ mic: true, cam: true });
  });

  it('gives no picture any more: the teacher reads “Camera off” rather than looking at a black one', async () => {
    const { ben, told } = await two();
    silence(ben, 'video', true);
    await pass(1000);
    // (for a moment: phones do that)
    expect(told()?.cam).toBe(true);
    await pass(4000);
    expect(told()).toMatchObject({ mic: true, cam: false });
    // another camera, or the same one again, is another matter
    ben.do((s) => void s.media.restartVideo());
    await pass(2000);
    expect(told()?.cam).toBe(true);
  });

  it('with Bluetooth headphones, measured in the sound check: the teacher’s side knows how late they are', async () => {
    const { ben, told } = await two();
    expect(told()?.hearExtra).toBe(0);
    const { outputLabel, audio } = ben.session.media;
    const calibration = { [`${outputLabel.peek()}|${audio.peek()!.label}`]: 120 };
    ben.do(() => (ben.settings.value = { ...ben.settings.peek(), calibration }));
    await pass(6000);
    expect(told()?.hearExtra).toBe(120);
  });

  it('waits for a tap before it plays any sound: the teacher learns that they are not heard', async () => {
    const { ana, ben, told } = await two();
    expect(told()?.deaf).toBe(false);
    ben.tab.wantsTap = true;
    await ben.reload(true);
    await pass(15_000);
    expect(ben.session.needsTap.peek()).toBe(true);
    expect(told()?.deaf).toBe(true);
    ben.tab.wantsTap = false;
    ben.do((s) => s.resumeSound());
    await pass(2000);
    expect(told()?.deaf, JSON.stringify(ana.session.peers.peek()[0]?.link)).toBe(false);
  });
});

describe('what is shared, and is not there for the other', () => {
  it('a video that YouTube does not play at the student’s', async () => {
    const { ana, ben, told } = await two();
    ana.do((s) => s.video.open('https://youtu.be/dQw4w9WgXcQ'));
    await pass(1000);
    ben.do((s) => s.video.failed('unreachable'));
    await pass(1000);
    expect(told()?.cannotOpen).toEqual(['dQw4w9WgXcQ']);
    // (another one may play)
    ana.do((s) => s.video.open('https://youtu.be/aqz-KE-bpKQ?t=83'));
    ben.do((s) => s.video.coming());
    await pass(1000);
    expect(told()?.cannotOpen).toEqual([]);
    // (and where the teacher's link says that it starts)
    expect(ben.session.video.shared.peek()).toMatchObject({ id: 'aqz-KE-bpKQ', pos: 83, playing: false });
  });

  it('a long recording over a slow line: it is still on its way, and then it is there', async () => {
    const { app, ana, told } = await two();
    const slow = app.paths.all.filter((c) => c.page === ana.page).flatMap((c) => c.channels);
    for (const ch of slow) if (ch.label.includes('file')) ch.bufferedAmount = 1e7;
    ana.do((s) => void s.backing.load(new File([new Uint8Array(3_000_000)], 'song.wav', { type: 'audio/wav' })));
    await pass(60_000);
    const { id } = ana.session.backing.shared.peek();
    expect(told()?.awaits).toEqual([id]);
  });

  it('a small one: a moment later nothing is on its way', async () => {
    const { app, ana, ben, told } = await two();
    ana.do((s) => void s.backing.load(new File([new Uint8Array(3000)], 'song.wav', { type: 'audio/wav' })));
    await app.until(() => ben.session.backing.duration.peek() > 0);
    await pass(500);
    expect(told()?.awaits).toEqual([]);
  });

  it('the built-in piano with its volume at zero: the microphone goes on carrying the piano', async () => {
    const { ben, told } = await two();
    expect(told()?.midi.receiving).toBe(true);
    ben.do(
      () => (ben.settings.value = { ...ben.settings.peek(), midi: { ...ben.settings.peek().midi, pianoVolume: 0 } }),
    );
    await pass(500);
    expect(told()?.midi.receiving).toBe(false);
  });
});

describe('the teacher leaves first', () => {
  it('leaving asks before the homework in the chat is gone; applause alone is not worth a question', async () => {
    const { ana, ben } = await two();
    ana.do((s) => s.sendChat('👏'));
    await pass(500);
    expect(ben.session.onlyHere.peek()).toBe(false);
    ana.do((s) => s.sendChat('For next week: bars 12 to 30, slowly'));
    await pass(500);
    ana.do((s) => s.leave());
    await pass(3000);
    expect(ben.session.peers.peek()).toEqual([]);
    expect(ben.session.onlyHere.peek()).toBe(true);
    // (what one wrote oneself is nobody's homework)
    expect(ana.session.onlyHere.peek()).toBe(false);
  });
});
