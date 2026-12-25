// Every combination that decides how the microphone is opened and processed (src/media/mic-plan.ts).

import { describe, expect, it } from 'vitest';
import {
  capturePlan,
  chainPlan,
  monoHere,
  musicSafe,
  type Canceller,
  type EngineState,
  type MicFacts,
} from '../../src/media/mic-plan.ts';

const base: MicFacts = {
  mode: 'pure',
  speakers: true,
  canceller: 'auto',
  telephone: false,
  engine: 'running',
  level: true,
  playsHere: false,
};
const f = (o: Partial<MicFacts>): MicFacts => ({ ...base, ...o });

/** every combination of facts, with what the browser gave */
function* all(): Generator<{ f: MicFacts; given: boolean }> {
  for (const mode of ['pure', 'voice'] as const)
    for (const speakers of [true, false])
      for (const canceller of ['auto', 'browser', 'music'] as Canceller[])
        for (const telephone of [true, false])
          for (const engine of ['idle', 'loading', 'running', 'stopped', 'unable'] as EngineState[])
            for (const level of [true, false])
              for (const playsHere of [true, false])
                for (const given of [true, false])
                  yield { f: { mode, speakers, canceller, telephone, engine, level, playsHere }, given };
}

describe('how the microphone is opened', () => {
  it('on a phone at a piano: untouched by the telephone processing, by default', () => {
    expect(capturePlan(f({ telephone: true }))).toEqual({ mode: 'pure', echo: false });
    expect(chainPlan(f({ telephone: true }), false)).toEqual({ voices: true, own: true, level: true });
  });

  it('on a computer: the browser’s echo cancelling, unless the music-safe one is chosen', () => {
    expect(capturePlan(f({}))).toEqual({ mode: 'pure', echo: true });
    expect(chainPlan(f({}), true)).toEqual({ voices: false, own: false, level: true });
    expect(capturePlan(f({ canceller: 'music' }))).toEqual({ mode: 'pure', echo: false });
  });

  it('chosen by hand, the browser’s is used on a phone too', () => {
    expect(capturePlan(f({ telephone: true, canceller: 'browser' }))).toEqual({ mode: 'pure', echo: true });
    expect(musicSafe('browser', true)).toBe(false);
  });

  it('until the audio engine runs, and when it stopped or cannot run: the browser’s stands in', () => {
    for (const engine of ['idle', 'loading', 'stopped', 'unable'] as const)
      expect(capturePlan(f({ telephone: true, engine }))).toEqual({ mode: 'pure', echo: true });
  });

  it('a track or the metronome playing on speakers is taken out whichever canceller runs', () => {
    expect(chainPlan(f({ playsHere: true }), true)).toMatchObject({ voices: false, own: true });
    expect(chainPlan(f({ playsHere: true, speakers: false }), false)).toMatchObject({ voices: false, own: false });
  });
});

describe('whatever the combination', () => {
  it('the others are heard in stereo, except while the app takes their echo out, or is about to', () => {
    for (const { f, given } of all()) {
      const mono = monoHere(f, given);
      if (chainPlan(f, given).voices) expect(mono).toBe(true);
      // (headphones)
      if (f.mode === 'pure' && !f.speakers) expect(mono).toBe(false);
      if (f.engine === 'unable') expect(mono).toBe(false);
      // the browser's own, on a computer: stereo from the first moment on
      if (f.canceller === 'browser' && given) expect(mono).toBe(false);
      // no change of mind when the engine has started: what was asked for the moment before is still right
      if (f.engine === 'loading' || f.engine === 'idle')
        expect(monoHere({ ...f, engine: 'running' }, capturePlan({ ...f, engine: 'running' }).echo)).toBe(
          monoHere(f, capturePlan(f).echo),
        );
    }
  });

  it('headphones in pure sound: nothing is asked of the browser and nothing is cancelled', () => {
    for (const { f, given } of all()) {
      if (f.mode !== 'pure' || f.speakers) continue;
      expect(capturePlan(f).echo).toBe(false);
      if (!given) expect(chainPlan(f, given)).toMatchObject({ voices: false, own: false });
    }
  });

  it('on speakers, somebody cancels the others’ voices whenever somebody can', () => {
    for (const { f } of all()) {
      if (f.mode === 'pure' && !f.speakers) continue;
      // what was asked of the browser was given, or not: the app stands in, unless it cannot run at all
      const asked = capturePlan(f).echo;
      for (const given of asked ? [true, false] : [false])
        if (given || f.engine !== 'unable') expect(given || chainPlan(f, given).voices).toBe(true);
    }
  });

  it('never two cancellers for the others’ voices, never a chain the engine cannot run', () => {
    for (const { f, given } of all()) {
      const c = chainPlan(f, given);
      if (given) expect(c.voices).toBe(false);
      if (f.engine === 'unable') expect(c).toMatchObject({ voices: false, own: false });
      // the canceller for the voices always comes with the one for what the page plays (it hears both)
      if (c.voices) expect(c.own).toBe(true);
    }
  });

  it('voice only: the browser’s speech processing, and never the automatic level for music', () => {
    for (const { f, given } of all()) {
      if (f.mode !== 'voice') continue;
      expect(capturePlan(f)).toEqual({ mode: 'voice', echo: true });
      expect(chainPlan(f, given).level).toBe(false);
    }
  });
});
