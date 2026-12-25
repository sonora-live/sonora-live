// What the sound plays on, by its name: all there is to tell headphones from speakers by, and to remember what somebody
// answered to "Wearing headphones?".
//
// Not every browser passes the name on. Chrome on Android calls its only output "Default", be it the loudspeaker, a cable
// or Bluetooth; Safari before 18.4 on a Mac and before 26 on an iPhone, and Firefox on Android, list no output at all. On a
// phone or tablet, what is plugged in is then found among the microphones: Android names each way the sound can take there,
// also headphones without a microphone (Chromium's CommunicationDeviceSelector.java), Safari those that have one. On a
// computer a headset's microphone does not say where the sound goes.
//
// Where nothing tells, the name is '', and an answer holds for this visit only (`LocalMedia.answer`): "Headphones" kept for
// good would leave the loudspeaker's echo to the others the week after.

import { os } from '../app/platform.ts';

type Named = Pick<MediaDeviceInfo, 'label'>;

const HEADPHONES =
  /head ?phone|headset|ear ?phone|earbud|in-ear|airpods|buds\d*\b|casque|[ée]couteur|kopfh[öo]rer|auricular|cuffie/i;
const SPEAKERS = /speaker|haut-parleur|lautsprecher|altavoz|altavoces|altoparlant|alto-falante/i;

/** Windows' "Speakers / Headphones (Realtek Audio)": a laptop's loudspeakers, and what is plugged into it, alike. */
const saysBoth = (name: string): boolean => {
  const kind = name.replace(/\(.*/, '');
  return SPEAKERS.test(kind) && (HEADPHONES.test(kind) || /\/ ?HP\b/.test(kind));
};

/** What Android calls the ways the sound can take beside the phone's own. */
const ANDROID = ['Wired headset', 'Bluetooth headset', 'USB audio'];

/**
 * Names that say the output is headphones. Strict: a speaker taken for headphones would turn echo cancelling
 * off, while headphones taken for a speaker only keep it on (it does little harm there). A Bluetooth name
 * alone does not tell: speakers have them too, and Android calls one with a microphone a "Bluetooth headset".
 */
export const looksLikeHeadphones = (name: string): boolean =>
  HEADPHONES.test(name) && !saysBoth(name) && name !== 'Bluetooth headset';

/** The name to remember the output in use by: as the browser says it, or what is plugged in; '' if neither tells. */
export function outputName(out: Named | undefined, mics: Named[]): string {
  const said = out?.label ?? '';
  if (said && said !== 'Default') return saysBoth(said) ? '' : said;
  const plugged = (name: string): boolean => {
    if (os === 'android') return ANDROID.includes(name);
    // (all but its own)
    return os === 'ios' && !!name && !/iPhone|iPad/.test(name);
  };
  return mics
    .map((m) => m.label)
    .filter(plugged)
    .sort()
    .join(' + ');
}
