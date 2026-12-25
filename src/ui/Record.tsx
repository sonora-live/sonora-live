// Recording, as people meet it: a Record button with its two choices, a red chip in the top bar while anyone
// records (nobody is recorded without seeing it), a banner offering back a recording a closed tab interrupted,
// and the recordings kept on this device in Settings.

import { computed, signal } from '@preact/signals';
import { useEffect, useState } from 'preact/hooks';
import { Circle, Download, Square, Trash2, TriangleAlert, X } from 'lucide-preact';
import { session } from '../app/session.ts';
import { settings, update } from '../app/settings.ts';
import { fileName, withoutVideo } from '../app/recorder.ts';
import { clockOf } from '../media/backing-core.ts';
import { t, when } from '../app/i18n.ts';
import { Seg, size, ToggleRow } from './common.tsx';
import { backTo } from './focus.ts';
import { menu } from './state.ts';
import { HeldNote } from './Host.tsx';

const rec = session.recorder;

/** a recording's length */
export const length = (ms: number) => clockOf(ms / 1000);

/** what the top bar shows: this side recording, or the others who are */
const anyone = computed(() => rec.state.value !== 'idle' || rec.others.value.length > 0);

/** The red chip in the top bar: this side's recording (time, Stop) or who else records. */
export function RecChip() {
  if (!anyone.value) return null;
  const st = rec.state.value;
  if (st !== 'idle') {
    return (
      <button
        class="rec-chip mine"
        onClick={() => void rec.stop().then(backTo('rec'))}
        disabled={st !== 'recording'}
        aria-label={st === 'saving' ? undefined : t('Recording · {time}', { time: length(rec.elapsed.value) })}
        title={t('Stop recording and save the file')}
        data-testid="rec-chip"
      >
        <span class="rec-dot" />
        <span class="rec-time">{st === 'saving' ? t('Saving…') : length(rec.elapsed.value)}</span>
        {st === 'recording' && <Square size={13} fill="currentColor" />}
      </button>
    );
  }
  const names = rec.others.value.map((o) => o.name);
  return (
    <span class="rec-chip" data-testid="rec-chip" title={t('Recorded on their device')}>
      <span class="rec-dot" />
      <span class="txt">
        {names.length === 1
          ? t('{name} is recording', { name: names[0] })
          : t('{names} are recording', { names: names.join(', ') })}
      </span>
      <span class="rec-short">REC</span>
    </span>
  );
}

/** The menu under Record: its choices, then Start (or Stop). */
export function RecordMenu() {
  const st = rec.state.value;
  const s = settings.value.record;
  const err = rec.error.value;
  useEffect(() => rec.prepare(), []);
  const apart = session.video.shared.value.id && (
    <p class="rec-err" data-testid="rec-no-video">
      <TriangleAlert size={14} /> {withoutVideo()}
    </p>
  );
  return (
    <div class="menu rec-menu" role="dialog" aria-label={t('Record the lesson')} data-testid="rec-menu">
      <div class="rec-menu-head">
        <b>{t('Record the lesson')}</b>
        <small>
          {t(
            'Everyone you see and hear, as on your screen, saved as a video on this device when you stop. Everyone is told.',
          )}
        </small>
      </div>
      {st === 'idle' && session.controlsHeld.value ? (
        <HeldNote />
      ) : st === 'idle' ? (
        <>
          <div class="rec-row">
            <span>{t('Picture')}</span>
            <Seg
              label={t('Picture')}
              value={s.quality}
              options={[
                { value: '720p', label: '720p', title: t('About 1.2 GB an hour') },
                { value: '1080p', label: '1080p', title: t('About 2.3 GB an hour') },
              ]}
              onChange={(v) => update({ record: { ...s, quality: v } })}
            />
          </div>
          <ToggleRow
            title={t('Each person’s sound in its own file too')}
            sub={t('For editing later: one sound file per person, besides the video.')}
            checked={s.voices}
            onChange={(v) => update({ record: { ...s, voices: v } })}
          />
          {apart}
          {err && (
            <p class="rec-err">
              <TriangleAlert size={14} /> {err}
            </p>
          )}
          <button
            class="btn btn-primary rec-start"
            onClick={() => {
              const back = backTo('rec');
              void rec.start().then((ok) => {
                if (!ok) return;
                menu.value = null;
                back();
              });
            }}
            data-testid="rec-start"
          >
            <Circle size={14} fill="currentColor" /> {t('Start recording')}
          </button>
        </>
      ) : (
        <>
          <p class="rec-now">
            <span class="rec-dot" /> {st === 'saving' ? t('Saving…') : length(rec.elapsed.value)}
            <span class="faint"> · {size(rec.bytes.value)}</span>
          </p>
          {apart}
          <button
            class="btn rec-start"
            disabled={st !== 'recording'}
            onClick={() => {
              void rec.stop();
              menu.value = null;
            }}
            data-testid="rec-stop"
          >
            <Square size={13} fill="currentColor" /> {t('Stop and save')}
          </button>
        </>
      )}
    </div>
  );
}

