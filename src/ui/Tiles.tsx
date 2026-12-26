import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import {
  AudioWaveform,
  Copy,
  MicOff,
  MonitorUp,
  Piano,
  QrCode,
  Share2,
  Smartphone,
  SwitchCamera,
  VideoOff,
  VolumeX,
} from 'lucide-preact';
import { session, roleLabel, watching, type PeerView } from '../app/session.ts';
import { pictured } from '../app/participants.ts';
import { isMobile } from '../app/platform.ts';
import { prettyCode } from '../net/code.ts';
import { LevelBars, Qr, SignalBars, VideoView } from './common.tsx';
import { OtherRoom } from './OtherRoom.tsx';
import { Backdrop } from './Backdrop.tsx';
import { sheet } from './state.ts';
import { initials } from '../media/initials.ts';
import { RoleIcon } from './icons.tsx';
import { canShare, copyLink, roomLink, shareLink } from './share.ts';
import { t } from '../app/i18n.ts';
import { settings } from '../app/settings.ts';
import { say } from '../app/notify.ts';

export function PeerTile({
  peer,
  extra = false,
  ambient = false,
}: {
  peer: PeerView;
  extra?: boolean;
  ambient?: boolean;
}) {
  const r = peer.remote;
  const role = peer.info.role;
  /** a phone someone set by their instrument: their picture, from another angle */
  const phone = !!peer.info.of;
  const stream = extra ? peer.extra : peer.video;
  const showVideo = extra ? !!stream && !!r?.extra : pictured(peer);
  const [portrait, setPortrait] = useState(false);
  // until the first picture arrives, their initials rather than a black box
  const [framed, setFramed] = useState(false);
  useEffect(() => setFramed(false), [stream]);
  // (their camera off and on again: another picture to wait for)
  useEffect(() => {
    if (!showVideo) setFramed(false);
  }, [showVideo]);
  // (while they are reconnecting, the last figures are of the path that is gone)
  const st = peer.link === 'connected' ? peer.stats : null;
  const after = st && session.heardAfter(peer);
  const unheard =
    r?.deaf && t('{name} does not hear you yet: their browser waits for a tap.', { name: peer.info.name });
  const unseen =
    st?.oursPaused &&
    session.media.camOn.value &&
    t('{name} does not see you for now: the connection has room for the sound only.', { name: peer.info.name });
  return (
    <div
      class={`tile ${extra ? 'extra' : ''}`}
      data-role={role}
      data-testid={extra ? 'tile-extra' : 'tile'}
      data-peer={peer.id}
    >
      {showVideo ? (
        <>
          {!framed && (
            <div class="tile-center">
              <div class="avatar" data-role={role}>
                {initials(peer.info.name)}
              </div>
            </div>
          )}
          {/* (a phone keeps the tile's dark ground) */}
          {!isMobile && (ambient || (!extra && portrait)) && framed && <Backdrop />}
          <VideoView
            stream={stream}
            class={framed ? '' : 'pending'}
            onResize={(w, h) => {
              setPortrait(h > w);
              setFramed(w > 0);
            }}
          />
        </>
      ) : (
        <div class="tile-center">
          <div class="avatar" data-role={role}>
            {initials(peer.info.name)}
          </div>
          <span>
            {peer.link !== 'connected'
              ? ''
              : !r
                ? t('Connecting…')
                : r.cam && peer.stats?.theirsPaused
                  ? t('Picture paused, to keep the sound whole')
                  : t('Camera off')}
          </span>
        </div>
      )}
      {!extra && !phone && (
        <div class="tile-badges">
          {r?.midi.sending && (
            <span class="chip chip-ok" title={t('{name} plays over MIDI', { name: peer.info.name })}>
              <Piano /> {r.midi.device || 'MIDI'}
            </span>
          )}
          {r && (
            <button
              class="chip chip-btn"
              data-testid="peer-sound"
              aria-label={t('Sound from {name}', { name: peer.info.name })}
              title={t('Sound from {name}: what you hear, and how to clean it', { name: peer.info.name })}
              onClick={() => (sheet.value = { soundFrom: peer.id })}
            >
              <AudioWaveform />{' '}
              {r.sound === 'pure'
                ? r.stereo && !r.oneSided && !session.media.mono.value
                  ? t('Pure · stereo')
                  : t('Pure')
                : t('Voice')}
              {r.echo ? <span class="chip-dot" title={t('Echo cancelled')} /> : null}
            </button>
          )}
          {st && after !== null && (
            <span
              class="chip"
              data-latency
              title={t('Estimated delay of the sound from {name}', { name: peer.info.name })}
            >
              <SignalBars quality={st.quality} /> {after} ms{st.relayed ? ` · ${t('relay')}` : ''}
            </span>
          )}
        </div>
      )}
      <div class="tile-label">
        <span class="role-dot" title={roleLabel(role)}>
          {extra ? <MonitorUp size={13} /> : phone ? <Smartphone size={13} /> : <RoleIcon role={role} size={13} />}
        </span>
        <span class="name">
          {extra
            ? `${peer.info.name} · ${r?.extra === 'camera' ? t('second camera') : t('screen')}`
            : phone
              ? `${peer.info.name} · ${t('phone')}`
              : peer.info.name}
        </span>
        {!extra && !phone && r && !r.mic && <MicOff class="muted-ico" aria-label={t('Microphone off')} />}
      </div>
      {!extra && !phone && (unheard || unseen) && peer.link === 'connected' && (
        <p class="tile-note" role="status" title={unheard || unseen || ''} data-testid={unheard ? 'deaf' : 'not-seen'}>
          {unheard ? <VolumeX size={14} /> : <VideoOff size={14} />}
          <span>{unheard || unseen}</span>
        </p>
      )}
      {!extra && peer.link === 'reconnecting' && (
        <div class="tile-overlay">
          <span class="spinner" /> {t('Reconnecting…')}
        </div>
      )}
      {!extra && (peer.link === 'connecting' || peer.link === 'closed') && <Connecting peer={peer} />}
    </div>
  );
}

