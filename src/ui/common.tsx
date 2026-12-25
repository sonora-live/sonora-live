import type { ComponentChildren } from 'preact';
import { useComputed, type ReadonlySignal } from '@preact/signals';
import { useEffect, useLayoutEffect, useMemo, useRef } from 'preact/hooks';
import {
  CircleAlert,
  Info,
  LogIn,
  LogOut,
  MessageSquare,
  TriangleAlert,
  Check,
  X,
  DoorOpen,
  ExternalLink,
} from 'lucide-preact';
import { encode } from 'uqr';
import { dismiss, toasts, type Toast, type ToastKind } from '../app/notify.ts';
import { lang, t } from '../app/i18n.ts';
import { keepTabIn } from './focus.ts';
import { lowScreen, menu, sheet } from './state.ts';

/** How large a file is: 1.2 GB, and in French 1,2 Go. */
export function size(bytes: number): string {
  const text = (n: number, unit: 'gigabyte' | 'megabyte' | 'kilobyte', digits = 0) =>
    new Intl.NumberFormat(lang.value, {
      style: 'unit',
      unit,
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    }).format(n);
  if (bytes >= 1e9) return text(bytes / 1e9, 'gigabyte', 1);
  if (bytes >= 1e6) return text(bytes / 1e6, 'megabyte', bytes < 1e7 ? 1 : 0);
  return text(Math.max(1, bytes / 1e3), 'kilobyte');
}

/** Enter, pressed to go on, and Escape, to give up. (In Japanese, Chinese and Korean they also take the word being written,
 * and leave it; Safari says so by the number of the key only.) */
export const isEnter = (e: KeyboardEvent): boolean => e.key === 'Enter' && !isForTheWord(e);
export const isEscape = (e: KeyboardEvent): boolean => e.key === 'Escape' && !isForTheWord(e);
const isForTheWord = (e: KeyboardEvent): boolean => e.isComposing || e.keyCode === 229;

/**
 * For what is played or drawn on with a finger, not pressed: on a touch screen, Chrome gives a touch near a button to
 * that button (a finger is wide), unless what is under the finger takes clicks as well. The top of a piano key, near
 * "Lower keys", would change the octave.
 */
export const takesTouches = { onClick: () => {} };

/**
 * A translated sentence with a little markup in it: <b>…</b>, <code>…</code> and <a>…</a>, whose addresses are
 * given in order in `links` (they open in a new tab).
 */
export function Rich({ text, links = [] }: { text: string; links?: string[] }) {
  const out: ComponentChildren[] = [];
  const re = /<(b|code|a)>(.*?)<\/\1>/g;
  let at = 0;
  let li = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m.index > at) out.push(text.slice(at, m.index));
    if (m[1] === 'b') out.push(<b>{m[2]}</b>);
    else if (m[1] === 'code') out.push(<code>{m[2]}</code>);
    else
      out.push(
        <a href={links[li++]} target="_blank" rel="noopener">
          {m[2]} <ExternalLink size={12} />
        </a>,
      );
    at = re.lastIndex;
  }
  if (at < text.length) out.push(text.slice(at));
  return <>{out}</>;
}

/** The second press of a double click: it lands on whatever the first one brought to that place, and was not meant for it. */
export const secondOfTwo = (e: MouseEvent): boolean => e.detail > 1;

