<p align="center">
  <img src="public/icons/icon-192.png" width="112" height="112" alt="Sonora Live">
</p>

<h1 align="center">Sonora Live</h1>

<p align="center">
  <b>Remote music lessons that sound like the room.</b><br>
  Peer-to-peer video, pure unprocessed instrument sound, and two-way MIDI between the teacher's and the
  student's pianos, in the browser. No account, no install, no server in the middle.
</p>

<p align="center">
  <a href="https://sonora-live.github.io/"><b>▶&nbsp;Open Sonora Live</b></a>
  &nbsp;·&nbsp;
  <a href="#features">Features</a>
  &nbsp;·&nbsp;
  <a href="#play-together-over-midi">MIDI</a>
  &nbsp;·&nbsp;
  <a href="#works-everywhere">Platforms</a>
  &nbsp;·&nbsp;
  <a href="#how-it-works">How it works</a>
  &nbsp;·&nbsp;
  <a href="#privacy">Privacy</a>
</p>

<p align="center">
  <a href="https://github.com/sonora-live/sonora-live/actions/workflows/ci.yml"><img src="https://github.com/sonora-live/sonora-live/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI"></a>
  <a href="https://github.com/sonora-live/sonora-live/actions/workflows/sync-website.yml"><img src="https://github.com/sonora-live/sonora-live/actions/workflows/sync-website.yml/badge.svg?branch=main" alt="Deploy"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-f5b544" alt="MIT license"></a>
  <img src="https://img.shields.io/badge/PWA-installable-52d6b4" alt="Installable web app">
</p>

<p align="center">
  <img src="docs/screenshots/lesson.webp" alt="A lesson in Sonora Live: the student's hands on the keys, the teacher's score as a picture-in-picture, the student's chord lit up on the 88-key display, and the chat" width="100%">
</p>

---

Video-call apps are built for speech. Their noise suppression decides that a sustained chord is noise, their echo
cancelling chops the decay of a note, automatic gain flattens a crescendo, and the sound arrives in mono at a
fraction of the bitrate music needs. Teachers end up hunting for "original sound" switches that reset every call.

**Sonora Live is built for the lesson.** Open the page and your room exists. Send the 6-character code or the link,
and your student opens it and you are face to face, hearing each other's instruments the
way they actually sound. With a digital piano on each side, the notes themselves travel: what the student plays
sounds on the teacher's piano, and what the teacher plays sounds on the student's.

## Features

### Sound that is the instrument

- **Pure sound by default**: no noise suppression, no automatic gain, stereo when your microphone or interface has
  it, heard in stereo too on headphones and wherever the browser cancels the echo. Every pedal, pianissimo and long
  decay arrives as played, the way [Cleanfeed](https://cleanfeed.net) treats broadcast audio.
- **Headphones or speakers, one tap**: the lobby asks *Wearing headphones?* and the *Sound* button in the control
  bar always shows the answer (Headphones, Speakers, or Voice only). Headphones means studio sound: nothing processed
  at all, the lowest delay. Browsers do not tell headphones from speakers, so the first answer is a guess from the
  output's name; once chosen, it is remembered for that output (an audio interface, the laptop's speakers) and
  switches by itself when you plug in or out. Where the name does not say which of the two it is (some phones and
  laptops), your answer holds for that visit only: the others would hear themselves the day you play on the loudspeaker.