/** Setting up the connection; when it does not work, why, and what helps, while it keeps trying. */
function Connecting({ peer }: { peer: PeerView }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  const name = peer.info.name === '…' ? '' : peer.info.name;
  const stuck = (peer.failures ?? 0) > 0 || now - peer.joinedAt > 20_000;
  const trouble = name ? t('No direct connection to {name} yet', { name }) : t('No direct connection yet');
  useEffect(() => {
    if (stuck) say(trouble);
  }, [stuck]);
  if (!stuck) {
    return (
      <div class="tile-overlay" data-testid="connecting">
        <span class="spinner" />
        {name ? t('Connecting to {name}…', { name }) : t('Connecting to a new participant…')}
      </div>
    );
  }
  return (
    <div class="tile-overlay no-path" data-testid="no-direct-path">
      <div class="no-path-card">
        <b>{trouble}</b>
        <p>
          {t(
            "Your two networks don't let the devices reach each other directly. This happens with some mobile networks, guest Wi-Fi, and company or school networks.",
          )}
        </p>
        <ul>
          <li>{t('Put both devices on the same Wi-Fi (not a guest network).')}</li>
          <li>{t("Or share a phone's connection (hotspot) with the other device.")}</li>
        </ul>
        <small>
          <span class="spinner" /> {t('Still trying, by itself.')}
        </small>
      </div>
    </div>
  );
}

type Corner = 'br' | 'bl' | 'tr' | 'tl';

/** (the shape of one's own box with the camera off, too) */
const NO_PICTURE = { w: 16, h: 9 };

