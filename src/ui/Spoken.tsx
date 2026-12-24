// What is said for whoever does not see the screen, where nothing on it says it in words: another page, a connection
// lost and back, what is written in the chat while that is closed. A screen reader reads a line as it appears here;
// nobody sees them. (Toasts and banners are read where they are.)

import { useEffect, useRef } from 'preact/hooks';
import { computed, useSignalEffect } from '@preact/signals';
import { session } from '../app/session.ts';
import { say, spoken, wasSaid } from '../app/notify.ts';
import { prettyCode } from '../net/code.ts';
import { t } from '../app/i18n.ts';

/** a line stays this long (ms): the reader has it by then */
const STAYS_MS = 10_000;

/** The page one is on, in words ('': it says enough by itself) */
const page = computed(() => {
  const phase = session.phase.value;
  if (phase === 'left') return t('You left the lesson');
  if (phase !== 'room') return '';
  const denied = session.denied.value;
  if (denied) return denied === 'version' ? t('A newer version is in use') : t('This lesson is full');
  if (session.roomPhase.value === 'joining') return t('Joining {code}…', { code: prettyCode(session.code.value) });
  return session.peers.value.length ? '' : t("You're in. Waiting for others…");
});

export function Spoken() {
  useSignalEffect(() => {
    if (page.value) say(page.value);
  });
  /** who is out of reach at the moment, as far as was said */
  const away = useRef(new Set<string>());
  useSignalEffect(() => {
    const was = away.current;
    away.current = new Set();
    // (whoever is gone for good: a toast says so)
    for (const { id, info, link } of session.peers.value) {
      if (info.of) continue;
      if (link === 'reconnecting') {
        away.current.add(id);
        if (!was.has(id)) say(t('Reconnecting to {name}…', { name: info.name }));
      } else if (was.has(id)) {
        if (link === 'connected') say(t('{name} is connected again', { name: info.name }));
        else away.current.add(id);
      }
    }
  });
  return (
    <div class="spoken" role="status" data-testid="spoken">
      {spoken.value.map((x) => (
        <Line id={x.id} text={x.text} key={x.id} />
      ))}
    </div>
  );
}

function Line({ id, text }: { id: number; text: string }) {
  useEffect(() => {
    const over = setTimeout(() => wasSaid(id), STAYS_MS);
    return () => clearTimeout(over);
  }, [id]);
  return <p>{text}</p>;
}
