// What each one says of their microphone, camera, second picture and sound is what they send, what the others believe and
// what is really open, whatever happened before to devices, connections and settings: random events, then quiet, then
// everything is compared. (SEQUENCES=300 FROM=1000 for more of them.)
import { afterEach, expect, it } from 'vitest';
import { App, type Visitor } from './support/app.ts';
import { audioGlobals, FakeContext } from './support/audio.ts';
import { pass, seeded } from './support/pages.ts';

afterEach(() => App.over());
// (the insides of a session: what it sends, and to whom)
const S = (v: Visitor) => v.session as any;
const from = Number(process.env.FROM ?? 1);
const sequences = Number(process.env.SEQUENCES ?? 8);
const NAMES = ['Ana', 'Ben', 'Cleo'];

for (let seed = from; seed < from + sequences; seed++)
  it(`sequence ${seed}`, { timeout: 120_000 }, async () => {
    const app = new App(seed);
    audioGlobals();
    const rnd = seeded(seed * 15_485_863);
    const up = (k: number) => Math.floor(rnd() * k);
    const one = <T>(l: readonly T[]): T => l[up(l.length)];
    app.paths.latency = 10 + up(100);
    app.brokers.latency = 20 + up(150);
    const count = 2 + up(2);
    const names = NAMES.slice(0, count);
    const mics = () => [
      { deviceId: 'default', label: 'Laptop mic' },
      { deviceId: 'usb', label: 'USB interface' },
    ];
    const cams = () => [
      { deviceId: 'cam1', label: 'Built-in camera' },
      { deviceId: 'cam2', label: 'Webcam' },
    ];
    const phoneUA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/140.0.0.0 Mobile';
    let code = '';
    for (const name of names) {
      const phone = rnd() < 0.3;
      const v = await app.enter(
        name,
        code,
        { roomLimit: 4, micId: one(['', 'usb']), sound: one(['auto', 'pure', 'voice'] as const) } as any,
        {
          AudioContext: FakeContext as any,
          mics: mics(),
          cams: cams(),
          mediaMs: 20 + up(400),
          ...(phone ? { userAgent: phoneUA, oneCapture: true, lettingGoMs: one([0, 0, 300]) } : {}),
        },
      );
      code ||= v.code;
      (v as any).lobby = () => lobby(v);
    }
    const all = names.map((x) => app.people.get(x)!);
    await app.until(() => app.whole(), 60_000);
    const set = (v: Visitor, patch: object) => v.do(() => (v.settings.value = { ...v.settings.peek(), ...patch }));
    const ctxs = (v: Visitor) => FakeContext.all.filter((c) => c.page === v.page && c.state !== 'closed');
    const engineOf = (v: Visitor) => ctxs(v).findLast((c) => c.options?.latencyHint);
    const live = (v: Visitor, label: string) =>
      v.tab.tracks.filter((t) => t.label === label && t.readyState === 'live');
    const devices = (v: Visitor, f: (t: any) => void) => v.tab.devices(v.page, f);
    const piano = (v: Visitor, on: boolean) =>
      v.do((s) => {
        s.midi.devices.selected.value = (
          on
            ? {
                kind: 'port',
                key: 'port:P-125',
                name: 'P-125',
                input: { state: 'connected' },
                output: { send() {} },
                choice: { wanted: 'port:P-125', others: [] },
              }
            : { kind: 'none' }
        ) as never;
      });
    const lobby = (v: Visitor) =>
      v.do((s) => {
        s.restoreMute();
        const c = v.settings.peek();
        return s.media.start({
          mode: s.soundMode.peek(),
          micId: c.micId,
          camId: c.camId,
          quality: c.videoQuality,
          wantVideo: !c.camOff,
        });
      });
    const cam = (v: Visitor, on: boolean) => (set(v, { camOff: !on }), v.do((s) => void s.media.setCamOn(on)));
    const acts: [string, (v: Visitor) => unknown][] = [
      ['mute', (v) => v.do((s) => void s.media.setMicOn(!s.media.micLive.peek()))],
      ['camera', (v) => cam(v, !S(v).media.camOn.peek())],
      ['camera twice', (v) => (cam(v, !S(v).media.camOn.peek()), cam(v, !S(v).media.camOn.peek()))],
      ['share', (v) => v.do((s) => void s.media.shareScreen())],
      ['stop extra', (v) => v.do((s) => s.media.stopExtra())],
      ['second camera', (v) => v.do((s) => void s.media.addCamera(one(['cam1', 'cam2'])))],
      ['browser stops the share', (v) => v.page.run(() => live(v, 'screen').forEach((t) => t.end()))],
      [
        'the tab shared has no sound now',
        (v) =>
          v.page.run(() =>
            live(v, 'screen')
              .filter((t) => t.kind === 'audio')
              .forEach((t) => t.end()),
          ),
      ],
      [
        'app takes camera',
        (v) => (
          (v.tab.cameraTaken = true),
          v.page.run(() =>
            v.tab.tracks.filter((t) => t.kind === 'video' && t.label !== 'screen').forEach((t) => t.end()),
          )
        ),
      ],
      ['app gives camera back', (v) => (v.tab.cameraTaken = false)],
      [
        'unplug usb',
        (v) => {
          devices(v, (t) => (t.mics = t.mics.filter((d: any) => d.deviceId !== 'usb')));
          v.page.run(() => live(v, 'USB interface').forEach((t) => t.end()));
        },
      ],
      ['plug usb', (v) => devices(v, (t) => (t.mics = mics()))],
      [
        'unplug webcam',
        (v) => {
          devices(v, (t) => (t.cams = t.cams.filter((d: any) => d.deviceId !== 'cam2')));
          v.page.run(() => live(v, 'Webcam').forEach((t) => t.end()));
        },
      ],
      ['plug webcam', (v) => devices(v, (t) => (t.cams = cams()))],
      [
        'pick mic',
        (v) => {
          // (as pickMicrophone() in src/ui/devices.ts: one that cannot be had is not remembered)
          const id = one(['', 'default', 'usb']);
          const before = v.settings.peek().micId;
          set(v, { micId: id });
          void v.do(async (s) => {
            const why = await s.media.setMicrophone(id);
            if (why && s.media.audio.peek() && v.settings.peek().micId === id) set(v, { micId: before });
          });
        },
      ],
      [
        'pick cam',
        (v) => {
          const id = one(['', 'cam1', 'cam2']);
          set(v, { camId: id });
          void v.do((s) => s.media.restartVideo(id));
        },
      ],
      ['flip', (v) => v.do((s) => s.flipCamera())],
      ['blur', (v) => set(v, { blur: !v.settings.peek().blur })],
      [
        'app takes mic',
        (v) => {
          v.tab.mics.forEach((d) => (d.busy = true));
          v.page.run(() =>
            v.tab.tracks.filter((t) => t.kind === 'audio' && t.label !== 'screen').forEach((t) => t.end()),
          );
        },
      ],
      ['app gives mic back', (v) => v.tab.mics.forEach((d) => (d.busy = false))],
      [
        'headphones',
        (v) =>
          devices(
            v,
            (t) =>
              (t.outputs = one([
                [{ deviceId: 'default', label: 'Speakers' }],
                [{ deviceId: 'default', label: 'Headphones' }],
                [],
              ])),
          ),
      ],
      ['sound interrupted', (v) => engineOf(v)?.change(one(['suspended', 'interrupted']))],
      ['sound runs', (v) => engineOf(v)?.change('running')],
      ['sound setting', (v) => set(v, { sound: one(['auto', 'pure', 'voice']) })],
      [
        'echo setting',
        (v) =>
          set(v, {
            echo: one(['auto', 'on', 'off']),
            canceller: one(['auto', 'music', 'browser']),
            autoLevel: rnd() < 0.5,
          }),
      ],
      ['listening', (v) => v.do((s) => s.setListening(one(['headphones', 'speakers'])))],
      [
        'their sound',
        (v) => {
          const o = one(all);
          if (o !== v)
            v.do((s) =>
              s.setTheirSound(
                S(o).selfId,
                one([
                  { sound: 'voice' },
                  { sound: 'auto' },
                  { echo: 'on' },
                  { echo: 'off' },
                  { musicEcho: rnd() < 0.5 },
                  { autoLevel: rnd() < 0.5 },
                  { playOn: 'off' },
                  { playOn: 'auto' },
                  { send: rnd() < 0.5 },
                ]) as any,
              ),
            );
        },
      ],
      ['piano in', (v) => piano(v, true)],
      ['piano out', (v) => piano(v, false)],
      ['metronome', (v) => v.do((s) => (s.metronome.shared.peek().running ? s.metronome.stop() : s.metronome.start()))],
      ['hide', (v) => v.hide()],
      ['back', (v) => v.back()],
      ['tap', (v) => v.tell('window', 'pointerdown')],
      ['one side only', (v) => v.do((s) => (s.meter.oneSided.value = !s.meter.oneSided.peek()))],
      [
        'reload',
        async (v) => {
          v.close(rnd() < 0.5);
          await pass(300);
          await v.load();
        },
      ],
      [
        'leaves and is back',
        async (v) => {
          v.do((s) => s.leave());
          await pass(up(3000));
          v.do((s) => s.toLobby(code));
          void lobby(v);
          await pass(up(1500));
          void v.do((s) => s.enter());
        },
      ],
      [
        'another room and back',
        async (v) => {
          v.do((s) => s.leave());
          await pass(up(500));
          v.do((s) => s.toLobby(null));
          void lobby(v);
          await pass(up(800));
          void v.do((s) => s.enter());
          await pass(up(6000));
          if (rnd() < 0.5) v.do((s) => void s.media.shareScreen());
          await pass(up(300));
          v.do((s) => s.toLobby(code));
          void lobby(v);
          await pass(up(800));
          void v.do((s) => s.enter());
        },
      ],
      ['network', (v) => (app.paths.move(v.page), app.brokers.lose(v.page))],
      [
        'offline',
        async (v) => {
          v.page.online = false;
          await pass(up(20_000));
          v.page.online = true;
          v.tell('window', 'online');
        },
      ],
    ];
    for (let i = 0; i < 40; i++) {
      const v = one(all);
      const [what, f] = one(acts);
      app.log('***', v.name, what);
      await f(v);
      if (rnd() < 0.4) {
        const [w2, f2] = one(acts.slice(0, 34));
        app.log('***   and', v.name, w2);
        await f2(v);
      }
      await pass(rnd() < 0.5 ? up(300) : up(5000));
    }
    app.log('*** quiet');
    for (const v of all) {
      v.tab.cameraTaken = false;
      v.tab.lettingGoMs = 0;
      devices(v, (t) => ((t.mics = mics()), (t.cams = cams())));
      engineOf(v)?.change('running');
      v.hide();
      await pass(50);
      v.back();
      v.tell('window', 'pointerdown');
    }
    await app.until(() => app.whole(), 180_000);
    await pass(30_000);
    const wrong: string[] = [];
    const id = (t: any) => (t ? `${t.kind} ${t.label} ${t.readyState}` : 'none');
    for (const v of all) {
      const m = S(v).media;
      const c = v.settings.peek();
      const say = (x: string) => wrong.push(`${v.name}: ${x}`);
      if (m.mic.peek().is !== 'open') say(`microphone ${JSON.stringify(m.mic.peek())}`);
      if (m.cam.peek().is !== (c.camOff ? 'off' : 'open')) say(`camera ${m.cam.peek().is}, wanted ${!c.camOff}`);
      if (m.mode.peek() !== S(v).soundMode.peek()) say(`mode ${m.mode.peek()}, wanted ${S(v).soundMode.peek()}`);
      const sent = m.sentAudio.peek();
      if (sent?.enabled !== m.micOn.peek()) say(`sent enabled ${sent?.enabled}, on ${m.micOn.peek()}`);
      const speakers = S(v).listening.peek() === 'speakers';
      if ((speakers || m.mode.peek() === 'voice') && !m.echo.peek()) say('speakers, and nobody cancels the echo');
      const mic = m.mic.peek().mic;
      if (c.micId && mic && mic.track.label !== (c.micId === 'usb' ? 'USB interface' : 'Laptop mic'))
        say(`mic ${mic.track.label}, chosen ${c.micId}`);
      const using = v.tab.tracks.filter((t) => t.readyState === 'live');
      const x = m.extra.peek();
      const vids = (c.camOff ? 0 : 1) + (x.is === 'off' ? 0 : 1);
      if (using.filter((t) => t.kind === 'video').length !== vids)
        say(`${using.filter((t) => t.kind === 'video').map(id)} live, wanted ${vids}`);
      const auds = 1 + (m.screenAudio.peek() ? 1 : 0);
      if (using.filter((t) => t.kind === 'audio').length !== auds)
        say(`${using.filter((t) => t.kind === 'audio').map(id)} live, wanted ${auds}`);
      const truth = JSON.parse(JSON.stringify(v.do((s: any) => s.stateMessage().state)));
      for (const o of all) {
        if (o === v) continue;
        const link = v.do((s: any) => s.parts.link(S(o).selfId));
        for (const [slot, t] of [
          ['audio', m.sentAudio.peek()],
          ['video', m.sentVideo.peek()],
          ['extra', m.extraTrack.peek()],
          ['screenAudio', m.screenAudio.peek()],
        ] as const) {
          const goes = link.tx[slot]?.sender.track ?? null;
          if (goes !== (t ?? null)) say(`${slot} to ${o.name}: ${id(goes)}, should be ${id(t)}`);
          if (goes && goes.readyState !== 'live') say(`${slot} to ${o.name} is dead`);
        }
        const seen = S(o)
          .peers.peek()
          .find((p: any) => p.id === S(v).selfId);
        const believed = JSON.parse(JSON.stringify(seen.remote));
        for (const k of new Set([...Object.keys(truth), ...Object.keys(believed)]))
          if (JSON.stringify(truth[k]) !== JSON.stringify(believed[k]))
            say(`${o.name} believes ${k} = ${JSON.stringify(believed[k])}, it is ${JSON.stringify(truth[k])}`);
        const voices = S(o).voices.states;
        if (!['playing', 'engine'].includes(voices[S(v).selfId]))
          say(`${o.name} hears ${v.name}: ${voices[S(v).selfId]}`);
        const screen = voices[`${S(v).selfId}:screen`];
        if (!!m.screenAudio.peek() !== !!screen) say(`${o.name} hears the screen: ${screen}`);
      }
    }
    expect(wrong, `${wrong.join('\n')}\n${app.describe()}`).toEqual([]);
    for (const v of all) v.do((s) => s.leave());
    await pass(15_000);
    for (const v of all) {
      expect(v.tab.using, app.describe()).toEqual([]);
      expect(app.paths.of(v.page)).toEqual([]);
      expect(v.tab.screenLocks).toBe(0);
      expect(S(v).engine.path.peek()).toBe('none');
      expect(S(v).voices.states).toEqual({});
    }
  });
