import { computed, effect } from '@preact/signals';
import { PeerSoundSheet } from './PeerSoundSheet.tsx';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import {
  AudioWaveform,
  Download,
  Check,
  DoorOpen,
  Ellipsis,
  AudioLines,
  Lock,
  LockOpen,
  LogOut,
  MessageSquare,
  Mic,
  MicOff,
  MonitorUp,
  MonitorX,
  Piano,
  RefreshCw,
  Settings,
  Share2,
  SwitchCamera,
  Video,
  VideoOff,
  Volume2,
  WifiOff,
  X,
  Speech,
  Headphones,
  Circle,
  Smartphone,
} from 'lucide-preact';
import { session, roleLabel } from '../app/session.ts';
import { REACTIONS } from '../app/chat.ts';
import type { PeerView } from '../app/participants.ts';
import { installUpdate } from '../app/update.ts';
import { settings, update } from '../app/settings.ts';
import { isMobile } from '../app/platform.ts';
import { looksLikeHeadphones } from '../media/output-name.ts';
import { prettyCode } from '../net/code.ts';
import { SignalBars } from './common.tsx';
import { holdMoved, strayTap } from './taps.ts';
import { Logo, Wordmark } from './icons.tsx';
import {
  closeAll,
  closeSheetOfOthers,
  menu,
  openSettings,
  panel,
  panelAtStart,
  sheet,
  showPanel,
  soundFrom,
  toggleChat,
  toggleMenu,
  writing,
} from './state.ts';
import { useGivesWay } from './gives-way.ts';
import { MusicStrip, stripShown, toggleMusic, toolPlays } from './Music.tsx';
import { SoundPanel } from './SoundPanel.tsx';
import { PeerTile, SelfPip, Waiting } from './Tiles.tsx';
import { ChatPanel } from './Chat.tsx';
import { MidiSheet } from './MidiSheet.tsx';
import { SettingsSheet } from './SettingsSheet.tsx';
import { LockSheet, ShareSheet } from './ShareSheet.tsx';
import { t } from '../app/i18n.ts';
import { length, RecChip, RecordMenu, RecoverBanner } from './Record.tsx';
import { ScoreView, scoreShown } from './Score.tsx';
import { LessonTimer } from './Timer.tsx';
import { YouTubeView, videoShown } from './Video.tsx';
import { ShortcutsSheet, useShortcuts } from './Shortcuts.tsx';
import { PhoneCamSheet } from './PhoneCam.tsx';
import { toast } from '../app/notify.ts';
import { allowText, problemText, turnCamera, turnMicrophone, useCameraTrouble } from './devices.ts';
import { dragging, useFilesDropped } from './drop.ts';
import { useBackCloses } from './back.ts';
import { focusOn, leaveMenu } from './focus.ts';

/** MediaRecorder and a canvas's stream: every current browser (not some embedded web views) */
const canRecord =
  typeof MediaRecorder !== 'undefined' &&
  typeof HTMLCanvasElement !== 'undefined' &&
  'captureStream' in HTMLCanvasElement.prototype;

/** Lights up while notes flow, in either direction. */
function MidiLed({ on }: { on: boolean }) {
  const last = Math.max(session.midi.lastLocal.value, session.midi.lastRemote.value);
  const [flash, setFlash] = useState(false);
  useEffect(() => {
    if (!last) return;
    setFlash(true);
    const t = setTimeout(() => setFlash(false), 140);
    return () => clearTimeout(t);
  }, [last]);
  return <span class={`led ${flash ? 'flash' : on ? 'on' : ''}`} />;
}

/** the microphone level in the control bar, bound to its element: no re-render at every frame */
const micLevelStyle = computed(() => `transform:scaleY(${session.meter.level.value.toFixed(2)})`);

