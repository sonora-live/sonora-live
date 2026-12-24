// The lesson timer (off unless wanted, and only for this side): how long the lesson has been going, from the
// moment someone else is there, or how long is left of a 30, 45, 60 or 90 minute lesson, with a soft chime five
// minutes before the end and at the end. In the top bar; a tap changes it.

import { computed, effect } from '@preact/signals';
import { useEffect, useState } from 'preact/hooks';
import { Timer as TimerIcon } from 'lucide-preact';
import { session } from '../app/session.ts';
import { settings, update } from '../app/settings.ts';
import { chime, offerUndo, toast } from '../app/notify.ts';
import { clockOf } from '../media/backing-core.ts';
import { clock, t } from '../app/i18n.ts';
import { Seg } from './common.tsx';
import { menu, toggleMenu } from './state.ts';
import { chimeDue } from './timer-core.ts';

export const LENGTHS = [0, 30, 45, 60, 90] as const;
export type LessonLength = (typeof LENGTHS)[number];

// put away from its own menu: that goes with it
const shown = computed(() => settings.value.timer.on);
effect(() => {
  if (!shown.value && menu.peek() === 'timer') menu.value = null;
});

const fmt = (ms: number) => clockOf(Math.round(ms / 1000));

/** The chip, when the timer is on. */
export function LessonTimer() {
  const cfg = settings.value.timer;
  const start = session.startedAt.value;
  const [, again] = useState(0);
  const open = menu.value === 'timer';
  // its seconds, and its chimes: five minutes before the end, and at the end (once each). By the clock: a timer set for
  // the end of the lesson stands still while a laptop sleeps
  useEffect(() => {
    if (!cfg.on || !start) return;
    let was = Date.now();
    const id = setInterval(() => {
      const is = Date.now();
      again(is);
      const due = chimeDue(start, cfg.minutes, was, is);
      was = is;
      if (!due) return;
      chime(due === 'soon' ? 'join' : 'leave');
      toast(
        due === 'soon'
          ? {
              kind: 'info',
              title: t('Five minutes left'),
              body: t('The lesson ends at {time}.', { time: clock(start + cfg.minutes * 60_000) }),
            }
          : { kind: 'info', title: t('Time is up'), body: t('{n} minutes: the lesson’s length.', { n: cfg.minutes }) },
      );
    }, 1000);
    return () => clearInterval(id);
  }, [cfg.on, cfg.minutes, start]);
  if (!cfg.on || !start) return null;
  const elapsed = Math.max(0, Date.now() - start);
  const left = cfg.minutes ? cfg.minutes * 60_000 - elapsed : null;
  const state = left === null ? '' : left <= 0 ? 'over' : left <= 5 * 60_000 ? 'soon' : '';
  return (
    <div class="timer-wrap">
      <button
        class={`timer-chip ${state}`}
        onClick={() => toggleMenu('timer')}
        aria-expanded={open}
        title={left === null ? t('Lesson time') : t('Time left in the lesson')}
        data-testid="lesson-timer"
      >
        <TimerIcon size={15} />
        <span>{left === null ? fmt(elapsed) : left > 0 ? fmt(left) : `+${fmt(-left)}`}</span>
      </button>
      {open && (
        <div class="menu timer-menu" role="dialog" aria-label={t('Lesson timer')}>
          <TimerSettings />
          <button
            class="link-btn"
            onClick={() => {
              const was = session.startedAt.peek();
              session.startClock();
              offerUndo(t('The lesson timer started again'), () => session.startClock(was));
            }}
          >
            {t('Start again from now')}
          </button>
        </div>
      )}
    </div>
  );
}

/** Its two choices (the chip's menu, and Settings → Room). */
export function TimerSettings() {
  const cfg = settings.value.timer;
  return (
    <div class="timer-settings">
      <label class="check-row">
        <input
          type="checkbox"
          checked={cfg.on}
          onChange={(e) => update({ timer: { ...cfg, on: (e.currentTarget as HTMLInputElement).checked } })}
          data-testid="timer-on"
        />
        {t('Show the lesson timer')}
      </label>
      <Seg<LessonLength>
        label={t('Lesson length')}
        value={cfg.minutes}
        disabled={!cfg.on}
        options={LENGTHS.map((m) => ({
          value: m,
          label: m ? t('{n} min', { n: m }) : t('No end'),
        }))}
        onChange={(v) => update({ timer: { ...cfg, minutes: v } })}
      />
    </div>
  );
}
