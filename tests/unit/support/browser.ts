// What a browser gives a page, as little of it as src/app/session.ts and what it uses need to run in Node: a window
// and a document with events, an address, storage, a microphone and a camera that are allowed, the screen's lock.
// Every page (pages.ts) has its own: `document` means the one of the page whose code is running.
//
// Nothing here makes a sound: audio elements only say whether they play and where, and there is no AudioContext
// unless a tab is given one (audio.ts; the engine and the built-in piano are silent otherwise, as in a browser that
// refuses one). What people hear is tested in real browsers.
//
// The devices are the tab's (`mics`, `outputs`, with plug() and unplug()), and so are the browser's ways: sound only
// after a tap, one capture of a microphone for everybody who opens it (phones).

import { vi } from 'vitest';
import type { FakeContext } from './audio.ts';
import { outside, pageHere, type Page } from './pages.ts';

class Element extends EventTarget {
  style: Record<string, string> = {};
  children: unknown[] = [];
  hidden = false;
  muted = false;
  /** (audio) it does not play: not started, or paused by the page or by the system */
  paused = true;
  sinkId = '';
  private source: unknown = null;
  constructor(
    private tab: Tab,
    readonly tag = 'div',
  ) {
    super();
  }
  setAttribute(): void {}
  appendChild<T>(c: T): T {
    this.children.push(c);
    return c;
  }
  remove(): void {}
  get srcObject(): unknown {
    return this.source;
  }
  set srcObject(s: unknown) {
    this.source = s;
    this.paused = true;
  }
  async play(): Promise<void> {
    if (this.tab.wantsTap && !this.muted) throw new DOMException('a tap first', 'NotAllowedError');
    this.paused = false;
    this.dispatchEvent(new Event('playing'));
  }
  pause(): void {
    if (this.paused) return;
    this.paused = true;
    this.dispatchEvent(new Event('pause'));
  }
  /** (undefined in a browser that cannot: Safari on a phone) */
  get setSinkId(): ((id: string) => Promise<void>) | undefined {
    return this.tab.moves === 'never' ? undefined : (id) => this.move(id);
  }
  private async move(id: string): Promise<void> {
    this.tab.moved++;
    if (this.tab.moves === 'refused') throw new DOMException('not allowed', 'NotAllowedError');
    if (id && !this.tab.outputs.some((d) => d.deviceId === id))
      throw new DOMException('no such output', 'NotFoundError');
    this.sinkId = id;
  }
  getContext(): null {
    return null;
  }
}

export class Track extends EventTarget {
  enabled = true;
  muted = false;
  contentHint = '';
  readyState: 'live' | 'ended' = 'live';
  constructor(
    readonly kind: string,
    readonly label = kind,
    readonly settings: MediaTrackSettings = {},
    private tab?: Tab,
  ) {
    super();
    tab?.tracks.push(this);
  }
  stop(): void {
    if (this.readyState === 'ended') return;
    this.readyState = 'ended';
    if (this.tab && this.kind === 'audio') this.tab.closedAt = Date.now();
  }
  /** The system took it, or it was unplugged: the page is told. */
  end(): void {
    if (this.readyState === 'ended') return;
    this.stop();
    this.dispatchEvent(new Event('ended'));
  }
  /** The system silences it (a call, a mute key), or gives it back. */
  silence(on: boolean): void {
    this.muted = on;
    this.dispatchEvent(new Event(on ? 'mute' : 'unmute'));
  }
  clone(): Track {
    return new Track(this.kind, this.label, this.settings, this.tab);
  }
  getSettings(): MediaTrackSettings {
    const usual = this.kind === 'audio' ? { channelCount: 1, sampleRate: 48_000 } : { width: 640, height: 480 };
    return { ...usual, ...this.settings };
  }
  getCapabilities(): object {
    return {};
  }
  async applyConstraints(): Promise<void> {}
}

