# What can be in which state

A lesson has two or more browsers, a network that comes and goes, devices that are plugged in and pulled out, and people
who press twice. Nearly every bug this app has had was a combination nobody had thought of: a microphone opening while
the lesson was already over, a page that said "knocking" to someone who was in. So whatever has states has **one value
that says which**, changed in **one place**, and everything else is derived from it.

This page lists them all, for whoever changes one: a person or a coding agent. Each module draws its own diagram at the
top of the file; here is where to look and what to keep in mind. `tests/unit/state-machines.test.ts` compares the tables
with the source and fails when they differ.

## How it is done here

- **A tagged union in a signal**: `{ is: 'open'; mic: OpenMic }`. What exists only in one state is in that state, so it
  cannot be read, or left behind, in another. No boolean beside it that has to be kept in step.
- **One place changes it** (`become`, `setMic`, `use`…). What the old state had running (timers, listeners) ends there.
- **Derived, never copied**: `computed(() => this.mic.value.is === 'open')`. The screen reads derived values and calls
  methods; it changes no state of the lesson.
- **After an `await`, is it still so?** Compare what you hold with what is there now: the state object itself
  (`if (this.current.peek() !== entering) return`), or a token of the stay (`visit`).
- **A name ending in `State`, `Phase` or `Status`**, so that it can be found and is checked against this page.

## The lesson

| State                                            | Values                                                           | Who changes it, and what to know                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ------------------------------------------------ | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [`LessonPhase`](../src/app/session.ts)           | `lobby` `room` `left`                                            | `enter()`, `leave()`, `toLobby()`. Entering waits for several things: `visit` says whether it is still wanted.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| [`RoomState`](../src/net/room.ts)                | `idle` `entering` `joining` `knocking` `in`                      | `Room.become()`. What the screen says of the room (`roomPhase`, `denied`) derives from it. `in` also says whether we know the room (`settling`): just let in, or every connection lost, we let nobody else in.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| [`BrokerState`](../src/net/relay.ts)             | `trying` `up` `waiting`                                          | `MqttRelay`, one for each broker. One attempt or one wait at a time. `relay.unreachable` derives from all of them.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| [`ParticipantState`](../src/app/participants.ts) | `connecting` `connected` `reconnecting` `awaiting` `unreachable` | `Participants`, one for each person. It decides who is in the lesson, who is announced and when.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| [`LinkState`](../src/net/peer.ts)                | `connecting` `connected` `reconnecting` `closed`                 | `PeerLink.setState()`, one for each connection. A person outlives their connections: only `Participants` listens to this. While it is not connected it looks for ways: directly and through the main relay at first, and through the one in reserve when that relay gives none (`awaitRelay()`).                                                                                                                                                                                                                                                                                                                                                                                                       |
| [`CameraPhase`](../src/app/session.ts)           | `opening` `joined` `stopped` `taken` `failed`                    | `enterAsCamera()`, `leaveCamera()`: a phone used as someone's camera. A `failed` one joins as soon as its camera opens after all (an effect in `boot()`). What the phone shows (`camState`) is derived from it, its camera and its connection. Whether the others get its picture (`films`) follows its owner: gone for 10 s, no picture (`followOwner()`); gone for good, `stopped`. (From `stopped` and `taken` the phone's own button loads the page anew.) Its owner is whoever showed the code or, while they are not there, another tab of the same browser (`ownerId`): a tab opened anew is somebody else to the room, but carries the same mark (`browserMark()`, another one in every room). |
| [`UpdateState`](../src/app/update.ts)            | `current` `asking` `waiting` `installing`                        | `look()`, `install()`: a new release never reloads a page that is in a lesson, nor one beside a tab that is.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| [`LessonState`](../src/app/lesson.ts)            | `new` `on` `over`                                                | `Lesson`: never set, but derived each time from who is here, in reach, and was heard within a minute (`is()`); not from our own tablet or second tab (somebody with our name, on our network). It says what our lesson is to someone who comes: does it go on with them, or does another one begin?                                                                                                                                                                                                                                                                                                                                                                                                    |

