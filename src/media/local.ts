// The local camera, microphone and screen. Every change produces a new track that the session sends with
// RTCRtpSender.replaceTrack, so switching devices or sound modes is seamless for the other side.
//
// The microphone and the camera are each in one state at a time (`mic`, `cam`):
//
//   off ──start──► opening ──► open ──another device, other processing, unplugged──► opening
//                     └──► lost (refused, busy, missing) ──allowed, plugged in, back on the page, asked again──► opening
//
// A microphone that is open can be `silent`: the system gives nothing of it (a call, a mute key). One that is `lost`
// because something else had it is tried `again` by itself, once, a moment later: a phone needs that moment to let go
// of a microphone that was just closed. What the person is told (`audioProblem`) waits for the answer.
//
// The second picture sent beside the camera's (`extra`): off, a shared screen, or another camera.
//
// How the microphone should be opened and processed is decided in src/media/mic-plan.ts from the facts (`facts`);
// every setter here changes a fact and calls `settle`, which brings the device to the plan: the microphone is
// reopened only when the capture must change, else only its processing does.

import { Blurred, setSystemBlur, systemBlur } from './blur.ts';
import { computed, effect, signal } from '@preact/signals';
import { engine } from './engine.ts';
import { audioConstraints, channelsSaid, videoConstraints, type SoundMode, type VideoQuality } from './constraints.ts';
import {
  appCancels,
  capturePlan,
  chainPlan,
  monoHere,
  type Canceller,
  type Capture,
  type MicFacts,
} from './mic-plan.ts';
import { browser, isMobile, os, telephoneEcho } from '../app/platform.ts';
import { log } from '../app/log.ts';
import { LateMic } from './late-mic.ts';
import { looksLikeHeadphones, outputName } from './output-name.ts';
import type { Slot } from '../net/peer.ts';

/** what the sound plays on here */
export type Listening = 'headphones' | 'speakers';

/** `denied`: this site may not use it; `system`: the browser itself may not (Windows' or the Mac's privacy settings) */
export type MediaProblem = 'denied' | 'system' | 'none' | 'busy' | 'insecure' | 'unsupported' | 'other';

function problemOf(e: unknown): MediaProblem {
  const { name = '', message = '' } = (e ?? {}) as { name?: string; message?: string };
  // in the background (a phone call, another app), a phone refuses every device: not the person's refusal
  // (Chrome and Edge give the two refusals one name: "Permission denied by system", "System Permissions prevented…")
  if (name === 'NotAllowedError' || name === 'SecurityError')
    return document.hidden ? 'busy' : /\bsystem\b/i.test(message) ? 'system' : 'denied';
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'none';
  if (name === 'NotReadableError' || name === 'AbortError') return 'busy';
  return 'other';
}

/** A microphone as opened: what it was opened for, and what the browser gave. */
export interface OpenMic {
  track: MediaStreamTrack;
  /** what was asked of the browser */
  asked: Capture;
  /** the device asked for ('' = the system's default) */
  id: string;
  /** that device was not there: the default one, until it is plugged in again */
  fallback: boolean;
  /** the browser cancels echo in it (asked for and given) */
  echo: boolean;
}

/**
 * The system gives nothing of what is open: a call or another app has it, a key mutes it, or an iPhone stops the camera
 * of a page nobody looks at. `away`: at once, while the page is out of sight: the others are shown that it is off.
 * `here`: it has lasted, with the page in view: said on this screen as well.
 */
export type Silence = 'no' | 'away' | 'here';

/**
 * `was`: what is in use until the new one opens (its track may be stopped already: other processing needs that).
 * `again`: tried once more by itself, very soon. `gone`:
 * the one chosen is not plugged in (`why` is then what is wrong with the one in its place).
 */
export type MicState =
  | { is: 'off' }
  | { is: 'opening'; was: OpenMic | null }
  | { is: 'open'; mic: OpenMic; silent: Silence }
  | { is: 'lost'; why: MediaProblem; gone: boolean; again: boolean };

export type CamState =
  | { is: 'off' }
  | { is: 'opening'; was: MediaStreamTrack | null }
  | { is: 'open'; track: MediaStreamTrack; silent: Silence }
  | { is: 'lost'; why: MediaProblem };

/** The second picture this side sends. */
export type ExtraState =
  { is: 'off' } | { is: 'screen'; track: MediaStreamTrack } | { is: 'camera'; track: MediaStreamTrack };

/**
 * Whoever opens the microphone here shares one capture, and one processing, with everyone who has it open: Chrome on
 * a phone gives the second one what the first asked for (echo cancelling included), and in Safari what the second one
 * asks for holds for the first too, from then on.
 */
const ONE_CAPTURE = isMobile || browser === 'safari';

/** (src/media/late-mic.ts) */
const MAY_BE_LATE = browser === 'firefox' && os === 'linux';

/** a microphone something else had is tried again after this long */
const AGAIN_MS = 1500;
/** a click that began as the page came to the front is over after this long */
const PRESSED_MS = 500;
/** back on the page, an audio engine that was interrupted has this long to run again */
const BACK_MS = 2000;
/** the outputs are looked at with a tap when the last look is this old */
const LOOK_AGAIN_MS = 3000;
/** a microphone silenced by the system for this long is said to be (phones silence it for moments) */
const SILENT_MS = 3000;

/**
 * The background blur: wanted and working (`on`, by the app or by the system's own), on its way, or why it is not:
 * it could not start here (an old browser, no memory), or this device could not keep up with it.
 */
export type BlurState = 'off' | 'starting' | 'on' | 'failed' | 'slow';

/** No microphone, and why (`gone`: as in the state above). */
interface NoMic {
  why: MediaProblem;
  gone: boolean;
}

/** Firefox's audio thread is told at its next step what was closed and opened meanwhile. Both in one step, and it goes on
 * with what it has, late as it is: until some steps have gone by (a few hundredths of a second). */
async function letGo(): Promise<void> {
  const { ctx } = engine;
  const until = performance.now() + 300;
  let last = ctx?.currentTime;
  for (let steps = 0; steps < 3 && performance.now() < until;) {
    await new Promise((r) => setTimeout(r, 20));
    if (ctx?.currentTime !== last) steps++;
    last = ctx?.currentTime;
  }
}

