import { useEffect, useState } from 'preact/hooks';
import {
  AudioWaveform,
  Bell,
  Download,
  ExternalLink,
  Headphones,
  Languages,
  Mic,
  Settings,
  ShieldCheck,
  Speech,
  TriangleAlert,
  Video,
  Volume2,
  Keyboard,
  Smartphone,
} from 'lucide-preact';
import { browserLang, LANGUAGES, t, type LanguageSetting } from '../app/i18n.ts';
import { session } from '../app/session.ts';
import { instrumentAgain, settings, update, type EchoSetting } from '../app/settings.ts';
import { askNotifications, chime, howToAllow, notifyPermission, toast, unlockChimes } from '../app/notify.ts';
import { installable, promptInstall } from '../app/pwa.ts';
import { REPO_URL, isMobile, telephoneEcho } from '../app/platform.ts';
import { AUDIO_QUALITY, VIDEO_QUALITY, type AudioQuality, type VideoQuality } from '../media/constraints.ts';
import { canPickSpeaker, listDevices, type DeviceLists } from '../media/local.ts';
import { hasBuiltInTurn, relayIncomplete } from '../net/ice.ts';
import { LevelBars, NoneInUse, Rich, Seg, Sheet, ToggleRow } from './common.tsx';
import { pickCamera, pickMicrophone, problemText, voiceOnlyHint } from './devices.ts';
import { SoundCheck } from './SoundCheck.tsx';
import { SoundCheckButton } from './Check.tsx';
import { midiSyncTip } from './SoundPanel.tsx';
import { sheet, settingsTab, type SettingsTab } from './state.ts';
import { GitHubIcon } from './icons.tsx';
import { RecordingsSection } from './Record.tsx';
import { TimerSettings } from './Timer.tsx';
import { LibrarySection } from './Library.tsx';

const tabs = (): { id: SettingsTab; label: string }[] => [
  { id: 'audio', label: t('Sound') },
  { id: 'video', label: t('Video') },
  { id: 'room', label: t('Room') },
  { id: 'connection', label: t('Connection') },
  { id: 'about', label: t('General') },
];

const audioLabel = (q: AudioQuality) => ({ standard: t('Standard'), high: t('High'), studio: t('Studio') })[q];
const audioHint = (q: AudioQuality) =>
  ({
    standard: t('96 kbps · slow or mobile connections'),
    high: t('192 kbps stereo · recommended'),
    studio: t('320 kbps stereo · broadcast quality'),
  })[q];
/** how the two browsers reach each other */
export const viaLabel = (v: 'local' | 'internet' | 'relay') =>
  v === 'local'
    ? t('Direct, same local network')
    : v === 'internet'
      ? t('Direct, across the internet')
      : t('Through a relay server (no direct path)');

/** why the browser sends less video than asked (WebRTC's qualityLimitationReason) */
const limitLabel = (r: string) =>
  r === 'cpu'
    ? t('limited by the processor')
    : r === 'bandwidth'
      ? t('limited by the network')
      : t('limited ({reason})', { reason: r });
const videoLabel = (q: VideoQuality) =>
  ({ sd: t('Data saver · 360p'), hd: t('HD · 720p'), fhd: t('Full HD · 1080p') })[q];

export function SettingsSheet() {
  const tab = settingsTab.value;
  const [devices, setDevices] = useState<DeviceLists>({ mics: [], cams: [], speakers: [] });
  useEffect(() => {
    let open = true;
    const list = () => void listDevices().then((d) => open && setDevices(d));
    list();
    // plugged in or taken out while the settings are open
    navigator.mediaDevices?.addEventListener?.('devicechange', list);
    return () => {
      open = false;
      navigator.mediaDevices?.removeEventListener?.('devicechange', list);
    };
  }, []);
  return (
    <Sheet
      title={t('Settings')}
      icon={<Settings />}
      wide
      onClose={() => (sheet.value = null)}
      tabs={
        <div class="sheet-tabs" role="tablist">
          {tabs().map((x) => (
            <button role="tab" aria-selected={tab === x.id} onClick={() => (settingsTab.value = x.id)}>
              {x.label}
            </button>
          ))}
        </div>
      }
    >
      {tab === 'audio' && <AudioTab devices={devices} />}
      {tab === 'video' && <VideoTab devices={devices} />}
      {tab === 'room' && <RoomTab />}
      {tab === 'connection' && <ConnectionTab />}
      {tab === 'about' && <AboutTab />}
    </Sheet>
  );
}