The room's rules (its limit, its host, who holds the shared controls) are no machine but a value that everybody has a copy
of, like the shared tools below. Copies meet again after any absence, and [`agree()`](../src/net/policy.ts) says which
holds, the same on both sides: ask it, wherever two of them meet. (Rules marked `stale` are not compared: a phone lent as
a camera has them left from people who are gone, and whoever comes in opens the room again.) `limit` is `chosen` plus the
places made for those who knocked, and comes down again when these have been empty for a while (`giveBackPlace()`; a
while longer when the host is away: the empty place is theirs. But not for ever: the host may be a student who came before
the teacher, and has gone home).

A room is not a lesson: a teacher stays in it all afternoon, and one student follows the other. Which lesson this is has
an id that everyone in it shares, and whoever meets compares theirs ([`goOn()`](../src/app/lesson.ts) says which goes on,
the same on both sides). Each message in the chat knows the lesson it was written in, and is handed to nobody of another.

How they lean on each other, from the bottom up: brokers carry the room's messages; the room says who is there; each
person in it gets a participant; a participant has at most one link; the session puts devices, tools and the screen on
top. Nothing below knows what is above it: it calls the hooks it was given.

## Microphone, camera, sound

| State                                     | Values                                                                          | Who changes it, and what to know                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ----------------------------------------- | ------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`MicState`](../src/media/local.ts)       | `off` `opening` `open` `lost`                                                   | `LocalMedia.setMic()`. How it is opened and processed is no state: it follows from the facts (`mic-plan.ts`), and `settle()` brings the device there. Lost to another app, it is tried `again` once by itself; lost because the chosen one is not plugged in (`gone`), as soon as that one is back. What the screen shows derives from it: `micLive`, `audioProblem`, `micSilent`. Open, it may be `silent` (`Silence`): the system gives nothing of it, `away` while nobody looks at the page (only the others are shown that it is off: `micHeld`), `here` once it has lasted with the page in view (`micSilent`: said on this screen too). |
| [`CamState`](../src/media/local.ts)       | `off` `opening` `open` `lost`                                                   | `LocalMedia.setCam()`, in the same way, `silent` included (`camHeld`: an iPhone stops the camera of a page nobody looks at).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| [`ExtraState`](../src/media/local.ts)     | `off` `screen` `camera`                                                         | `LocalMedia.setExtra()`: the second picture sent, beside the camera's.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| [`BlurState`](../src/media/local.ts)      | `off` `starting` `on` `failed` `slow`                                           | `emitVideo()`. `slow` and `failed` stay until it is asked for again: the settings say why.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| [`EngineState`](../src/media/mic-plan.ts) | `idle` `loading` `running` `stopped` `unable`                                   | `AudioEngine`. `loading`: started, without what it processes with; nothing is opened for it before that is here, or the others would hear silence. `stopped` only after two seconds: opening a microphone can interrupt a phone's sound for a moment. `unable` ends only when what could not be downloaded arrives after all.                                                                                                                                                                                                                                                                                                                 |
| [`VoiceState`](../src/app/voices.ts)      | `starting` `playing` `engine` `blocked` `paused`                                | `Voices`, one for each sound of the others. What stopped is asked to play again at any tap, on return to the page, when the engine runs again; never as an answer to the pause itself.                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| [`Phase`](../src/ui/Check.tsx)            | `idle` `running` `speakers` `headphones` `measured` `unheard` `unsure` `failed` | The sound check's button. `unsure`: not heard, by a microphone that could not have heard it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |

## Shared tools