class Stream extends EventTarget {
  constructor(private tracks: Track[] = []) {
    super();
  }
  addTrack(t: Track): void {
    this.tracks.push(t);
  }
  getTracks(): Track[] {
    return [...this.tracks];
  }
  getAudioTracks(): Track[] {
    return this.tracks.filter((t) => t.kind === 'audio');
  }
  getVideoTracks(): Track[] {
    return this.tracks.filter((t) => t.kind === 'video');
  }
}

/** What stays in the browser: `Storage` with the methods the app uses. */
class Kept {
  private values = new Map<string, string>();
  getItem(k: string): string | null {
    return this.values.get(k) ?? null;
  }
  setItem(k: string, v: string): void {
    this.values.set(k, String(v));
  }
  removeItem(k: string): void {
    this.values.delete(k);
  }
}

/** One tab: it outlives the pages loaded in it (a reload), its storage and its address too. */
export class Tab {
  readonly localStorage = new Kept();
  readonly sessionStorage = new Kept();
  /** open in all tabs of this browser (`localStorage`, `channels`: shared with those) */
  readonly channels: Channel[] = [];
  /** the home (or school) it is in; '': one of its own */
  lan = '';
  readonly location: { href: string; origin: string; pathname: string; search: string; hash: string; reload(): void };
  /** every microphone and camera track it was given */
  readonly tracks: Track[] = [];
  /** locks that keep the screen on right now */
  screenLocks = 0;
  /** how long the browser takes to open a microphone or a camera, ms */
  mediaMs = 50;
  /** another app holds the camera */
  cameraTaken = false;
  /** the microphones; `busy`: another app has it; `refused`: the browser asks for each one, and the answer is "Not now"
   * (Firefox); `blocked`: the system's privacy settings let the browser have none */
  mics: { deviceId: string; label: string; busy?: boolean; refused?: boolean; blocked?: boolean }[] = [
    { deviceId: 'default', label: 'audio' },
  ];
  /** the cameras, the first one unless another is asked for; `facing`: which side of a phone (it says so) */
  cams: { deviceId: string; label: string; busy?: boolean; blocked?: boolean; facing?: 'user' | 'environment' }[] = [
    { deviceId: 'camera', label: 'video' },
  ];
  /** how often the page asked for a camera */
  camAsked = 0;
  outputs: { deviceId: string; label: string }[] = [{ deviceId: 'default', label: 'Speakers' }];
  /** may the page choose where an element plays? And how often it asked */
  moves: 'yes' | 'refused' | 'never' = 'yes';
  moved = 0;
  /** sound plays only once the page was tapped */
  wantsTap = false;
  /** a microphone opened twice is one capture, with the processing it was opened with first (Chrome on a phone) */
  oneCapture = false;
  /** a microphone that was closed cannot be opened again for this long, ms (some phones) */
  lettingGoMs = 0;
  closedAt = -Infinity;
  userAgent = 'Mozilla/5.0 (X11; Linux x86_64) Chrome/140.0.0.0';
  /** the app on the home screen: a window of its own */
  installed = false;
  /** the whole screen is shared, whose sound the browser goes on playing itself (a tab otherwise, and it does not) */
  sharesAll = false;
  /** what was asked of the browser when a screen was shared last */
  screenAsked: DisplayMediaStreamOptions | null = null;
  /** its AudioContext, for a test that needs one (audio.ts) */
  AudioContext: typeof FakeContext | undefined;
  /** cookies are blocked for the site: a page may keep nothing, nor speak with its other tabs (Firefox) */
  keepsNothing = false;
  /** the audio elements the page made */
  audio: Element[] = [];
  private media = new EventTarget();

  constructor(address: string) {
    const u = new URL(address);
    this.location = {
      href: u.href,
      origin: u.origin,
      pathname: u.pathname,
      search: u.search,
      hash: u.hash,
      reload() {},
    };
  }

  /** Microphones and cameras in use (the browser shows a red dot). */
  get using(): string[] {
    return this.tracks.filter((t) => t.readyState === 'live').map((t) => t.kind);
  }

