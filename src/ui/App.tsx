import { useEffect } from 'preact/hooks';
import { ArrowRight, Plus, RotateCcw } from 'lucide-preact';
import { session } from '../app/session.ts';
import { prettyCode } from '../net/code.ts';
import { Toasts } from './common.tsx';
import { Logo } from './icons.tsx';
import { Lobby } from './Lobby.tsx';
import { Room } from './Room.tsx';
import { CameraMode } from './PhoneCam.tsx';
import { Spoken } from './Spoken.tsx';
import { t } from '../app/i18n.ts';

export function App() {
  const phase = session.phase.value;
  // leaving the page by accident in the middle of a lesson
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (
        (session.phase.peek() === 'room' && (session.peers.peek().length > 0 || session.score.unsaved.peek())) ||
        session.recorder.state.peek() !== 'idle' ||
        session.score.saving.peek()
      ) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, []);
  // enlarged with two fingers (styles.css: what one finger moves then)
  useEffect(() => {
    const v = window.visualViewport;
    const look = () => document.documentElement.classList.toggle('enlarged', v!.scale > 1.01);
    v?.addEventListener('resize', look);
    return () => v?.removeEventListener('resize', look);
  }, []);
  // a phone used as someone's camera: that, and nothing else
  if (session.camOf.value) return <CameraMode />;
  return (
    <>
      {phase === 'lobby' && <Lobby />}
      {phase === 'room' && <Room />}
      {phase === 'left' && <Left />}
      <Toasts />
      <Spoken />
    </>
  );
}

function Left() {
  const code = session.code.value;
  // (a long recording, or a thick score, takes a moment: whoever shuts the laptop now has neither)
  const saving = session.recorder.state.value === 'saving' || session.score.saving.value;
  return (
    <div class="left-page">
      <div class="atmos" />
      <div class="card center-card" style="position:relative">
        <Logo size={56} />
        <h2>{t('You left the lesson')}</h2>
        <p>{t('Camera and microphone are off. The room stays open for the others.')}</p>
        {saving && (
          <p class="left-saving" role="status">
            <span class="spinner" /> {t('Saving…')}
          </p>
        )}
        <div class="code-actions" style="justify-content:center">
          <button class="btn btn-primary" onClick={() => session.toLobby(code)}>
            <RotateCcw /> {t('Rejoin {code}', { code: prettyCode(code) })}
          </button>
          <button class="btn" onClick={() => session.toLobby(null)}>
            <Plus /> {t('New room')}
          </button>
        </div>
        <a class="link-btn" href="https://github.com/sonora-live/sonora-live/issues" target="_blank" rel="noopener">
          {t('Something not right? Tell us')} <ArrowRight size={14} style="vertical-align:-2px" />
        </a>
      </div>
    </div>
  );
}