| State                                         | Values                                                | Who changes it, and what to know                                                                                                                                                                                                                                                                                                                                   |
| --------------------------------------------- | ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [`FileState`](../src/app/shared-file.ts)      | `none` `wanted` `arriving` `opening` `ready` `failed` | `SharedFile`, for the track's audio and the score's PDF. The shared state says which file; this gets it here. `failed` says why (a PDF that wants a password is told apart by it, and a track whose player could not be downloaded, `NotLoaded`: tried again by itself, and the others read "not heard yet" (`unloaded`) instead of "does not open" (`unopened`)). |
| [`GestureState`](../src/media/ink-gesture.ts) | `idle` `drawing` `erasing` `typing`                   | `InkGesture`: what the hand on the score is doing. It belongs to the sheet where it began. A finger the browser takes away a moment later (`cancel()`) was the first of two that zoom: nothing is kept of it.                                                                                                                                                      |
| [`RecorderPhase`](../src/app/recorder.ts)     | `idle` `starting` `recording` `saving`                | `Recorder`. What one recording is made of is a `Take`; whatever fails in `saving`, it ends in `idle`.                                                                                                                                                                                                                                                              |
| [`PlayerState`](../src/app/youtube.ts)        | `away` `coming` `ready` `failed`                      | `SharedVideo`: this side's YouTube player. While it is `coming`, whoever pressed Play waits for theirs, and so do the others; for one that `failed` nobody waits.                                                                                                                                                                                                  |
| [`WayState`](../src/app/youtube.ts)           | `there` `loading` `early` `moved`                     | `SharedVideo.keepUp()`: how that player gets to where everyone is. It is left alone while it loads: each seek begins again from nothing.                                                                                                                                                                                                                           |
| [`ChatFileState`](../src/app/chat.ts)         | `waiting` `moving` `done` `failed`                    | `Chat.updateFile()`, from what `files.ts` reports. `Session.stopFile()` ends the first two. `done` on our own tablet alone, it still waits for whoever comes (`isWaiting()`), and can still be stopped.                                                                                                                                                            |

The transport itself (track, metronome, video, page of the score) is one small value that everybody has a copy of, the
newest version winning: [`SharedState`](../src/app/shared-state.ts). It never is "loading" or "asked for".
Two people press at the same moment (Play, or the next page at the last bar): what the other has just pressed is
remembered for a moment, press by press (`pressedAsWell()`), so that a button that changed under the finger does not undo it.
Who the music is in time with has one answer: while a track plays, the metronome's is the track's (`lead` in
[`backing.ts`](../src/app/backing.ts), `ref` in [`metronome.ts`](../src/app/metronome.ts)), derived and never copied.

One press takes the score, the track or the video away for everyone, so for a moment there is a way back
(`offerBack()`, a message with "Undo"). One offer for each tool, the last; it ends when the thing is back, whoever was
faster, and with the lesson. What has no copy anywhere else is not deleted by one press either: a file of the library
is marked first (`away`, in [`library.ts`](../src/media/library.ts)) and deleted a little later, and an interrupted
recording asks. Use `offerUndo()` ([`notify.ts`](../src/app/notify.ts)) for whatever comes next.

## MIDI

| State                                       | Values                                                  | Who changes it, and what to know                                                                                                                                                                                                 |
| ------------------------------------------- | ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`MidiStatus`](../src/midi/devices.ts)      | `idle` `asking` `ready` `denied` `failed` `unsupported` | `MidiDevices.request()`: the browser's permission. `failed`: the system's own MIDI did not start, there is nothing to allow.                                                                                                     |
| [`InstrumentState`](../src/midi/devices.ts) | `none` `waiting` `port` `bluetooth`                     | `MidiDevices.use()`. `waiting`: chosen, and switched off or unplugged.                                                                                                                                                           |
| [`ChooserState`](../src/midi/devices.ts)    | `idle` `choosing` `refused` `absent`                    | `MidiDevices.connectBluetooth()`: what became of the button. A chooser that was closed is no failure (`idle`); one that never came because there is no Bluetooth has the same name in the browser, and is told apart (`absent`). |
| [`BleLinkState`](../src/midi/ble.ts)        | `connecting` `ready` `lost` `closing` `closed`          | `BleMidiDevice`. After a drop, whatever was held is released before anything else is sent.                                                                                                                                       |
| [`SamplesState`](../src/midi/samples.ts)    | `idle` `loading` `stuck` `done`                         | `SampleLoader`: the piano's samples.                                                                                                                                                                                             |

Which notes sound is a set, not a machine: `NoteState` in [`wire.ts`](../src/midi/wire.ts), once for what someone tells
us and once for what sounds here ([`playback.ts`](../src/midi/playback.ts) says why they are two).

## The screen

What is open is three values in [`src/ui/state.ts`](../src/ui/state.ts): `sheet`, `menu` and `panel`, each null or the
one thing that is open. `closeAll()` when the lesson is left. The panel is derived from what was asked for (`asked`): a tab
or null by hand (writing in the chat counts), or `beside`, the chat that is open from the start and away while the screen
is too narrow to have it beside the lesson. The track and the metronome are each `null` (shown while in use, by itself),
`true` or `false` (opened or closed by hand): [`Music.tsx`](../src/ui/Music.tsx), `shown`. The rest of the music strip is
open or not, by hand alone (`musicOpen`, `keyboardOpen`, `tunerOpen`), and so are a score or a video put away for a while
(`scoreHidden`, `videoHidden`) and the forms to choose one (`scorePickOpen`, `ytFormOpen`): one yes or no each.
The page of a score is as wide as it comes, whole, or as made by hand:
[`score-size-core.ts`](../src/ui/score-size-core.ts).

