// The Chat tab: the messages, and what is being written. The list and the box to write in are apart, and each
// message is its own component: a letter typed, or one more message, draws nothing but itself again (a preact
// component that reads a signal, here the language, is skipped while its props are the same).

import type { ComponentChildren } from 'preact';
import { closePanel, SideHead } from './SoundPanel.tsx';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { find as findLinks } from 'linkifyjs';
import { Download, FileMusic, FileText, Lock, Paperclip, SendHorizontal, Smile, X } from 'lucide-preact';
import { session, roleLabel } from '../app/session.ts';
import { emojiOnly, isWaiting, REACTIONS, type ChatMessage } from '../app/chat.ts';
import { clock, lang, t, tn } from '../app/i18n.ts';
import { toast } from '../app/notify.ts';
import { isEnter, isEscape, size } from './common.tsx';
import { emojiData, pickerWords } from './emoji.ts';
import { isWords } from './drop.ts';
import { draft, keepPanel, onTop, takesWriting, wideScreen } from './state.ts';

/** quick reactions: they float over the video for everyone */
function Linkified({ text }: { text: string }) {
  const links = findLinks(text, 'url');
  if (!links.length) return <>{text}</>;
  const out: ComponentChildren[] = [];
  let at = 0;
  for (const l of links) {
    if (l.start > at) out.push(text.slice(at, l.start));
    out.push(
      <a href={l.href} target="_blank" rel="noopener noreferrer">
        {l.value}
      </a>,
    );
    at = l.end;
  }
  if (at < text.length) out.push(text.slice(at));
  return <>{out}</>;
}

function FileBubble({ m }: { m: ChatMessage }) {
  const f = m.file!;
  const done = f.state === 'done';
  // (a picture this browser cannot show, as a scanner's TIFF or a photo from an iPhone: a file like any other)
  const [unseen, setUnseen] = useState(false);
  // (one that still waits for somebody says so, and can be stopped, as any file)
  if (done && !unseen && f.mime.startsWith('image/') && !(m.mine && isWaiting(m))) {
    return (
      <a href={f.url!} target="_blank" rel="noopener">
        <img class="file-img" src={f.url!} alt={f.name} onError={() => setUnseen(true)} />
      </a>
    );
  }
  const music = /midi|musicxml|\.mxl$|\.mid$|\.musicxml$|audio\//i.test(`${f.mime} ${f.name}`);
  const Ico = music ? FileMusic : FileText;
  const body = (
    <>
      <span class="ico">
        <Ico />
      </span>
      <span class="grow">
        <div class="fname">{f.name}</div>
        <div class="fsub">
          {size(f.size)}
          {' · '}
          {f.state === 'waiting' ? (
            t('sent as soon as someone joins')
          ) : f.state === 'moving' ? (
            // (a line that is read as it changes: not at every percent)
            <span aria-hidden="true">{Math.round(f.progress * 100)}%</span>
          ) : f.state === 'failed' ? (
            m.mine ? (
              t('not sent')
            ) : (
              t('incomplete')
            )
          ) : isWaiting(m) && m.mine ? (
            t('on your other device; whoever joins gets it too')
          ) : m.mine ? (
            t('sent')
          ) : (
            t('tap to open')
          )}
        </div>
        {f.state === 'moving' && (
          <div class="progress">
            <i style={{ width: `${Math.round(f.progress * 100)}%` }} />
          </div>
        )}
      </span>
    </>
  );
  const opens = {
    href: f.url ?? undefined,
    target: '_blank',
    rel: 'noopener',
    download: f.mime === 'application/pdf' ? undefined : f.name,
  };
  // (the wrong one, from a folder of private pictures: it is the last moment to say so)
  if (m.mine && (isWaiting(m) || f.state === 'waiting' || f.state === 'moving'))
    return (
      <div class="file-card">
        <a class="file-open" {...opens}>
          {body}
        </a>
        <button
          class="icon-btn"
          title={t('Do not send it')}
          aria-label={t('Do not send it')}
          onClick={() => session.stopFile(f.id)}
          data-testid="file-stop"
        >
          <X />
        </button>
      </div>
    );
  // (it is read in a tab of its own, and saved from there it would be called after the page's own number for it)
  if (f.url && !opens.download)
    return (
      <div class="file-card">
        <a class="file-open" {...opens}>
          {body}
        </a>
        <a
          class="icon-btn"
          href={f.url}
          download={f.name}
          title={t('Save')}
          aria-label={t('Save {name}', { name: f.name })}
        >
          <Download color="var(--muted)" />
        </a>
      </div>
    );
  return f.url ? (
    <a class="file-card" {...opens}>
      {body}
      <Download size={18} color="var(--muted)" />
    </a>
  ) : (
    <div class="file-card">{body}</div>
  );
}