const fmtDb = (db: number) => `${db >= 0 ? '+' : ''}${Math.round(db)}`;

function AudioTab({ devices }: { devices: DeviceLists }) {
  const s = settings.value;
  const media = session.media;
  const mode = session.soundMode.value;
  const clipping = session.meter.clipping.value;
  return (
    <>
      <div class="section">
        <h3>{t('Your microphone')}</h3>
        <p class="lead" style="margin-top:0">
          {t('What the others hear from you. They can change it too, since they hear it.')}
        </p>
        <Seg<'pure' | 'voice'>
          label={t('Your microphone')}
          value={s.sound === 'voice' ? 'voice' : 'pure'}
          onChange={(v) => update({ sound: v === 'voice' ? 'voice' : instrumentAgain() })}
          options={[
            {
              value: 'pure',
              label: (
                <>
                  <AudioWaveform /> {t('Instrument and voice')}
                </>
              ),
            },
            {
              value: 'voice',
              label: (
                <>
                  <Speech /> {t('Voice only')}
                </>
              ),
            },
          ]}
        />
        <p class="lead">
          {s.sound === 'voice'
            ? t("The browser's speech processing: removes background noise and echo, and part of the music with it.")
            : t(
                'No noise suppression, no automatic volume, stereo when your microphone has it: every sustain, pedal and pianissimo arrives as played.',
              )}
        </p>
        {s.sound !== 'voice' && (
          <ToggleRow
            title={t('Voice only while my piano plays through MIDI')}
            sub={voiceOnlyHint()}
            checked={s.sound === 'auto'}
            onChange={(v) => update({ sound: v ? 'auto' : 'pure' })}
          />
        )}
        {mode === 'pure' && session.listening.value === 'speakers' && (
          <ToggleRow
            title={t('Automatic level (on speakers)')}
            sub={
              s.autoLevel
                ? t(
                    'Brings a quiet microphone up slowly, from your loudest moments, and keeps a forte from clipping: a crescendo stays a crescendo.',
                  ) +
                  (session.engine.levelDb.value != null
                    ? ` ${t('Now: {db} dB.', { db: fmtDb(session.engine.levelDb.value) })}`
                    : '')
                : t('Your microphone exactly as it comes: set its level in your system’s sound settings.')
            }
            checked={s.autoLevel}
            onChange={(v) => update({ autoLevel: v })}
          />
        )}
      </div>

      <div class="section">
        <h3>{t('Listening on')}</h3>
        <Seg<EchoSetting>
          label={t('Listening on')}
          value={s.echo}
          onChange={(v) => update({ echo: v })}
          options={[
            { value: 'auto', label: t('Auto') },
            { value: 'on', label: t('Speakers') },
            { value: 'off', label: t('Headphones') },
          ]}
        />
        <p class="lead">
          {s.echo === 'auto' && (
            <Rich
              text={
                media.headphones.value
                  ? t('Now: <b>headphones</b> ({name}). Nothing reaches your microphone, so nothing is taken out.', {
                      name: media.outputLabel.value || t('as you said'),
                    })
                  : t('Now: <b>speakers</b>. Choose Headphones if you wear some: then nothing is processed.')
              }
            />
          )}
          {s.echo === 'on' &&
            t('The sound of your speakers is taken out of your microphone: the others never hear themselves.')}
          {s.echo === 'off' &&
            t(
              'Nothing is taken out of your microphone: only with headphones, or the others hear themselves and it can howl.',
            )}
        </p>
        <SoundCheckButton />
        {session.pureEcho.value && mode === 'pure' && (
          <>
            <h4 class="sub-h">{t('Echo cancelling on speakers')}</h4>
            <Seg<'std' | 'music'>
              label={t('Echo cancelling on speakers')}
              value={session.musicSafe.value ? 'music' : 'std'}
              onChange={(v) => update({ canceller: v === 'music' ? 'music' : 'browser' })}
              options={[
                { value: 'std', label: t('Standard') },
                { value: 'music', label: t('Music-safe') },
              ]}
            />
            <p class="lead">
              {session.musicSafe.value
                ? t(
                    'Music-safe: your playing is never turned down while the others play, but a little echo may remain, especially on phone or laptop speakers. It learns your room in the first seconds the others play.',
                  )
                : t(
                    'Standard: the browser’s echo cancelling. It removes echo reliably, but turns your playing down a little while the others play. Try Music-safe if your sustained notes sound cut for the others.',
                  )}{' '}
              {telephoneEcho &&
                (session.musicSafe.value
                  ? t(
                      'It is the default on phones, tablets and in Safari: their own echo cancelling is made for telephone calls, and can take a piano out altogether.',
                    )
                  : t(
                      'On phones, tablets and in Safari it is made for telephone calls, and can take a piano out altogether: Music-safe keeps it.',
                    ))}{' '}
              {t('Either way, a backing track playing here is always taken out of your microphone.')}
            </p>
          </>
        )}
        {session.pureEcho.value && mode === 'voice' && (
          <p class="lead">{t('Voice only always uses the browser’s echo cancelling.')}</p>
        )}
        {mode === 'pure' && !session.pureEcho.value && !media.headphones.value && (
          <div class="hint hint-warn">
            <Headphones />
            <span>{t('Echo cancelling is off: wear headphones, or the others will hear themselves.')}</span>
          </div>
        )}
      </div>

      <div class="section">
        <h3>MIDI</h3>
        <ToggleRow
          title={t('Others’ notes wait for their sound')}
          sub={midiSyncTip()}
          checked={s.midiSync}
          onChange={(v) => update({ midiSync: v })}
        />
      </div>

      <div class="section">
        <h3>{t('Background noise')}</h3>
        <p class="lead" style="margin-top:0">
          {t(
            'Whoever hears it removes it: tap the sound label on someone’s picture to clean the steady noise (hiss, a fan) from what you hear from them.',
          )}
        </p>
      </div>

      <div class="section">
        <h3>{t('Quality')}</h3>
        <Seg<AudioQuality>
          label={t('Audio quality')}
          value={s.audioQuality}
          onChange={(v) => update({ audioQuality: v })}
          options={(Object.keys(AUDIO_QUALITY) as AudioQuality[]).map((k) => ({ value: k, label: audioLabel(k) }))}
        />
        <p class="lead">
          {t('{quality}. Opus codec, 10 ms frames, no silence suppression.', { quality: audioHint(s.audioQuality) })}
        </p>
      </div>

      <div class="section">
        <h3>{t('Microphone')}</h3>
        <select
          class="select"
          value={media.microphoneId}
          onChange={(e) => void pickMicrophone((e.currentTarget as HTMLSelectElement).value)}
          aria-label={t('Microphone')}
        >
          <NoneInUse of={devices.mics} id={media.microphoneId} what={t('Microphone')} />
          {devices.mics.map((d, i) => (
            <option value={d.deviceId}>{d.label || t('Microphone {n}', { n: i + 1 })}</option>
          ))}
        </select>
        <div style="display:flex;align-items:center;gap:10px;color:var(--text-2);font-size:13.5px">
          <Mic size={16} />
          <LevelBars level={session.meter.level} clipping={session.meter.clipping} on={media.micLive.value} n={12} />
          {media.channels.value !== null && (
            <span>
              {media.channels.value >= 2 && !session.meter.oneSided.value ? t('Stereo input') : t('Mono input')}
            </span>
          )}
        </div>
        {clipping && (
          <div class="hint hint-bad">
            <TriangleAlert />
            <span>
              {t(
                "Your microphone is overloaded (it clips on loud passages). Lower its input level in your system's sound settings, or move it a little further from the instrument.",
              )}
            </span>
          </div>
        )}
      </div>

      {canPickSpeaker && devices.speakers.length > 0 ? (
        <div class="section">
          <h3>{t('Speakers or headphones')}</h3>
          <div style="display:flex;gap:8px">
            <select
              class="select"
              value={media.output.value || devices.speakers[0]?.deviceId}
              onChange={(e) => update({ speakerId: (e.currentTarget as HTMLSelectElement).value })}
              aria-label={t('Speakers')}
            >
              {devices.speakers.map((d, i) => (
                <option value={d.deviceId}>{d.label || t('Output {n}', { n: i + 1 })}</option>
              ))}
            </select>
            <button
              class="btn"
              onClick={() => {
                unlockChimes();
                chime('join');
              }}
            >
              <Volume2 /> {t('Test')}
            </button>
          </div>
        </div>
      ) : (
        <div class="section" data-testid="output-system">
          <h3>{t('Speakers or headphones')}</h3>
          <p class="hint">
            {isMobile
              ? t(
                  'A phone or a tablet plays the lesson where it plays everything else: on your headphones as soon as they are connected.',
                )
              : t(
                  'This browser plays the lesson on your computer’s sound output, all of it on the same one: to use an audio interface or other headphones, choose it in your system’s sound settings (on a Mac: System Settings → Sound → Output). Chrome and Edge can choose it here.',
                )}
          </p>
        </div>
      )}

      <SoundCheck />

      <div class="section">
        <ToggleRow
          title={t('Join and message sounds')}
          sub={t('A soft chime when someone joins, leaves or writes.')}
          checked={s.joinSound}
          onChange={(v) => update({ joinSound: v })}
        />
      </div>
    </>
  );
}