/** The microphone alone, or the reason why not. */
async function openMicrophone(asked: Capture, id: string): Promise<OpenMic | NoMic> {
  const get = async (deviceId: string): Promise<OpenMic> => {
    const s = await navigator.mediaDevices.getUserMedia({
      audio: audioConstraints(asked.mode, deviceId || undefined, asked.echo),
    });
    return opened(s.getAudioTracks()[0], asked, id, deviceId !== id);
  };
  try {
    return await get(id);
  } catch (e) {
    const why = problemOf(e);
    // a device that is gone: the default one instead. Only then: one that another app has is still the one chosen, and
    // the laptop's own microphone in its place would go unnoticed here, not by the others
    if (id && why === 'none') {
      try {
        return await get('');
      } catch (e2) {
        // (what keeps the other from opening is what keeps us without one: a phone slow to let go of its own is asked
        // again in a moment)
        return { why: problemOf(e2), gone: true };
      }
    }
    return { why, gone: why === 'none' };
  }
}

function opened(track: MediaStreamTrack, asked: Capture, id: string, fallback: boolean): OpenMic {
  track.contentHint = asked.mode === 'pure' ? 'music' : 'speech';
  // what the browser applied (newer ones say 'all' or 'remote-only' instead of true)
  const ec = track.getSettings().echoCancellation as boolean | string | undefined;
  return { track, asked, id, fallback, echo: ec === undefined ? asked.echo : ec !== false };
}

export class LocalMedia {
  /** the microphone and the camera: one state each, at any time */
  readonly mic = signal<MicState>({ is: 'off' });
  readonly cam = signal<CamState>({ is: 'off' });

  private readonly micNow = computed<OpenMic | null>(() => {
    const m = this.mic.value;
    return m.is === 'open' ? m.mic : m.is === 'opening' ? m.was : null;
  });
  /** the microphone itself (what is sent may be processed: sentAudio) */
  readonly audio = computed<MediaStreamTrack | null>(() => this.micNow.value?.track ?? null);
  /** sound mode of the current microphone track */
  readonly mode = computed<SoundMode>(() => this.micNow.value?.asked.mode ?? 'pure');
  /** how many channels the microphone has (null: none is open, or the browser does not say) */
  readonly channels = computed(() => channelsSaid(this.micNow.value?.track));
  /** why there is no microphone (once that is sure) */
  readonly audioProblem = computed<MediaProblem | null>(() => {
    const m = this.mic.value;
    return m.is === 'lost' && !m.again ? m.why : null;
  });
  /** it is open, and the system gives nothing of it: said on this screen */
  readonly micSilent = computed(() => this.mic.value.is === 'open' && this.mic.value.silent === 'here');
  readonly camSilent = computed(() => this.cam.value.is === 'open' && this.cam.value.silent === 'here');
  /** the same, and also while nobody looks at this page: what the others are shown */
  readonly micHeld = computed(() => this.mic.value.is === 'open' && this.mic.value.silent !== 'no');
  readonly camHeld = computed(() => this.cam.value.is === 'open' && this.cam.value.silent !== 'no');

  /** the camera itself (what is sent may have its background blurred: sentVideo) */
  readonly video = computed<MediaStreamTrack | null>(() => {
    const c = this.cam.value;
    return c.is === 'open' ? c.track : c.is === 'opening' ? c.was : null;
  });
  /** the camera is on, or on its way */
  readonly camOn = computed(() => this.cam.value.is === 'open' || this.cam.value.is === 'opening');
  readonly videoProblem = computed<MediaProblem | null>(() =>
    this.cam.value.is === 'lost' ? this.cam.value.why : null,
  );

  readonly extra = signal<ExtraState>({ is: 'off' });
  readonly extraTrack = computed<MediaStreamTrack | null>(() =>
    this.extra.value.is === 'off' ? null : this.extra.value.track,
  );
  /** what the camera sends (and the previews show): the camera itself, or with its background blurred */
  readonly sentVideo = signal<MediaStreamTrack | null>(null);
  readonly blur = signal<BlurState>('off');
  /** the shared screen's sound (a tab or the whole system, where the browser offers it) */
  readonly screenAudio = signal<MediaStreamTrack | null>(null);
  /** not muted by the person (whether or not there is a microphone) */
  readonly micOn = signal(true);
  /** the others hear it, or will as soon as it is open: not muted, and not lost */
  readonly micLive = computed(() => this.micOn.value && !this.audioProblem.value);
  /** the speakers' echo is cancelled in what is sent (by the engine, or by the browser) */
  readonly echo = signal(false);
  /** the others are heard in mono, for the canceller that takes their echo out (src/media/mic-plan.ts); without a
   * microphone, as it was with the last one */
  readonly mono = signal(false);
  /** the sound plays on headphones (no echo to cancel then): as the person said for this output, else as far as
   * its name tells (browsers do not say) */
  readonly headphones = signal(false);
  /** the sound outputs there are (none is known before permission) */
  readonly outputs = signal<MediaDeviceInfo[]>([]);
  private readonly wantedOutput = signal('');
  /** where everything plays: the output chosen in the app while it is there, else the system's default ('') */
  readonly output = computed(() => {
    const id = this.wantedOutput.value;
    return this.outputs.value.some((d) => d.deviceId === id) ? id : '';
  });
  /** the output in use, by name ('' before permission, and where nothing tells: src/media/output-name.ts) */
  readonly outputLabel = signal('');
  /** what the person said this output is, remembered by its name */
  knownOutput: (name: string) => Listening | undefined = () => undefined;
  rememberOutput: (name: string, is: Listening) => void = () => {};
  /** what they said of an output without a name: for this visit, and until something is unplugged */
  readonly answer = signal<Listening | null>(null);
  readonly facing = signal<'user' | 'environment'>('user');
  /** waiting for the browser's permission prompt (or the devices) to answer */
  readonly asking = signal(false);
  /** the microphone as sent: through the engine when it processes it */
  readonly sentAudio = signal<MediaStreamTrack | null>(null);