function EmojiPicker(props: { onPick: (e: string) => void; onClose: () => void; onEscape: () => void }) {
  const { onPick, onClose, onEscape } = props;
  const host = useRef<HTMLDivElement>(null);
  // (a layout effect: what it set up goes with the window, not a frame later, when the next Escape is somebody else's)
  useLayoutEffect(() => {
    let picker: HTMLElement | null = null;
    let alive = true;
    const l = lang.peek();
    void Promise.all([import('emoji-picker-element'), pickerWords(l)]).then(
      ([{ Picker }, words]) => {
        if (!alive || !host.current) return;
        // the picker's own words and the emoji names (for search) in the language in use; English is its default
        const p = new Picker({
          locale: l,
          dataSource: emojiData(l),
          skinToneEmoji: '👍',
          ...(words ? { i18n: words } : {}),
        });
        p.addEventListener('emoji-click', (e) => onPick(e.detail.unicode ?? ''));
        host.current.appendChild(p);
        picker = p;
        // one types what one looks for. (Not on a phone: its keyboard would take the place of the emoji)
        if (!matchMedia('(pointer: coarse)').matches)
          requestAnimationFrame(() => (p.shadowRoot?.querySelector('input') as HTMLInputElement | null)?.focus());
      },
      () => {
        // (or its code is gone: a newer version replaced this one during the lesson)
        if (!alive) return;
        toast({
          kind: 'warn',
          title: t('The emoji could not be loaded'),
          body: t('A part of the app could not be downloaded. Check the internet connection, or reload the page.'),
        });
        onClose();
      },
    );
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onEscape();
    const out = (e: PointerEvent) => {
      if (!(e.target as HTMLElement).closest('.emoji-pop, .emoji-toggle')) onClose();
    };
    window.addEventListener('keydown', k);
    window.addEventListener('pointerdown', out);
    onTop.value = onClose;
    return () => {
      alive = false;
      onTop.value = null;
      picker?.remove();
      window.removeEventListener('keydown', k);
      window.removeEventListener('pointerdown', out);
    };
  }, []);
  return <div class="emoji-pop" ref={host} />;
}

/** One message; `first`: the first of a run from one person, with their name and the time. */
function Message({ m, first }: { m: ChatMessage; first: boolean }) {
  // (read here so that a message without a single word of ours follows the language too: see the top)
  void lang.value;
  // (said by a toast or by `Spoken`, whether the chat is open or not: not here again)
  if (m.kind === 'system')
    return (
      <div class="msg-sys" aria-live="off">
        {m.text}
      </div>
    );
  const big = m.kind === 'text' && emojiOnly(m.text ?? '');
  return (
    <div
      class={`msg ${m.mine ? 'mine' : ''} ${first ? 'first' : ''}`}
      data-role={m.mine ? 'self' : (m.role ?? undefined)}
    >
      {first && (
        <div class="who">
          {m.mine ? t('You') : m.name}
          {!m.mine && m.role && <span style="color:var(--faint);font-weight:500">{roleLabel(m.role)}</span>}
          <time>{clock(m.ts)}</time>
        </div>
      )}
      {m.kind === 'file' ? (
        <FileBubble m={m} />
      ) : (
        <div class={`bubble ${big ? 'emoji' : ''}`}>
          <Linkified text={m.text ?? ''} />
        </div>
      )}
    </div>
  );
}