function VideoTab({ devices }: { devices: DeviceLists }) {
  const s = settings.value;
  const media = session.media;
  const extra = media.extra.value.is;
  const [second, setSecond] = useState('');
  const addSecond = async () => {
    const why = await media.addCamera(second);
    if (why) toast({ kind: 'warn', title: problemText(why, 'camera') });
  };
  return (
    <>
      <div class="section">
        <h3>{t('Camera')}</h3>
        <select
          class="select"
          value={media.cameraId}
          onChange={(e) => {
            void pickCamera((e.currentTarget as HTMLSelectElement).value);
          }}
          aria-label={t('Camera')}
        >
          <NoneInUse of={devices.cams} id={media.cameraId} what={t('Camera')} />
          {devices.cams.map((d, i) => (
            <option value={d.deviceId}>{d.label || t('Camera {n}', { n: i + 1 })}</option>
          ))}
        </select>
      </div>
      <div class="section">
        <h3>{t('Quality')}</h3>
        <Seg<VideoQuality>
          label={t('Video quality')}
          value={s.videoQuality}
          onChange={(v) => {
            update({ videoQuality: v });
            void media.restartVideo(undefined, v);
          }}
          options={(Object.keys(VIDEO_QUALITY) as VideoQuality[]).map((k) => ({
            value: k,
            label: videoLabel(k).split(' · ')[1],
          }))}
        />
        <p class="lead">
          {t('{quality}. Smooth motion is kept first, so hands stay fluid.', { quality: videoLabel(s.videoQuality) })}
        </p>
      </div>
      {!isMobile && (
        <div class="section">
          <h3>{t('More cameras')}</h3>
          <p class="lead">
            {t('Show the keys from above, your hands or your feet next to your face. The others see all of them.')}
          </p>
          <button
            class="btn btn-sm"
            style="justify-self:start"
            onClick={() => (sheet.value = 'phone-cam')}
            data-testid="settings-phonecam"
          >
            <Smartphone /> {t('A phone as a camera')}
          </button>
          {devices.cams.length > 1 &&
            (extra === 'camera' ? (
              <button class="btn" onClick={() => media.stopExtra()}>
                {t('Stop second camera')}
              </button>
            ) : (
              <div style="display:flex;gap:8px">
                <select
                  class="select"
                  value={second}
                  onChange={(e) => setSecond((e.currentTarget as HTMLSelectElement).value)}
                  aria-label={t('Second camera')}
                >
                  <option value="">{t('Or a second camera on this computer…')}</option>
                  {devices.cams
                    .filter((d) => d.deviceId !== media.cameraId)
                    .map((d, i) => (
                      <option value={d.deviceId}>{d.label || t('Camera {n}', { n: i + 1 })}</option>
                    ))}
                </select>
                <button class="btn" disabled={!second} onClick={() => void addSecond()}>
                  <Video /> {t('Add')}
                </button>
              </div>
            ))}
        </div>
      )}
      <div class="section">
        <ToggleRow
          title={t('Blur my background')}
          sub={
            session.media.blur.value === 'slow'
              ? t('Turned off: this device could not keep up, and the lesson comes first.')
              : session.media.blur.value === 'failed'
                ? t('The blur could not start: check the connection, or try an up-to-date Chrome, Edge or Firefox.')
                : t('Done on this device; the first time takes a few seconds to load. It uses some battery.')
          }
          checked={s.blur}
          onChange={(v) => update({ blur: v })}
        />
        <ToggleRow
          title={t('Mirror my preview')}
          sub={t('Only for you: the others always see the real image.')}
          checked={s.mirror}
          onChange={(v) => update({ mirror: v })}
        />
        <ToggleRow
          title={t('Start with the camera off')}
          sub={t('Otherwise it starts as you left it.')}
          checked={s.startCamOff}
          onChange={(v) => update({ startCamOff: v })}
        />
      </div>
    </>
  );
}