export function Room() {
  const peers = session.peers.value;
  const rp = session.roomPhase.value;
  const denied = session.denied.value;
  const withScore = (scoreShown.value || videoShown.value) && !denied && rp !== 'joining';

  useLayoutEffect(() => closeSheetOfOthers(peers.map((p) => p.id)), [peers]);
  useLayoutEffect(() => {
    panelAtStart();
    return closeAll;
  }, []);
  useShortcuts();
  useCameraTrouble();
  useBackCloses();
  const inside = !denied && rp === 'in';
  useFilesDropped(
    inside
      ? (files) => {
          for (const f of files) session.sendFile(f);
          showPanel('chat');
        }
      : null,
  );

  return (
    <div class="room" data-chat={!!panel.value} data-writing={!!writing.value} data-testid="room">
      <div class="atmos" />
      <TopBar />
      <main class={`stage ${withScore ? 'with-score' : ''}`}>
        <Banners />
        {withScore && (
          <div class="stage-main">
            {scoreShown.value && <ScoreView />}
            {/* beside a score: small, in its corner (the same player: a new one would begin again) */}
            {videoShown.value && <YouTubeView key="video" small={scoreShown.value} />}
          </div>
        )}
        {denied ? (
          <Knocking />
        ) : rp === 'joining' ? (
          <Joining />
        ) : session.alone.value ? (
          withScore ? null : (
            <Waiting />
          )
        ) : (
          <TileGrid />
        )}
        {!denied && rp !== 'joining' && <SelfPip />}
        <Reactions />
      </main>
      {stripShown.value && <MusicStrip />}
      <ControlBar />
      {panel.value === 'sound' && <SoundPanel />}
      {panel.value === 'chat' && <ChatPanel />}
      {dragging.value && <div class="drop-hint">{t('Drop to share with everyone')}</div>}
      {sheet.value === 'midi' && <MidiSheet />}
      {sheet.value === 'settings' && <SettingsSheet />}
      {sheet.value === 'share' && <ShareSheet />}
      {sheet.value === 'lock' && <LockSheet />}
      {soundFrom.value && <PeerSoundSheet />}
      {sheet.value === 'shortcuts' && <ShortcutsSheet />}
      {sheet.value === 'phone-cam' && <PhoneCamSheet />}
    </div>
  );
}

function TileGrid() {
  const peers = session.peers.value;
  const tiles: { peer: PeerView; extra: boolean }[] = [];
  const visible = (p: PeerView) => !(p.quiet && p.link !== 'connected') && !session.waits(p);
  for (const p of peers) {
    if (!visible(p) || p.info.of) continue;
    if (p.remote?.extra && p.extra) tiles.push({ peer: p, extra: true });
    tiles.push({ peer: p, extra: false });
    // their phones, right after them
    for (const c of peers) if (c.info.of === p.id && visible(c)) tiles.push({ peer: c, extra: false });
  }
  // the phones of this side (shown here too: the angle is checked at a glance), and of someone not here yet
  for (const c of peers) {
    if (c.info.of && visible(c) && !tiles.some((x) => x.peer === c)) tiles.push({ peer: c, extra: false });
  }
  const n = tiles.length;
  const cls = n === 1 ? 'n1' : n === 2 ? 'n2' : n <= 4 ? 'n4' : 'many';
  return (
    <div class={`tiles ${cls}`}>
      {tiles.map((t) => (
        <PeerTile key={`${t.peer.id}${t.extra ? ':x' : ''}`} peer={t.peer} extra={t.extra} ambient={n === 1} />
      ))}
    </div>
  );
}

/** What the top bar says, and what goes first where it has no room for all of it: what is said elsewhere too, or once.
 * That one is recorded, the timer, and the button to share the room stay. (styles.css says what each of them is.) */
const TOP_BAR = ['name', 'relay', 'lock-word', 'recorder', 'delay', 'mark', 'code', 'lock', 'signal'];