  /** what decides how the microphone is opened and processed (the engine's own state is read when needed) */
  private facts: Omit<MicFacts, 'engine' | 'telephone'> = {
    mode: 'pure',
    speakers: true,
    canceller: 'auto',
    level: true,
    playsHere: false,
  };
  private micId = '';
  private camId = '';
  /** the camera last used, still shown in the list while it is off */
  private lastCamId: string | undefined;
  private quality: VideoQuality = 'hd';
  /** counts stopAll: a microphone that opens after everything was released is closed again */
  private era = 0;
  /** counts what was asked of the camera (on, off, another one): only the latest counts when it opens */
  private camAsk = 0;
  /** when each opened last, and how many times in a row it ended at once */
  private readonly flaps = { mic: { at: 0, n: 0 }, cam: { at: 0, n: 0 } };
  /** the microphone is not tried again by itself after this attempt: it was already, or someone asked and waits for
   * the answer */
  private lastTry = false;
  private readonly silenceTimers: { mic?: ReturnType<typeof setTimeout>; cam?: ReturnType<typeof setTimeout> } = {};
  /** who listens to the microphone beside the lesson (the tuner), and the copy each has now */
  private readonly listeners = new Map<(track: MediaStreamTrack | null) => void, MediaStreamTrack | null>();
  private busy = Promise.resolve();
  /** the microphone is tried again by itself when this is over */
  private againTimer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    this.watchPermissions();
    this.watchDevices();
    // the engine started, stopped or cannot run here: who cancels the echo may change (src/media/mic-plan.ts)
    let ran = false;
    effect(() => {
      void engine.state.value;
      const back = engine.running.value && !ran;
      ran = engine.running.value;
      void this.settle();
      // (the sound is back after a call, taken with this page still in view: so is the microphone)
      if (back) this.retryLost('mic', ['busy', 'other']);
    });
    engine.onFailure = () => void this.settle();
    if (MAY_BE_LATE)
      effect(() => {
        if (this.mic.value.is !== 'open') return;
        const looks = setInterval(() => this.lookLate(), 1000);
        return () => clearInterval(looks);
      });
  }

  /** a track the peers should send now changed */
  onTrack: (slot: Slot, track: MediaStreamTrack | null) => void = () => {};

  get supported(): boolean {
    return !!navigator.mediaDevices?.getUserMedia;
  }

  /** Serialise device operations (a second request while one is pending would race). */
  private run<T>(fn: () => Promise<T>): Promise<T> {
    const p = this.busy.then(fn, fn);
    this.busy = p.then(
      () => {},
      () => {},
    );
    return p;
  }

  /** Ask for camera and microphone together (one permission prompt). What already works is kept. */
  start(opts: {
    mode: SoundMode;
    micId: string;
    camId: string;
    quality: VideoQuality;
    wantVideo: boolean;
  }): Promise<void> {
    const era = this.era;
    const ask = opts.wantVideo ? ++this.camAsk : this.camAsk;
    this.facts.mode = opts.mode;
    this.micId = opts.micId;
    this.camId = opts.camId;
    this.quality = opts.quality;
    const needMic = () => this.mic.peek().is !== 'open';
    const needCam = () => opts.wantVideo && ask === this.camAsk && this.cam.peek().is !== 'open';
    // said at once: the preview shows "starting", not "off"
    const still = (st: MicState | CamState) => st.is === 'off' || st.is === 'lost';
    if (still(this.mic.peek())) this.mic.value = { is: 'opening', was: null };
    if (opts.wantVideo && still(this.cam.peek())) this.cam.value = { is: 'opening', was: null };
    return this.run(async () => {
      if (era !== this.era) return;
      if (!this.supported) {
        const why = window.isSecureContext ? 'unsupported' : 'insecure';
        if (needMic()) this.mic.value = { is: 'lost', why, gone: false, again: false };
        if (needCam()) this.cam.value = { is: 'lost', why };
        return;
      }
      // headphones or speakers decide the echo cancelling (names are known when permission was given before)
      await this.checkOutput();
      const asked = capturePlan(this.allFacts());
      const wantMic = needMic();
      const wantCam = needCam();
      if (!wantMic && !wantCam) return;
      this.asking.value = true;
      let mic: OpenMic | NoMic | null = null;
      let cam: MediaStreamTrack | MediaProblem | null = null;
      this.ranBefore = engine.running.peek();
      try {
        const s = await navigator.mediaDevices.getUserMedia({
          audio: wantMic ? audioConstraints(asked.mode, opts.micId || undefined, asked.echo) : false,
          video: wantCam ? videoConstraints(opts.quality, opts.camId || undefined, this.facing.value) : false,
        });
        const a = s.getAudioTracks()[0];
        if (a) mic = opened(a, asked, opts.micId, false);
        cam = s.getVideoTracks()[0] ?? null;
      } catch {
        // a saved device that is gone, one kind missing or refused must not cost the other: each on its own
        if (wantMic) mic = await openMicrophone(asked, opts.micId);
        if (wantCam) cam = (await this.openCamera(opts.camId, true)).cam;
      }
      this.asking.value = false;
      // released or turned off while the browser was asking: closed again at once
      if (era === this.era && wantMic) this.setMic(mic ?? { why: 'none', gone: true });
      else if (mic && 'track' in mic) mic.track.stop();
      if (wantCam && ask === this.camAsk) this.setCam(cam ?? 'none');
      else if (cam && typeof cam !== 'string') cam.stop();
      if (era !== this.era) return;
      // device names are known once permission is given
      void this.checkOutput();
    });
  }

  // =========================================================================================== microphone

  private allFacts(): MicFacts {
    return { ...this.facts, telephone: telephoneEcho, engine: engine.state.peek() };
  }

  /**
   * Bring the microphone to what it should be now (src/media/mic-plan.ts). Nothing happens before it was asked for,
   * after it was released, or while it is lost (`reopen`: try again, whatever its state). Resolves to why the
   * microphone asked for is not the one in use, if so.
   */
  private settle(reopen = false): Promise<MediaProblem | null> {
    // (where no page may open one, asking again would only give a vaguer reason)
    const idle = (m: MicState) => m.is === 'off' || (m.is === 'lost' && !(reopen && this.supported));
    if (idle(this.mic.peek())) return Promise.resolve(null);
    const era = this.era;
    return this.run(async () => {
      const now = this.mic.peek();
      // (also when it was lost while this waited its turn: asking again at once gets the same answer)
      if (era !== this.era || idle(now)) return null;
      const facts = this.allFacts();
      // (the browser's echo cancelling stands in until it is here)
      if (facts.engine === 'loading' && appCancels(facts)) void engine.load();
      const asked = capturePlan(facts);
      const cur = now.is === 'open' ? now.mic : null;
      const dead = !cur || cur.track.readyState !== 'live';
      // (while another app is in front, phones and Safari would make the new request wait until the person is back:
      // the others go on hearing the one there is, watchDevices sees to it then)
      const later = !dead && !reopen && document.hidden && ONE_CAPTURE;
      const other = !!cur && !later && (cur.asked.mode !== asked.mode || cur.asked.echo !== asked.echo);
      if (!reopen && !dead && !other && cur.id === this.micId) {
        this.emitAudio();
        return null;
      }
      // Other processing: close the microphone first. While it is open, a browser may hand the new request the
      // same capture, with the old processing (no echo cancelling), and phones capture once at a time. One that the
      // system has silenced would be handed out silent again, too.
      if (cur && (other || (now.is === 'open' && now.silent !== 'no'))) this.close(cur);
      return this.open(cur);
    });
  }

  /** (In the queue.) Open the microphone as it should be now, in place of `was`. */
  private async open(was: OpenMic | null): Promise<MediaProblem | null> {
    const era = this.era;
    this.mic.value = { is: 'opening', was };
    if (MAY_BE_LATE && was?.track.readyState === 'ended') await letGo();
    if (era !== this.era) return null;
    this.ranBefore = engine.running.peek();
    const next = await openMicrophone(capturePlan(this.allFacts()), this.micId);
    if (era !== this.era) {
      if ('track' in next) next.track.stop();
      return null;
    }
    // another microphone could not open: the one in use stays, if it still runs
    if ('why' in next && was?.track.readyState === 'live') {
      this.micId = was.id;
      this.lastTry = false;
      this.mic.value = { is: 'open', mic: was, silent: 'no' };
      this.lookSilent('mic');
      // (someone may have begun to listen meanwhile: the tuner)
      this.handOut();
      return next.why;
    }
    this.setMic(next);
    return 'why' in next ? next.why : null;
  }

  /**
   * `what` opens the microphone for itself, with no processing at all (the sound check). Where there is only one
   * capture for everybody, the lesson's microphone is closed meanwhile if the browser cancels echo in it, or neither
   * would have what it asked for; and opened again afterwards, whatever happened. So it is where it may be late: opened
   * beside it, the other one is as late, and what is measured with it would be wrong for good.
   */
  async apart<T>(what: () => Promise<T>): Promise<T> {
    if (!ONE_CAPTURE && !MAY_BE_LATE) return what();
    const era = this.era;
    return this.run(async () => {
      if (era !== this.era) throw new Error('the lesson is over');
      const now = this.mic.peek();
      if (now.is !== 'open' || !(now.mic.echo || MAY_BE_LATE)) return what();
      this.close(now.mic);
      this.mic.value = { is: 'opening', was: now.mic };
      try {
        if (MAY_BE_LATE) await letGo();
        return await what();
      } finally {
        if (era === this.era) await this.open(now.mic);
      }
    });
  }

  private readonly late = new LateMic();
  /** the sound ran already when the microphone was asked for, the last time */
  private ranBefore = false;

  /** Once a second, from the moment it is open: is the microphone late (src/media/late-mic.ts)? Then it is opened again, and
   * closed first: beside the old one, the new one would be as late. */
  private lookLate(): void {
    const now = this.mic.peek();
    const { ctx } = engine;
    const mic = now.is === 'open' && ctx?.state === 'running' ? now.mic : null;
    if (!this.late.look(mic, (ctx?.currentTime ?? 0) * 1000, performance.now()) || !mic) return;
    log(`the microphone is late: opened again${this.late.sleeps ? ', with the sound output kept awake' : ''}`);
    void this.run(async () => {
      if (this.late.sleeps) await engine.keepAwake();
      const m = this.mic.peek();
      // (over, or opened again for something else meanwhile)
      if (m.is !== 'open' || m.mic !== mic) return;
      this.close(mic);
      await this.open(mic);
    });
  }

  /** Close a microphone, with every copy of it (the level's frame path holds one, the tuner another): one still open
   * keeps the capture, and its processing, for whoever opens the microphone next. */
  private close(m: OpenMic): void {
    engine.release();
    this.takeBack();
    m.track.stop();
  }

  /** `flapped`: it opens, and ends at once each time: trying again by itself would never end. */
  private setMic(m: OpenMic | NoMic, flapped = false): void {
    const old = this.micNow.peek();
    if ('why' in m) {
      if (old) this.close(old);
      // (a headset that comes or goes changes the devices several times: what is tried at each of them does not use up
      // the try that is still to come)
      const again = (m.why === 'busy' || m.why === 'other') && (!this.lastTry || !!this.againTimer) && !flapped;
      this.mic.value = { is: 'lost', ...m, again };
      this.echo.value = false;
      this.emitAudio();
      if (!again || this.againTimer) return;
      this.lastTry = true;
      this.againTimer = setTimeout(() => {
        this.againTimer = null;
        const now = this.mic.peek();
        // (in the background it would be refused; back on the page, it is tried anyway: watchDevices)
        if (now.is === 'lost' && now.again && !document.hidden) void this.settle(true);
      }, AGAIN_MS);
      return;
    }
    if (m.track.readyState !== 'live') return this.setMic({ why: 'busy', gone: false });
    this.lastTry = false;
    m.track.enabled = this.micOn.peek();
    this.echo.value = m.echo;
    this.flaps.mic.at = Date.now();
    m.track.addEventListener('ended', () => {
      // unplugged, or taken by the system: open it again (the default one when it is gone)
      if (this.audio.peek() !== m.track) return;
      if (this.flapping('mic')) this.setMic({ why: 'busy', gone: false }, true);
      else void this.settle();
    });
    for (const e of ['mute', 'unmute']) m.track.addEventListener(e, () => this.lookSilent('mic'));
    this.takeBack();
    if (MAY_BE_LATE) this.late.opened(m, performance.now(), this.ranBefore);
    this.mic.value = { is: 'open', mic: m, silent: 'no' };
    this.lookSilent('mic');
    this.handOut();
    this.emitAudio();
    if (old && old !== m) old.track.stop();
    // what decides may have changed while it opened (the engine started, headphones were plugged in)
    void this.settle();
  }

  /** Use this microphone ('' = the system's default). One that cannot be had leaves the present one in use, if there
   * is one: resolves to the reason then, else to null. */
  setMicrophone(id: string): Promise<MediaProblem | null> {
    this.micId = id;
    this.flaps.mic.n = 0;
    this.lastTry = true;
    return this.settle(true);
  }

  /** Open the microphone again: it was lost, or gives nothing. */
  async retryMicrophone(): Promise<void> {
    await this.setMicrophone(this.micId);
  }

  /** Does the system give nothing of the microphone, or of the camera (`Silence`)? The browser knows (`muted`). With the
   * page in view it is so once it has lasted: phones do it for moments. */
  private lookSilent(what: 'mic' | 'cam'): void {
    clearTimeout(this.silenceTimers[what]);
    const now = this[what].peek();
    if (now.is !== 'open') return;
    const track = 'mic' in now ? now.mic.track : now.track;
    const is = (silent: Silence) => {
      const [mic, cam] = [this.mic.peek(), this.cam.peek()];
      if (what === 'mic' && mic.is === 'open' && mic.silent !== silent) this.mic.value = { ...mic, silent };
      if (what === 'cam' && cam.is === 'open' && cam.silent !== silent) this.cam.value = { ...cam, silent };
    };
    if (!track.muted) is('no');
    else if (now.silent === 'here') return;
    else if (document.hidden) is('away');
    else this.silenceTimers[what] = setTimeout(() => track.muted && !document.hidden && is('here'), SILENT_MS);
  }

  /**
   * The microphone for something here that listens to it beside the lesson (the tuner): `use` is given a copy, which
   * runs while muted too (nothing of it is sent), and another each time the microphone is opened anew; null when
   * there is none. The copies are kept here because each of them holds the capture open (`close`). Returns how to stop.
   */
  listen(use: (track: MediaStreamTrack | null) => void): () => void {
    this.listeners.set(use, null);
    this.handOut();
    return () => {
      this.listeners.get(use)?.stop();
      this.listeners.delete(use);
    };
  }

  private handOut(): void {
    const m = this.mic.peek();
    if (m.is !== 'open') return;
    for (const [use, has] of this.listeners) {
      if (has) continue;
      const copy = m.mic.track.clone();
      copy.enabled = true;
      this.listeners.set(use, copy);
      use(copy);
    }
  }

  private takeBack(): void {
    for (const [use, has] of this.listeners) {
      if (!has) continue;
      has.stop();
      this.listeners.set(use, null);
      use(null);
    }
  }

  private async change(patch: Partial<typeof this.facts>): Promise<void> {
    this.facts = { ...this.facts, ...patch };
    await this.settle();
  }

  /** The sound mode asked for last (the microphone may still be on its way to it: `mode` is the one it has). */
  get modeAsked(): SoundMode {
    return this.facts.mode;
  }

  setSoundMode(mode: SoundMode): Promise<void> {
    return this.change({ mode });
  }

  /** The sound plays on speakers (its echo is cancelled in pure sound) or on headphones. */
  setSpeakers(on: boolean): Promise<void> {
    return this.change({ speakers: on });
  }

  /** Which echo canceller in pure sound. */
  setCanceller(c: Canceller): Promise<void> {
    return this.change({ canceller: c });
  }

  /** The automatic level for music, in pure sound. */
  setAutoLevel(on: boolean): Promise<void> {
    return this.change({ level: on });
  }

  /** A backing track or the metronome plays here: on speakers, its echo is taken out of what is sent. */
  setPlaysHere(on: boolean): Promise<void> {
    if (on) engine.ensure();
    return this.change({ playsHere: on });
  }

  /** Hand the peers the microphone as it should be sent now: at once, whatever is still being loaded for it. */
  private emitAudio(): void {
    const m = this.micNow.peek();
    let out = m?.track ?? null;
    if (m) {
      const facts = { ...this.allFacts(), mode: m.asked.mode };
      const want = chainPlan(facts, m.echo);
      this.mono.value = monoHere(facts, m.echo);
      engine.playInMono(this.mono.value);
      try {
        out = engine.process(m.track, want);
      } catch (e) {
        console.warn('[sonora] microphone processing failed', e);
      }
      this.echo.value = m.echo || (want.voices && out !== m.track && engine.cancelling);
    }
    const before = this.sentAudio.peek();
    this.sentAudio.value = out;
    this.applyMute();
    if (out !== before) this.onTrack('audio', out);
  }

  /** From any tap: wake the audio engine, if the microphone needs it (browsers start sound only then). */
  unlockAudio(): void {
    const m = this.micNow.peek();
    const f = this.allFacts();
    const want = m && chainPlan(f, m.echo);
    // (on a phone, the browser's echo cancelling stands in until this tap: src/media/mic-plan.ts)
    const waits = !!m && appCancels(f);
    if (engine.ctx || waits || (want && (want.voices || want.own || want.level))) engine.ensure();
  }

  /** Mute, or not. Unmuted without a microphone (it was lost), it is asked for again: over once that is answered. */
  async setMicOn(on: boolean): Promise<void> {
    this.micOn.value = on;
    this.applyMute();
    if (on && this.mic.peek().is === 'lost') await this.retryMicrophone();
  }

  /**
   * Mute silences what is sent. When it is processed (level, canceller), the microphone itself keeps running into
   * the processing: the canceller keeps what it learned of the room, and the level its gain; and no copy of a
   * disabled microphone is left behind (a copy made while muted stayed silent after Unmute). Unprocessed, the
   * microphone itself is turned off.
   */
  private applyMute(): void {
    const on = this.micOn.peek();
    const raw = this.audio.peek();
    const sent = this.sentAudio.peek();
    const processed = !!sent && sent !== raw;
    if (raw) raw.enabled = processed ? true : on;
    if (processed) sent!.enabled = on;
  }

  // =========================================================================================== output

  /** The output chosen in the app ('' = the system's default). */
  setSpeaker(id: string): Promise<void> {
    this.wantedOutput.value = id;
    return this.checkOutput();
  }

  private outputLook = 0;
  private lookedAt = -Infinity;
  /** the way the sound took at the last look, as far as the browser tells (a line for each device it may be) */
  private way: string[] = [];
  /** the browser named the devices at the last look: it does once permission is given */
  private named = false;
  /** what the person has just said it is, for the next look: what was plugged in a moment ago may not be known yet */
  private said: Listening | null = null;

  /** The person says what the sound plays on. */
  sayOutput(is: Listening): void {
    this.said = is;
    this.headphones.value = is === 'headphones';
    void this.checkOutput();
  }

  /** From any tap: Chrome on Android tells nobody before version 145 that headphones were plugged in or pulled out. */
  lookAtOutput(): void {
    if (os === 'android' && performance.now() - this.lookedAt > LOOK_AGAIN_MS) void this.checkOutput();
  }

  /** Which outputs there are, and are those headphones? (Again after permission, a device plugged in or out.) */
  async checkOutput(): Promise<void> {
    const look = ++this.outputLook;
    this.lookedAt = performance.now();
    const { mics, speakers } = await listDevices();
    // (a later look has the later answer, whichever arrives first)
    if (look !== this.outputLook) return;
    this.outputs.value = speakers;
    const chosen = speakers.find((d) => d.deviceId === this.output.peek());
    const system = speakers.find((d) => d.deviceId === 'default');
    const out = chosen ?? system ?? speakers[0];
    // headphones pulled out: the echo is there from one moment to the next, and the app's canceller has just learned
    // that there is none. (Chrome names the system's output, "Default - MacBook Speakers": a webcam's microphone, plugged
    // in, changes nothing. Where no name says which output it is, as on a phone, any other device may have brought it,
    // as a headset's microphone does)
    const known = chosen || (system?.label.includes(' - ') && system);
    const way = (known ? [known] : [...mics, ...speakers]).map((d) => `${d.deviceId} ${d.label}`);
    const before = this.way;
    this.way = way;
    const gone = before.some((d) => !way.includes(d));
    if (before.length && (gone || way.length > before.length)) engine.anotherWay();
    const wasNamed = this.named;
    this.named = [...mics, ...speakers].some((d) => d.label);
    const name = outputName(out, mics);
    // (said before permission, when no output had a name: it was of this one)
    const said = this.said ?? (wasNamed ? null : this.answer.peek());
    this.said = null;
    if (name && said) this.rememberOutput(name, said);
    // what is gone may have been the headphones
    if (name || (wasNamed && gone)) this.answer.value = null;
    if (!name && said) this.answer.value = said;
    this.outputLabel.value = name;
    const told = name ? this.knownOutput(name) : this.answer.peek();
    this.headphones.value = told ? told === 'headphones' : looksLikeHeadphones(out?.label ?? '');
  }

  // =========================================================================================== back again

  /**
   * Allowed afterwards (from the address bar, after a refusal): the microphone and camera start at once, in the
   * lobby or in the lesson, without reloading. The camera only if it is wanted (not turned off by hand).
   */
  private watchPermissions(): void {
    if (typeof navigator === 'undefined' || !navigator.permissions?.query) return;
    for (const name of ['microphone', 'camera'] as PermissionName[]) {
      void navigator.permissions
        .query({ name })
        .then((st) => {
          st.addEventListener('change', () => {
            if (st.state === 'granted') this.retryLost(name === 'microphone' ? 'mic' : 'cam', ['denied', 'other']);
          });
        })
        .catch(() => {
          // a browser that cannot tell (Firefox for the camera): a Retry button stays in the lobby
        });
    }
  }

  /** A device plugged in, or the page looked at again (a phone call over): what was lost for want of it comes back,
   * and a microphone that stood in for a missing one gives way to it. */
  private watchDevices(): void {
    if (typeof navigator === 'undefined' || typeof document === 'undefined') return;
    const again = () => {
      this.lookSilent('mic');
      this.lookSilent('cam');
      if (document.hidden) return;
      this.retryLost('mic', ['none', 'busy', 'system', 'other']);
      this.retryLost('cam', ['none', 'busy', 'system', 'other']);
      // (what was put off while it was hidden; an interrupted engine runs again in a moment: opening the microphone
      // for the browser's echo cancelling, and again for the app's, would only cut the sound twice)
      setTimeout(() => void this.settle(), BACK_MS);
    };
    document.addEventListener('visibilitychange', again);
    // Back from the system's settings, whose window may not have hidden this page. Not at once: the click that brings the
    // page to the front may be on the red button, which then turns on what is off, not off what is being opened.
    window.addEventListener('focus', () =>
      setTimeout(() => {
        this.retryLost('mic', ['system']);
        this.retryLost('cam', ['system']);
      }, PRESSED_MS),
    );
    navigator.mediaDevices?.addEventListener?.('devicechange', () => {
      again();
      void this.lookForOurs();
    });
  }

  /** The microphone chosen, not there when it was asked for, may be plugged in now. Looked at in the queue: what is
   * being opened at this moment may be the one that stands in for it (a loose cable, back within the second). */
  private async lookForOurs(): Promise<void> {
    await this.run(async () => {});
    const missing = () => {
      const m = this.mic.peek();
      return m.is === 'open' ? m.mic.fallback : m.is === 'lost' && m.gone;
    };
    if (!missing()) return;
    const { mics } = await listDevices();
    if (missing() && mics.some((d) => d.deviceId === this.micId)) void this.settle(true);
  }

  /** It opened and ended at once, for the third time in a row: not to be had now (never an endless loop). */
  private flapping(what: 'mic' | 'cam'): boolean {
    const f = this.flaps[what];
    f.n = Date.now() - f.at < 1000 ? f.n + 1 : 0;
    return f.n >= 3;
  }

  private retryLost(what: 'mic' | 'cam', why: MediaProblem[]): void {
    const st = this[what].peek();
    if (st.is !== 'lost' || !why.includes(st.why)) return;
    void (what === 'mic' ? this.settle(true) : this.setCamOn(true));
  }

  // =========================================================================================== camera

  /** The camera `id` (or, `orAny`, another one), and why it is not the one asked for. */
  private async openCamera(
    id: string,
    orAny = false,
  ): Promise<{ cam: MediaStreamTrack | MediaProblem; why: MediaProblem | null }> {
    if (!this.supported) {
      const why = window.isSecureContext ? 'unsupported' : 'insecure';
      return { cam: why, why };
    }
    const get = async (deviceId: string) =>
      (
        await navigator.mediaDevices.getUserMedia({
          video: videoConstraints(this.quality, deviceId || undefined, this.facing.peek()),
        })
      ).getVideoTracks()[0];
    try {
      return { cam: await get(id), why: null };
    } catch (e) {
      const why = problemOf(e);
      if (orAny && id && why !== 'denied') {
        try {
          return { cam: await get(''), why };
        } catch {
          // the first problem is the one to tell
        }
      }
      return { cam: why, why };
    }
  }

  private setCam(c: MediaStreamTrack | MediaProblem): void {
    const old = this.video.peek();
    if (typeof c === 'string') {
      old?.stop();
      this.cam.value = { is: 'lost', why: c };
      void this.emitVideo(null);
      return;
    }
    if (c.readyState !== 'live') return this.setCam('busy');
    c.contentHint = 'motion';
    this.flaps.cam.at = Date.now();
    c.addEventListener('ended', () => {
      // unplugged, or taken by the system: open it again, or whichever camera is there
      if (this.video.peek() !== c || this.cam.peek().is !== 'open') return;
      if (this.flapping('cam')) this.setCam('busy');
      else void this.reopenCamera();
    });
    for (const e of ['mute', 'unmute']) c.addEventListener(e, () => this.lookSilent('cam'));
    this.cam.value = { is: 'open', track: c, silent: 'no' };
    this.lookSilent('cam');
    const { deviceId, facingMode } = c.getSettings();
    this.lastCamId = deviceId;
    // the front one or the back one, as the camera says (it may have been chosen by its name)
    if (facingMode === 'user' || facingMode === 'environment') this.facing.value = facingMode;
    else if (this.camId) this.facing.value = 'user';
    void this.emitVideo(c);
    if (old && old !== c) old.stop();
  }

  /** Open the camera (again): another one, another quality. Resolves to why the one asked for is not in use, if so. */
  private reopenCamera(): Promise<MediaProblem | null> {
    const ask = ++this.camAsk;
    return this.run(async () => {
      if (ask !== this.camAsk) return null;
      // release the current camera first: phones cannot open two at once
      const old = this.video.peek();
      old?.stop();
      this.cam.value = { is: 'opening', was: old };
      const { cam, why } = await this.openCamera(this.camId, true);
      if (ask === this.camAsk) {
        this.setCam(cam);
        return why;
      }
      // turned off, or another one asked for, while it opened
      if (typeof cam !== 'string') cam.stop();
      return null;
    });
  }

  /** Use this camera, or this quality (at the next start, while the camera is off). Resolves to why the camera asked
   * for is not in use, if so. */
  restartVideo(camId = this.camId, quality = this.quality): Promise<MediaProblem | null> {
    // (the one chosen is the one shown, also before it has been opened)
    if (camId && camId !== this.lastCamId) this.lastCamId = undefined;
    this.camId = camId;
    this.quality = quality;
    // (one that could not be had is asked for again: it may be the other one that is free)
    return this.cam.peek().is === 'off' ? Promise.resolve(null) : this.reopenCamera();
  }

  /** Camera off releases the camera (its light goes off) at once; on opens it again. */
  async setCamOn(on: boolean): Promise<void> {
    if (on === this.camOn.peek()) return;
    if (on) {
      this.cam.value = { is: 'opening', was: null };
      await this.reopenCamera();
      return;
    }
    this.camAsk++;
    this.video.peek()?.stop();
    this.cam.value = { is: 'off' };
    await this.emitVideo(null);
  }

  /** Front / back camera on phones and tablets. */
  async flipCamera(): Promise<void> {
    this.facing.value = this.facing.peek() === 'user' ? 'environment' : 'user';
    await this.restartVideo('');
  }

  get canShareScreen(): boolean {
    return (
      !!navigator.mediaDevices &&
      'getDisplayMedia' in navigator.mediaDevices &&
      !/Android|iPhone|iPad/i.test(navigator.userAgent)
    );
  }

  /**
   * Share a screen, a window or a tab (sheet music, a score editor) on the extra video slot, with its sound when the browser offers it (Chrome: a tab's sound, or the
   * whole system's on Windows; the person ticks "Share audio"). The sound goes out on its own stereo channel, with
   * none of the microphone's processing. Here, a tab's own playback is silenced and the sound played through the
   * audio engine instead: the echo canceller then knows it, and on speakers it does not go out a second time
   * through the microphone.
   */
  async shareScreen(): Promise<'shared' | 'cancelled' | 'failed'> {
    const era = this.era;
    try {
      const s = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: 15, max: 30 } },
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
          channelCount: 2,
          suppressLocalAudioPlayback: true,
          // (everything the computer plays, but not this page: the others would hear themselves come back)
          restrictOwnAudio: true,
        } as MediaTrackConstraints,
        // offered first: a tab with its sound (a video, a recording)
        ...({ preferCurrentTab: false, systemAudio: 'include', selfBrowserSurface: 'exclude' } as object),
      } as DisplayMediaStreamOptions);
      if (era !== this.era) {
        // the lesson was left while the browser was asking which screen
        for (const x of s.getTracks()) x.stop();
        return 'cancelled';
      }
      const t = s.getVideoTracks()[0];
      t.contentHint = 'detail';
      this.setExtra({ is: 'screen', track: t });
      const a = s.getAudioTracks()[0] ?? null;
      if (a) a.contentHint = 'music';
      this.setScreenAudio(a);
      return 'shared';
    } catch (e) {
      // (closing the browser's list of screens is "not allowed" too, unless it is the system that does not)
      const why = problemOf(e);
      return era !== this.era || why === 'denied' ? 'cancelled' : 'failed';
    }
  }

  private screenPlay: { src: MediaStreamAudioSourceNode } | null = null;

  /** The shared screen's sound plays through the engine here (a tab's), not by itself (a whole screen's). */
  get screenThroughEngine(): boolean {
    return !!this.screenPlay;
  }

  private setScreenAudio(a: MediaStreamTrack | null): void {
    const old = this.screenAudio.peek();
    if (this.screenPlay) {
      this.screenPlay.src.disconnect();
      this.screenPlay = null;
    }
    if (a) this.playScreen(a);
    // (after that: a recording takes it from the engine or from here, not from both)
    this.screenAudio.value = a;
    this.onTrack('screenAudio', a);
    if (old && old !== a) old.stop();
    a?.addEventListener('ended', () => {
      if (this.screenAudio.peek() === a) this.setScreenAudio(null);
    });
  }

  /** A tab whose own playback the browser silenced is heard here through the engine (and known to the echo canceller,
   * and in a recording); a whole screen's sound is already heard as it is. */
  private playScreen(a: MediaStreamTrack): void {
    const st = a.getSettings() as MediaTrackSettings & {
      suppressLocalAudioPlayback?: boolean;
      displaySurface?: string;
    };
    const ctx = engine.ensure();
    if (!st.suppressLocalAudioPlayback || !ctx || !engine.trackBus) return;
    const src = ctx.createMediaStreamSource(new MediaStream([a]));
    src.connect(engine.trackBus);
    this.screenPlay = { src };
  }

  private blurWanted = false;
  private blurred: Blurred | null = null;
  private videoGen = 0;

  /** Send the camera's picture (or nothing), with its background blurred when asked. */
  private async emitVideo(t: MediaStreamTrack | null): Promise<void> {
    const gen = ++this.videoGen;
    const send = (track: MediaStreamTrack | null, blurred: Blurred | null) => {
      const old = this.blurred;
      this.blurred = blurred;
      this.sentVideo.value = track;
      this.onTrack('video', track);
      if (old !== blurred) old?.stop();
    };
    if (!t || !this.blurWanted) {
      send(t, null);
      if (!this.blurWanted && this.blur.peek() !== 'slow') this.blur.value = 'off';
      if (t && systemBlur(t)) await setSystemBlur(t, false);
      return;
    }
    // the system's own blur, where the camera offers it: nothing to do here
    if (systemBlur(t) && (await setSystemBlur(t, true))) {
      if (gen !== this.videoGen) return;
      send(t, null);
      this.blur.value = 'on';
      return;
    }
    if (gen !== this.videoGen) return;
    this.blur.value = 'starting';
    let b: Blurred | null = null;
    try {
      b = await Blurred.create(t);
    } catch (e) {
      console.warn('[sonora] background blur unavailable', e);
    }
    if (gen !== this.videoGen) return b?.stop();
    if (!b) {
      send(t, null);
      this.blur.value = 'failed';
      return;
    }
    b.onTooSlow = () => {
      if (this.blurred !== b) return;
      this.blurWanted = false;
      this.blur.value = 'slow';
      void this.emitVideo(this.video.peek());
    };
    send(b.track, b);
    this.blur.value = 'on';
  }

  /** Blur the background, or not. Asked again after it was too slow or failed: another try. */
  setBlur(on: boolean): void {
    if (on === this.blurWanted) return;
    this.blurWanted = on;
    void this.emitVideo(this.video.peek());
  }

  /** A phone used as a camera: the back camera, no microphone. */
  async startCameraOnly(quality: VideoQuality): Promise<boolean> {
    this.facing.value = 'environment';
    this.micOn.value = false;
    this.quality = quality;
    this.camId = '';
    await this.reopenCamera();
    return this.cam.peek().is === 'open';
  }

  /** A second camera (e.g. a webcam above the keyboard) on the extra video slot. Resolves to why not, if so. */
  async addCamera(deviceId: string): Promise<MediaProblem | null> {
    const era = this.era;
    try {
      const s = await navigator.mediaDevices.getUserMedia({ video: videoConstraints(this.quality, deviceId) });
      const t = s.getVideoTracks()[0];
      if (era !== this.era) {
        t.stop();
        return null;
      }
      t.contentHint = 'motion';
      this.setExtra({ is: 'camera', track: t });
      return null;
    } catch (e) {
      return problemOf(e);
    }
  }

  private setExtra(next: ExtraState): void {
    const old = this.extraTrack.peek();
    // a screen's sound ends with that screen
    if (this.screenAudio.peek()) this.setScreenAudio(null);
    this.extra.value = next;
    const t = this.extraTrack.peek();
    t?.addEventListener('ended', () => {
      if (this.extraTrack.peek() === t) this.stopExtra();
    });
    this.onTrack('extra', t);
    old?.stop();
  }

  stopExtra(): void {
    this.setExtra({ is: 'off' });
  }

  get cameraId(): string {
    return this.video.value?.getSettings().deviceId ?? this.lastCamId ?? this.camId;
  }

  get microphoneId(): string {
    return this.audio.value?.getSettings().deviceId ?? this.micId;
  }

  /** Release everything (the lesson is over): a device still opening is closed as soon as it opens. */
  stopAll(): void {
    this.era++;
    this.camAsk++;
    const mic = this.micNow.peek();
    if (mic) this.close(mic);
    this.video.peek()?.stop();
    this.mic.value = { is: 'off' };
    // (lost in this lesson says nothing of the next)
    this.lastTry = false;
    this.cam.value = { is: 'off' };
    this.sentAudio.value = null;
    this.echo.value = false;
    void this.emitVideo(null);
    this.stopExtra();
  }
}

