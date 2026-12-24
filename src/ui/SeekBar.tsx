// A position everyone shares (the backing track's, the video's), as a slider. While it is dragged it stays where the
// finger is, whatever plays on meanwhile; let go, everyone moves there, once.

import { useRef, useState } from 'preact/hooks';
import { clockOf } from '../media/backing-core.ts';

export function SeekBar(props: {
  value: number;
  max: number;
  step: number;
  disabled: boolean;
  label: string;
  class: string;
  testid: string;
  onSeek(pos: number): void;
}) {
  const wanted = useRef<number | null>(null);
  const [, redraw] = useState(0);
  const set = (v: number | null) => {
    wanted.current = v;
    redraw((n) => n + 1);
  };
  const letGo = () => {
    const v = wanted.current;
    if (v === null) return;
    set(null);
    props.onSeek(v);
  };
  return (
    <input
      type="range"
      class={props.class}
      min={0}
      max={props.max}
      step={props.step}
      value={wanted.current ?? props.value}
      disabled={props.disabled}
      aria-label={props.label}
      aria-valuetext={clockOf(wanted.current ?? props.value)}
      onInput={(e) => set(Number((e.currentTarget as HTMLInputElement).value))}
      onChange={(e) => {
        wanted.current = Number((e.currentTarget as HTMLInputElement).value);
        letGo();
      }}
      // (a browser gives no change when the slider is let go where it was taken; it then follows again)
      onPointerUp={() => setTimeout(letGo, 250)}
      onBlur={letGo}
      data-testid={props.testid}
    />
  );
}