function TopBar() {
  const code = session.code.value;
  const policy = session.policy.value;
  const peers = session.peers.value;
  const count = session.headcount.value;
  // (while someone is reconnecting, the last figures are of the path that is gone; a phone lent as a camera makes no sound)
  const heard = peers.filter((p) => p.link === 'connected' && !p.info.of && session.heardAfter(p) !== null);
  const stats = heard.map((p) => p.stats);
  const worst = heard.length ? Math.max(...heard.map((p) => session.heardAfter(p)!)) : null;
  const quality = stats.some((x) => x!.quality === 'poor')
    ? 'poor'
    : stats.some((x) => x!.quality === 'fair')
      ? 'fair'
      : stats.length
        ? 'good'
        : 'unknown';
  const relayed = stats.some((x) => x!.relayed);
  const bar = useRef<HTMLElement>(null);
  useGivesWay(bar, TOP_BAR);
  return (
    <header class="topbar" ref={bar}>
      <Logo size={30} />
      <Wordmark />
      <button
        class="code-chip"
        onClick={() => (sheet.value = 'share')}
        aria-label={t('Room {code}. Share the room', { code })}
        data-testid="code-chip"
      >
        <span class="lbl">{t('Room')}</span>
        <span class="code-text">{prettyCode(code)}</span>
        <span class="share-ico">
          <Share2 />
        </span>
      </button>
      {/* (at the door one does not know who is inside, and has no say in it) */}
      {!session.denied.value && (
        <button
          class="lock-chip"
          onClick={() => (sheet.value = 'lock')}
          title={policy.locked ? t('Limited to {n} people', { n: policy.limit }) : t('Anyone with the link can join')}
          data-testid="lock-chip"
        >
          {policy.locked ? <Lock /> : <LockOpen />}
          <span>
            {count}
            {policy.locked ? `/${policy.limit}` : ''}
          </span>
          <span class="txt">{policy.locked ? t('locked') : t('open')}</span>
        </button>
      )}
      <RecChip />
      <span class="spacer" />
      <LessonTimer />
      {stats.length > 0 && (
        <button class="net-chip" onClick={() => openSettings('connection')} title={t('Connection details')}>
          <SignalBars quality={quality} />
          <span class="txt">
            {worst} ms{relayed && <span class="relay"> · {t('relayed')}</span>}
          </span>
        </button>
      )}
    </header>
  );
}

function Banners() {
  const knocks = session.knocks.value;
  const needsTap = session.needsTap.value;
  const relayFailed = session.relayFailed.value && session.relayUp.value === 0;
  const policy = session.policy.value;
  // (who knocked first gives up, and the "Let in" of the next one moves up to that place)
  const stack = useRef<HTMLDivElement>(null);
  useEffect(() => holdMoved(stack.current!), []);
  return (
    <div class="banner-stack" ref={stack} aria-live="polite">
      <RecoverBanner />
      <MicTrouble />
      {relayFailed && <NoMeetingPoint />}
      {knocks.map((k) => (
        <div class="banner" key={k.id} data-testid="knock">
          <DoorOpen />
          <div class="grow">
            <b>{t('{name} ({role}) is knocking', { name: k.name, role: roleLabel(k.role) })}</b>
            <small>{t('The room is limited to {n} people.', { n: policy.limit })}</small>
          </div>
          <button class="btn btn-sm btn-primary" onClick={() => session.letIn(k)}>
            {t('Let in')}
          </button>
          <button
            class="icon-btn"
            title={t('Leave them outside')}
            aria-label={t('Leave them outside')}
            onClick={() => session.dismissKnock(k)}
          >
            <X />
          </button>
        </div>
      ))}
      {/* (the last one: any press starts the sound, and takes it away. Above the others, it moved the button that was being
      pressed from under the finger, and the press was lost) */}
      {needsTap && (
        <div class="banner">
          <Volume2 />
          <div class="grow">
            <b>{t('Sound is paused by the browser')}</b>
            <small>{t('One tap turns it on.')}</small>
          </div>
          <button class="btn btn-sm btn-primary" onClick={() => session.resumeSound()}>
            {t('Turn on sound')}
          </button>
        </div>
      )}
    </div>
  );
}