/** The messages, kept at the last one unless one scrolled up to read (`stick`). */
function Messages({ stick }: { stick: { current: boolean } }) {
  const chat = session.chat;
  const messages = chat.messages.value;
  const list = useRef<HTMLDivElement>(null);
  const lines = useRef<HTMLDivElement>(null);
  /** where it was scrolled to last, and how wide it was then */
  const at = useRef(0);
  const width = useRef(0);
  /** how high what is in it was, when it was last drawn */
  const height = useRef(0);
  const toEnd = () => {
    const el = list.current;
    if (!el || !stick.current) return;
    el.scrollTop = el.scrollHeight;
    // (from here on: whether the browser has moved it since, or a person, is judged by this)
    at.current = el.scrollTop;
  };
  useLayoutEffect(() => {
    toEnd();
    chat.markRead();
    // (the number of messages stands still at the most that are kept)
  }, [messages.length, messages.at(-1)?.id]);
  // Drawn otherwise, and higher or lower for it: before the browser tells of the move it makes itself then (a file's card
  // is a photo now, without its height yet), which would look like a person's with the photo's height known. Not when it
  // is as high as before: a file's percent changes while one scrolls up slowly.
  useLayoutEffect(() => {
    const now = list.current!.scrollHeight;
    if (now !== height.current) toEnd();
    height.current = now;
  });
  // A phone's keyboard comes up, one writes several lines: less room, and the last ones, which one answers, stay in sight.
  // Or what is in it gets higher: a photo has its height only once some of it is here, and would push itself, and what
  // follows, out of sight.
  useEffect(() => {
    const el = list.current!;
    // (told once more, sometimes, after the panel is gone)
    const seen = new ResizeObserver(() => {
      width.current = el.clientWidth;
      toEnd();
    });
    seen.observe(el);
    seen.observe(lines.current!);
    return () => seen.disconnect();
  }, []);
  return (
    <div
      class="chat-list"
      ref={list}
      onScroll={(e) => {
        const el = e.currentTarget as HTMLDivElement;
        // Only who has moved up has scrolled up. This may be told after the list became lower, and then it is far from
        // its end because of that; or wider (the phone is turned), and then the browser itself has moved it up, to keep
        // the same lines in sight.
        if (el.scrollHeight - el.scrollTop - el.clientHeight < 60) stick.current = true;
        else if (el.scrollTop < at.current && el.clientWidth === width.current) stick.current = false;
        at.current = el.scrollTop;
        width.current = el.clientWidth;
      }}
      role="log"
      aria-live="polite"
    >
      <div class="chat-lines" ref={lines}>
        {messages.length === 0 && (
          <div class="chat-empty">
            <Lock />
            <span>{t('Messages and files go straight to the others and disappear when the lesson ends.')}</span>
            <span style="font-size:12.5px">{t('Drop sheet music (PDF, images, MusicXML) here to share it.')}</span>
          </div>
        )}
        {messages.map((m, i) => {
          const prev = messages[i - 1];
          const first = !prev || prev.from !== m.from || prev.kind === 'system' || m.ts - prev.ts > 5 * 60_000;
          return <Message m={m} first={first} key={m.id} />;
        })}
      </div>
    </div>
  );
}

function Typing() {
  const names = session.chat.typing.value.filter((x) => x.until > Date.now()).map((x) => x.name);
  return (
    <div class="typing">
      {names.length > 0 && (
        <>
          <span class="dots">
            <i />
            <i />
            <i />
          </span>
          {tn(names.length, '{names} is typing', '{names} are typing', { names: names.join(', ') })}
        </>
      )}
    </div>
  );
}

