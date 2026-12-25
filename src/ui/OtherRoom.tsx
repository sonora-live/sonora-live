// The way back to the room one was in, for whoever took "New room" for "Rejoin" (a child, whose teacher then waits in the
// old room and cannot be heard). In the lobby, and beside the new code while nobody comes.

import { t } from '../app/i18n.ts';
import { session } from '../app/session.ts';
import { prettyCode } from '../net/code.ts';

export function OtherRoom() {
  const code = session.otherRoom.value;
  if (!code) return null;
  return (
    <button class="link-btn" onClick={() => session.toLobby(code)} data-testid="other-room">
      {t('Back to room {code}', { code: prettyCode(code) })}
    </button>
  );
}
