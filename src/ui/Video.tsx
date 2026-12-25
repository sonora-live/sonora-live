// The shared YouTube video: on the stage like a score (or small, in a corner of the score when both are open), its
// controls in the Track panel. The player's own controls are off: Play, seeking and speed are shared, and go
// through the lesson's controls.

import { computed, effect, signal } from '@preact/signals';
import { useEffect, useRef, useState } from 'preact/hooks';
import { Eye, Pause, Play, TriangleAlert, TvMinimalPlay as Youtube, X } from 'lucide-preact';
import { session } from '../app/session.ts';
import { loadYouTube, YT_RATES, type WhyNot, type YtPlayer } from '../app/youtube.ts';
import { clockOf } from '../media/backing-core.ts';
import { t } from '../app/i18n.ts';
import { CannotOpen } from './CannotOpen.tsx';
import { SeekBar } from './SeekBar.tsx';

const video = session.video;

/** the field to share a link is out (from the Track panel's YouTube button) */
export const ytFormOpen = signal(false);

/** hidden here by hand (until another video is shared) */
export const videoHidden = signal(false);
export const videoShown = computed(() => !!video.shared.value.id && !videoHidden.value);

const videoId = computed(() => video.shared.value.id);
effect(() => {
  if (videoId.value) videoHidden.value = false;
});

type YT = { Player: new (el: HTMLElement, o: Record<string, unknown>) => YtPlayer };

/** What YouTube's error number means (developers.google.com/youtube/iframe_api_reference#onError). */
const whyNot = (code: number): WhyNot => (code === 101 || code === 150 ? 'owner' : code === 100 ? 'gone' : 'error');
const words: Record<WhyNot, () => string> = {
  owner: () => t('Its owner lets this video be played on YouTube only. Another one of the piece may work.'),
  gone: () => t('This video is no longer on YouTube, or it is private.'),
  error: () => t('This video cannot be played here.'),
  unreachable: () => t('YouTube could not be reached from here.'),
};
/** a player that is not there after this long: YouTube is blocked here, or as good as (ms) */
const UNREACHABLE_MS = 20_000;

export function YouTubeView({ small = false }: { small?: boolean }) {
  const id = videoId.value;
  const host = useRef<HTMLDivElement>(null);
  /** how often it was tried again */
  const [tries, setTries] = useState(0);
  useEffect(() => {
    if (!id || !host.current) return;
    let player: YtPlayer | null = null;
    let alive = true;
    const el = document.createElement('div');
    host.current.replaceChildren(el);
    video.coming();
    const failed = (why: WhyNot) => alive && video.failed(why);
    const late = setTimeout(() => video.player.peek().is === 'coming' && failed('unreachable'), UNREACHABLE_MS);
    loadYouTube(tries > 0).then(
      (yt) => {
        if (!alive) return;
        player = new (yt as YT).Player(el, {
          videoId: id,
          width: '100%',
          height: '100%',
          playerVars: { controls: 0, disablekb: 1, modestbranding: 1, rel: 0, playsinline: 1, iv_load_policy: 3 },
          events: {
            onReady: () => alive && video.attach(player),
            onStateChange: () => alive && video.stateChanged(),
            onError: (e: { data: number }) => failed(whyNot(e.data)),
            onAutoplayBlocked: () => alive && video.needsTap(),
          },
        });
      },
      () => failed('unreachable'),
    );
    return () => {
      alive = false;
      clearTimeout(late);
      video.attach(null);
      try {
        player?.destroy();
      } catch {
        // gone
      }
    };
  }, [id, tries]);
  const here = video.player.value;
  return (
    <section class={`yt ${small ? 'small' : ''}`} data-testid="youtube" aria-label={t('YouTube video')}>
      <div class="yt-frame" ref={host} />
      {here.is === 'ready' && here.tap && (
        <div class="yt-tap" role="status" data-testid="yt-tap">
          {t('Tap the video to start it here.')}
        </div>
      )}
      {here.is === 'failed' && (
        <div class="yt-fail" role="alert">
          {words[here.why]()}
          {(here.why === 'error' || here.why === 'unreachable') && (
            <button class="btn btn-sm btn-ghost" onClick={() => setTries((n) => n + 1)} data-testid="yt-again">
              {t('Try again')}
            </button>
          )}
        </div>
      )}
    </section>
  );
}

