// Which system and browser this is, for the help we show (MIDI and Bluetooth support differ a lot).

import { t } from './i18n.ts';

export type OS = 'windows' | 'macos' | 'ios' | 'android' | 'linux' | 'chromeos' | 'other';
export type Browser = 'chrome' | 'edge' | 'firefox' | 'safari' | 'samsung' | 'opera' | 'other';

interface UAData {
  platform?: string;
  brands?: { brand: string }[];
}

/** the finger is what points here: a phone or a tablet, or a laptop used as one */
export const isTouch = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;

/** Says it is a computer with Linux. Chrome on a large Android tablet does as well, as it comes, and any phone that was
 * asked for the "desktop site"; a laptop with a touch screen has a mouse or a pad all the same. */
const linux = (): OS => (isTouch && navigator.maxTouchPoints > 1 ? 'android' : 'linux');

export function detectOS(): OS {
  const nav = navigator as Navigator & { userAgentData?: UAData };
  const p = (nav.userAgentData?.platform ?? '').toLowerCase();
  const ua = navigator.userAgent;
  if (p) {
    if (p.includes('windows')) return 'windows';
    if (p.includes('android')) return 'android';
    if (p.includes('chrome os') || p.includes('chromeos')) return 'chromeos';
    if (p.includes('mac')) return 'macos';
    if (p.includes('linux')) return linux();
  }
  if (/iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) return 'ios';
  if (/Windows/.test(ua)) return 'windows';
  if (/Android/.test(ua)) return 'android';
  if (/CrOS/.test(ua)) return 'chromeos';
  if (/Mac OS X|Macintosh/.test(ua)) return 'macos';
  if (/Linux/.test(ua)) return linux();
  return 'other';
}

export function detectBrowser(): Browser {
  const ua = navigator.userAgent;
  if (/Edg\//.test(ua)) return 'edge';
  if (/SamsungBrowser/.test(ua)) return 'samsung';
  if (/OPR\//.test(ua)) return 'opera';
  if (/Firefox|FxiOS/.test(ua)) return 'firefox';
  if (/Chrome|CriOS/.test(ua)) return 'chrome';
  if (/Safari/.test(ua)) return 'safari';
  return 'other';
}

export const os = typeof navigator === 'undefined' ? 'other' : detectOS();
export const browser = typeof navigator === 'undefined' ? 'other' : detectBrowser();
export const isMobile = os === 'ios' || os === 'android';

/** The browser's echo cancelling here is the system's telephone processing, made for voices, whatever a page asks for:
 * on a phone or a tablet, and in Safari on a Mac too (WebKit's CoreAudioCaptureUnit: kAudioUnitSubType_VoiceProcessingIO on
 * both). Other browsers on a computer have their own, with its noise suppression and gain off. */
export const telephoneEcho = isMobile || browser === 'safari';

/** Safari, and every browser on an iPhone or iPad: Safari inside, whatever it is called. */
export function isAppleWebKit(): boolean {
  const ua = navigator.userAgent;
  if (/iPad|iPhone|iPod/.test(ua)) return true;
  if (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1) return true; // iPadOS
  return /Safari\//.test(ua) && !/Chrome|Chromium|CriOS|FxiOS|Edg|OPR|Android/.test(ua);
}

const BROWSER_NAMES: Record<Browser, string> = {
  chrome: 'Chrome',
  edge: 'Edge',
  firefox: 'Firefox',
  safari: 'Safari',
  samsung: 'Samsung Internet',
  opera: 'Opera',
  other: '',
};

/** This browser's name, for sentences ("this browser" when unknown). */
export function browserName(): string {
  return BROWSER_NAMES[browser] || t('this browser');
}

/** Running as an installed app (home screen / desktop PWA)? */
export function isStandalone(): boolean {
  return (
    matchMedia('(display-mode: standalone)').matches ||
    matchMedia('(display-mode: window-controls-overlay)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

/** Opened inside another app, as a link tapped in a messenger is: not in the browser but in a window of that app, which
 * often gives a page neither camera nor microphone, and has no address bar to allow them. (Android says so; Apple's does
 * not call itself Safari, as every browser there does. Nor does a page on the home screen.) */
export function insideApp(): boolean {
  const ua = navigator.userAgent;
  if (os === 'android') return /; wv\)/.test(ua);
  return os === 'ios' && !/Safari\//.test(ua) && !isStandalone();
}

/**
 * Swiping back to a lesson left by a link or the back button: some browsers (Safari on a phone) bring the page back
 * as it was, only without its connections, which said goodbye when it went away. It looks like the lesson, with
 * nobody in it: loaded again, it rejoins by itself.
 */
export function rejoinWhenRestored(inLesson: () => boolean): void {
  window.addEventListener('pageshow', (e) => {
    if (e.persisted && inLesson()) location.reload();
  });
}

export const PERFECT_BT_MIDI = 'https://github.com/mayerwin/Perfect-Bluetooth-MIDI-For-Windows';
export const WEB_MIDI_BROWSER_IOS = 'https://apps.apple.com/app/id953846217';
export const BLUEFY_IOS = 'https://apps.apple.com/app/id1492822055';
export const REPO_URL = 'https://github.com/sonora-live/sonora-live';
