// How much later than its reference this side hears the track or the metronome, and a by-ear adjustment of it:
// when the person it is in time with still sounds ahead of the clicks here, or behind them (an unusual device, a
// singer who sings ahead of the beat), this listener moves them, for that person, and it is kept.

import { session } from '../app/session.ts';
import { settings, update } from '../app/settings.ts';
import { keptUnder, MAX_NUDGE_MS, NUDGE_STEP_MS, playsAlong, startsWith } from '../app/sync.ts';
import { t } from '../app/i18n.ts';

/** Who the metronome or the track is in time with (`refId`) or, while it does not run, will be once it is started here
 * (`chosen`); a choice of everyone who plays; and how much later that is heard here. Nothing when alone. */
export function InTimeWith({
  refId,
  chosen,
  active,
  delay,
  disabled,
  title,
  kind,
  onPick,
}: {
  refId: string;
  chosen: string;
  /** it runs */
  active: boolean;
  delay: number;
  disabled: boolean;
  title: string;
  kind: 'tool' | 'track';
  onPick: (id: string) => void;
}) {
  const self = session.selfId;
  const musicians = [
    { id: self, name: t('Me') },
    ...session.peers.value.filter(playsAlong).map((p) => ({ id: p.id, name: p.info.name })),
  ];
  if (musicians.length < 2) return null;
  const gone = active && !musicians.some((m) => m.id === refId);
  return (
    <>
      <label class={`${kind}-ctl`} title={title}>
        <span class="lbl">{t('In time with')}</span>
        <select
          value={!active ? startsWith(chosen, session.peers.value, self) : gone ? '' : refId}
          disabled={disabled}
          onChange={(e) => onPick((e.currentTarget as HTMLSelectElement).value)}
        >
          {gone && <option value="">{t('Someone who left')}</option>}
          {musicians.map((m) => (
            <option value={m.id}>{m.name}</option>
          ))}
        </select>
      </label>
      {active && refId !== self && !gone && <InTimeHere delay={delay} refId={refId} />}
    </>
  );
}

function InTimeHere({ delay, refId }: { delay: number; refId: string }) {
  const info = session.peers.value.find((p) => p.id === refId)?.info;
  if (!info || delay <= 0) return null;
  const { name } = info;
  const kept = keptUnder(info);
  const cur = settings.value.nudge[kept] ?? 0;
  const set = (v: number) => {
    const next = { ...settings.peek().nudge };
    const ms = Math.max(-MAX_NUDGE_MS, Math.min(MAX_NUDGE_MS, Math.round(v)));
    if (ms) next[kept] = ms;
    else delete next[kept];
    update({ nudge: next });
  };
  return (
    <span
      class="nudge"
      data-testid="nudge"
      title={t(
        '{name} still sounds behind the clicks and the track here? Press + to play them later. Ahead? Press −. Kept for {name}.',
        { name },
      )}
    >
      <small class="muted">{t('+{ms} ms here', { ms: delay })}</small>
      <button
        type="button"
        class="nudge-btn"
        aria-label={t('Earlier here')}
        disabled={cur <= -MAX_NUDGE_MS}
        onClick={() => set(cur - NUDGE_STEP_MS)}
      >
        −
      </button>
      {/* (always there, and as wide: were it to appear between the two at the first press, the second one, on the same
          spot, would be on it, and take the first one back) */}
      <button
        type="button"
        class="nudge-val"
        disabled={!cur}
        onClick={() => set(0)}
        title={t('Set by ear: back to what was worked out')}
        data-testid="nudge-val"
      >
        {cur > 0 ? `+${cur}` : cur}
      </button>
      <button
        type="button"
        class="nudge-btn"
        aria-label={t('Later here')}
        disabled={cur >= MAX_NUDGE_MS}
        onClick={() => set(cur + NUDGE_STEP_MS)}
      >
        +
      </button>
    </span>
  );
}