export function SelfPip() {
  const media = session.media;
  const track = media.sentVideo.value ?? media.video.value;
  const stream = useMemo(() => (track ? new MediaStream([track]) : null), [track]);
  const me = session.self.value;
  const [corner, setCorner] = useState<Corner>('br');
  const [drag, setDrag] = useState<{ x: number; y: number } | null>(null);
  const start = useRef<{ px: number; py: number; x: number; y: number } | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const pos: Record<string, string> = drag
    ? { left: `${drag.x}px`, top: `${drag.y}px` }
    : {
        [corner.includes('b') ? 'bottom' : 'top']: '14px',
        [corner.includes('r') ? 'right' : 'left']: '18px',
      };
  // the box takes the camera's shape, so nothing of the picture is cut off
  const [picture, setShape] = useState(NO_PICTURE);
  // (as the others see it: while the system holds the camera there is no picture)
  const seen = stream && media.camOn.value && !media.camHeld.value;
  const shape = seen ? picture : NO_PICTURE;
  return (
    <div
      ref={ref}
      class={`pip ${drag ? 'dragging' : ''} ${shape.h > shape.w ? 'portrait' : ''}`}
      style={{ ...pos, '--ar': `${shape.w} / ${shape.h}` }}
      data-role="self"
      data-testid="self-view"
      onPointerDown={(e) => {
        // (a right click opens a menu, and that takes the release: the picture would follow the mouse from then on)
        if (e.button !== 0) return;
        const el = ref.current!;
        const parent = el.offsetParent as HTMLElement;
        const r = el.getBoundingClientRect();
        const pr = parent.getBoundingClientRect();
        start.current = { px: e.clientX, py: e.clientY, x: r.left - pr.left, y: r.top - pr.top };
        el.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        const st = start.current;
        if (!st) return;
        // the button is up already (a menu took the release: Control and a click on a Mac)
        if (!(e.buttons & 1)) {
          start.current = null;
          return setDrag(null);
        }
        const dx = e.clientX - st.px;
        const dy = e.clientY - st.py;
        if (!drag && Math.hypot(dx, dy) < 6) return;
        setDrag({ x: st.x + dx, y: st.y + dy });
      }}
      onPointerCancel={() => {
        // taken away by the system: back to its corner
        start.current = null;
        setDrag(null);
      }}
      onPointerUp={() => {
        const el = ref.current!;
        start.current = null;
        if (!drag) return;
        const parent = el.offsetParent as HTMLElement;
        const pr = parent.getBoundingClientRect();
        const r = el.getBoundingClientRect();
        const cx = r.left + r.width / 2 - pr.left;
        const cy = r.top + r.height / 2 - pr.top;
        setCorner(`${cy > pr.height / 2 ? 'b' : 't'}${cx > pr.width / 2 ? 'r' : 'l'}` as Corner);
        setDrag(null);
      }}
    >
      {seen ? (
        <VideoView
          stream={stream}
          class={session.mirrored.value ? 'mirror' : ''}
          onResize={(w, h) => w && h && setShape({ w, h })}
        />
      ) : (
        <div class="tile-center">
          <div class="avatar" data-role="self">
            {initials(me.name)}
          </div>
        </div>
      )}
      <div class="pip-label">
        {media.micLive.value ? (
          <LevelBars level={session.meter.level} n={4} />
        ) : (
          <MicOff size={13} color="var(--red)" />
        )}
        {t('You')}
      </div>
      {isMobile && media.camOn.value && (
        <button
          class="pip-flip"
          aria-label={t('Switch camera')}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => session.flipCamera()}
        >
          <SwitchCamera />
        </button>
      )}
    </div>
  );
}

export function Waiting() {
  const code = session.code.value;
  // (whoever came by last week's link waits in last week's room, and the teacher in another: neither would suspect it)
  const first = !session.startedAt.value;
  const guest = first && session.invited.value;
  return (
    <div class="card waiting" data-testid="waiting">
      <div>
        <div class="status-line">
          <span class="pulse-ring" /> {t("You're in. Waiting for others…")}
        </div>
        <h2>
          {watching()
            ? t('Waiting for the musicians')
            : guest
              ? t('Nobody else is here yet')
              : t('Invite your student or your teacher')}
        </h2>
        <p>
          {guest
            ? t(
                'If they are waiting as well, compare this code with theirs: another code is another room. Then ask for their link.',
              )
            : t('Send the link or the code. They open it and appear here.')}
          {first && !guest && ` ${t('An older link may lead to another room.')}`}
          {settings.value.joinSound && ` ${t("You'll hear a chime.")}`}
        </p>
        <div class="code" aria-label={t('Room code {code}', { code: code.split('').join(' ') })}>
          {prettyCode(code)
            .split(' ')
            .map((p) => (
              <span>{p}</span>
            ))}
        </div>
        <div class="code-actions">
          <button class="btn btn-primary" onClick={() => void copyLink(code)}>
            <Copy /> {t('Copy link')}
          </button>
          {canShare && (
            <button class="btn" onClick={() => void shareLink(code)}>
              <Share2 /> {t('Share')}
            </button>
          )}
          {/* (not over what was put in the chat for whoever comes: it would be lost) */}
          {!session.onlyHere.value && <OtherRoom />}
        </div>
      </div>
      <div class="qr-wrap">
        <Qr text={roomLink(code)} />
        <div class="qr-cap">
          <QrCode size={13} style="vertical-align:-2px" /> {t('Scan to join')}
        </div>
      </div>
    </div>
  );
}
