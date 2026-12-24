// Under a shared track or score: who has it and cannot open it. Whoever chose it hears or sees it, and would take it that
// everyone does.

import { TriangleAlert } from 'lucide-preact';
import { t } from '../app/i18n.ts';
import { session } from '../app/session.ts';

export function CannotOpen({ id, what }: { id: string | null; what: 'track' | 'score' }) {
  if (!id) return null;
  const names = session.peers.value
    .filter((p) => Array.isArray(p.remote?.cannotOpen) && p.remote.cannotOpen.includes(id))
    .map((p) => p.info.name)
    .join(', ');
  if (!names) return null;
  return (
    <p class="held-note" role="status" data-testid={`${what}-cannot`}>
      <TriangleAlert size={14} />
      <span>
        {what === 'track'
          ? t('Not heard by {names}: it does not play on their device. An MP3 of up to 15 minutes plays everywhere.', {
              names,
            })
          : t('Not seen by {names}: it does not open on their device.', { names })}
      </span>
    </p>
  );
}
