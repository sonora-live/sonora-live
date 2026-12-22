// What a browser gives a page, as little of it as src/app/session.ts and what it uses need to run in Node: a window
// and a document with events, an address, storage, a microphone and a camera that are allowed, the screen's lock.
// Every page (pages.ts) has its own: `document` means the one of the page whose code is running.
//
// Nothing here makes or plays a sound, and there is no AudioContext (the engine and the built-in piano stay silent,
// as in a browser that refuses one). What people hear is tested in real browsers.

import { vi } from 'vitest';
import { thisPage, type Page } from './pages.ts';

class Element extends EventTarget {
  style: Record<string, string> = {};
  children: unknown[] = [];
  hidden = false;
  srcObject: unknown = null;
  muted = false;
  setAttribute(): void {}
  appendChild<T>(c: T): T {
    this.children.push(c);
    return c;
  }
  remove(): void {}
  async play(): Promise<void> {}
  pause(): void {}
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
  ) {
    super();
  }
  stop(): void {
    this.readyState = 'ended';
  }
  clone(): Track {
    return new Track(this.kind, this.label);
  }
  getSettings(): MediaTrackSettings {
    return this.kind === 'audio' ? { channelCount: 1, sampleRate: 48_000 } : { width: 640, height: 480 };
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
  readonly location: { href: string; search: string; hash: string; reload(): void };
  /** every microphone and camera track it was given */
  readonly tracks: Track[] = [];
  /** locks that keep the screen on right now */
  screenLocks = 0;
  /** how long the browser takes to open a microphone or a camera, ms */
  mediaMs = 50;

  constructor(address: string) {
    const u = new URL(address);
    this.location = { href: u.href, search: u.search, hash: u.hash, reload() {} };
  }

  /** Microphones and cameras in use (the browser shows a red dot). */
  get using(): string[] {
    return this.tracks.filter((t) => t.readyState === 'live').map((t) => t.kind);
  }

  /** The globals of a page loaded in this tab. */
  load(): Record<string, unknown> {
    const tab = this;
    const window = new EventTarget();
    const media = Object.assign(new EventTarget(), {
      enumerateDevices: async () => [{ kind: 'audiooutput', deviceId: 'default', label: 'Speakers' }],
      getUserMedia: async (want: MediaStreamConstraints) => {
        await new Promise((r) => setTimeout(r, tab.mediaMs));
        const given = (['audio', 'video'] as const).filter((k) => want[k]).map((k) => new Track(k));
        tab.tracks.push(...given);
        return new Stream(given);
      },
    });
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
        body: new Element(),
        head: new Element(),
        documentElement: new Element(),
        createElement: () => new Element(),
        querySelector: () => null,
      }),
      location: this.location,
      history: { replaceState: (_: unknown, __: unknown, url: string) => void (this.location.hash = url) },
      localStorage: this.localStorage,
      sessionStorage: this.sessionStorage,
      navigator: {
        userAgent: 'Mozilla/5.0 (X11; Linux x86_64) Chrome/140.0.0.0',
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

const loaded = new WeakMap<Page, Record<string, unknown>>();

/** Load `tab` in `page`: from here on, the page's code finds this browser around it. */
export function loadTab(tab: Tab, page: Page): Record<string, unknown> {
  const globals = tab.load();
  loaded.set(page, globals);
  return globals;
}

/** The browser's globals, each the one of the page whose code is asking (vi.unstubAllGlobals() ends it). */
export function browserGlobals(): void {
  const names = ['window', 'document', 'location', 'history', 'localStorage', 'sessionStorage', 'navigator'];
  for (const name of [...names, 'addEventListener', 'removeEventListener']) {
    vi.stubGlobal(name, undefined);
    Object.defineProperty(globalThis, name, { configurable: true, get: () => loaded.get(thisPage())?.[name] });
  }
  vi.stubGlobal('MediaStream', Stream);
  vi.stubGlobal('BroadcastChannel', undefined);
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {} }));
  vi.stubGlobal('requestAnimationFrame', () => 0);
  vi.stubGlobal('cancelAnimationFrame', () => {});
}
