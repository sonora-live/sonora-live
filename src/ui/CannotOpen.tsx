// Under a shared track or score: who has it and cannot open it. Whoever chose it hears or sees it, and would take it that
// everyone does.

import { TriangleAlert } from 'lucide-preact';
import { t } from '../app/i18n.ts';
import { session } from '../app/session.ts';

export function CannotOpen({ id, what }: { id: string | null; what: 'track' | 'score' }) {
  if (!id) return null;
  const whose = (list: 'cannotOpen' | 'cannotYet') =>
    session.peers.value
      .filter((p) => p.remote?.[list]?.includes(id))
      .map((p) => p.info.name)
      .join(', ');
  const names = whose('cannotOpen');
  const later = whose('cannotYet');
  if (!names && !later) return null;
  return (
    <p class="held-note" role="status" data-testid={`${what}-cannot`}>
      <TriangleAlert size={14} />
      <span>
        {names &&
          (what === 'track'
            ? t(
                'Not heard by {names}: it does not open on their device. An MP3 of up to 15 minutes plays everywhere.',
                {
                  names,
                },
              )
            : t('Not seen by {names}: it does not open on their device.', { names }))}
        {names && later && ' '}
        {later &&
          t('Not heard by {names} yet: a part of the app could not be downloaded there. It is tried again by itself.', {
            names: later,
          })}
      </span>
    </p>
  );
}
