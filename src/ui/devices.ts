// What the screen says of the microphone and the camera when something is wrong with them, in the lobby and in the
// room, and choosing a microphone.

import { capital, t } from '../app/i18n.ts';
import { toast } from '../app/notify.ts';
import { browserName } from '../app/platform.ts';
import { session } from '../app/session.ts';
import { settings, update } from '../app/settings.ts';
import type { MediaProblem } from '../media/local.ts';

/** Why there is no camera, or no microphone, and what to do. */
export function problemText(p: MediaProblem, what: 'camera' | 'microphone'): string {
  const cam = what === 'camera';
  const name = browserName();
  switch (p) {
    case 'denied':
      return cam
        ? t("Camera blocked. Allow it from the icon in {browser}'s address bar: it starts at once.", { browser: name })
        : t("Microphone blocked. Allow it from the icon in {browser}'s address bar: it starts at once.", {
            browser: name,
          });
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
