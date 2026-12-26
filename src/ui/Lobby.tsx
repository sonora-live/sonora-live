import { useComputed, useSignal, useSignalEffect } from '@preact/signals';
import { RecoverBanner } from './Record.tsx';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import {
  ArrowRight,
  AudioWaveform,
  Copy,
  Download,
  FlipHorizontal2,
  Languages,
  Mic,
  MicOff,
  Piano,
  QrCode,
  Share2,
  ShieldCheck,
  TriangleAlert,
  Video,
  VideoOff,
  Zap,
} from 'lucide-preact';
import { session, watching } from '../app/session.ts';
import { toast } from '../app/notify.ts';
import { settings, update } from '../app/settings.ts';
import { insideApp, os, REPO_URL } from '../app/platform.ts';
import { PictureWatch, type Picture } from '../media/picture.ts';
import { listDevices, type DeviceLists } from '../media/local.ts';
import { normalizeRoomCode, prettyCode } from '../net/code.ts';
import { isEnter, LevelBars, NoneInUse, Qr, Seg, VideoView } from './common.tsx';
import { OtherRoom } from './OtherRoom.tsx';
import { SoundCheckButton } from './Check.tsx';
import { initials } from '../media/initials.ts';
import { GitHubIcon, Logo, RoleIcon, Wordmark } from './icons.tsx';
import { installable, promptInstall } from '../app/pwa.ts';
import { askToNotify, canShare, copyLink, roomLink, shareLink } from './share.ts';
import { lang, LANGUAGES, t, type Lang } from '../app/i18n.ts';
import { useFilesDropped } from './drop.ts';
import { allowText, cameraTroubleSeen, pickCamera, pickMicrophone, problemText, turnCamera } from './devices.ts';

/** Why the camera shows no real picture, and what to do (see src/media/picture.ts). */
function pictureHelp(p: Picture): string {
  if (p === 'dark')
    return t('Your camera sends a black picture: is its cover closed, or is it switched off by a key on the keyboard?');
  if (p === 'frozen') {
    return os === 'windows'
      ? t(
          'Your camera shows a still image, not you: Windows is blocking it. Check Settings → Privacy & security → Camera, the camera key or cover, and close other apps using it (Teams, Zoom). Then turn the camera off and on below.',
        )
      : t(
          'Your camera shows a still image, not you: it may be blocked by the system or used by another app. Close other apps using it, then turn the camera off and on below.',
        );
  }
  return t('No picture from your camera: another app may be using it, or it is switched off by a key on the keyboard.');
}

const badLinkText = () =>
  t('The link you opened is not complete, or has a wrong letter. Ask for it again, or correct the code here.');

const intoView = (el: HTMLElement | null) => el?.scrollIntoView({ block: 'center' });

