# Working on Sonora Live (for people and coding agents)

Music lessons in the browser: a teacher and a student hear each other's instruments untouched, see each other, and
share a track, a score, a metronome and MIDI. Static site, no server of its own. What it does and why, for users and in
depth: [README.md](README.md). How to report and contribute: [CONTRIBUTING.md](CONTRIBUTING.md).

## Commands

```sh
npm ci
npm run dev                  # http://localhost:5173; two tabs with ?relay=local meet without internet
npm run typecheck            # seconds
npm test                     # unit tests (Vitest), about a minute (without the echo canceller's: --exclude '**/aec-*')
npx vitest run tests/unit/hub.test.ts          # one file
npm run format               # Prettier, the version of the lockfile (README.md and what programs made are left out)
npm run e2e -- --project chromium --trace off  # real browsers, real WebRTC: 20 minutes; -g "part of a title" for one
npm run e2e -- --project network --trace off   # over simulated networks: 11 minutes, measures milliseconds
E2E_FIREFOX=1 npm run e2e -- --project firefox # after `npx playwright install firefox`; a sound output must exist
npm run check                # what CI looks at before its browser tests: format, types, unit tests, build
```

- Browser tests take a Chrome of your own with `PW_CHROMIUM=/path/to/chrome`, and a server already running with `E2E_URL`.
- The `network` project (and anything that measures time) needs a quiet machine: run nothing else next to it. A failure
  of a few milliseconds there is repeated alone before it is believed or dismissed.
- Saving a source file reloads the pages of a running browser test: let it finish, or test a copy of the folder, on a
  port of its own (`E2E_PORT=5180`; on the usual one it would find the server of the original).
- After a change to who is in a lesson, and how they find each other: more random lessons than `npm test` plays.
  `SEQUENCES=200 npx vitest run tests/unit/session.test.ts` (also `door`, `belief`, `camera-phone`; `FROM=1000` for
  others). A failure tells its number: `FROM=<it> SEQUENCES=1 LINES=400` plays it again, with all that happened.
- `?debug` in the address puts the session on `window.sonora` (also in a production build) and logs the connection:
  `sonora.media.mic.value`, `sonora.engine.state.value`, `sonora.peers.value`. The browser tests read the same.

## Where things are

| Path                      | What it is                                                                                                        | Depends on       |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------- | ---------------- |
| `src/net`                 | Finding each other (MQTT brokers, rooms and their rules), the WebRTC link to one person (`peer.ts`), Opus and SDP | nothing above it |
| `src/media`               | Microphone, camera, audio engine, echo cancelling, level, score and recording storage                             | browser APIs *   |
| `src/midi`                | The wire format, instruments (USB, Bluetooth), who plays what where (`hub.ts`), the built-in piano                | browser APIs *   |
| `src/app`                 | The lesson: `session.ts` wires everything; one file per shared tool; settings, chat, files, languages             | the three above  |
| `src/ui`                  | Preact components; they read signals and call the session, and decide nothing                                     | `src/app`        |
| `tests/unit`, `tests/e2e` | Vitest, Playwright (`people.ts`: someone in a lesson; `sim.ts`: over a simulated network; `fake-midi.ts`)         |                  |
| `tests/unit/support`      | Whole lessons in one process, on a clock that moves when told (`app.ts`), pretend sound, network and browser      |                  |

\* And `src/app/platform.ts` (which device and browser it is); the piano plays through the audio engine of `src/media`.

`*-core.ts` files are the pure part of a feature (no browser API): the logic and its tests live there.

## Rules that are not obvious from the code

1. **What is heard of the others plays from a plain `<audio>` element.** Nothing between the network and the ears: no
   audio context, no buffer. Something that must know their sound (the echo canceller, the recorder) takes a copy. The
   one exception is asked for by the listener: someone whose noise they reduce (`Engine.hear`, `cleaned`).
2. **Nothing processes an instrument unasked.** Pure sound opens the microphone with the browser's noise suppression and
   gain off, always. On speakers the echo is cancelled, or both would howl. What is processed, and by whom, is decided in
   one place: `src/media/mic-plan.ts`.
3. **The audio thread does the same work in every block**: no allocation, no search, no message that waits. A block of
   128 samples has 2.7 ms, on a phone too.
4. **After every `await`, look whether it still matters.** People leave, unplug and press twice. Whatever was opened for
   a lesson that is over is closed again. The patterns in use: a token compared after the wait (`visit` in
   `session.ts`), a counter (`era`, `videoGen` in `local.ts`). Best is no wait at all:
   what is sent goes out as it is now, and again when what it waits for has come (`emitAudio`).
5. **One state, one signal.** A thing that has states has one value that says which (a tagged union), changed in one
   place, and everything else about it is derived (`computed`). No second boolean that must be kept in step.
   They are all listed in [docs/state-machines.md](docs/state-machines.md): read it before changing one, and update it.
6. **Read the one setting you need** in an effect (`field(...)` in `session.ts`): `settings.value` changes many times a
   second while a slider is dragged. And a function that changes a signal looks at it with `peek()`: with `.value`, an
   effect that calls it runs again because of its own change.
7. **Two versions meet in one lesson** (someone's page is a day old). A message gains fields and new kinds; an existing
   field never changes its meaning; what is unknown is ignored. Whatever comes from another person is checked
   (`valid…` functions) and cut to size before it is used.
8. **No message over 48 KB on the control channel** (`sendControl`): a browser may close the channel. Files go through
   `src/app/files.ts`.
9. **Every word on the screen goes through `t()`** as a whole English sentence, and is translated in all of
   `src/app/{fr,es,de,it,pt}.ts` (a unit test fails otherwise). Plain words: the reader is a musician.
10. **A phone used as a camera is a participant too** (`info.of` is its owner): it plays nothing, gets no files, takes no
    place in the room.

## What a change needs

- A bug fixed gets a test that fails without the fix, named by what a musician would notice.
- Comments say why, in plain English; a module starts with what it does and, if it has states, their diagram.
- `npm run check`, and the browser tests that touch what changed. CI runs them in Chromium on every push (the `chromium`
  project against the development server and the production build, `network` against the first); Firefox is for you to
  run. A push to `main` publishes the site, without waiting for CI: test before.
- No credentials in the repository: [README, TURN relay](README.md#strict-networks-add-a-turn-relay).