function RoomTab() {
  const s = settings.value;
  const policy = session.policy.value;
  const held = session.controlsHeld.value;
  const perm = notifyPermission.value;
  return (
    <>
      <div class="section">
        <h3>{t('This room')}</h3>
        <ToggleRow
          title={t('Limit to {n} people', { n: policy.limit })}
          sub={
            held
              ? t('The host decides who can join while holding the controls.')
              : t('Others have to knock; someone inside can let them in. Change the size from the lock in the top bar.')
          }
          checked={policy.locked}
          disabled={held}
          onChange={(v) => {
            session.setPolicy({ locked: v });
            update({ lockRooms: v });
          }}
        />
      </div>
      <div class="section">
        <h3>{t('Lesson timer')}</h3>
        <p class="lead" style="font-size:13px">
          {t(
            'Only for you, in the top bar: the time since the lesson started, or the time left, with a soft chime five minutes before the end.',
          )}
        </p>
        <TimerSettings />
      </div>
      <RecordingsSection />
      <div class="section">
        <h3>{t('Notifications')}</h3>
        <ToggleRow
          title={t('Notify me when someone joins')}
          sub={
            perm === 'granted'
              ? t('A system notification when this tab is in the background, plus a chime.')
              : perm === 'denied'
                ? `${t('Notifications are blocked')}. ${howToAllow()} ${t('A chime still plays.')}`
                : perm === 'unsupported'
                  ? t('Not available in this browser (on iPhone and iPad: install the app first). A chime still plays.')
                  : t('Your browser asks for permission first. Without it, a chime still plays.')
          }
          checked={s.notifyJoin}
          disabled={perm === 'unsupported'}
          onChange={(v) => {
            update({ notifyJoin: v });
            if (v) void askNotifications(true);
          }}
        />
        {s.notifyJoin && perm === 'default' && (
          <button class="btn btn-sm" style="justify-self:start" onClick={() => void askNotifications(true)}>
            <Bell /> {t('Allow notifications')}
          </button>
        )}
      </div>
    </>
  );
}