/** The lesson goes on without it: on a phone it lies over the score's tools, so it can be closed. (Until it is reached
 * again: this is not here then, and forgets that it was closed.) */
function NoMeetingPoint() {
  const [closed, setClosed] = useState(false);
  if (closed) return null;
  return (
    <div class="banner" data-testid="no-meeting-point">
      <WifiOff />
      <div class="grow">
        <b>{t("Can't reach the meeting point")}</b>
        <small>{t('Check the internet connection. Retrying by itself; connected lessons continue.')}</small>
      </div>
      <button class="icon-btn" aria-label={t('Close')} onClick={() => setClosed(true)}>
        <X />
      </button>
    </div>
  );
}

/** The microphone was lost, or the system has silenced it: nobody would notice here, playing on. (Someone who joined
 * without one closes it, and is muted. An observer is not expected to be heard: told when they press Unmute, once.) */
function MicTrouble() {
  const media = session.media;
  const why = media.audioProblem.value;
  // (entered before the browser's question was answered. A microphone that is allowed opens sooner than this)
  const [unanswered, setUnanswered] = useState(false);
  const asking = media.asking.value;
  useEffect(() => {
    setUnanswered(false);
    if (!asking) return;
    const later = setTimeout(() => setUnanswered(true), 2000);
    return () => clearTimeout(later);
  }, [asking]);
  const waits = !why && asking && unanswered && !media.audio.value;
  if (!media.micOn.value || session.self.value.role === 'observer') return null;
  if (!why && !waits && !media.micSilent.value) return null;
  return (
    <div class="banner" data-testid="mic-trouble">
      <MicOff />
      <div class="grow">
        <b>{t('The others do not hear you')}</b>
        <small>
          {why
            ? problemText(why, 'microphone')
            : waits
              ? allowText()
              : t('Your system has silenced the microphone: a call, another app, or a key that mutes it.')}
        </small>
      </div>
      {!waits && (
        <button class="btn btn-sm btn-primary" onClick={() => void media.retryMicrophone()}>
          {t('Try again')}
        </button>
      )}
      <button class="icon-btn" aria-label={t('Stay muted')} onClick={() => media.setMicOn(false)}>
        <X />
      </button>
    </div>
  );
}

function Joining() {
  return (
    <div class="card center-card" data-testid="joining">
      <span class="spinner" style="width:30px;height:30px;border-width:3px" />
      <h2>{t('Joining {code}…', { code: prettyCode(session.code.value) })}</h2>
      <p>{t('Finding the others and opening a direct connection.')}</p>
    </div>
  );
}

function Knocking() {
  const reason = session.denied.value;
  const policy = session.policy.value;
  if (reason === 'version') {
    return (
      <div class="card center-card">
        <div class="big-ico">
          <RefreshCw />
        </div>
        <h2>{t('A newer version is in use')}</h2>
        <p>{t('The others use a newer Sonora Live. Reload to update, then join again.')}</p>
        <button class="btn btn-primary" onClick={() => void installUpdate()}>
          {t('Reload')}
        </button>
      </div>
    );
  }
  return (
    <div class="card center-card" data-testid="knocking">
      <div class="big-ico">
        <DoorOpen />
      </div>
      <h2>{t('This lesson is full')}</h2>
      <p>
        {t("The room is limited to {n} people. We let them know you're knocking: someone inside can let you in.", {
          n: policy.limit,
        })}
      </p>
      <div style="display:flex;align-items:center;gap:10px;color:var(--muted)">
        <span class="spinner" /> {t('Waiting to be let in…')}
      </div>
      <button class="link-btn" onClick={() => session.toLobby(null)}>
        {t('Start a new room instead')}
      </button>
    </div>
  );
}

