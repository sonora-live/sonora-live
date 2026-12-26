// What the screen says of the microphone and the camera when something is wrong with them, in the lobby and in the
// room, and choosing one or the other.

import { useSignalEffect } from '@preact/signals';
import { useRef } from 'preact/hooks';
import { capital, t } from '../app/i18n.ts';
import { dismiss, toast } from '../app/notify.ts';
import { browser, insideApp, isAppleWebKit, isMobile, isStandalone, os } from '../app/platform.ts';
import { session } from '../app/session.ts';
import { settings, update } from '../app/settings.ts';
import type { MediaProblem } from '../media/local.ts';

const BROWSER_NAMES: Record<typeof browser, string> = {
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

/** The browser asks for them, and waits. */
export function allowText(): string {
  return isMobile
    ? t("Allow the camera and microphone in your browser's request.")
    : t("Allow the camera and microphone in your browser's request, at the top of the window.");
}

/** Why there is no camera, or no microphone, and what to do. */
export function problemText(p: MediaProblem, what: 'camera' | 'microphone'): string {
  const cam = what === 'camera';
  const name = browserName();
  if ((p === 'denied' || p === 'unsupported') && insideApp()) {
    const real = { browser: os === 'ios' ? 'Safari' : 'Chrome' };
    return cam
      ? t(
          'This page is open inside another app, which does not let it use the camera. Open it in {browser} instead: from the menu of this window, or with the link.',
          real,
        )
      : t(
          'This page is open inside another app, which does not let it use the microphone. Open it in {browser} instead: from the menu of this window, or with the link.',
          real,
        );
  }
  switch (p) {
    case 'denied':
      // (the app on the home screen has no address bar. Safari's asks again when one tries again: WebKit's
      // UserMediaPermissionRequestManagerProxy::getRequestAction. The others' has what its browser allows this page.)
      if (isStandalone() && isAppleWebKit())
        return cam
          ? t('Camera blocked. Try again, and allow it when you are asked.')
          : t('Microphone blocked. Try again, and allow it when you are asked.');
      if (isStandalone())
        return cam
          ? t(
              'Camera blocked. Open this page in {browser} itself, allow it there from the icon in the address bar, then come back: it starts at once.',
              { browser: name },
            )
          : t(
              'Microphone blocked. Open this page in {browser} itself, allow it there from the icon in the address bar, then come back: it starts at once.',
              { browser: name },
            );
      return cam
        ? t("Camera blocked. Allow it from the icon in {browser}'s address bar: it starts at once.", { browser: name })
        : t("Microphone blocked. Allow it from the icon in {browser}'s address bar: it starts at once.", {
            browser: name,
          });
    case 'system':
      return cam
        ? t(
            'This device does not let {browser} use the camera. Allow it in its settings, under Privacy & security → Camera, then come back here.',
            { browser: name },
          )
        : t(
            'This device does not let {browser} use the microphone. Allow it in its settings, under Privacy & security → Microphone, then come back here.',
            { browser: name },
          );
    case 'none':
      return cam ? t('No camera found. You can join with sound only.') : t('No microphone found.');
    case 'busy':
      return cam
        ? t('The camera is used by another app. Close it (Zoom, Teams, another tab), then try again.')
        : t('The microphone is used by another app. Close it (Zoom, Teams, another tab), then try again.');
    case 'insecure':
      return t('Camera and microphone need a secure (https) page.');
    case 'unsupported':
      return capital(
        cam
          ? t('{browser} cannot use a camera here. Try Chrome, Edge, Safari or Firefox.', { browser: name })
          : t('{browser} cannot use a microphone here. Try Chrome, Edge, Safari or Firefox.', { browser: name }),
      );
    default:
      return cam ? t('The camera could not start.') : t('The microphone could not start.');
  }
}

/** What "Voice only while my piano plays through MIDI" does, or does now (Settings → Sound, and the MIDI panel). */
export function voiceOnlyHint(): string {
  if (!session.midiCarriesInstrument.value)
    return t(
      'When your piano reaches the others as MIDI, your microphone is set for talking. Turn off if you also sing or play another instrument (long notes would fade), or to send your piano’s sound through the microphone too.',
    );
  return session.soundMode.value === 'voice'
    ? t(
        'Now: your piano reaches the others as MIDI, so your microphone is set for talking. Turn off if you also sing or play another instrument (long notes fade), or to send your piano’s sound through the microphone too.',
      )
    : t('Now: your piano reaches the others as MIDI and through your microphone.');
}

/** Use this microphone, from now on. One that cannot be had (another app has it) leaves the present one in use: said,
 * and not remembered as the one chosen. */
export async function pickMicrophone(id: string): Promise<void> {
  const { media } = session;
  const before = settings.peek().micId;
  update({ micId: id });
  const why = await media.setMicrophone(id);
  // (lost altogether: the screen says so where it shows the microphone)
  if (!why || !media.audio.peek() || settings.peek().micId !== id) return;
  update({ micId: before });
  toast({ kind: 'info', title: problemText(why, 'microphone') });
}

/** the camera's trouble has been said (it is asked for again each time the page is looked at: nothing new) */
let camSaid = false;

/** The lobby's preview has said it. */
export function cameraTroubleSeen(): void {
  camSaid = session.media.cam.peek().is === 'lost';
}

/** Use this camera, from now on. */
export async function pickCamera(id: string): Promise<void> {
  const { media } = session;
  camSaid = false;
  update({ camId: id });
  const why = await media.restartVideo(id);
  // (another one is there instead; without any, the lobby's preview says why, or useCameraTrouble)
  if (why && media.video.peek() && settings.peek().camId === id)
    toast({ kind: 'info', title: problemText(why, 'camera') });
}

/** The microphone's button: muted, or not. */
export async function turnMicrophone(on: boolean): Promise<void> {
  const { media } = session;
  await media.setMicOn(on);
  // (musicians have it in the banner that stays: MicTrouble)
  const why = media.audioProblem.peek();
  if (on && why && media.micOn.peek() && session.self.peek().role === 'observer')
    toast({ kind: 'warn', title: problemText(why, 'microphone') });
}

/** The camera's button: on or off, and so again next time. */
export function turnCamera(on: boolean): void {
  camSaid = false;
  update({ camOff: !on });
  void session.media.setCamOn(on);
}

/** In the lesson: a camera that cannot be had, was lost, or was silenced by the system, is said, once (one's own picture
 * is small, or not there). */
export function useCameraTrouble(): void {
  const { cam, camSilent } = session.media;
  useSignalEffect(() => {
    if (!camSilent.value) return;
    const said = toast({
      kind: 'warn',
      title: t('The others do not see you'),
      body: t('Your system has stopped the camera: a call, or another app. The picture comes back by itself.'),
    });
    return () => dismiss(said);
  });
  /** the message, on the screen or gone from it */
  const said = useRef<number | null>(null);
  useSignalEffect(() => {
    const now = cam.value;
    if (now.is === 'open') {
      camSaid = false;
      // (allowed meanwhile, or free again: it is not so any more)
      if (said.current !== null) dismiss(said.current);
    }
    // (nobody is looking, most often because of the very app that took it: said when they are back, and it is asked for
    // again)
    if (now.is !== 'lost' || camSaid || document.hidden) return;
    camSaid = true;
    said.current = toast({ kind: 'warn', title: problemText(now.why, 'camera') });
  });
}