/** Where one writes: what is written stays there until it is sent, also while the panel is closed. */
function Composer({ files, onSend }: { files: (fl: FileList | null | undefined) => void; onSend: () => void }) {
  const text = draft.value;
  const [emoji, setEmoji] = useState(false);
  const ta = useRef<HTMLTextAreaElement>(null);
  /** a key was pressed in here (not only held on) */
  const pressed = useRef(false);
  const file = useRef<HTMLInputElement>(null);

  const autosize = () => {
    const el = ta.current;
    if (!el) return;
    // (what is around it keeps its height while it is measured: the list above would be higher for that moment, and
    // Firefox moves its lines down then, away from the last message, at every letter)
    const around = el.parentElement!;
    around.style.minHeight = `${around.offsetHeight}px`;
    el.style.height = 'auto';
    el.style.height = `${Math.min(140, el.scrollHeight)}px`;
    around.style.minHeight = '';
  };

  // as high as what was left there, and as what is being written when the phone is turned and its lines get longer
  useLayoutEffect(() => {
    autosize();
    const el = ta.current!;
    let width = el.clientWidth;
    const seen = new ResizeObserver(() => {
      if (el.clientWidth === width) return;
      width = el.clientWidth;
      autosize();
    });
    seen.observe(el);
    return () => seen.disconnect();
  }, []);
  // opened to write: the letters go in here, and are not taken for shortcuts (M would mute). Not where that brings up a
  // keyboard over half the screen
  useEffect(() => {
    if (takesWriting() && window.matchMedia('(hover: hover) and (pointer: fine)').matches) ta.current?.focus();
  }, []);

  const send = () => {
    const text = draft.peek();
    if (!text.trim()) return;
    session.sendChat(text);
    draft.value = '';
    onSend();
    requestAnimationFrame(autosize);
  };

  // the picker keeps the function it was given when it opened: read the box as it is now, not `text` from then
  const insert = (s: string) => {
    const el = ta.current;
    if (!el) {
      draft.value += s;
      return;
    }
    const cur = el.value;
    const a = el.selectionStart ?? cur.length;
    const b = el.selectionEnd ?? cur.length;
    const next = cur.slice(0, a) + s + cur.slice(b);
    el.value = next;
    el.selectionStart = el.selectionEnd = a + s.length;
    draft.value = next;
    requestAnimationFrame(() => {
      el.focus();
      // (unless one writes on already)
      if (el.value === next) el.selectionStart = el.selectionEnd = a + s.length;
      autosize();
    });
  };

  // One writes on after it: with the focus nowhere, the letters would be shortcuts (M mutes). (Not on a phone, where its
  // keyboard would come up.)
  const closeEmoji = () => {
    setEmoji(false);
    if (!matchMedia('(pointer: coarse)').matches) ta.current?.focus();
  };

  return (
    <div class="composer">
      {emoji && <EmojiPicker onPick={insert} onClose={() => setEmoji(false)} onEscape={closeEmoji} />}
      <div class="react-row" role="group" aria-label={t('React')}>
        {REACTIONS.map((e) => (
          <button type="button" aria-label={t('React {emoji}', { emoji: e })} onClick={() => session.react(e)}>
            {e}
          </button>
        ))}
      </div>
      <div class="composer-box">
        <button class="icon-btn" aria-label={t('Attach a file')} onClick={() => file.current?.click()}>
          <Paperclip />
        </button>
        {/* (any file, and so no `accept`: an iPhone reads audio/* as films only, knows none of the notation programs'
            files, and greys out whatever is not named) */}
        <input
          ref={file}
          type="file"
          multiple
          hidden
          onChange={(e) => {
            files((e.currentTarget as HTMLInputElement).files);
            (e.currentTarget as HTMLInputElement).value = '';
          }}
        />
        <textarea
          ref={ta}
          rows={1}
          value={text}
          placeholder={t('Message')}
          aria-label={t('Message')}
          enterkeyhint="send"
          onInput={(e) => {
            draft.value = (e.currentTarget as HTMLTextAreaElement).value;
            autosize();
            session.typing();
          }}
          onFocus={keepPanel}
          onKeyDown={(e) => {
            // (the key that opened the chat, held a little long)
            if (!e.repeat) pressed.current = true;
            else if (!pressed.current) return e.preventDefault();
            if (isEnter(e) && !e.shiftKey) {
              e.preventDefault();
              send();
            } else if (isEscape(e) && !emoji) {
              // (the shortcuts are there again; and the lesson, where the chat lies over it)
              if (wideScreen.peek()) ta.current?.blur();
              else closePanel();
            }
          }}
          onPaste={(e) => {
            const fl = e.clipboardData?.files;
            if (!fl?.length || isWords(e.clipboardData!)) return;
            e.preventDefault();
            files(fl);
          }}
        />
        <button
          class="icon-btn emoji-toggle"
          aria-label={t('Emoji')}
          aria-expanded={emoji}
          onClick={() => (emoji ? closeEmoji() : setEmoji(true))}
        >
          <Smile />
        </button>
        <button class="send-btn" aria-label={t('Send')} disabled={!text.trim()} onClick={send} data-testid="chat-send">
          <SendHorizontal />
        </button>
      </div>
    </div>
  );
}

export function ChatPanel() {
  const chat = session.chat;
  const people = session.headcount.value;
  const stick = useRef(true);

  // the chat is on screen exactly while this is
  useEffect(() => {
    chat.visible = true;
    chat.markRead();
    return () => {
      chat.visible = false;
    };
  }, []);

  const toLast = () => {
    stick.current = true;
  };
  const files = (fl: FileList | null | undefined) => {
    if (!fl) return;
    for (const f of Array.from(fl)) session.sendFile(f);
    toLast();
  };

  return (
    <aside class="chat" aria-label={t('Chat')} data-testid="chat">
      <SideHead extra={<span class="chip">{tn(people, '{n} person', '{n} people')}</span>} />
      <Messages stick={stick} />
      <Typing />
      <Composer files={files} onSend={toLast} />
    </aside>
  );
}
