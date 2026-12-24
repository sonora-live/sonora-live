// The backing track player: above the controls, like the piano keys. Load a file; it reaches everyone and plays
// on each side in time (src/app/backing.ts). Speed, key, loop and position are shared; the volume is each
// person's own.

import { useRef } from 'preact/hooks';
import {
  TvMinimalPlay,
  ChevronDown,
  FileMusic,
  Headphones,
  Minus,
  Pause,
  Play,
  Plus,
  Repeat,
  SkipBack,
  Trash,
  TriangleAlert,
  Upload,
  X,
} from 'lucide-preact';
import { session } from '../app/session.ts';
import { settings, update } from '../app/settings.ts';
import { t } from '../app/i18n.ts';
import { clockOf, MIN_LOOP_S, stepRate } from '../media/backing-core.ts';
import { trackOpen } from './state.ts';
import { HeldNote } from './Host.tsx';
import { CannotOpen } from './CannotOpen.tsx';
import { TooLong, tooLongText } from '../app/backing.ts';
import { NotLoaded } from '../media/stretch.ts';
import { Recent } from './Library.tsx';
import { InTimeWith } from './Nudge.tsx';
import { SeekBar } from './SeekBar.tsx';
import { VideoControls, ytFormOpen } from './Video.tsx';

const ACCEPT = 'audio/*,.mp3,.wav,.flac,.ogg,.opus,.m4a,.aac,.aif,.aiff';

