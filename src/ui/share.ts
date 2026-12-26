import { t } from '../app/i18n.ts';
import { askNotifications, notifyPermission, toast } from '../app/notify.ts';
import { session } from '../app/session.ts';
import { settings } from '../app/settings.ts';
import { prettyCode } from '../net/code.ts';
import { copyText } from './common.tsx';

/** The room's link; `watch`: the link for observers (a parent, a guest). */
export function roomLink(code: string, watch = false): string {
  return `${location.origin}${location.pathname}${watch ? '?watch' : ''}#${code}`;
}

/** Sending the link, or entering a new room, is the moment to want a notification when they arrive: ask then (once), from
 * this click. (Not while the browser still asks for the microphone: Firefox would put this question in front of that one,
 * and one plays on without being heard.) */
export function askToNotify(): void {
  if (session.media.asking.peek()) return;
  if (settings.peek().notifyJoin && notifyPermission.peek() === 'default') void askNotifications();
}

export async function copyLink(code: string, watch = false): Promise<void> {
  askToNotify();
  const ok = await copyText(roomLink(code, watch));
  toast(
    ok
      ? {
          kind: 'success',
          title: t('Link copied'),
          body: watch
            ? t('With this link they watch and listen, without being asked to play.')
            : t('Send it to your teacher or student. They open it and they are in.'),
        }
      : { kind: 'warn', title: t('Could not copy'), body: roomLink(code, watch) },
  );
}

export const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';

export async function shareLink(code: string): Promise<void> {
  const url = roomLink(code);
  if (canShare) {
    try {
      await navigator.share({
        title: t('Sonora Live lesson'),
        text: t('Join my music lesson on Sonora Live (room {code}):', { code: prettyCode(code) }),
        url,
      });
      askToNotify();
      return;
    } catch (e) {
      if ((e as { name?: string })?.name === 'AbortError') return;
    }
  }
  await copyLink(code);
}