  /** The microphones in use, by name (with every copy of them). */
  get open(): Track[] {
    return this.tracks.filter((t) => t.kind === 'audio' && t.readyState === 'live');
  }

  /** The voices heard now, and on which output. */
  get heard(): string[] {
    return this.audio.filter((e) => e.srcObject && !e.paused && !e.muted).map((e) => e.sinkId);
  }

  /** What is plugged in changes; the page is told (`page`: the one loaded in this tab). */
  devices(page: Page, change: (tab: Tab) => void): void {
    change(this);
    page.run(() => this.media.dispatchEvent(new Event('devicechange')));
  }

  private microphone(want: MediaTrackConstraints): Track {
    const id = (want.deviceId as { exact?: string } | undefined)?.exact;
    const mic = id ? this.mics.find((d) => d.deviceId === id) : this.mics[0];
    if (!mic) throw new DOMException('no such microphone', id ? 'OverconstrainedError' : 'NotFoundError');
    if (mic.blocked) throw new DOMException('Permission denied by system', 'NotAllowedError');
    if (mic.refused) throw new DOMException('not now', 'NotAllowedError');
    if (mic.busy || Date.now() - this.closedAt < this.lettingGoMs) throw new DOMException('in use', 'NotReadableError');
    const before = this.oneCapture ? this.open.find((t) => t.label === mic.label) : undefined;
    const echoCancellation = before?.settings.echoCancellation ?? want.echoCancellation !== false;
    const settings: MediaTrackSettings = { deviceId: mic.deviceId, echoCancellation };
    // (Safari never says how many channels there are)
    if (/Version\/\S+ (Mobile\/\S+ )?Safari/.test(this.userAgent)) settings.channelCount = undefined;
    return new Track('audio', mic.label, settings, this);
  }

  private camera(want: MediaTrackConstraints): Track {
    this.camAsked++;
    const id = (want.deviceId as { exact?: string } | undefined)?.exact;
    const side = (want.facingMode as { ideal?: string } | undefined)?.ideal;
    const cam = this.cams.find((c) => (id ? c.deviceId === id : c.facing === side)) ?? (id ? undefined : this.cams[0]);
    if (!cam) throw new DOMException('no such camera', id ? 'OverconstrainedError' : 'NotFoundError');
    if (cam.blocked) throw new DOMException('Permission denied by system', 'NotAllowedError');
    if (this.cameraTaken || cam.busy) throw new DOMException('Could not start video source', 'NotReadableError');
    return new Track('video', cam.label, { deviceId: cam.deviceId, facingMode: cam.facing }, this);
  }