function ConnectionTab() {
  const peers = session.peers.value;
  const s = settings.value;
  const [turn, setTurn] = useState(s.turn);
  return (
    <>
      <div class="section">
        <h3>{t('Meeting point')}</h3>
        <p class="lead">
          {t(
            '{up}/{total} rendezvous servers reachable. They only pass the encrypted handshake, nothing of the lesson itself.',
            {
              up: session.relayUp.value,
              total: session.relayTotal.value,
            },
          )}
        </p>
      </div>
      {peers.length === 0 && <p class="lead">{t('Connection details appear here once someone joins.')}</p>}
      {peers.map((p) => {
        const st = p.stats;
        return (
          <div class="section" data-role={p.info.role}>
            <h3 style="color:var(--rc)">{p.info.name}</h3>
            {p.link === 'reconnecting' ? (
              <p class="lead">{t('Reconnecting…')}</p>
            ) : !st ? (
              <p class="lead">{t('Measuring…')}</p>
            ) : (
              <table class="stats">
                <tbody>
                  <tr>
                    <td>{t('Path')}</td>
                    <td>{st.via ? `${viaLabel(st.via)} · ${st.path}` : '—'}</td>
                  </tr>
                  <tr>
                    <td>{t('Network round trip')}</td>
                    <td>{st.rtt ?? '—'} ms</td>
                  </tr>
                  <tr>
                    <td>{t('Their sound reaches you in (est.)')}</td>
                    <td>{session.heardAfter(p) ?? '—'} ms</td>
                  </tr>
                  <tr>
                    <td>{t('Jitter buffer')}</td>
                    <td>{st.bufferMs} ms</td>
                  </tr>
                  <tr>
                    <td>{t('Audio in / out')}</td>
                    <td>
                      {st.audioInKbps} / {st.audioOutKbps} kbps
                    </td>
                  </tr>
                  <tr>
                    <td>{t('Audio codec')}</td>
                    <td>
                      {st.audioCodec || 'opus'}{' '}
                      {st.audioChannels === 2 ? t('stereo') : st.audioChannels === 1 ? t('mono') : ''}
                      {st.audioOutPps ? ` · ${t('{n} ms frames', { n: Math.round(1000 / st.audioOutPps) })}` : ''}
                    </td>
                  </tr>
                  <tr>
                    <td>{t('Audio packet loss')}</td>
                    <td>{st.audioLossPct.toFixed(1)} %</td>
                  </tr>
                  <tr>
                    <td>{t('Video in')}</td>
                    <td>
                      {st.theirsPaused
                        ? t('Picture paused, to keep the sound whole')
                        : st.videoIn && st.videoIn.w
                          ? `${st.videoIn.w}×${st.videoIn.h} · ${st.videoIn.fps} fps · ${st.videoIn.kbps} kbps`
                          : '—'}
                    </td>
                  </tr>
                  <tr>
                    <td>{t('Video out')}</td>
                    <td>
                      {st.oursPaused
                        ? t('Picture paused, to keep the sound whole')
                        : st.videoOut && st.videoOut.w
                          ? `${st.videoOut.w}×${st.videoOut.h} · ${st.videoOut.fps} fps${st.videoOut.limit !== 'none' ? ` · ${limitLabel(st.videoOut.limit)}` : ''}`
                          : '—'}
                    </td>
                  </tr>
                </tbody>
              </table>
            )}
          </div>
        );
      })}
      <details class="details">
        <summary>
          <ShieldCheck /> {t('Strict network? Add a TURN relay')}
        </summary>
        <div class="details-body">
          <p>
            {hasBuiltInTurn()
              ? t(
                  'Most connections are direct. A few networks (some offices, schools, mobile carriers) block that; a TURN relay gets through. This site already has one configured; you can add your own.',
                )
              : t(
                  'Most connections are direct. A few networks (some offices, schools, mobile carriers) block that; a TURN relay gets through. You can use your own, for example a free Metered account or your own coturn server.',
                )}
          </p>
          <input
            class="input"
            placeholder="turn:relay.example.com:3478, turns:relay.example.com:443"
            value={turn.urls}
            onInput={(e) => setTurn({ ...turn, urls: (e.currentTarget as HTMLInputElement).value })}
            aria-label={t('TURN addresses')}
          />
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
            <input
              class="input"
              placeholder={t('Username')}
              value={turn.username}
              onInput={(e) => setTurn({ ...turn, username: (e.currentTarget as HTMLInputElement).value })}
              aria-label={t('TURN username')}
            />
            <input
              class="input"
              type="password"
              placeholder={t('Credential')}
              value={turn.credential}
              onInput={(e) => setTurn({ ...turn, credential: (e.currentTarget as HTMLInputElement).value })}
              aria-label={t('TURN credential')}
            />
          </div>
          {relayIncomplete(turn) && (
            <div class="hint hint-warn" role="status" data-testid="turn-incomplete">
              <TriangleAlert />
              <span>
                {t(
                  'Not usable like this: the address starts with turn: or turns:, and has a username and a credential.',
                )}
              </span>
            </div>
          )}
          {/* (grey once it is saved) */}
          <button
            class="btn btn-sm"
            style="justify-self:start"
            disabled={
              turn.urls === s.turn.urls && turn.username === s.turn.username && turn.credential === s.turn.credential
            }
            onClick={() => update({ turn })}
          >
            {t('Save (used for new connections)')}
          </button>
        </div>
      </details>
    </>
  );
}

