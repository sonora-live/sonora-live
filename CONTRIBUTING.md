# Contributing to Sonora Live

Thank you for helping music teachers and students. Bug reports from real lessons are the most valuable contribution
of all: every network, browser and instrument is a little different.

## Reporting a problem

[Open an issue](https://github.com/sonora-live/sonora-live/issues/new/choose) and say, for **each side** of the lesson:

- the device and system (e.g. Windows 11 laptop, iPad, Android phone), the browser and its version;
- the instrument, if any, and how it is connected (USB, Bluetooth, which app or adapter);
- what you did, what you expected, what happened instead.

The connection log helps a lot: add `?debug` to the address (`https://sonora-live.github.io/?debug#ROOMCODE`),
reproduce the problem, open the browser's developer tools (F12) and copy the console lines that start with
`[sonora]`. **Settings → Connection** in the app shows the path, the round trip and the codec.

Security issues: see [SECURITY.md](SECURITY.md), please do not open a public issue.

## Working on the code

You need Node.js 22.18 or newer.

```sh
npm install
npm run dev          # http://localhost:5173, with a local relay (no internet needed)
```

Two browser tabs can meet in the same room locally. [AGENTS.md](AGENTS.md) is the short tour, for people and coding
agents alike: where things are, the commands, and the rules that are not obvious from the code.
[docs/state-machines.md](docs/state-machines.md) lists every state the app can be in. Before sending a change:

```sh
npm run format       # Prettier
npm run check        # format, types, unit tests, build
npm run e2e          # browser tests: real WebRTC between Chromium instances
```

[CI](.github/workflows/ci.yml) runs all of them, the browser tests both on the development server and on the
production build (those over simulated networks: on the first).

### Guidelines

- **Reliability first.** A lesson must never stop because of us: handle every failure path (permissions refused,
  devices unplugged, networks changing, messages lost or duplicated), and add a test for each bug you fix.
- **Sound is sacred.** Nothing processes an instrument unless it is asked for or both would howl (echo cancelling on
  speakers), no buffering that is not needed, nothing between the network and the speakers.
- **Plain words in the interface.** Teachers and students are musicians, not network engineers.
- **Every word on screen goes through `t()`** (or `tn()` for plurals) from [`src/app/i18n.ts`](src/app/i18n.ts), written
  in English as a whole sentence, with `{placeholders}` and, where needed, `<b>`, `<code>` or `<a>` (rendered by
  `<Rich>`). Translate it in each of `src/app/{fr,es,de,it,pt}.ts`: `npm test` fails on a missing or left-over
  translation. A new language is a new dictionary next to them.
- Keep the code in the style of the files around it: TypeScript strict, small modules, comments that explain _why_.
- Where it fits, write tests in `tests/unit` (Vitest) or `tests/e2e` (Playwright; `tests/e2e/fake-midi.ts` provides a
  pretend MIDI instrument).
- What happens to people's connections (someone reloads, sleeps, changes networks, leaves while entering) is quickest
  to try and to test in `tests/unit/session.test.ts`, and who is let in, in `tests/unit/door.test.ts`: several people in
  one process, on a clock that only moves when told. After a change to `src/net`, `src/app/participants.ts` or
  `src/app/session.ts`, let them play many random sequences: `SEQUENCES=200 npx vitest run tests/unit/session.test.ts`,
  and as many of `door.test.ts` and `camera-phone.test.ts` (a failure has everyone's screen and what happened before; its
  number brings it back: `FROM=<number> SEQUENCES=1`). After a change to microphones, cameras, screen sharing or sound
  settings: 200 of `belief.test.ts` (is what each one says of them so, and what the others believe?).

## Project layout

See [the README](README.md#project-layout).

## License

By contributing, you agree that your contributions are licensed under the [MIT License](LICENSE).