  /** The globals of a page loaded in this tab. */
  load(): Record<string, unknown> {
    const tab = this;
    this.audio = [];
    const window = Object.assign(new EventTarget(), { AudioContext: this.AudioContext, isSecureContext: true });
    const media = Object.assign(new EventTarget(), {
      enumerateDevices: async () => [
        ...tab.mics.map((d) => ({ kind: 'audioinput', ...d })),
        ...tab.cams.map((d) => ({ kind: 'videoinput', ...d })),
        ...tab.outputs.map((d) => ({ kind: 'audiooutput', ...d })),
      ],
      getUserMedia: async (want: MediaStreamConstraints) => {
        await new Promise((r) => setTimeout(r, tab.mediaMs));
        const given: Track[] = [];
        try {
          if (want.audio) given.push(tab.microphone(want.audio as MediaTrackConstraints));
          if (want.video) given.push(tab.camera(want.video as MediaTrackConstraints));
        } catch (e) {
          // (one of the two cannot be had: neither is given)
          for (const t of given) t.stop();
          throw e;
        }
        return new Stream(given);
      },
      getDisplayMedia: async (want: DisplayMediaStreamOptions) => {
        tab.screenAsked = want;
        return new Stream([
          new Track('video', 'screen', {}, tab),
          new Track('audio', 'screen', { suppressLocalAudioPlayback: !tab.sharesAll } as MediaTrackSettings, tab),
        ]);
      },
    });
    this.media = media;
    const wakeLock = {
      request: async () => {
        tab.screenLocks++;
        return Object.assign(new EventTarget(), { release: async () => void tab.screenLocks-- });
      },
    };
    return {
      window,
      addEventListener: window.addEventListener.bind(window),
      removeEventListener: window.removeEventListener.bind(window),
      document: Object.assign(new EventTarget(), {
        hidden: false,
        title: '',
        body: new Element(tab),
        head: new Element(tab),
        documentElement: new Element(tab),
        createElement: (tag: string) => {
          const el = new Element(tab, tag);
          if (tag === 'audio') tab.audio.push(el);
          return el;
        },
        querySelector: () => null,
        querySelectorAll: () => [],
      }),
      location: this.location,
      history: {
        replaceState: (_: unknown, __: unknown, url: string) => {
          const { origin, pathname, search, hash } = this.location;
          const to = new URL(url, `${origin}${pathname}${search}${hash}`);
          this.location.search = to.search;
          this.location.hash = to.hash;
        },
      },
      localStorage: this.localStorage,
      sessionStorage: this.sessionStorage,
      navigator: {
        userAgent: this.userAgent,
        // (as Safari says it)
        standalone: this.installed,
        platform: 'Linux x86_64',
        maxTouchPoints: 0,
        language: 'en',
        languages: ['en'],
        onLine: true,
        mediaDevices: media,
        wakeLock,
      },
    };
  }
}

/** What the tabs of one browser (those with the same storage) say to each other. */
class Channel extends EventTarget {
  onmessage: ((e: MessageEvent) => void) | null = null;

  constructor(
    readonly name: string,
    private tab: Tab,
    private page: Page,
  ) {
    super();
    tab.channels.push(this);
  }

  postMessage(data: unknown): void {
    const others = this.tab.channels.filter((c) => c !== this && c.name === this.name);
    // (a page that sleeps hears it when it wakes up)
    for (const c of others) outside(() => setTimeout(() => c.page.event(() => c.hear(structuredClone(data)), true), 2));
  }

  private hear(data: unknown): void {
    const e = Object.assign(new Event('message'), { data }) as MessageEvent;
    this.onmessage?.(e);
    this.dispatchEvent(e);
  }
}

const loaded = new WeakMap<Page, Record<string, unknown>>();

/** Load `tab` in `page`: from here on, the page's code finds this browser around it. */
export function loadTab(tab: Tab, page: Page): Record<string, unknown> {
  const globals = tab.load();
  globals.BroadcastChannel = class extends Channel {
    constructor(name: string) {
      if (tab.keepsNothing) throw new DOMException('The operation is insecure.', 'SecurityError');
      super(name, tab, page);
    }
  };
  loaded.set(page, globals);
  return globals;
}

/** The browser's globals, each the one of the page whose code is asking (vi.unstubAllGlobals() ends it). */
export function browserGlobals(): void {
  const names = ['window', 'document', 'location', 'history', 'localStorage', 'sessionStorage', 'navigator'];
  names.push('BroadcastChannel');
  for (const name of [...names, 'addEventListener', 'removeEventListener']) {
    vi.stubGlobal(name, undefined);
    // (none for the test itself: Vitest looks at them when it writes what differs)
    const get = () => {
      const page = pageHere();
      return page && loaded.get(page)?.[name];
    };
    Object.defineProperty(globalThis, name, { configurable: true, get });
  }
  vi.stubGlobal('MediaStream', Stream);
  // (a browser where the output can be chosen: src/media/local.ts canPickSpeaker)
  const movable = class {
    setSinkId(): void {}
  };
  vi.stubGlobal('HTMLMediaElement', movable);
  vi.stubGlobal('AudioContext', movable);
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {} }));
  vi.stubGlobal('requestAnimationFrame', () => 0);
  vi.stubGlobal('cancelAnimationFrame', () => {});
}
