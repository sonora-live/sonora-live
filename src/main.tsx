import '@fontsource-variable/instrument-sans';
import '@fontsource/instrument-serif/400.css';
import '@fontsource/instrument-serif/400-italic.css';
import './ui/styles.css';
import { render } from 'preact';
import { session } from './app/session.ts';
import { rejoinWhenRestored } from './app/platform.ts';
import { setupPwa } from './app/pwa.ts';
import { watchForUpdates } from './app/update.ts';
import { App } from './ui/App.tsx';
import { langReady } from './app/i18n.ts';
import { dropStrayTaps } from './ui/taps.ts';
import { followTranslator } from './ui/translator.ts';

if (new URLSearchParams(location.search).has('lab')) {
  // the sound lab: measurements on this device, no lesson (a file of its own: a lesson never downloads it)
  void import('./lab/Lab.tsx').then(({ Lab }) => {
    render(<Lab />, document.getElementById('app')!);
    document.getElementById('boot')?.remove();
  });
} else {
  dropStrayTaps();
  // a page served from a cache right after a release reloads before anything else (never while a recording is saved)
  watchForUpdates(() => (session.recorder.state.value === 'idle' ? session.phase.value : 'saving'));
  session.boot();
  rejoinWhenRestored(() => session.phase.value === 'room');
  // the first paint in the right language (its dictionary is a small file of its own)
  void langReady.then(() => {
    render(<App />, document.getElementById('app')!);
    document.getElementById('boot')?.remove();
    followTranslator(document.body);
    setupPwa();
  });
}

// development and tests: reach the session from the console
if (import.meta.env.DEV || new URLSearchParams(location.search).has('debug')) {
  (window as unknown as { sonora: unknown }).sonora = session;
}