export function Sheet(props: {
  title: string;
  icon?: ComponentChildren;
  onClose: () => void;
  wide?: boolean;
  tabs?: ComponentChildren;
  children: ComponentChildren;
  label?: string;
}) {
  // the latest onClose, without reinstalling the listener at every render (callers pass a new arrow each time)
  const close = useRef(props.onClose);
  close.current = props.onClose;
  const box = useRef<HTMLElement>(null);
  const body = useRef<HTMLDivElement>(null);
  // as soon as it is on screen (an effect waits for the next frame: an Escape pressed at once was missed)
  useLayoutEffect(() => {
    // the keys are the sheet's while it is open: they scroll it, and Tab stays inside. What had them gets them back,
    // when it was reached with them (after a click, Space is for the backing track, not for that button again)
    const last = document.activeElement as HTMLElement | null;
    const before = last?.matches(':focus-visible') ? last : null;
    body.current?.focus({ preventScroll: true });
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close.current();
      else if (e.key === 'Tab' && box.current) keepTabIn(box.current, e);
    };
    window.addEventListener('keydown', k);
    return () => {
      window.removeEventListener('keydown', k);
      if (before?.isConnected) before.focus({ preventScroll: true });
    };
  }, []);
  return (
    <>
      <div class="scrim" onClick={(e) => secondOfTwo(e) || props.onClose()} />
      <section
        ref={box}
        class={`sheet ${props.wide ? 'wide' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label={props.label ?? props.title}
      >
        <div>
          <header class="sheet-head">
            {props.icon && <div class="big-ico">{props.icon}</div>}
            <h2>{props.title}</h2>
            <button class="icon-btn" onClick={props.onClose} aria-label={t('Close')}>
              <X />
            </button>
          </header>
          {props.tabs}
        </div>
        {/* (it gets the focus: without a name of its own, all of its text would be read as one) */}
        <div class="sheet-body" ref={body} tabIndex={-1} role="group" aria-label={props.label ?? props.title}>
          {props.children}
        </div>
      </section>
    </>
  );
}

export function Switch(props: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      class="switch"
      aria-checked={props.checked}
      aria-label={props.label}
      disabled={props.disabled}
      onClick={(e) => {
        e.stopPropagation();
        props.onChange(!props.checked);
      }}
    />
  );
}

export function ToggleRow(props: {
  title: string;
  sub?: ComponentChildren;
  checked: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <div
      class="row-toggle"
      style={props.disabled ? 'opacity:.5;pointer-events:none' : undefined}
      onClick={() => props.onChange(!props.checked)}
    >
      <div class="grow">
        <div class="row-title">{props.title}</div>
        {props.sub && <div class="row-sub">{props.sub}</div>}
      </div>
      <Switch checked={props.checked} onChange={props.onChange} label={props.title} disabled={props.disabled} />
    </div>
  );
}

/** One of a few. The one already chosen does nothing when clicked again: what is shown can stand for more than one
 *  value ("Instrument and voice" with or without the voice only during MIDI), and that difference must not be lost. */
export function Seg<T extends string | number>(props: {
  /** null: none of them holds now, and each can be chosen */
  value: T | null;
  options: { value: T; label: ComponentChildren; title?: string }[];
  onChange: (v: T) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <div class="seg" role="group" aria-label={props.label}>
      {props.options.map((o) => (
        <button
          type="button"
          aria-pressed={o.value === props.value}
          title={o.title}
          disabled={props.disabled}
          onClick={() => o.value !== props.value && props.onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** The first line of a list of devices while none of them is in use (no camera opened yet, or it is gone): the list
 * would be blank. */
export function NoneInUse({ of, id, what }: { of: MediaDeviceInfo[]; id: string; what: string }) {
  if (of.some((d) => d.deviceId === id)) return null;
  return (
    <option value={id} disabled hidden>
      {what}
    </option>
  );
}

/** A <video> showing a stream (muted: sound plays from separate audio elements). */
export function VideoView(props: {
  stream: MediaStream | null;
  class?: string;
  onResize?: (w: number, h: number) => void;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    if (v.srcObject !== props.stream) v.srcObject = props.stream;
    if (props.stream) void v.play().catch(() => {});
  }, [props.stream]);
  // (a video that is gone from the page and still has its stream is kept with it: one more each time a camera is turned on)
  useEffect(() => {
    const v = ref.current;
    return () => void (v && (v.srcObject = null));
  }, []);
  return (
    <video
      ref={ref}
      class={props.class}
      autoplay
      playsInline
      muted
      // (Firefox stops at every picture with the Tab key)
      tabIndex={-1}
      disablePictureInPicture={false}
      onResize={(e) => {
        const v = e.currentTarget as HTMLVideoElement;
        props.onResize?.(v.videoWidth, v.videoHeight);
      }}
    />
  );
}

/**
 * Level bars (0..1). The level changes ten times a second: only this small component follows it, and only when the
 * number of lit bars changes (the components around it do not re-render with the meter).
 */
export function LevelBars({
  level,
  clipping,
  n = 5,
  on = true,
}: {
  level: ReadonlySignal<number>;
  clipping?: ReadonlySignal<boolean>;
  n?: number;
  on?: boolean;
}) {
  // (always follows the level, also while off: a computed that reads no signal once is never computed again)
  const litSig = useComputed(() => Math.round(level.value * n * 1.15));
  const clipSig = useComputed(() => !!clipping?.value);
  const lit = on ? litSig.value : 0;
  const clip = clipSig.value;
  return (
    <span class="bars" aria-hidden="true">
      {Array.from({ length: n }, (_, i) => (
        <i
          style={{ height: `${30 + (i * 70) / (n - 1)}%` }}
          class={i < lit ? (clip && i >= n - 2 ? 'clip' : i >= n - 1 ? 'hot' : 'on') : ''}
        />
      ))}
    </span>
  );
}

const qualityLabel = (q: 'good' | 'fair' | 'poor' | 'unknown') =>
  ({ good: t('Good connection'), fair: t('Fair connection'), poor: t('Poor connection'), unknown: t('Connection') })[q];

export function SignalBars({ quality }: { quality: 'good' | 'fair' | 'poor' | 'unknown' }) {
  return (
    <span class={`signal ${quality}`} aria-label={qualityLabel(quality)}>
      <i />
      <i />
      <i />
    </span>
  );
}

/** QR code with rounded modules, drawn as SVG. */
export function Qr({ text }: { text: string }) {
  const svg = useMemo(() => {
    const { data, size } = encode(text, { ecc: 'M', border: 0 });
    const parts: string[] = [];
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        if (data[y][x]) parts.push(`M${x + 0.08} ${y + 0.08}h0.84v0.84h-0.84z`);
      }
    }
    return { d: parts.join(''), size };
  }, [text]);
  return (
    <div class="qr" role="img" aria-label={t('QR code of the room link')}>
      <svg viewBox={`0 0 ${svg.size} ${svg.size}`} shape-rendering="geometricPrecision">
        <path d={svg.d} fill="#17141c" />
      </svg>
    </div>
  );
}

const TOAST_ICONS: Record<ToastKind, typeof Info> = {
  info: Info,
  join: LogIn,
  leave: LogOut,
  warn: TriangleAlert,
  error: CircleAlert,
  success: Check,
  knock: DoorOpen,
  chat: MessageSquare,
};

/** One message. Its time runs while it is on the screen. */
function ToastCard({ item }: { item: Toast }) {
  const Ico = TOAST_ICONS[item.kind];
  const button = useRef<HTMLButtonElement>(null);
  // what the keyboard pressed is gone, and with it the place of the focus: here is what takes it back
  useEffect(() => {
    if (item.focus && (document.activeElement ?? document.body) === document.body) button.current?.focus();
  }, []);
  useEffect(() => {
    if (!item.timeout) return;
    const over = setTimeout(() => dismiss(item.id), item.timeout);
    return () => clearTimeout(over);
  }, [item]);
  return (
    <div class={`toast ${item.kind} ${item.action ? 'asks' : ''}`}>
      <div class="t-ico">
        <Ico />
      </div>
      <div class="grow">
        <b>{item.title}</b>
        {item.body && <small>{item.body}</small>}
      </div>
      {item.action && (
        <button
          ref={button}
          class="btn btn-sm btn-primary"
          onClick={() => {
            item.action!.run();
            dismiss(item.id);
          }}
        >
          {item.action.label}
        </button>
      )}
      <button
        class="icon-btn"
        style="width:28px;height:28px"
        onClick={() => dismiss(item.id)}
        aria-label={t('Dismiss')}
      >
        <X size={16} />
      </button>
    </div>
  );
}

export function Toasts() {
  // on a phone held sideways a menu takes the whole height: what is told waits until it is closed
  const list = lowScreen.value && menu.value ? [] : toasts.value;
  // at the end of the screen where no menu is open (a sheet has its title, its tabs and its ✕ at the top)
  const at = menu.value === 'timer' || sheet.value ? 'bottom' : menu.value ? 'top' : '';
  return (
    <div class={`toasts ${at}`} aria-live="polite">
      {list.map((item) => (
        <ToastCard item={item} key={item.id} />
      ))}
    </div>
  );
}

/** Copy text, with a fallback for browsers without the async clipboard. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try {
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    }
    ta.remove();
    return ok;
  }
}