/** In the Track panel: the shared video's controls, or a field to share one. */
export function VideoControls() {
  const s = video.shared.value;
  const can = session.mayChange.value;
  const [link, setLink] = useState('');
  const [bad, setBad] = useState(false);
  if (!s.id) {
    if (!can || !ytFormOpen.value) return null;
    return (
      <form
        class="yt-add"
        // (we say what is a link, and take one without https:// too)
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (video.open(link)) {
            setLink('');
            ytFormOpen.value = false;
          } else setBad(true);
        }}
      >
        <Youtube size={17} class="track-ico" />
        <input
          class="input"
          type="url"
          inputMode="url"
          placeholder={t('Or a YouTube link, watched together in time')}
          value={link}
          onInput={(e) => {
            setLink((e.currentTarget as HTMLInputElement).value);
            setBad(false);
          }}
          aria-invalid={bad}
          ref={(el) => {
            if (el && !link) setTimeout(() => el.focus(), 0);
          }}
          onKeyDown={(e) => e.key === 'Escape' && (ytFormOpen.value = false)}
          data-testid="yt-link"
        />
        <button class="btn btn-sm btn-ghost" disabled={!link.trim()} data-testid="yt-open">
          {t('Share')}
        </button>
        {bad && (
          <p class="held-note" role="alert" data-testid="yt-bad">
            <TriangleAlert size={14} />
            <span>{t('This is not the link of one YouTube video. Open the video there, then Share → Copy.')}</span>
          </p>
        )}
      </form>
    );
  }
  const dur = video.duration.value;
  const pos = video.position.value;
  // (hidden here while the host held the controls: shown again first, whoever holds them now)
  const hidden = videoHidden.value;
  const closes = hidden ? t('Show the video') : can ? t('Close the video for everyone') : t('Hide the video');
  return (
    <div class="yt-ctl" data-testid="yt-controls">
      <Youtube size={17} class="track-ico" />
      <button
        class="icon-btn sm"
        disabled={!can}
        onClick={() => video.toggle()}
        aria-label={s.playing ? t('Pause') : t('Play')}
        data-testid="yt-play"
      >
        {s.playing ? <Pause size={17} /> : <Play size={17} />}
      </button>
      <span class="yt-time">{clockOf(pos)}</span>
      <SeekBar
        class="yt-seek"
        max={Math.max(1, dur)}
        step={0.5}
        value={pos}
        disabled={!can || !dur}
        label={t('Position in the video')}
        onSeek={(p) => video.seek(p)}
        testid="yt-seek"
      />
      <span class="yt-time">{dur ? clockOf(dur) : '–:––'}</span>
      <select
        class="select sm"
        value={String(s.rate)}
        disabled={!can}
        aria-label={t('Speed')}
        onChange={(e) => video.setRate(Number((e.currentTarget as HTMLSelectElement).value))}
      >
        {YT_RATES.map((r) => (
          <option value={String(r)}>{`${r}×`}</option>
        ))}
      </select>
      <button
        class="icon-btn sm"
        onClick={() => (can && !hidden ? video.close() : (videoHidden.value = !hidden))}
        aria-label={closes}
        title={closes}
      >
        {hidden ? <Eye size={16} /> : <X size={16} />}
      </button>
      <CannotOpen id={s.id} what="video" />
      {/* on speakers only: the microphone hears the video and cannot take it out */}
      {session.listening.value === 'speakers' && (
        <small class="yt-note">
          {t('Headphones are best: a browser cannot take YouTube’s sound out of the microphone.')}
        </small>
      )}
    </div>
  );
}
