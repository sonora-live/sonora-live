// Under a shared track, score or video: who does not have it as whoever chose it has, who hears or sees it, and would take
// it that everyone does.

import { useEffect, useState } from 'preact/hooks';
import { TriangleAlert } from 'lucide-preact';
import { t } from '../app/i18n.ts';
import { session } from '../app/session.ts';

/** a small file is there in a moment: not a line that comes and goes */
const SLOW_MS = 2000;

const words = {
  track: (names: string) =>
    t('Not heard by {names}: it does not open on their device. An MP3 of up to 15 minutes plays everywhere.', {
      names,
    }),
  score: (names: string) => t('Not seen by {names}: it does not open on their device.', { names }),
  video: (names: string) => t('Not seen by {names}: YouTube does not play the video there.', { names }),
};

/** `here`: this side has it, open. */
export function CannotOpen({ id, what, here }: { id: string | null; what: keyof typeof words; here?: boolean }) {
  const whose = (list: 'cannotOpen' | 'cannotYet' | 'awaits') =>
    session.peers.value
      .filter((p) => id && p.remote?.[list]?.includes(id))
      .map((p) => p.info.name)
      .join(', ');
  const names = whose('cannotOpen');
  const later = whose('cannotYet');
  const coming = here ? whose('awaits') : '';
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!coming) return;
    const soon = setTimeout(() => setSlow(true), SLOW_MS);
    return () => (clearTimeout(soon), setSlow(false));
  }, [id, !coming]);
  const lines = [
    names && words[what](names),
    later &&
      t('Not heard by {names} yet: a part of the app could not be downloaded there. It is tried again by itself.', {
        names: later,
      }),
    slow && coming && t('Still on its way to {names}.', { names: coming }),
  ].filter(Boolean);
  if (!lines.length) return null;
  return (
    <p class="held-note" role="status" data-testid={`${what}-cannot`}>
      {names || later ? <TriangleAlert size={14} /> : <span class="spinner" />}
      <span>{lines.join(' ')}</span>
    </p>
  );
}