function Reactions() {
  const list = session.reactions.value;
  const peers = session.peers.value;
  return (
    <div class="reactions" aria-hidden="true">
      {list.map((r) => {
        const who = r.from === session.selfId ? t('You') : (peers.find((p) => p.id === r.from)?.info.name ?? '');
        const left = 12 + ((r.id * 37) % 70);
        return (
          <div class="reaction" key={r.id} style={{ left: `${left}%` }}>
            {r.emoji}
            <small>{who}</small>
          </div>
        );
      })}
    </div>
  );
}

type SoundChoice = 'headphones' | 'speakers' | 'voice';

/** The sound modes of the control bar: the one choice most people need. */
const soundChoices = (): { value: SoundChoice; title: string; sub: string; icon: typeof AudioWaveform }[] => [
  {
    value: 'headphones',
    title: t('Headphones'),
    sub: t('Studio sound: nothing processed, the lowest delay.'),
    icon: Headphones,
  },
  {
    value: 'speakers',
    title: t('Speakers'),
    sub: t('The others’ sound is taken out of your microphone, so they never hear themselves.'),
    icon: Volume2,
  },
  {
    value: 'voice',
    title: t('Voice only'),
    sub: t('Speech processing, for talking in a noisy room (it takes part of the music out).'),
    icon: Speech,
  },
];

/** The sound mode now: voice only when chosen, else what this side listens on. */
const soundChoice = computed<SoundChoice>(() => (settings.value.sound === 'voice' ? 'voice' : session.listening.value));

/** Where the headphones / speakers answer comes from, in a few words. */
function listeningNote(): string {
  const s = settings.value;
  const label = session.media.outputLabel.value;
  if (s.echo !== 'auto') return t('Chosen for every output (Settings → Sound).');
  if (session.media.answer.value)
    return t('For this visit only: this browser does not say whether headphones are plugged in.');
  if (s.outputs[label]) return t('Remembered for {name}.', { name: label });
  // (on an iPhone the name is that of a microphone, and nothing is concluded from it)
  return !label || (looksLikeHeadphones(label) && !session.media.headphones.value)
    ? t('Guessed: browsers do not say whether it is headphones. Choose to be sure.')
    : t('Guessed from its name ({name}): browsers do not say whether it is headphones. Choose to be sure.', {
        name: label,
      });
}

/** leaving is one tap more: with others here, or with something that would be gone */
const asksToLeave = computed(() => session.peers.value.length > 0 || session.onlyHere.value);

