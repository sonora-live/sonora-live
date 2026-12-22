// The controls every panel is made of, called as the functions they are: what a press of each does.
import type { VNode } from 'preact';
import { describe, expect, it } from 'vitest';
import { Seg, Switch, ToggleRow } from '../../src/ui/common.tsx';

type Props = Record<string, unknown> & { children?: unknown };
/** everything drawn by `v`, depth first */
function parts(v: unknown): VNode<Props>[] {
  if (Array.isArray(v)) return v.flatMap(parts);
  if (!v || typeof v !== 'object') return [];
  const n = v as VNode<Props>;
  return [n, ...parts(n.props?.children)];
}
const press = (n: VNode<Props>) => (n.props.onClick as (e: object) => void)({ stopPropagation() {} });

describe('a choice between a few', () => {
  it('the one already chosen changes nothing when pressed again', () => {
    // "Instrument and voice" also stands for a microphone that never goes to voice only: pressing it again used to
    // set the other of the two
    const asked: string[] = [];
    const seg = Seg({
      label: 'Your microphone',
      value: 'pure',
      options: [
        { value: 'pure', label: 'Instrument and voice' },
        { value: 'voice', label: 'Voice only' },
      ],
      onChange: (v) => asked.push(v),
    });
    const [pure, voice] = parts(seg).filter((n) => n.type === 'button');
    press(pure);
    expect(asked).toEqual([]);
    press(voice);
    expect(asked).toEqual(['voice']);
  });
});

describe('a switch in its row', () => {
  it('switched off for now: neither the mouse nor the Tab key reaches it', () => {
    const row = ToggleRow({ title: 'Limit to 2 people', checked: true, disabled: true, onChange: () => {} });
    const sw = parts(row).find((n) => n.type === Switch)!;
    const button = Switch(sw.props as unknown as Parameters<typeof Switch>[0]) as VNode<Props>;
    expect(button.props.disabled).toBe(true);
  });
});