/** put off in this visit: the settings have it still */
const later = signal(false);

/** A recording a closed tab (or a crash) interrupted: offered back, once, wherever the person lands. */
export function RecoverBanner() {
  const list = rec.kept.value.filter((k) => !k.saved);
  if (!list.length || later.value || rec.state.value !== 'idle') return null;
  const k = list[0];
  return (
    <div class="banner" data-testid="rec-recover">
      <TriangleAlert />
      <div class="grow">
        <b>{t('A recording was interrupted')}</b>
        <small>
          {t('{when}, {length}: everything up to the last second was kept.', {
            when: when(k.head.started),
            length: length(k.head.durationMs ?? 0),
          })}
        </small>
      </div>
      <button
        class="btn btn-sm btn-primary"
        onClick={() => void rec.save(k)}
        disabled={rec.resaving.value.has(k.id)}
        data-testid="rec-recover-save"
      >
        <Download /> {t('Save it')}
      </button>
      {/* (nothing is thrown away here: this is where a message is closed) */}
      <button
        class="icon-btn"
        aria-label={t('Not now')}
        title={t('Not now: Settings, Room keeps it for you')}
        onClick={() => (later.value = true)}
        data-testid="rec-recover-later"
      >
        <X />
      </button>
    </div>
  );
}

const Size = (props: { name: string; size: string }) => (
  <span class="seg-two">
    {props.name}
    <small>{props.size}</small>
  </span>
);

/** Settings → Room: the recording's choices and the recordings kept on this device. */
export function RecordingsSection() {
  const s = settings.value.record;
  const kept = rec.kept.value;
  /** the only copy of this one is about to be deleted: once more, to be sure */
  const [sure, setSure] = useState<string | null>(null);
  return (
    <div class="section">
      <h3>{t('Recording')}</h3>
      <div class="field">
        <label>{t('Picture')}</label>
        <Seg
          label={t('Picture')}
          value={s.quality}
          options={[
            { value: '720p', label: <Size name="720p" size={t('About 1.2 GB an hour')} /> },
            { value: '1080p', label: <Size name="1080p" size={t('About 2.3 GB an hour')} /> },
          ]}
          onChange={(v) => update({ record: { ...s, quality: v } })}
        />
      </div>
      <ToggleRow
        title={t('Each person’s sound in its own file too')}
        sub={t('For editing later: one sound file per person, besides the video.')}
        checked={s.voices}
        onChange={(v) => update({ record: { ...s, voices: v } })}
      />
      {kept.length > 0 && (
        <>
          <p class="hint">
            {t('The last ones stay on this device for up to two weeks, in case a file needs saving again:')}
          </p>
          <ul class="rec-list" data-testid="rec-list">
            {kept.map((k) => (
              <li key={k.id} class={sure === k.id ? 'asks' : ''}>
                <span class="grow">
                  <b>{fileName(k.head)}</b>
                  <small>
                    {length(k.head.durationMs ?? 0)}
                    {k.files.length === 2
                      ? ` · ${t('1 sound file')}`
                      : k.files.length > 2
                        ? ` · ${t('{n} sound files', { n: k.files.length - 1 })}`
                        : ''}
                    {!k.saved ? ` · ${t('interrupted')}` : ''}
                  </small>
                </span>
                {sure === k.id ? (
                  <>
                    <button
                      class="btn btn-sm btn-danger"
                      onClick={() => void rec.remove(k)}
                      data-testid="rec-delete-sure"
                    >
                      {t('Delete it for good')}
                    </button>
                    {/* (last, and both under the name: a second press of the bin lands on this one or on nothing) */}
                    <button class="btn btn-sm btn-ghost" onClick={() => setSure(null)} data-testid="rec-keep">
                      {t('Keep')}
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      class="icon-btn"
                      title={t('Save again')}
                      aria-label={t('Save {name} again', { name: fileName(k.head) })}
                      onClick={() => void rec.save(k)}
                      disabled={rec.resaving.value.has(k.id)}
                    >
                      <Download />
                    </button>
                    <button
                      class="icon-btn"
                      title={t('Delete')}
                      aria-label={t('Delete {name}', { name: fileName(k.head) })}
                      onClick={() => (k.saved ? void rec.remove(k) : setSure(k.id))}
                      disabled={rec.resaving.value.has(k.id)}
                      data-testid="rec-delete"
                    >
                      <Trash2 />
                    </button>
                  </>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
