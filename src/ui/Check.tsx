// The sound check, as a button and a sentence: in the lobby beside "Wearing headphones?", and in Settings → Sound.
// Two sweeps from the speakers settle headphones or speakers without guessing, and measure the device's real
// delay; with headphones, an optional second step measures theirs (held against the microphone).

import { useState } from 'preact/hooks';
import { AudioWaveform, Headphones, Volume2 } from 'lucide-preact';
import { session } from '../app/session.ts';
import { t } from '../app/i18n.ts';
import { NoSound } from '../media/soundcheck.ts';

type Phase =
  | { k: 'idle' }
  /** `again`: nothing was heard before (what it said then stays while one tries once more) */
  | { k: 'running'; mode: 'detect' | 'headphones'; again?: boolean }
  | { k: 'speakers'; ms: number | null; extra: number | null }
  | { k: 'headphones' }
  | { k: 'measured'; ms: number | null; extra: number | null }
  | { k: 'unheard' }
  | { k: 'unsure' }
  | { k: 'failed'; why: 'microphone' | 'sound' };

/** `compact` (the lobby): the button alone until there is a result; what it does is in its tooltip. */
export function SoundCheckButton({ compact = false }: { compact?: boolean } = {}) {
  const [last, setPhase] = useState<Phase>({ k: 'idle' });
  // (what it found is over once one listens on the other: headphones plugged in, or chosen by hand)
  const over = session.listening.value === 'speakers' ? ['headphones', 'measured', 'unheard'] : ['speakers'];
  const phase: Phase = over.includes(last.k) ? { k: 'idle' } : last;
  const run = async (mode: 'detect' | 'headphones') => {
    setPhase({ k: 'running', mode, again: phase.k === 'unheard' });
    try {
      const r = await session.soundCheck(mode);
      if (r.heard) setPhase({ k: mode === 'detect' ? 'speakers' : 'measured', ms: r.roundTripMs, extra: r.extraMs });
      // (an earcup held loosely is heard once, or not: closer, then)
      else if (mode === 'headphones') setPhase({ k: 'unheard' });
      else setPhase({ k: r.unsure ? 'unsure' : 'headphones' });
    } catch (e) {
      setPhase({ k: 'failed', why: e instanceof NoSound ? 'sound' : 'microphone' });
    }
  };
  const busy = phase.k === 'running';
  const measuring = phase.k === 'running' && phase.mode === 'headphones';
  /** the headphones' own delay (once more after nothing was heard: the button above asks another question, and what it
   * hears from an earcup held closer it would take for speakers) */
  const measure = (
    <button
      type="button"
      class="link-btn"
      disabled={busy}
      onClick={() => void run('headphones')}
      data-testid="check-measure"
    >
      {busy ? t('Listening…') : t('Measure')}
    </button>
  );
  return (
    <div class="sound-check" data-testid="sound-check">
      <button
        type="button"
        class="btn btn-sm"
        disabled={busy}
        onClick={() => void run('detect')}
        data-testid="check-run"
        title={t(
          'Two short sweeps from your speakers: if your microphone hears them, you are on speakers. Takes 2 seconds.',
        )}
      >
        <AudioWaveform /> {busy && phase.mode === 'detect' ? t('Listening…') : t('Sound check')}
      </button>
      <p class="check-say" aria-live="polite">
        {phase.k === 'idle' &&
          !compact &&
          t(
            'Two short sweeps from your speakers: if your microphone hears them, you are on speakers. Takes 2 seconds.',
          )}
        {phase.k === 'running' && phase.mode === 'detect' && t('Playing two short sweeps…')}
        {phase.k === 'speakers' && (
          <>
            <Volume2 size={15} /> {t('Speakers: your microphone hears them, so their sound is taken out of it.')}{' '}
            {phase.ms !== null && t('Round trip {ms} ms.', { ms: Math.round(phase.ms) })}
          </>
        )}
        {(phase.k === 'headphones' || (measuring && !phase.again)) && (
          <>
            <Headphones size={15} /> {t('Headphones: nothing reaches your microphone, so nothing is processed.')}{' '}
            {t('On speakers after all? Turn them up and check again.')}{' '}
            {t(
              'Bluetooth headphones can add a fifth of a second: to measure theirs, hold one earcup against your microphone and press Measure.',
            )}{' '}
            {measure}
          </>
        )}
        {phase.k === 'measured' &&
          (phase.extra
            ? t(
                'Headphones: {ms} ms more than the browser says. What the others play in time with you now waits for it.',
                {
                  ms: phase.extra,
                },
              )
            : t('Headphones: no more delay than the browser says.'))}
        {(phase.k === 'unheard' || (measuring && phase.again)) && (
          <>
            {t('Still nothing: hold the earcup closer to the microphone, turn the volume up, and try again.')} {measure}
          </>
        )}
        {phase.k === 'unsure' && t('The check could not tell. Please choose yourself: headphones or speakers.')}
        {phase.k === 'failed' &&
          (phase.why === 'sound'
            ? t('No sound can be played for the check right now. Try again in a moment.')
            : t('The microphone could not be opened for the check.'))}
      </p>
    </div>
  );
}