export interface DeviceLists {
  mics: MediaDeviceInfo[];
  cams: MediaDeviceInfo[];
  speakers: MediaDeviceInfo[];
}

export async function listDevices(): Promise<DeviceLists> {
  try {
    const all = await navigator.mediaDevices.enumerateDevices();
    const real = (d: MediaDeviceInfo) => d.deviceId && d.deviceId !== 'communications';
    return {
      mics: all.filter((d) => d.kind === 'audioinput' && real(d)),
      cams: all.filter((d) => d.kind === 'videoinput' && real(d)),
      speakers: all.filter((d) => d.kind === 'audiooutput' && real(d)),
    };
  } catch {
    return { mics: [], cams: [], speakers: [] };
  }
}

/**
 * Can everything this page plays be sent to another output device: the others' voices (audio elements) and the
 * audio engine (the backing track, the metronome, the piano) alike? Chromium only: Firefox and Safari can move
 * an audio element but not an audio context, and a choice there would split the sound between two devices (the
 * voices on the chosen one, the track and clicks on the system's). Played through an element of its own instead,
 * the engine's sound reaches the other device late, by a delay the browser does not report and that grows with
 * time (measured in Firefox): the track and clicks would no longer be in time with the voices. There, everything
 * plays on the system's output, chosen in the system's sound settings.
 */
export const canPickSpeaker =
  typeof HTMLMediaElement !== 'undefined' &&
  'setSinkId' in HTMLMediaElement.prototype &&
  typeof AudioContext !== 'undefined' &&
  'setSinkId' in AudioContext.prototype;

/** The output chosen in the app, where it can be ('' = the system's). */
export const chosenSpeaker = (id: string): string => (canPickSpeaker ? id : '');