`writing` is the note one writes on the score, or null. On a small screen what lies around the score makes room for it, and
the styles follow this value, not the text field: the field is gone as soon as another button is pressed, and what came
back at that moment would take the button away from under the finger ([`afterPress()`](../src/ui/keys.ts)). While one
writes, and while the keyboard is on the screen, the page keeps its size (`inWindow()`).

| State                         | Values                                      | Who changes it, and what to know                  |
| ----------------------------- | ------------------------------------------- | ------------------------------------------------- |
| [`Phase`](../src/lab/Lab.tsx) | `intro` `running` `stopping` `done` `error` | The sound laboratory (`?lab`), a page of its own. |

## Left as they are, on purpose

- **The echo canceller's search for the delay** (`aec-core.ts`) and the other audio worklets: plain numbers, looked at
  once per block. A tagged union would allocate on the audio thread, where a late block is a hole in the sound. The
  states that matter are drawn at the top of the file: idle and running, and what is known of the echo (`new`, `known`,
  `held` while someone plays here; only then is another filter on trial, `trial`, only then can the echo have gone
  another way unnoticed, `moved`, and only then can it rest on little, `faint`, and turn out to be a mistake).
- **A WebRTC negotiation** (`makingOffer`, `ignoreOffer`, `polite` in `peer.ts`): the "perfect negotiation" pattern under
  the names it has in the standard. The state is the browser's (`signalingState`); a second one beside it would lie. How
  the other is to be heard (`tuning.stereo`) is what is wanted, `stereo` what our browser was told last: where they
  differ, one more negotiation begins as soon as none is under way (`retune()`). Each description has a number (`n`): it
  goes two ways, may wait in one of them, and must not be applied after a newer one.
- **What a value is, seen from outside** ([`picture.ts`](../src/media/picture.ts), what the camera shows: `dark`,
  `frozen`…; `path` in [`engine.ts`](../src/media/engine.ts), how the microphone goes to the others): measured or
  chosen anew each time, whatever it was before. Nothing to get stuck in.
- **What happens once** (`ending` and `over` in [`take.ts`](../src/app/take.ts), a recording being closed or cut short;
  `stopped` in [`blur.ts`](../src/media/blur.ts)): no, then yes, for as long as the object lives. In the same way `works`
  there (this model has given a mask) and `started` in [`youtube.ts`](../src/app/youtube.ts) (the video was started here
  since it was opened or moved): they begin again with a new model, a new place in the video.
- **Whether a microphone is heard on one side only** ([`sides.ts`](../src/media/sides.ts)): yes or no, and how long it has
  been the other way. How long is what the class is about: seconds of sound, not of time.
- **The piano's voices** (`piano.ts`: key down, half damped, releasing; what the pedals hold belongs to the player): they
  are independent of each other, as on the real instrument. Every combination exists.
- **What only counts for the latest that was asked** (`videoGen`, `outputLook`): a counter compared after each wait. There is no
  state to name, only "am I still the last one asked?".
- **Who is the same person** on another device: nobody can tell. A name is no proof (two students called Emma may follow
  each other), so the clock of the lesson goes on for them, but they are not handed its chat. Whoever joins from the
  second device before leaving on the first is in the same lesson, and has all of it. (In the same browser it is known:
  a reload, a new tab after a crash, Leave and Rejoin find the lesson with its chat and its time. Only for "is anybody with us?"
  there is a proof that is good enough: our name, and our network. `src/net/nearby.ts`. Until the network is known,
  a moment after the connection opens, it counts as ours: what is given to somebody else cannot be taken back.)
- **Whoever stays keeps the lesson going**, also a colleague who only listens all afternoon while the students change:
  those who listen are often the only ones there, and a lesson that began anew with each of them would be worse.
- **What the browser remembers better than we do**: whether a data channel is open, a track has ended, the page is
  hidden. It is asked each time.