function AboutTab() {
  const pref = settings.value.language;
  return (
    <>
      <div class="section">
        <h3>
          <Languages size={16} style="vertical-align:-3px" /> {t('Language')}
        </h3>
        <select
          class="select"
          aria-label={t('Language')}
          value={pref}
          onChange={(e) => update({ language: (e.currentTarget as HTMLSelectElement).value as LanguageSetting })}
          data-testid="language"
        >
          <option value="auto">{t('Automatic')}</option>
          {LANGUAGES.map((l) => (
            <option value={l.value}>{l.name}</option>
          ))}
        </select>
        {pref === 'auto' && (
          <p class="lead" style="font-size:13px">
            {t('Following this browser: {language}.', {
              language: LANGUAGES.find((l) => l.value === browserLang())!.name,
            })}
          </p>
        )}
      </div>
      <LibrarySection />
      {!isMobile && (
        <div class="section">
          <h3>
            <Keyboard size={16} style="vertical-align:-3px" /> {t('Keyboard shortcuts')}
          </h3>
          <p class="lead" style="font-size:13px">
            {t(
              'M mutes, V turns the camera off, Space plays the track, T starts the metronome… Press ? in the lesson for all of them.',
            )}
          </p>
          <button class="btn btn-sm" style="justify-self:start" onClick={() => (sheet.value = 'shortcuts')}>
            {t('Show the shortcuts')}
          </button>
        </div>
      )}
      <div class="section">
        <h3>Sonora Live</h3>
        <p class="lead">
          {t(
            'Remote music lessons that sound like the room. Peer-to-peer video, pure instrument sound and two-way MIDI, in the browser. Free and open source (MIT).',
          )}
        </p>
        <p class="lead" style="font-size:13px;color:var(--muted)">
          {t('Version {version}', { version: __APP_VERSION__ })} · {__APP_COMMIT__}
        </p>
        <div class="code-actions">
          <a class="btn btn-sm" href={REPO_URL} target="_blank" rel="noopener">
            <GitHubIcon size={16} /> {t('Source on GitHub')}
          </a>
          {installable.value && (
            <button class="btn btn-sm" onClick={() => void promptInstall()}>
              <Download /> {t('Install app')}
            </button>
          )}
        </div>
      </div>
      <div class="section">
        <h3>{t('Privacy')}</h3>
        <p class="lead">
          {t(
            'No account. Audio, video, chat, files and MIDI travel directly between the browsers, encrypted (DTLS-SRTP); where a network allows no direct path, through a relay that cannot read them. The short handshake that lets you find each other passes through public rendezvous servers, encrypted with a key made from the room code. Recordings, your library and your preferences stay on this device, and everyone in the lesson is told while someone records.',
          )}
        </p>
      </div>
      <div class="section">
        <h3>{t('Credits')}</h3>
        <p class="lead" style="font-size:13.5px">
          {t(
            'Built-in piano: the Splendid Grand Piano (Steinway, public domain samples by Akai, remastered by the SFZ Instruments project) · Fonts: Instrument Serif and Instrument Sans (SIL Open Font License) · Emoji picker: emoji-picker-element · Icons: Lucide',
          )}{' '}
          ·{' '}
          <a href={`${REPO_URL}#credits`} target="_blank" rel="noopener">
            {t('all credits')} <ExternalLink size={12} />
          </a>
        </p>
      </div>
    </>
  );
}