- **Echo cancelling on speakers**, in two ways. The browser's own, the default on computers, removes echo reliably
  (its noise suppression and automatic gain stay off). The _music-safe_ one, the default on phones, tablets and in
  Safari, whose own echo cancelling is made for telephone calls and can take a piano out altogether: the app subtracts what the
  speakers play from the microphone (a linear echo canceller, [SpeexDSP](https://gitlab.xiph.org/xiph/speexdsp)'s MDF
  compiled to WebAssembly, full band at 48 kHz, in an AudioWorklet, no added delay) and does not turn your playing
  down, also when you play the same notes together (once it has heard the others alone for a few seconds), but may leave
  some echo on small speakers. It only listens to a copy of the others' voices: what you hear of them
  plays on its own shortest path, whatever the canceller costs. It finds by itself how late the speakers are heard,
  also through a drum beat or after a change of output. With headphones (chosen in the lobby or the _Sound_
  button, or guessed from the output's name), nothing is processed at all.
- **Automatic level for music**: like a sound engineer setting the input gain once: slow, from the loudest moments
  of the last seconds, with a soft limiter; a quiet microphone is brought up, a crescendo stays a crescendo.
- **Everyone's sound at a glance**: the *Sound* tab beside the chat shows each person's microphone, echo cancelling,
  level and MIDI settings in one compact card each, and any musician can change them (on that person's device, which
  says who changed what); hover or long-press a label for what it does.
- **MIDI in time with the sound**: MIDI arrives before the sound of the same moment (it skips the microphone, the
  audio frames and the jitter buffer). Each listener holds a person's notes (keys and sound) for that difference,
  measured continuously (their send time plus this side's jitter buffer), so voice, microphone and MIDI stay
  together; the voice itself is never delayed.
- **Sound lab** (`?lab`): put the laptop next to the piano and it measures, in your room, the room noise, the echo
  each kind of processing removes, your piano's level and how much of it is kept while the other side plays; a
  summary to copy and a recording to download.
- **Opus tuned for music**: 192 kbps stereo by default (96 to 320 kbps), full band, **10 ms frames** instead of
  20 (one frame less delay at each end), no silence suppression that would cut a quiet sustained note, and
  in-band error correction against packet loss.
- **Sound never waits for the picture**: audio and video are not lip-synced on purpose. Lip sync holds the sound back
  until the slower video has been decoded; here the sound plays the instant it arrives.
- **Sound and MIDI before video**: when the connection starts to queue (a slow upload, busy Wi-Fi), the video gives
  way at once, and comes back once the queue is gone, so a note never waits behind a picture. On a line too narrow even
  for the sound (below about 350 kbit/s) that is sent smaller, at 96 kbit/s and then 64, rather than arrive in pieces; and
  where the line has room for nothing else, the picture pauses, and both are told. And a file, a track or a score goes only
  as fast as leaves the sound alone.
- **Whoever hears it decides**: tap the sound label on someone's picture to see what you hear from them and fix it:
  their microphone (instrument and voice, or voice only) and their echo cancelling are changed on their device, and
  they are told who changed what; the steady background noise removal (hiss, a fan, air conditioning taken out, the
  instrument and voices kept as they are, unlike speech noise suppression; about 30 ms) cleans what you hear only. Observers
  can only change what they hear.
- **Voice only while MIDI plays**: while your piano reaches the others as MIDI, your microphone switches to speech
  processing, so talking stays clear and the piano is not sent twice; it switches back by itself. That is for talking:
  a long note, sung or played on another instrument, fades in it. If you sing at your digital piano, turn the switch
  off (*Settings → Sound*, or the MIDI panel); the piano's sound is then in the microphone too. It only ever applies on
  the side whose instrument plays through MIDI.
- **Backing tracks** (the *Track* button): load an MP3, WAV or FLAC file and it reaches everyone once, then plays on
  each side from the original file, never through the microphone or the codec. Play, pause, position, speed (pitch
  kept), key (in semitones) and a repeated passage are shared; the volume is each person's own. Speed and key are
  [Signalsmith Stretch](https://signalsmith-audio.co.uk/code/stretch/), each change scheduled on the audio clock.
  Choose who plays or sings along: they hear the track on time, and everyone else hears it later by exactly how
  long that person's sound takes to reach them, so voice and track arrive together (measured within 25 ms at 200 ms
  each way, see below). On speakers, the track is always taken out of the microphone (a canceller that knows exactly
  what the track plays), whichever echo cancelling is chosen. It is played from memory: up to 40 minutes, 15
  on a phone, a tablet or a computer with 4 GB. Whoever reloads the page, or comes later, gets it from anyone who has
  it.
- **Kept in time for the whole lesson**: whoever the track and the metronome follow tells everyone where they are
  every two seconds, so two computers' clocks drifting apart (tens of milliseconds an hour) never add up. On
  speakers, the delay of your speakers and microphone is measured once by itself (two short sounds) and remembered
  for that output: browsers report only part of it (Safari little). Still hear someone a little ahead of the clicks or
  behind them? Move them by ear with **− / +** next to *+N ms here*; it is kept for that person.
- **One output for everything**: the voices, the track, the metronome and the piano always play on the same device.
  Chrome and Edge let you choose it in *Settings → Sound*; Firefox and Safari play everything on the system's
  output (choose an audio interface in the system's sound settings), since they cannot move the app's own sound
  to another device.
- **YouTube together**: paste a link in the Track panel and everyone watches it in time, on the same shared timeline
  as a backing track: Play, seeking and speed are shared, and each side plays it as late as the sound of whoever
  pressed Play reaches it. YouTube's player takes seconds to load, more on a slow connection: the others wait while
  it loads for whoever pressed Play, so nobody misses the beginning, and stay within a third of a second (YouTube's
  player is no more exact). A recording cannot contain it: browsers keep YouTube's picture and sound apart.
- **Clip warning**: with automatic gain off, the meter tells you when a forte passage overloads your microphone.
- **It comes back by itself**: a phone call that takes the sound, headphones unplugged, a microphone another app
  held: the others are heard again, and your microphone opens again, without a reload. When it cannot, the room says
  *The others do not hear you*, why, and what to do.

### Play together over MIDI

- **Tap MIDI, pick your piano, done.** USB instruments, system MIDI ports, and **Bluetooth LE MIDI instruments
  connected straight from the browser** (no pairing in the system settings).
- What you play sounds **on the other side's instrument**: notes, velocity, sustain, sostenuto and soft pedals.
- **No instrument on the other side?** It plays on the **built-in concert grand**: a Steinway sampled in four velocity
  layers, with real damper behaviour (the top octave and a half rings on, as on a grand), half-pedalling,
  re-striking, a touch of concert-hall reverb, and a limiter so a fortissimo chord with the pedal down never
  distorts. It can also be an **electric piano, an organ or strings**, synthesised on the spot: each player's choice
  travels with their notes, so the others hear it as they chose.
- **An 88-key display** shows everyone's notes and pedals, yours in gold. Click, touch, or use the computer keyboard
  (A W S E D… like a DAW, and the same places on other keyboard layouts) to play to the other side without an
  instrument.
- **Loss-proof**: MIDI travels unordered and unacknowledged like game inputs, with redundancy and state snapshots, so a
  lost packet never leaves a note hanging. **Loop-proof**: instruments that echo what they receive (MIDI thru) are
  recognised, so the teacher never hears their own notes back.
- Channel selection and a *Test* button that plays C–E–G on your instrument, for the pianos that listen on one
  channel only.

### Rooms in one tap

- A **room is created the moment you open the page**, with a 6-character code (no look-alike characters), a link, a
  QR code and the phone's share sheet.
- **Locked to 2 people by default** (adjustable from 2 to 12). Anyone else **knocks**; everyone inside sees who it is
  and can let them in with one click. That place goes with them: five minutes after they left, the next one knocks
  again.
- **Join notifications**, on by default: a soft chime, a toast, a system notification when the tab is in the
  background (the browser asks for it when you open a room or copy its link), a counter in the tab title, and a
  vibration on phones.
- **Musicians and observers**: everyone who opens the room's link plays and talks, with nothing to choose; a parent
  or a guest gets the observer's link instead (from the share sheet), and comes in to watch and listen. On the keys
  and in the chat you are in gold, the other musicians in green and observers in lilac.
- **Nobody is needed to keep the room open**: anyone can leave or reload without ending the lesson. A reload rejoins
  as the same person, even in a full room, and two people opening the same link at the same moment always find each
  other. Whoever opened the room (and shared its code) can **hold the shared controls**: the track, the metronome,
  recording, the others' sound settings and the room's size are then theirs alone, while everyone keeps their own
  microphone, camera and volume. It survives their reload and is released the moment they leave.

### Everything a lesson needs

- **Chat** with the full emoji picker, links, typing indicator, and **files sent directly** (sheet music as PDF,
  MusicXML or a photo, a short video; up to 50 MB): drop them anywhere on the lesson or paste a picture.
- **Reactions** (👏 🎵 🔥…) floating over the video.
- **A shared score**: open a PDF or a photo of the page and everyone sees it large, on the same page (a tap on its
  number goes to any other: a method book), and writes on it
  (a pen, a highlighter, text) in their own colour, seen while it is drawn, with the writer's name at the pen's tip.
  Undo (also for closing the score, a track or a video by mistake), an eraser, your own zoom, and a PDF saved with everyone's
  annotations (pdf.js and pdf-lib, loaded only then). Scans show in every format scanners use (CCITT, JBIG2,
  JPEG 2000), and whoever leaves last is asked to save what was written.
- **Record the lesson** on your own device: everyone's picture, whole, as on screen (a shared screen or the score
  large), with everyone's sound, written a second at a time into the browser's storage, so a closed tab or a crash
  loses at most a second and the next visit offers the recording back. An ordinary MP4 (H.264 and AAC), which players
  and video editors open and can move in; with Opus instead of AAC where a tone recorded for a moment beforehand shows
  that the browser's AAC does not work, and WebM where there is no MP4 (Firefox). Optionally each person's sound in a
  file of its own, for editing: from the moment they are first heard (written in the name when that is later than the
  video) to the end, silent while they are muted. A digital piano played over MIDI is in it too, played by the built-in
  piano, and your own playing is in time with what you heard, also on Bluetooth headphones (once the sound check has
  measured them). Everyone sees a red chip while anyone records. No length limit of its own: about 1.2 GB an hour at
  720p (2.3 GB at 1080p), twice that while the file is being saved, so leave the disk a few GB of room. The last
  recordings also stay in the browser for up to two weeks (3 GB of them at most), to save a file again, and make room
  for a new one when the disk is full. If it is full all the same, the file has everything up to that moment; except in
  Chrome and Edge, which may then delete at once all that sites have stored (they tell a page nothing beforehand; the
  app says so when it happens).
- **A phone as a camera**: scan a QR code and the phone becomes your camera on the hands, the bow or the pedals: no
  sound, nothing to set up, shown next to you, up to four. It joins a full room without taking a place, and only
  sends: nobody's picture or sound goes to it, which spares its battery and everyone's upload.
- **Share your screen with its sound** (a video, a recording, a score editor): the sound goes out in stereo on a
  channel of its own; a shared tab's sound plays here through the echo canceller, so it is never sent twice. When you
  share the whole screen, Chrome and Edge leave the lesson's own sound out of it: nobody hears themselves. Or add
  a second camera on the same computer.
- **A library on your device**: the tracks and scores of past lessons, one tap to open them again for everyone.
- **Background blur**, keyboard shortcuts (press `?`), and an optional **lesson timer** with a chime five minutes
  before the end.
- **Connection panel**: the path (direct or relayed), round trip, estimated delay of the other side's sound, jitter
  buffer, bitrate, codec, packet loss, resolution.
- **Installable** as an app on every platform (it then opens in its own window and starts offline), screen kept awake
  during the lesson, preferences remembered.
- **In English, French, Spanish, German, Italian and Portuguese**, following the browser's language, with a switch in
  the lobby and in Settings → General (only the language in use is loaded). Emoji search and note names follow too
  (do3 for middle C in French and Italian, H for B in German).
- **Always the latest version**, with no refresh to force: a new release loads by itself in the lobby, and never
  interrupts a lesson (it waits until you are back in the lobby).

<p align="center">
  <img src="docs/screenshots/score.webp" alt="A shared score: the teacher's slur and a note, the student's highlight, the metronome at 72 and the keys below, while the lesson is recorded" width="100%">
</p>

<table>
  <tr>
    <td width="66%"><img src="docs/screenshots/lobby.webp" alt="The lobby: camera preview, Wearing headphones? with the sound check, room code and name"></td>
    <td><img src="docs/screenshots/mobile.webp" alt="The student's view on a phone, with the keys"></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/phonecam.webp" alt="A phone as a camera: the QR code to scan"></td>
    <td><img src="docs/screenshots/midi.webp" alt="Picking a MIDI instrument, and how your playing sounds"></td>
  </tr>
  <tr>
    <td colspan="2"><img src="docs/screenshots/settings.webp" alt="Sound settings: the microphone, headphones or speakers, the sound check"></td>
  </tr>
</table>

## Works everywhere

Open **[sonora-live.github.io](https://sonora-live.github.io/)** in any modern browser. Video, pure
sound, chat, and *hearing* the other side's MIDI on the built-in piano work everywhere. Connecting your own instrument
depends on what the browser allows:

| | Video & pure sound | USB MIDI instrument | Bluetooth MIDI instrument |
|---|:---:|:---:|:---:|
| **Windows** · Chrome, Edge | ✅ | ✅ | ✅ in the browser, or with [Perfect Bluetooth MIDI](https://github.com/mayerwin/Perfect-Bluetooth-MIDI-For-Windows) |
| **macOS** · Chrome, Edge | ✅ | ✅ | ✅ in the browser, or paired in Audio MIDI Setup |
| **Android** · Chrome | ✅ | ✅ with a USB OTG adapter | ✅ in the browser |
| **ChromeOS** | ✅ | ✅ | ✅ in the browser |
| **Linux** · Chrome, Edge | ✅ | ✅ | ✅ paired with BlueZ (or Web Bluetooth flag) |
| **Firefox** (Windows, macOS, Linux) | ✅ | ✅ switched on before Firefox is started | paired in the system (macOS, Linux) |
| **Safari** (macOS) | ✅ | use Chrome or Edge | use Chrome or Edge |
| **iPhone, iPad** | ✅ | with the free [Web MIDI Browser](https://apps.apple.com/app/id953846217) app | with [Web MIDI Browser](https://apps.apple.com/app/id953846217) or [Bluefy](https://apps.apple.com/app/id1492822055) |

> [!NOTE]
> **Bluetooth piano on Windows not listed?** Windows usually keeps Bluetooth MIDI instruments away from browsers (its
> new MIDI system is still rolling out). Either use **Connect a Bluetooth instrument** in Sonora Live's MIDI panel
> (Chrome and Edge connect to it directly), or install the free
> **[Perfect Bluetooth MIDI for Windows](https://github.com/mayerwin/Perfect-Bluetooth-MIDI-For-Windows)**, which
> makes the piano appear like a USB instrument to every app. The MIDI panel shows this tip on Windows.

> [!NOTE]
> **iPhone and iPad**: Apple's WebKit, which every iOS browser uses, has no Web MIDI, whatever the cable. The free apps
> above open the same room with MIDI; without them, you still see and hear everything the other side plays.

## Tips for a great lesson

- **Wear headphones**, wired if you can (Bluetooth headphones add 100–200 ms of delay): the sound is then
  untouched, with no echo cancelling needed. On speakers, say so in the *Sound* menu: echo cancelling is then on.
- **Testing with two devices in the same room?** Each microphone hears the other device's speakers directly, and
  no echo cancelling can remove that: it howls. Use headphones on at least one, or separate rooms.
- **Cable or 5 GHz Wi-Fi** beats a crowded 2.4 GHz network; the connection panel shows what you get.
- **Point a second camera at the keys**: a webcam above the keyboard, or a phone, both in *Settings → Video* (*A phone
  as a camera*: it sends its picture only, so it cannot howl, and takes no place in the room).
- **Teaching on a digital piano?** Connect it on both sides: you play to each other's instruments, and the microphones
  switch to voice only so you can talk over the music. If you also sing, or play another instrument, turn that off (one
  switch in the MIDI panel): speech processing lets long notes fade.
- **Microphone too loud?** If the meter says *Too loud* on forte passages, lower the input level in the system's sound
  settings: with automatic gain off, nothing does it for you.

## How it works

```mermaid
sequenceDiagram
  participant T as Teacher's browser
  participant M as Public MQTT brokers (×3)
  participant S as Student's browser
  T->>M: subscribe to hash(room code), encrypted with a key from the code
  S->>M: hello {name, role} (encrypted)
  M->>T: hello
  T->>M: welcome {members, room rules}
  M->>S: welcome
  S-->>T: WebRTC offer / answer / ICE (through the brokers)
  S<<->>T: direct, encrypted: audio · video · chat · files · MIDI
```

<details>
<summary><b>Rendezvous without a server</b></summary>
<br>

The browsers meet on free public MQTT brokers ([EMQX](https://www.emqx.com/en/mqtt/public-mqtt5-broker),
[HiveMQ](https://www.hivemq.com/mqtt/public-mqtt-broker/), [Eclipse Mosquitto](https://test.mosquitto.org)), several at
once so one being down does not matter. The
topic is a hash of the room code, and every message is encrypted with AES-GCM under a key derived from the code
(PBKDF2): the brokers see random topic names and opaque bytes, and only the short handshake goes through them (then, a
few times a minute, who is in the room).

No server says who is in. The member who has been in the room the longest answers newcomers (welcome, or "full": the newcomer
keeps knocking and everyone inside sees it; "Let in" keeps the place for that person). Whoever opened the room is its
host, also after a reload or a dropout (their place is kept for five minutes). Someone alone in a room says so every few seconds, so two people who
opened the same empty room at the same moment always merge. A tab keeps its identity across reloads, so a reload
rejoins even a full room; so does the link opened again after the browser crashed (the new tab asks the browser's other
tabs whether one of them is still in the lesson). In rooms of three or more, members share who they are connected to and repair a missing
connection by themselves; a room that an outage cut in two halves becomes one again.
</details>

<details>
<summary><b>Media: tuned like game voice chat, for music</b></summary>
<br>

- **Direct WebRTC** between the browsers (STUN to find a path through routers; an optional TURN relay for networks
  that block direct paths). Audio, video, chat and MIDI share one encrypted connection (DTLS-SRTP / SCTP).
- **Fixed media layout**: audio, camera, an extra video slot (screen or second camera) and the shared screen's sound
  are negotiated once.
  Muting, switching devices or sound modes, turning the camera off and sharing the screen are all
  `RTCRtpSender.replaceTrack`: no renegotiation, no glitch.
- **Opus settings** go into the session description each side sends (how it wants to *receive*): `stereo=1`,
  `sprop-stereo=1`, `maxaveragebitrate=510000`, `maxplaybackrate=48000`, `usedtx=0`, `useinbandfec=1`, `cbr=0`,
  `a=ptime:10`. `stereo=1` goes into its own copy too: Chromium and Safari play in mono without it, whatever arrives.
  Whoever listens on speakers with the music-safe canceller hears mono, the track too (that canceller knows one sound
  for both speakers); headphones plugged in mid-lesson, and it is stereo after one short negotiation. Mono too when the sender's
  only microphone is in one input of an interface with two: it would be in one ear. The sender then caps its
  bitrate with `RTCRtpSender.setParameters` (192 kbps by default), with high priority for audio over video.
- **No lip sync**: audio and video are sent as separate media streams, so the receiver never delays the sound to
  match the video.
- **Video keeps its frame rate** (`maintain-framerate`, `contentHint: motion`) so hands stay fluid; screens keep their
  detail.
- **Recovery**: a dropped connection (Wi-Fi change, a laptop waking up) is restarted with an ICE restart instead of
  being rebuilt; signaling uses the direct channel when it works and the brokers otherwise. A browser takes six seconds
  or more to notice that nothing comes any more, and tells no page when a phone goes from the Wi-Fi to its own network:
  the app looks once a second, and has the sound back after about three.
  What was said meanwhile arrives late, all at once: each message tells when it was sent, so the track, the metronome and
  the video go on where they are; and notes played into a gone network are left out rather than heard in one heap.
- Remote sound plays from a plain `<audio>` element: nothing between the network and your ears (but for someone whose
  background noise you chose to reduce).

Measured by the browser tests over the network simulator (the numbers each run prints):

| Situation | Result |
| --- | --- |
| Backing track, 200 ms each way, the student sings along | his voice and the track reach the teacher together, within 25 ms (Chrome and Firefox) |
| Shared metronome, 200 ms each way | his playing lands on her clicks within 20 ms (Chrome and Firefox) |
| MIDI under 0 to 30 ms of jitter | the rhythm as heard stays within 3 ms |
| MIDI with 3 % loss and jitter | no note lost, none left hanging |
| A 700 kbit/s link each way | his sound keeps its 190 kbit/s, 0.4 % concealed; his picture adapts (about 300 kbit/s) |
| A 300 kbit/s link each way | his sound at 96 kbit/s, whole; his picture still moves (180p, 20 frames a second). Firefox needs up to 40 s to get there, and goes down to 64 kbit/s |
| A 150 kbit/s link each way | the pictures pause within about 15 s, and both are told; his sound goes on at 64 kbit/s, 2 to 3 % concealed (now and then a picture is tried, which costs a moment). Wider again, the pictures are back within a minute |
| A file sent while he plays, 2 Mbit/s | his sound stays whole and comes 26 ms later than before (179 ms when nothing held the file back) |
| Echo on speakers, 200 ms each way | the music-safe canceller takes 16 to 23 dB out |
| A lesson through a TURN relay | the sound at its full 192 kbit/s, the picture at 250 kbit/s: 1.4 to 2.0 Mbit/s through the relay, both ways (was 2.9) |
| Sound check | tells speakers from headphones, and measures a Bluetooth headset's extra delay |

What to expect: about **10 ms** (capture) + **10 ms** (one Opus frame) + **half the network round trip** + **20–40 ms**
(jitter buffer) + **10–40 ms** (the sound output; 100–200 more with Bluetooth headphones). Within a country, typically
60–130 ms: perfect for a lesson's back and forth.
No system can make two people play *together* across long distances (light in fibre needs ~5 ms per 1000 km each way,
and ensemble playing needs under ~25 ms); the connection panel shows the estimate for your link.
</details>

<details>
<summary><b>MIDI: game netcode for notes</b></summary>
<br>

A reliable channel would hold every later note back while a lost packet is resent. Instead, MIDI travels on an
**unordered channel without retransmissions** (`ordered: false, maxRetransmits: 0`), and loss is made harmless:

- every packet repeats the events of the last 250 ms, so a lost packet is repaired by the next one; the last packet of
  a phrase is sent twice;
- events carry sequence numbers: applied once, in order, duplicates and stale ones dropped;
- while keys or pedals are held (and five more times after the last release, ever further apart), the sender sends a **snapshot** of held notes and pedal
  positions; the receiver releases whatever it holds that the snapshot does not. Whatever is lost, a note cannot hang, and
  what someone held is let go when their connection breaks;
- a note recovered more than 400 ms late is skipped rather than played out of time (its release always goes through);
- only notes, the three piano pedals, pitch bend and all-notes-off are forwarded: a program change or volume message
  from one piano never changes the other one's sound;
- **loop prevention**: what is written to your instrument is remembered for 120 ms (300 once the instrument has
  shown that it does this); the same message coming back from its input (MIDI thru, "MIDI echo") is dropped.

Bluetooth LE MIDI instruments are driven directly over Web Bluetooth (the MIDI service and characteristic of the
MIDI Association's BLE-MIDI specification, with running status and timestamps), so they work without any system
pairing in Chrome and Edge. The wire protocol is tested under 30 % random loss (`tests/unit/wire.test.ts`).
</details>

<details>
<summary><b>The built-in piano</b></summary>
<br>

The [Splendid Grand Piano](https://sfzinstruments.github.io/pianos/splendid_grand_piano/): a Steinway sampled by Akai,
released into the public domain, remastered by the SFZ Instruments project. 226 samples (a sample every one or two
semitones, four velocity layers), served by this site in Opus (Chromium, Firefox) or AAC (Apple devices), loaded the
first time someone sends MIDI your way and cached for offline use. A recording has pianists of its own: what a digital
piano plays by itself never passes through the page. Velocity chooses the layer with equal-power crossfades, a 30 dB
loudness curve and a darker tone for very soft notes; released keys are damped like strings (longer in the bass, not at
all in the top octave and a half); the sustain pedal supports half-pedalling, sostenuto and una corda are honoured per
player, and a re-struck note damps its previous strike. A generated concert-room impulse response adds a little air,
slightly more while the sustain pedal lets the strings ring.
</details>

## Privacy

- **No account, no server in the middle.** The page is static files on GitHub Pages.
- Recordings, the library of tracks and scores, and annotated scores stay **on your device** (the browser's own
  storage); nothing is uploaded. Everyone in the lesson is told while someone records.
- Audio, video, chat, files and MIDI go **directly between the browsers**, encrypted by WebRTC (DTLS-SRTP).
- The handshake that lets you find each other passes through public MQTT brokers, **encrypted with a key made from the
  room code**; the brokers see neither the code nor the content.
- Chat messages and files live in the tabs of the people in the lesson and disappear when they leave. Whoever joins a
  lesson that is going on can read what was written in it so far; the next student, in a room the teacher stays in, sees
  nothing of the one before. (A second device of the teacher's that stays in the room must be on the same network for
  that; on another one, such as a phone on mobile data, it counts as somebody who is still in the lesson.) Preferences
  (your name, devices, settings) stay in your browser's local storage.
- If a TURN relay is configured (only used when no direct path exists), it relays encrypted packets it cannot read.

## Run it yourself

You need [Node.js](https://nodejs.org) 22.18 or newer.

```sh
git clone https://github.com/sonora-live/sonora-live.git
cd sonora-live
npm install
npm run dev
```

Open <http://localhost:5173>. The development server includes a local relay, so two tabs can meet without internet
(other devices need an https address for their camera and microphone); add `?relay=public` to use the public brokers
instead, and `?debug` to see the connection log in the console.

| Command | What it does |
|---|---|
| `npm run dev` | Development server with live reload and the local relay |
| `npm run typecheck` | TypeScript, strict |
| `npm test` | Unit tests: room rendezvous, whole lessons in one process (arrivals, reloads, sleeping laptops, failing networks, also in random order), MIDI wire protocol under loss, BLE-MIDI parser, echo filter, Opus tuning, piano mapping and loading order, translations complete |
| `npm run e2e` | Browser tests, both projects below. `-- --project chromium`: real WebRTC between Chromium instances (meet, stereo Opus in 10 ms frames, chat, MIDI to the other side's instrument without echo, lock and knock, reload, simultaneous join, auto voice mode, leave, recording and its recovery, the score with ink saved as PDF, the host's controls, a phone as a camera, a screen's sound, background blur, YouTube in time, shortcuts, six languages) |
| `npm run e2e -- --project network` | Over simulated networks (`server/netsim.ts`, its own CI job): delay, jitter, loss and capacity. A long-distance link (up to 200 ms each way, jitter): backing track, metronome and MIDI in time with the other side's sound, measured by ear, and the track's echo removed on speakers; a narrow link: the sound kept whole while the picture gives way, or pauses |
| | Also MIDI and the microphone without a track over bad networks: rhythm under jitter, 3% loss, an uneven link, the other side's sound coming back from speakers, the delay shown against the real one as the network worsens |
| `npx playwright install firefox` then `E2E_FIREFOX=1 npm run e2e -- --project firefox --project firefox-network` | The same browser tests in Firefox (on Linux: a sound server such as PulseAudio, and a display such as Xvfb for the background blur's WebGL) |
| `npm run netsim` | The network simulator on its own, to try the app by hand over a slow link (see `server/netsim.ts`) |
| `npm run format` | Prettier, the version of the lockfile |
| `npm run check` | What CI looks at before its browser tests: format, types, unit tests, build |
| `npm run build` | Production build in `dist/` (installable web app with offline support) |
| `npm run preview` then `E2E_URL=http://localhost:4173/ npm run e2e` | The browser tests against the production build |
| `npm run icons` | App icons from `tools/brand/mark.svg` |
| `node tools/screenshots.ts` | The screenshots above, from a staged lesson (with a development server on port 5180) |

### Publish on GitHub Pages

The workflow in [`.github/workflows/sync-website.yml`](.github/workflows/sync-website.yml) checks, tests and builds
the app at every push to `main`, and publishes the build to the
[sonora-live.github.io](https://github.com/sonora-live/sonora-live.github.io) repository, which GitHub Pages serves at
https://sonora-live.github.io/ (the old `/sonora-live/` address redirects there). One-time setup: a fine-grained token
with read and write access to that repository's contents, saved here as the `WEBSITE_DEPLOY_TOKEN` secret. The build
uses relative URLs, so it also works from any sub-folder or a custom domain.

Releases reach everyone without a forced refresh, although GitHub Pages caches every file for 10 minutes and the app
keeps an offline copy: every file's URL changes with its content (Vite's hashed names, and `?v=<hash>` on the icons,
emoji names and piano samples, by [`tools/versioning.ts`](tools/versioning.ts)), the service worker fetches pages from
the network first, and each build writes its id into `index.html` and `version.json`, which the running app compares
([`src/app/update.ts`](src/app/update.ts)) at start-up, every 5 minutes and when it comes back to the foreground. A
lesson keeps the version it began with, with all its files, to its end.

### Strict networks: add a TURN relay

Most connections are direct: no relay is used then. A few networks (some company or school firewalls, some mobile
carriers) block every direct path; a TURN relay gets through them, and then carries the whole lesson. Through a
relay the sound stays exactly as it is and the picture is kept small (250 kbit/s, the encoder lowering its
resolution): measured, 0.65 to 0.9 GB an hour through the relay, both ways together (was 1.3 GB with a test
camera that sends much less than a real one).

Relays can be given in two ways: fixed ones (`TURN_URLS`), and ones from a credentials endpoint (`TURN_API`). With
both, the second kind is **a reserve**: it is asked for only when the fixed ones give no way within two seconds (the
port is blocked by that network, or the allowance used up), and then takes over, in Chrome and Firefox (checked by the
network tests). So a relay with a large free allowance carries the relayed lessons, and one with a small allowance is
there for the few networks that need it. (Listing it second is not enough: a browser given both stays with whichever
answers first.) Two free plans that need no payment method on their pages, so that nothing can ever be charged (enter
no card when signing up):

- [ExpressTURN](https://www.expressturn.com/) free plan: "TCP and UDP on port 3478, and is limited to 1000 GB of
  traffic per month" (ports 80 and 443 and TLS are in its paid plan). Copy the server, username and password from
  its dashboard into the repository variables `TURN_URLS` (e.g.
  `turn:free.expressturn.com:3478?transport=udp,turn:free.expressturn.com:3478?transport=tcp`) and `TURN_USERNAME`,
  and the secret `TURN_CREDENTIAL`. They reach the page scrambled, never as plain text
  ([`src/net/scramble.ts`](src/net/scramble.ts)), but a browser must hand them to WebRTC, so someone determined can
  still read them: at worst they use up the allowance (refresh them in its dashboard), and with no card on the
  account nothing can be charged.
- [Metered](https://www.metered.ca/stun-turn) free plan ("500 MB monthly TURN usage", "No credit card required"),
  which also offers ports 80 and 443 and TLS, for networks that only let those through: its credentials endpoint
  as the repository variable `TURN_API` (`https://<app>.metered.live/api/v1/turn/credentials?apiKey=<key>`).

The deploy workflow passes these to the build. As a user, you can also enter a relay in **Settings → Connection** in
the app (kept in your browser only).

### Project layout

| Path | Contents |
|---|---|
| [`src/net`](src/net) | MQTT client and relays, room rendezvous, WebRTC links, Opus tuning, ICE servers, room codes |
| [`src/media`](src/media) | Camera, microphone and screen; sound modes; level meter |
| [`src/midi`](src/midi) | MIDI wire protocol, Web MIDI and Bluetooth LE MIDI devices, echo filter, routing, built-in piano |
| [`src/app`](src/app) | The session (everything above, wired together), chat, settings, notifications, installation, languages (`i18n.ts`, and one file for each: `fr.ts`, `es.ts`, `de.ts`, `it.ts`, `pt.ts`) |
| [`src/ui`](src/ui) | The interface (Preact + signals): lobby, room, chat, keys, MIDI and settings sheets |
| [`server/relay.ts`](server/relay.ts) | The local relay of the development server |
| [`server/netsim.ts`](server/netsim.ts) | A network simulator for tests: a TURN relay that delays, jitters and drops each browser's packets |
| [`public/piano`](public/piano) | The built-in piano's samples |
| [`tests`](tests) | Unit tests (Vitest) and browser tests (Playwright) |
| [`tools`](tools) | Build versioning (cache busting), scores for older browsers (`pdf-older.ts`), icon and screenshot generation, the echo canceller's build and its judge (`build-aec.sh`, `aec-eval.mjs`), brand sources. The screenshots and the judge need `ffmpeg` |
| [`public/emoji`](public/emoji) | The names of the emoji in each language, copied from `emoji-picker-element-data` (`<language>/cldr-native/data.json`; English and French: `emojibase`) |

Built with [Vite](https://vite.dev), [TypeScript](https://www.typescriptlang.org), [Preact](https://preactjs.com) and
[signals](https://preactjs.com/guide/v10/signals), [Workbox](https://developer.chrome.com/docs/workbox) through
[vite-plugin-pwa](https://vite-pwa-org.netlify.app), [emoji-picker-element](https://github.com/nolanlawson/emoji-picker-element),
[Lucide](https://lucide.dev) icons, [linkifyjs](https://linkify.js.org) and [uqr](https://github.com/unjs/uqr).

How the app is meant to work inside, for whoever changes it (coding agents included): [AGENTS.md](AGENTS.md), the rules
that are not obvious from the code, and [docs/state-machines.md](docs/state-machines.md), every state each part of the
app can be in and what changes it.

## Contributing

Reports from real lessons are the most useful contribution: [open an issue](https://github.com/sonora-live/sonora-live/issues/new/choose)
with each side's device, browser and instrument. [CONTRIBUTING.md](CONTRIBUTING.md) explains how to capture the
connection log and how to work on the code; security problems go through [SECURITY.md](SECURITY.md), and everyone is
expected to follow the [code of conduct](CODE_OF_CONDUCT.md).

## Credits

**Producer / Director:** Erwin Mayer · **Lead Programmer:** Claude (Anthropic)

- Built-in piano: **Splendid Grand Piano**, public domain samples by Akai, remastered by
  [SFZ Instruments](https://sfzinstruments.github.io/pianos/splendid_grand_piano/), Opus and AAC encodings from
  [smpldsnds](https://github.com/smpldsnds/sfzinstruments-splendid-grand-piano).
- Fonts: **[Instrument Serif](https://github.com/Instrument/instrument-serif)** and
  **[Instrument Sans](https://github.com/Instrument/instrument-sans)** by the Instrument Serif / Sans Project Authors,
  under the SIL Open Font License.
- Emoji picker: [emoji-picker-element](https://github.com/nolanlawson/emoji-picker-element) by Nolan Lawson
  (Apache-2.0), with data from [Emojibase](https://emojibase.dev).
- Echo cancelling: [SpeexDSP](https://gitlab.xiph.org/xiph/speexdsp)'s MDF echo canceller (BSD licence, Xiph.Org and
  Jean-Marc Valin), in `third_party/speexdsp` with its licence and the small changes marked `Sonora Live`;
  `tools/build-aec.sh` rebuilds `src/media/aec.wasm`.
- Backing track speed and key: [Signalsmith Stretch](https://signalsmith-audio.co.uk/code/stretch/) by Geraint Luff /
  Signalsmith Audio (MIT).
- Scores: [pdf.js](https://mozilla.github.io/pdf.js/) by Mozilla (Apache-2.0) to show them,
  [pdf-lib](https://pdf-lib.js.org) by Andrew Dillon (MIT) to save them annotated.
- Background blur: [MediaPipe Selfie Segmentation](https://github.com/google-ai-edge/mediapipe) by Google (Apache-2.0).
- Recordings' length in WebM: [fix-webm-duration](https://github.com/yusitnikov/fix-webm-duration) by Yuri Sitnikov
  (MIT).
- Icons: [Lucide](https://lucide.dev) (ISC).
- Rendezvous design: [Boom Buds](https://github.com/boom-buds/boom-buds).
- Bluetooth MIDI on Windows: [Perfect Bluetooth MIDI for Windows](https://github.com/mayerwin/Perfect-Bluetooth-MIDI-For-Windows).

Sonora Live is released under the [MIT License](LICENSE).
