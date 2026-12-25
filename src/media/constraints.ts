// Capture settings for the two sound modes.
//
// Pure (default): what the microphone hears, untouched. Browsers process microphones for speech by default:
// echo cancellation, noise suppression and automatic gain. To a speech processor, a sustained piano chord is
// "noise" to remove and a crescendo is "gain" to undo. Pure turns those off and keeps stereo, like Zoom's
// "Original sound for musicians". On speakers something must cancel the echo: without it the others hear themselves come
// back, and two open loops make feedback (larsen). It is the browser (`echo`) or the app's own audio engine, made for
// music, and then the capture stays untouched: src/media/mic-plan.ts says which, and when.
//
// Voice: the browser's speech processing, on. Chosen automatically while MIDI carries the instrument (the
// microphone then only needs to carry speech), or by hand when there is no headphone.

import { browser, isMobile } from '../app/platform.ts';

export type SoundMode = 'pure' | 'voice';

/** How many channels this microphone has, if the browser says so (Safari never does). */
export const channelsSaid = (mic: MediaStreamTrack | null | undefined): number | null =>
  mic?.getSettings().channelCount ?? null;

/** How many of them to work with: 1 or 2. Safari on a Mac opens a microphone with all the device has, unless it cancels
 * the echo itself: the piano on an interface's two inputs is not to become mono because nobody says that it is stereo. */
export function channelsOf(mic: MediaStreamTrack): number {
  const unsaid = browser === 'safari' && !isMobile && mic.getSettings().echoCancellation === false ? 2 : 1;
  return Math.min(2, Math.max(1, channelsSaid(mic) ?? unsaid));
}

/** `echo`: cancel the speakers' echo in pure mode (voice mode always does). */
export function audioConstraints(mode: SoundMode, deviceId?: string, echo = true): MediaTrackConstraints {
  const device = deviceId ? { deviceId: { exact: deviceId } } : {};
  if (mode === 'voice') {
    return {
      ...device,
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
      channelCount: { ideal: 1 },
    };
  }
  return {
    ...device,
    echoCancellation: echo,
    noiseSuppression: false,
    autoGainControl: false,
    channelCount: { ideal: 2 },
    sampleRate: { ideal: 48000 },
    sampleSize: { ideal: 24 },
    // Chromium also has voice isolation on some platforms; never for instruments
    ...({ voiceIsolation: false } as MediaTrackConstraints),
  };
}

export type VideoQuality = 'sd' | 'hd' | 'fhd';

export const VIDEO_QUALITY: Record<VideoQuality, { width: number; height: number; bitrate: number }> = {
  sd: { width: 640, height: 360, bitrate: 700_000 },
  hd: { width: 1280, height: 720, bitrate: 2_000_000 },
  fhd: { width: 1920, height: 1080, bitrate: 4_000_000 },
};

export function videoConstraints(
  q: VideoQuality,
  deviceId?: string,
  facing?: 'user' | 'environment',
): MediaTrackConstraints {
  const v = VIDEO_QUALITY[q];
  return {
    ...(deviceId ? { deviceId: { exact: deviceId } } : facing ? { facingMode: { ideal: facing } } : {}),
    width: { ideal: v.width },
    height: { ideal: v.height },
    frameRate: { ideal: 30, max: 30 },
    aspectRatio: { ideal: 16 / 9 },
  };
}

export type AudioQuality = 'standard' | 'high' | 'studio';

export const AUDIO_QUALITY: Record<AudioQuality, { bitrate: number }> = {
  standard: { bitrate: 96_000 },
  high: { bitrate: 192_000 },
  studio: { bitrate: 320_000 },
};