function ControlBar() {
  const media = session.media;
  const mic = media.micLive.value;
  const cam = media.camOn.value;
  const mode = session.soundMode.value;
  const choice = soundChoice.value;
  const unread = session.chat.unread.value;
  const midiOn = session.midi.devices.connected.value;
  const sharing = media.extra.value.is === 'screen';
  const music = stripShown.value;
  const open = menu.value;
  const recording = session.recorder.state.value !== 'idle';

  // (something in it was chosen: this runs at once, before the menu is taken off the page. useSignalEffect waits a frame)
  useEffect(() => effect(() => void (menu.value || leaveMenu(true))), []);
  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => {
      if (!(e.target as HTMLElement).closest('.menu, .ctl, .timer-chip') && !strayTap()) menu.value = null;
    };
    // the window is another: what it hung from may be elsewhere, and the menu beside the screen (on a phone, where the
    // menus hang from the bar, they stay: styles.css)
    const turned = () => {
      const r = document.querySelector('.menu')?.getBoundingClientRect();
      // (beside the page, not beside what is seen of it: on an iPhone enlarged with two fingers, innerWidth is that part)
      const page = document.documentElement.getBoundingClientRect();
      if (r && (r.left < page.left || r.right > page.right)) menu.value = null;
    };
    window.addEventListener('pointerdown', close);
    window.addEventListener('resize', turned);
    // (or it was turned already, between the tap and now)
    turned();
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('resize', turned);
    };
  }, [open]);

  const shareOrStop = async () => {
    if (sharing) return media.stopExtra();
    if ((await media.shareScreen()) === 'failed')
      toast({
        kind: 'warn',
        title: t('The screen could not be shared'),
        body: t('Try another window or tab. On a Mac, the browser needs the permission for it in the system settings.'),
      });
  };

  // (each menu has a key: another one must not take over its buttons, taps.ts tells them apart)
  const soundMenu = (
    <div key="sound" class="menu sound-menu" role="menu" data-testid="sound-menu">
      {soundChoices().map((o) => (
        <button
          class="menu-item"
          role="menuitemradio"
          aria-checked={choice === o.value}
          onClick={() => {
            if (o.value === 'voice') update({ sound: 'voice' });
            else session.setListening(o.value);
            menu.value = null;
          }}
        >
          <o.icon />
          <span style="flex:1">
            <b>{o.title}</b>
            <small>{o.sub}</small>
          </span>
          {choice === o.value && <Check size={16} />}
        </button>
      ))}
      <p class="menu-note">
        {listeningNote()}{' '}
        <button
          class="link-btn"
          onClick={() => {
            menu.value = null;
            openSettings('audio');
          }}
        >
          {t('More in Settings')}
        </button>
      </p>
    </div>
  );

  return (
    <nav class="controls" aria-label={t('Lesson controls')}>
      <div class="controls-row">
        <div class="bar-group">
          <button
            class={`ctl ${mic ? '' : 'off'}`}
            onClick={() => void turnMicrophone(!mic)}
            aria-label={mic ? t('Mute microphone') : t('Unmute microphone')}
            data-testid="btn-mic"
          >
            {mic ? <Mic /> : <MicOff />}
            <span>{mic ? t('Mute') : t('Unmute')}</span>
            {mic && (
              <span class="mic-level">
                <i style={micLevelStyle} />
              </span>
            )}
          </button>
          <button
            class={`ctl ${cam ? '' : 'off'}`}
            onClick={() => turnCamera(!cam)}
            aria-label={cam ? t('Turn camera off') : t('Turn camera on')}
            data-testid="btn-cam"
          >
            {cam ? <Video /> : <VideoOff />}
            <span>{t('Camera')}</span>
          </button>
          <div class="ctl-wrap">
            <button
              class="ctl hide-sm"
              onClick={() => toggleMenu('sound')}
              aria-haspopup="menu"
              aria-expanded={open === 'sound'}
              title={t('Sound mode')}
              data-testid="btn-sound"
            >
              {choice === 'headphones' ? <Headphones /> : choice === 'speakers' ? <Volume2 /> : <Speech />}
              <span>
                {choice === 'headphones' ? t('Headphones') : choice === 'speakers' ? t('Speakers') : t('Voice')}
                {/* voice only for a moment, while the piano plays through MIDI */}
                <span class="lbl-long">{choice !== 'voice' && mode === 'voice' ? ` · ${t('voice')}` : ''}</span>
              </span>
            </button>
            {open === 'sound' && soundMenu}
          </div>
        </div>

        <div class="bar-group">
          <button
            class={`ctl ${midiOn ? 'active' : ''}`}
            onClick={() => (sheet.value = 'midi')}
            aria-label={t('MIDI instrument')}
            data-testid="btn-midi"
          >
            <Piano />
            <span>MIDI</span>
            <MidiLed on={midiOn} />
          </button>
          <button
            class={`ctl ${music ? 'active' : ''}`}
            onClick={toggleMusic}
            aria-pressed={music}
            title={t('Piano, track, score, metronome and tuner')}
            data-testid="btn-music"
          >
            <AudioLines />
            <span>{t('Music')}</span>
            {!music && toolPlays.value && <span class="led on" role="img" aria-label={t('in use')} />}
          </button>
          {media.canShareScreen ? (
            <button class={`ctl hide-sm ${sharing ? 'active' : ''}`} onClick={shareOrStop} aria-pressed={sharing}>
              {sharing ? <MonitorX /> : <MonitorUp />}
              <span>{sharing ? t('Stop') : t('Share')}</span>
            </button>
          ) : isMobile ? (
            <button class="ctl hide-sm" onClick={() => session.flipCamera()} disabled={!cam}>
              <SwitchCamera />
              <span>{t('Flip')}</span>
            </button>
          ) : null}
          {canRecord && (
            <div class="ctl-wrap">
              <button
                class={`ctl hide-sm ${recording ? 'rec-on' : ''}`}
                onClick={() => toggleMenu('rec')}
                aria-haspopup="dialog"
                aria-expanded={open === 'rec'}
                aria-label={
                  recording ? t('Recording · {time}', { time: length(session.recorder.elapsed.value) }) : undefined
                }
                data-opens="rec"
                data-testid="btn-rec"
              >
                <Circle fill={recording ? 'currentColor' : 'none'} />
                <span>{recording ? length(session.recorder.elapsed.value) : t('Record')}</span>
              </button>
              {open === 'rec' && <RecordMenu />}
            </div>
          )}
          <button
            class={`ctl ${panel.value === 'chat' ? 'active' : ''}`}
            onClick={toggleChat}
            aria-pressed={panel.value === 'chat'}
            data-opens="chat"
            data-testid="btn-chat"
          >
            <MessageSquare />
            <span>{t('Chat')}</span>
            {unread > 0 && panel.value !== 'chat' && <span class="badge">{unread}</span>}
          </button>
          <button class="ctl hide-sm" onClick={() => openSettings('audio')} data-testid="btn-settings">
            <Settings />
            <span>{t('Settings')}</span>
          </button>
          <div class="ctl-wrap more-wrap">
            <button
              class="ctl show-sm"
              onClick={() => toggleMenu('more')}
              data-opens="rec"
              data-testid="btn-more"
              aria-haspopup="menu"
              aria-expanded={open === 'more' || open === 'sound-more' || open === 'rec-more'}
            >
              <Ellipsis />
              <span>{t('More')}</span>
            </button>
            {open === 'more' && (
              <div key="more" class="menu" role="menu">
                <div class="emoji-row" style="justify-content:space-between">
                  {REACTIONS.slice(0, 5).map((e) => (
                    <button
                      onClick={() => {
                        session.react(e);
                        menu.value = null;
                      }}
                    >
                      {e}
                    </button>
                  ))}
                </div>
                <button class="menu-item" onClick={() => toggleMenu('sound-more')}>
                  {choice === 'headphones' ? <Headphones /> : choice === 'speakers' ? <Volume2 /> : <Speech />}
                  <span>
                    <b>
                      {t('Sound: {mode}', {
                        mode:
                          choice === 'headphones'
                            ? t('headphones')
                            : choice === 'speakers'
                              ? t('speakers')
                              : t('voice only'),
                      })}
                    </b>
                    <small>{t('Tap to change')}</small>
                  </span>
                </button>
                <button
                  class="menu-item"
                  onClick={() => {
                    toggleMusic();
                    menu.value = null;
                  }}
                >
                  <AudioLines />
                  <span>
                    <b>{music ? t('Hide the music tools') : t('Music tools')}</b>
                    <small>{t('Piano, track, score, metronome and tuner')}</small>
                  </span>
                </button>
                {canRecord && (
                  <button class="menu-item" onClick={() => toggleMenu('rec-more')} data-testid="more-rec">
                    <Circle fill={recording ? 'currentColor' : 'none'} />
                    <span>
                      <b>
                        {recording
                          ? t('Recording · {time}', { time: length(session.recorder.elapsed.value) })
                          : t('Record the lesson')}
                      </b>
                      <small>{t('Saved on this device')}</small>
                    </span>
                  </button>
                )}
                {media.canShareScreen && (
                  <button
                    class="menu-item"
                    onClick={() => {
                      menu.value = null;
                      shareOrStop();
                    }}
                    data-testid="more-share"
                  >
                    {sharing ? <MonitorX /> : <MonitorUp />}
                    <span>
                      <b>{sharing ? t('Stop sharing the screen') : t('Share a screen')}</b>
                      <small>{t('A window, a tab with its sound, or everything')}</small>
                    </span>
                  </button>
                )}
                {!isMobile && (
                  <button
                    class="menu-item"
                    onClick={() => {
                      menu.value = null;
                      sheet.value = 'phone-cam';
                    }}
                    data-testid="more-phonecam"
                  >
                    <Smartphone />
                    <span>
                      <b>{t('A phone as a camera')}</b>
                      <small>{t('On the hands, the bow, the pedals')}</small>
                    </span>
                  </button>
                )}
                {isMobile && (
                  <button
                    class="menu-item"
                    disabled={!cam}
                    onClick={() => {
                      session.flipCamera();
                      menu.value = null;
                    }}
                  >
                    <SwitchCamera />
                    <span>
                      <b>{t('Switch camera')}</b>
                    </span>
                  </button>
                )}
                <button
                  class="menu-item"
                  onClick={() => {
                    menu.value = null;
                    sheet.value = 'share';
                  }}
                >
                  <Share2 />
                  <span>
                    <b>{t('Invite')}</b>
                  </span>
                </button>
                <button
                  class="menu-item"
                  onClick={() => {
                    menu.value = null;
                    openSettings('audio');
                  }}
                  data-testid="more-settings"
                >
                  <Settings />
                  <span>
                    <b>{t('Settings')}</b>
                  </span>
                </button>
              </div>
            )}
            {open === 'sound-more' && soundMenu}
            {open === 'rec-more' && <RecordMenu />}
          </div>
        </div>

        <div class="ctl-wrap">
          <button
            class="ctl leave"
            onClick={() => (asksToLeave.peek() ? toggleMenu('leave') : session.leave())}
            aria-haspopup={asksToLeave.value ? 'menu' : undefined}
            aria-expanded={open === 'leave'}
            data-opens="leave"
            data-testid="btn-leave"
          >
            <LogOut />
            <span>{t('Leave')}</span>
          </button>
          {open === 'leave' && (
            <div class="menu at-end" role="menu">
              {session.score.unsaved.value && (
                <button
                  class="menu-item"
                  onClick={() => void session.score.save()}
                  disabled={session.score.saving.value}
                  data-testid="leave-save-score"
                >
                  {session.score.saving.value ? <span class="spinner" /> : <Download />}
                  <span>
                    <b>{session.score.saving.value ? t('Saving…') : t('Save the score')}</b>
                    <small>{t('With what was written on it, which is gone once everyone has left.')}</small>
                  </span>
                </button>
              )}
              <button class="menu-item" onClick={() => session.leave()} data-testid="confirm-leave">
                <LogOut color="var(--red)" />
                <span>
                  <b>{t('Leave the lesson')}</b>
                  <small>
                    {recording
                      ? t('Camera and microphone turn off, and your recording is saved.')
                      : t('Camera and microphone turn off.')}{' '}
                    {session.chat.waits.value &&
                      `${t('What waits in the chat for whoever comes is not sent any more.')} `}
                    {session.headcount.value > 1
                      ? session.chat.receivedFiles.value && t('The files in the chat are gone once you leave.')
                      : session.chat.received.value && t('The chat and its files are gone once you leave.')}
                  </small>
                </span>
              </button>
              <button
                class="menu-item"
                onClick={() => {
                  menu.value = null;
                  focusOn('leave');
                }}
              >
                <X />
                <span>
                  <b>{t('Stay')}</b>
                </span>
              </button>
            </div>
          )}
        </div>
      </div>
    </nav>
  );
}