export function Lobby() {
  // (dropped here, a score is not shared with anyone yet; but the page stays)
  useFilesDropped(null);
  const s = settings.value;
  const media = session.media;
  const code = session.code.value;
  // (a link without a whole code: neither this new room nor another one is the one meant, until that is settled)
  const noCode = session.noCode.value;
  const fresh = session.fresh.value && !noCode;
  const [devices, setDevices] = useState<DeviceLists>({ mics: [], cams: [], speakers: [] });
  const joinOther = useSignal(false);
  const typed = useSignal('');
  useSignalEffect(() => void (typed.value = session.noCode.value));
  const [busy, setBusy] = useState(false);
  const [showQr, setShowQr] = useState(false);
  const videoTrack = media.sentVideo.value ?? media.video.value;
  const stream = useMemo(() => (videoTrack ? new MediaStream([videoTrack]) : null), [videoTrack]);
  const clipping = session.meter.clipping.value;
  const typedCode = useComputed(() => normalizeRoomCode(typed.value));

  // camera and microphone (again, after a problem: what works is kept, what failed is asked for again)
  const startMedia = (wantVideo = media.camOn.peek() || !!media.videoProblem.peek()) => {
    const cur = settings.peek();
    return media.start({
      mode: session.soundMode.peek(),
      micId: cur.micId,
      camId: cur.camId,
      quality: cur.videoQuality,
      wantVideo,
    });
  };

  const here = useRef(true);
  const refresh = () =>
    void listDevices().then((d) => {
      if (here.current) setDevices(d);
    });

  useEffect(() => {
    let alive = true;
    // back from a reload in the middle of a lesson: straight back in
    const resume = session.wasInLesson();
    // muted when this lesson was left muted (a new lesson starts unmuted)
    session.restoreMute();
    if (!media.audio.peek() && !media.video.peek()) {
      // the camera as it was left last, also a moment ago (a reload); off when it is always to start so
      if (settings.peek().startCamOff && !resume) update({ camOff: true });
      void startMedia(!settings.peek().camOff).then(() => {
        refresh();
        if (resume && alive) void enter(false);
      });
    } else refresh();
    navigator.mediaDevices?.addEventListener?.('devicechange', refresh);
    // allowed afterwards from the address bar: start at once, no reload needed
    const watched: PermissionStatus[] = [];
    for (const name of ['camera', 'microphone'] as PermissionName[]) {
      void navigator.permissions
        ?.query({ name })
        .then((st) => {
          watched.push(st);
          // (the media layer starts what was allowed: src/media/local.ts; here, the device names appear)
          st.onchange = () => {
            if (alive && st.state === 'granted') setTimeout(refresh, 800);
          };
        })
        .catch(() => {});
    }
    // an instrument used here before reconnects without asking: now, or when it is switched on
    void (async () => {
      const d = session.midi.devices;
      const key = settings.peek().midi.instrument;
      if (key.startsWith('port:') && (await d.granted()) && (await d.request()) && d.current.peek() === null)
        d.select(key);
    })();
    return () => {
      alive = here.current = false;
      for (const st of watched) st.onchange = null;
      navigator.mediaDevices?.removeEventListener?.('devicechange', refresh);
    };
  }, []);

  /** `seen`: the lobby was there to be looked at (not passed through after a reload) */
  const enter = async (seen = true) => {
    // a code typed above the button is the room meant, "Use" pressed or not
    if ((typed.peek().trim() || session.noCode.peek()) && !join()) return;
    if (seen) cameraTroubleSeen();
    setBusy(true);
    // whoever opens a new room waits for the others: the moment to offer a notification when they arrive
    if (session.fresh.peek()) askToNotify();
    await session.enter();
  };

  /** The room typed is the one meant from now on (false: it is none). */
  const join = (): boolean => {
    const c = typedCode.peek();
    if (!c) {
      toast({
        kind: 'warn',
        title: session.noCode.peek()
          ? badLinkText()
          : t('This room code is not complete, or has a letter that no code uses. Check it, or empty the field.'),
      });
      return false;
    }
    session.useCode(c);
    joinOther.value = false;
    typed.value = '';
    return true;
  };

  const name = s.name.trim();
  const ap = media.audioProblem.value;
  // (whether the camera shows anything: looked at only here, where it can still be mended)
  const [watch] = useState(() => new PictureWatch());
  const picture = watch.state.value;
  const camera = media.video.value;
  useEffect(() => {
    watch.watch(camera);
    return () => watch.stop();
  }, [camera]);
  const vp = media.videoProblem.value;

  const codeField = (
    <div class="field">
      {noCode && (
        // (on a phone it is below the picture: nobody would look there before pressing anything)
        <div class="hint hint-bad" data-testid="no-code" ref={intoView}>
          <TriangleAlert />
          <span>{badLinkText()}</span>
        </div>
      )}
      <span class="label">{t('Room code')}</span>
      <div class="join-other">
        <input
          class="input"
          autoFocus
          value={typed.value}
          placeholder="ABC 234"
          // (the whole message somebody was sent, too)
          maxLength={400}
          autoCapitalize="characters"
          autoComplete="off"
          spellcheck={false}
          enterKeyHint="go"
          onInput={(e) => (typed.value = (e.currentTarget as HTMLInputElement).value)}
          onKeyDown={(e) => {
            if (isEnter(e) && typed.peek().trim()) join();
          }}
        />
        <button class="btn" disabled={!typed.value.trim()} onClick={() => void join()}>
          {t('Use')}
        </button>
      </div>
    </div>
  );

  return (
    <div class="lobby">
      <div class="atmos" />
      <header class="lobby-top">
        <a class="brand" href={REPO_URL} target="_blank" rel="noopener" aria-label={t('Sonora Live on GitHub')}>
          <Logo />
          <Wordmark />
        </a>
        <div style="display:flex;gap:6px;align-items:center">
          {installable.value && (
            <button class="btn btn-sm btn-ghost" onClick={() => void promptInstall()} aria-label={t('Install app')}>
              <Download /> <span class="hide-sm">{t('Install app')}</span>
            </button>
          )}
          {/* one button: the language in use; the system's own list opens on it (each name in its language) */}
          <label class="btn btn-sm btn-ghost lang-pick" title={t('Language')}>
            <Languages /> <span class="lang-name">{LANGUAGES.find((l) => l.value === lang.value)?.name}</span>
            <span class="lang-code">{lang.value}</span>
            <select
              aria-label={t('Language')}
              value={lang.value}
              onChange={(e) => update({ language: (e.currentTarget as HTMLSelectElement).value as Lang })}
              data-testid="lobby-language"
            >
              {LANGUAGES.map((l) => (
                <option value={l.value} lang={l.value}>
                  {l.name}
                </option>
              ))}
            </select>
          </label>
          <a class="icon-btn" href={REPO_URL} target="_blank" rel="noopener" aria-label={t('Source code on GitHub')}>
            <GitHubIcon />
          </a>
        </div>
      </header>

      <div class="lobby-banner">
        <RecoverBanner />
      </div>
      <main class="lobby-main">
        <section class="lobby-hero">
          {fresh ? (
            <h1>
              {t('Music lessons,')} <em>{t('face to face')}</em>
              {t(', from anywhere.')}
            </h1>
          ) : (
            <h1>
              {t("You're invited to a")} <em>{t('lesson')}</em>.
            </h1>
          )}
          <p class="lede">
            {t(
              'Your instrument, heard as it really sounds. Two-way MIDI between pianos. Direct, private, no account and nothing to install.',
            )}
          </p>
          <div class="preview" data-empty={!stream || !media.camOn.value}>
            {stream && media.camOn.value ? (
              <>
                <VideoView stream={stream} class={session.mirrored.value ? 'mirror' : ''} />
                {picture !== 'ok' && picture !== 'unknown' && (
                  <div class="preview-note" data-testid="camera-dark">
                    <VideoOff />
                    <span>{pictureHelp(picture)}</span>
                  </div>
                )}
              </>
            ) : (
              <div class="preview-empty">
                <div>
                  <div class="avatar" data-role="self">
                    {initials(name || t('You'))}
                  </div>
                  {vp ? (
                    <>
                      {problemText(vp, 'camera')}
                      <button class="btn btn-sm" onClick={() => void startMedia().then(refresh)}>
                        {t('Try again')}
                      </button>
                    </>
                  ) : media.asking.value ? (
                    <b data-testid="camera-asking">{allowText()}</b>
                  ) : media.camOn.value ? (
                    t('Starting camera…')
                  ) : (
                    <>
                      {t('Camera is off')}
                      <button class="btn btn-sm" onClick={() => turnCamera(true)}>
                        <Video /> {t('Turn camera on')}
                      </button>
                    </>
                  )}
                </div>
              </div>
            )}
            {media.audio.value && (
              <div
                class="preview-meter"
                title={clipping ? t('Too loud: lower the microphone level') : t('Microphone level')}
              >
                <Mic />
                <LevelBars level={session.meter.level} clipping={session.meter.clipping} on={media.micLive.value} />
                {clipping ? t('Too loud') : t('Mic')}
              </div>
            )}
            <div class="preview-bar">
              <button
                class={`round ${media.micLive.value ? '' : 'off'}`}
                onClick={() => media.setMicOn(!media.micLive.value)}
                aria-label={media.micLive.value ? t('Mute microphone') : t('Unmute microphone')}
              >
                {media.micLive.value ? <Mic /> : <MicOff />}
              </button>
              <button
                class={`round ${media.camOn.value ? '' : 'off'}`}
                onClick={() => turnCamera(!media.camOn.value)}
                aria-label={media.camOn.value ? t('Turn camera off') : t('Turn camera on')}
              >
                {media.camOn.value ? <Video /> : <VideoOff />}
              </button>
              {media.camOn.value && media.facing.value === 'user' && (
                <button
                  class="round"
                  onClick={() => update({ mirror: !s.mirror })}
                  aria-label={s.mirror ? t('Show my preview unmirrored') : t('Mirror my preview')}
                  title={t(
                    'Mirror my preview (only for you). Turn it off for a camera pointed at the keys or a score.',
                  )}
                >
                  <FlipHorizontal2 />
                </button>
              )}
            </div>
          </div>
          {(devices.mics.length > 1 || devices.cams.length > 1) && (
            <div class="preview-devices">
              {devices.mics.length > 0 && (
                <select
                  class="select"
                  aria-label={t('Microphone')}
                  value={media.microphoneId}
                  onChange={(e) => void pickMicrophone((e.currentTarget as HTMLSelectElement).value)}
                >
                  <NoneInUse of={devices.mics} id={media.microphoneId} what={t('Microphone')} />
                  {devices.mics.map((d, i) => (
                    <option value={d.deviceId}>{d.label || t('Microphone {n}', { n: i + 1 })}</option>
                  ))}
                </select>
              )}
              {devices.cams.length > 0 && (
                <select
                  class="select"
                  aria-label={t('Camera')}
                  value={media.cameraId}
                  onChange={(e) => {
                    void pickCamera((e.currentTarget as HTMLSelectElement).value);
                  }}
                >
                  <NoneInUse of={devices.cams} id={media.cameraId} what={t('Camera')} />
                  {devices.cams.map((d, i) => (
                    <option value={d.deviceId}>{d.label || t('Camera {n}', { n: i + 1 })}</option>
                  ))}
                </select>
              )}
            </div>
          )}
          {!watching() && <ListeningQuestion />}
          <div class="features">
            <span>
              <AudioWaveform /> {t('Pure instrument sound')}
            </span>
            <span>
              <Piano /> {t('Piano-to-piano MIDI')}
            </span>
            <span>
              <Zap /> {t('Game-grade low latency')}
            </span>
            <span>
              <ShieldCheck /> {t('Peer to peer, encrypted')}
            </span>
          </div>
        </section>

        <section class="card join-card" aria-label={t('Join the lesson')}>
          {noCode ? (
            codeField
          ) : (
            <div class="room-code-box">
              <span class="label">{fresh ? t('Your room is ready') : t('Joining room')}</span>
              <div class="room-code-row">
                <span class="code" aria-label={t('Room code {code}', { code: code.split('').join(' ') })}>
                  {prettyCode(code)
                    .split(' ')
                    .map((p) => (
                      <span>{p}</span>
                    ))}
                </span>
              </div>
              {fresh && (
                <div class="code-actions">
                  <button class="btn btn-sm" onClick={() => void copyLink(code)}>
                    <Copy /> {t('Copy link')}
                  </button>
                  {canShare && (
                    <button class="btn btn-sm" onClick={() => void shareLink(code)}>
                      <Share2 /> {t('Share')}
                    </button>
                  )}
                  <button class="btn btn-sm btn-ghost" onClick={() => setShowQr(!showQr)} aria-expanded={showQr}>
                    <QrCode /> QR
                  </button>
                </div>
              )}
              {showQr && fresh && (
                <div style="display:flex;gap:14px;align-items:center">
                  <Qr text={roomLink(code)} />
                  <small style="color:var(--muted)">{t('Scan with a phone or tablet to join this room.')}</small>
                </div>
              )}
              {fresh && (
                <ol class="steps" data-testid="steps">
                  <li>{t('Enter your name and enter the room.')}</li>
                  <li>{t('Send the link (or the code) to the other person.')}</li>
                  <li>{t('They open it, and you see and hear each other.')}</li>
                </ol>
              )}
            </div>
          )}

          <label class="field">
            <span class="label">{t('Your name')}</span>
            <input
              class="input"
              value={s.name}
              maxLength={40}
              placeholder={t('e.g. Clara')}
              autoComplete="name"
              enterKeyHint="go"
              onInput={(e) => update({ name: (e.currentTarget as HTMLInputElement).value })}
              onKeyDown={(e) => {
                if (isEnter(e)) void enter();
              }}
            />
          </label>

          {watching() && (
            <div class="hint" data-testid="watching">
              <RoleIcon role="observer" size={18} />
              <span>
                {t('You are joining to watch and listen, for example as a parent or a guest.')}{' '}
                <a class="link-btn" href={`${location.pathname}${location.hash}`}>
                  {t('Join as a musician instead')}
                </a>
              </span>
            </div>
          )}

          {ap && (
            <div class="hint hint-bad">
              <TriangleAlert />
              <span>{problemText(ap, 'microphone')}</span>
              {insideApp() ? (
                <button class="btn btn-sm" onClick={() => void copyLink(code, watching())}>
                  <Copy /> {t('Copy link')}
                </button>
              ) : (
                <button class="btn btn-sm" onClick={() => void startMedia().then(refresh)}>
                  {t('Try again')}
                </button>
              )}
            </div>
          )}

          {typeof RTCPeerConnection === 'undefined' && (
            <div class="hint hint-bad" data-testid="no-webrtc">
              <TriangleAlert />
              <span>
                {t(
                  'This browser cannot connect you with anyone: WebRTC is switched off in it, perhaps by an extension. Allow it for this page, or use another browser.',
                )}
              </span>
            </div>
          )}

          <button class="btn btn-primary btn-lg btn-block" onClick={() => void enter()} disabled={busy}>
            {busy ? <span class="spinner" /> : null}
            {fresh ? t('Enter the room') : t('Join the lesson')} <ArrowRight />
          </button>

          {joinOther.value && !noCode ? (
            codeField
          ) : (
            <div style="display:flex;justify-content:center;gap:18px;flex-wrap:wrap">
              <OtherRoom />
              {!noCode && (
                <button class="link-btn" onClick={() => (joinOther.value = true)}>
                  {t('Have a code? Join another room')}
                </button>
              )}
              {!fresh && (
                <button class="link-btn" onClick={() => session.newInstead()}>
                  {t('Start a new room instead')}
                </button>
              )}
            </div>
          )}
        </section>
      </main>

      <footer class="lobby-foot">
        <span>{t('No account. No server sees your lesson.')}</span>
        <a href={`${REPO_URL}#how-it-works`} target="_blank" rel="noopener">
          {t('How it works')}
        </a>
        <a href={`${REPO_URL}#privacy`} target="_blank" rel="noopener">
          {t('Privacy')}
        </a>
      </footer>
    </div>
  );
}

/**
 * Headphones or speakers: the one sound question that matters (browsers do not tell). Pre-filled from the output's
 * name, remembered for that output once answered.
 */
function ListeningQuestion() {
  // (voice only, kept from the last time, is neither: an answer leaves it)
  const value = settings.value.sound === 'voice' ? null : session.listening.value;
  return (
    <div class="listen-q" data-testid="listen-q">
      <span>{t('Wearing headphones?')}</span>
      <Seg<'headphones' | 'speakers'>
        label={t('Wearing headphones?')}
        value={value}
        onChange={(v) => session.setListening(v)}
        options={[
          { value: 'headphones', label: t('Yes') },
          { value: 'speakers', label: t('No, speakers') },
        ]}
      />
      <SoundCheckButton compact />
      <small>
        {value === null
          ? t(
              'Your microphone is still on “Voice only”, for talking: it takes part of the music out. To play, answer the question.',
            )
          : value === 'headphones'
            ? t('Studio sound: nothing processed, the lowest delay. Wired is best: Bluetooth adds some.')
            : t('The others’ sound is taken out of your microphone, so they never hear themselves.')}
      </small>
    </div>
  );
}