export function BackingPlayer() {
  const b = session.backing;
  const tr = b.track.value;
  const s = b.shared.value;
  const incoming = b.incoming.value;
  const dur = b.duration.value;
  const pos = b.position.value;
  const vol = settings.value.backingVolume;
  const videoOn = !!session.video.shared.value.id;
  const can = session.mayChange.value;
  const self = session.selfId;
  const file = useRef<HTMLInputElement>(null);
  const active = !!tr && s.id === tr.id;
  const loop = active ? s.loop : null;
  const ref = s.ref || self;
  const pick = () => file.current?.click();
  const pct = (x: number) => (dur > 0 ? `${(Math.max(0, Math.min(dur, x)) / dur) * 100}%` : '0%');
  const headphones = session.listening.value === 'headphones';
  const failed = b.failed.value;
  const opening = active && !dur && !failed;

  return (
    <section class="track" aria-label={t('Backing track')} data-testid="backing-track">
      <input
        ref={file}
        type="file"
        accept={ACCEPT}
        hidden
        onChange={(e) => {
          const f = (e.currentTarget as HTMLInputElement).files?.[0];
          if (f) void b.load(f);
          (e.currentTarget as HTMLInputElement).value = '';
        }}
      />
      <HeldNote />
      {/* a shared video's controls first; the field to share one opens under its button */}
      {videoOn && <VideoControls />}
      {can && !tr && !incoming && !s.id && <Recent kind="track" onOpen={(f) => void b.load(f)} />}
      <div class={`track-row ${tr || incoming || s.id || videoOn ? '' : 'none-yet'}`}>
        <FileMusic class="track-ico" />
        <div class="track-name" title={tr?.name}>
          {tr ? (
            opening ? (
              t('Opening {name}…', { name: tr.name })
            ) : (
              tr.name
            )
          ) : incoming ? (
            t('Receiving {file} · {pct}%', { file: incoming.name, pct: Math.round(incoming.progress * 100) })
          ) : s.id ? (
            t('Waiting for the track…')
          ) : videoOn ? (
            ''
          ) : (
            <span class="muted">
              {can
                ? t('No backing track. Load an audio file: it plays for everyone, in time.')
                : t('No backing track.')}
            </span>
          )}
        </div>
        {can && (
          <button class="btn btn-sm btn-ghost" onClick={pick} data-testid="track-load">
            <Upload /> {tr ? t('Change') : t('Load a track')}
          </button>
        )}
        {can && !tr && !s.id && !videoOn && (
          <button
            class={`btn btn-sm btn-ghost ${ytFormOpen.value ? 'on' : ''}`}
            onClick={() => (ytFormOpen.value = !ytFormOpen.value)}
            aria-expanded={ytFormOpen.value}
            title={t('A YouTube video, watched together in time')}
            data-testid="yt-toggle"
          >
            <TvMinimalPlay /> YouTube
          </button>
        )}
        {/* (also one that never came: whoever had it may be gone) */}
        {can && (tr || s.id) && (
          <button
            class="icon-btn sm"
            onClick={() => b.remove()}
            aria-label={t('Remove the track for everyone')}
            title={t('Remove the track for everyone')}
          >
            <Trash size={16} />
          </button>
        )}
        <button
          class="icon-btn sm"
          onClick={() => (trackOpen.value = false)}
          aria-label={t('Hide the player')}
          title={t('Hide the player')}
        >
          <ChevronDown size={16} />
        </button>
      </div>
      {!videoOn && <VideoControls />}
      {/* (a file that does not play for whoever chose it is taken away: that is for the others) */}
      {active && failed instanceof NotLoaded && (
        <p class="held-note" role="alert" data-testid="track-failed">
          <TriangleAlert size={14} />
          <span>
            {t('A part of the app could not be downloaded. Check the internet connection, or reload the page.')}
          </span>
          <button class="btn btn-sm" onClick={() => b.retry()} data-testid="track-retry">
            {t('Try again')}
          </button>
        </p>
      )}
      {active && failed && !(failed instanceof NotLoaded) && tr && (
        <p class="held-note" role="alert" data-testid="track-failed">
          <TriangleAlert size={14} />
          <span>
            {failed instanceof TooLong
              ? `${t('This track is too long')}. ${tooLongText()}`
              : t('This browser cannot play {file}', { file: tr.name })}
          </span>
        </p>
      )}
      <CannotOpen id={s.id} what="track" here={!!tr && !opening && !failed} />

      {active && (
        <>
          <div class="track-row">
            <button
              class="icon-btn"
              onClick={() => b.stop()}
              disabled={!can}
              aria-label={t('Back to the start')}
              title={t('Back to the start')}
            >
              <SkipBack size={18} />
            </button>
            <button
              class="icon-btn play"
              onClick={() => b.toggle()}
              disabled={!can || !!b.failed.value || (!s.playing && !dur)}
              aria-label={s.playing ? t('Pause') : t('Play')}
              data-testid="track-play"
            >
              {s.playing ? <Pause size={20} /> : <Play size={20} />}
            </button>
            <span class="track-time">{clockOf(pos)}</span>
            <div class="track-seek">
              {loop && (
                <i class="track-loop" style={{ left: pct(loop.a), width: `calc(${pct(loop.b)} - ${pct(loop.a)})` }} />
              )}
              <SeekBar
                class="range"
                max={dur || 1}
                step={0.1}
                value={pos}
                disabled={!can || !dur}
                onSeek={(p) => b.seek(p)}
                label={t('Position')}
                testid="track-seek"
              />
            </div>
            <span class="track-time">{clockOf(dur)}</span>
          </div>

          <div class="track-row track-opts">
            <span class="track-ctl" title={t('Speed (the pitch stays)')}>
              <span class="lbl">{t('Speed')}</span>
              <button
                class="icon-btn xs"
                disabled={!can}
                onClick={() => b.setRate(stepRate(s.rate, -1))}
                aria-label={t('Slower')}
              >
                <Minus size={14} />
              </button>
              <b class={s.rate !== 1 ? 'on' : ''}>{Math.round(s.rate * 100)}%</b>
              <button
                class="icon-btn xs"
                disabled={!can}
                onClick={() => b.setRate(stepRate(s.rate, 1))}
                aria-label={t('Faster')}
              >
                <Plus size={14} />
              </button>
            </span>
            <span class="track-ctl" title={t('Key (the speed stays)')}>
              <span class="lbl">{t('Key')}</span>
              <button
                class="icon-btn xs"
                disabled={!can}
                onClick={() => b.setSemitones(s.semis - 1)}
                aria-label={t('A semitone lower')}
              >
                <Minus size={14} />
              </button>
              <b class={s.semis !== 0 ? 'on' : ''}>{s.semis > 0 ? `+${s.semis}` : s.semis}</b>
              <button
                class="icon-btn xs"
                disabled={!can}
                onClick={() => b.setSemitones(s.semis + 1)}
                aria-label={t('A semitone higher')}
              >
                <Plus size={14} />
              </button>
            </span>
            <span
              class="track-ctl"
              title={t('Repeat a passage: set its start and end while it plays, or from the position')}
            >
              <Repeat size={15} class={loop ? 'on' : ''} />
              <button
                class="btn btn-xs"
                disabled={!can || dur - pos < MIN_LOOP_S}
                onClick={() => b.setLoop({ a: pos, b: loop && loop.b > pos + MIN_LOOP_S ? loop.b : dur })}
                title={t('The passage starts here')}
              >
                A{loop ? ` ${clockOf(loop.a)}` : ''}
              </button>
              <button
                class="btn btn-xs"
                disabled={!can || pos < MIN_LOOP_S}
                onClick={() => b.setLoop({ a: loop && loop.a < pos - MIN_LOOP_S ? loop.a : 0, b: pos })}
                title={t('The passage ends here')}
              >
                B{loop ? ` ${clockOf(loop.b)}` : ''}
              </button>
              {loop && (
                <button class="icon-btn xs" disabled={!can} onClick={() => b.setLoop(null)} aria-label={t('No repeat')}>
                  <X size={14} />
                </button>
              )}
            </span>
            <label
              class="track-ctl count-in"
              title={t(
                'Before the track starts: one bar of clicks at the metronome’s tempo ({beats} beats at {bpm} BPM)',
                {
                  beats: session.metronome.shared.value.beats,
                  bpm: session.metronome.shared.value.bpm,
                },
              )}
            >
              <input
                type="checkbox"
                checked={settings.value.metronome.countIn}
                onChange={(e) =>
                  update({
                    metronome: { ...settings.value.metronome, countIn: (e.currentTarget as HTMLInputElement).checked },
                  })
                }
              />
              <span>{t('Count-in')}</span>
            </label>
            <InTimeWith
              refId={ref}
              chosen={b.chosen.value}
              active={active && s.playing}
              delay={b.delay.value}
              disabled={!can}
              kind="track"
              title={t(
                'Who plays or sings along hears the track on time; the others hear it a little later, in time with them. Choose them here; otherwise it is whoever presses Play.',
              )}
              onPick={(id) => b.setReference(id)}
            />
            <span class="track-ctl track-vol">
              <span class="lbl">{t('My volume')}</span>
              <input
                class="range"
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={vol}
                onInput={(e) => b.setVolume(Number((e.currentTarget as HTMLInputElement).value))}
                aria-label={t('Backing track volume, on this device only')}
                aria-valuetext={`${Math.round(vol * 100)}%`}
              />
            </span>
          </div>
          {!headphones && (
            <div class="track-hint">
              <Headphones size={14} />
              <span>{t('Best with headphones: the track then never reaches your microphone.')}</span>
            </div>
          )}
        </>
      )}
    </section>
  );
}
