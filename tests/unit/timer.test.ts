// The lesson timer's chimes (src/ui/timer-core.ts).

import { expect, it } from 'vitest';
import { chimeDue } from '../../src/ui/timer-core.ts';

const MIN = 60_000;
/** every chime of a lesson of `minutes` that began at 0, when the clock is looked at at these moments */
const heard = (minutes: number, looks: number[]) =>
  looks.slice(1).flatMap((is, i) => {
    const due = chimeDue(0, minutes, looks[i], is);
    return due ? [`${due} ${Math.round(is / MIN)}`] : [];
  });
const everySecond = (from: number, to: number) =>
  Array.from({ length: (to - from) / 1000 + 1 }, (_, i) => from + i * 1000);

it('five minutes before the end, and at the end, once each', () => {
  expect(heard(45, everySecond(0, 60 * MIN))).toEqual(['soon 40', 'end 45']);
  // (no length chosen; looked at from before it began)
  expect(heard(0, everySecond(-1000, 120 * MIN))).toEqual([]);
});

it('a laptop that slept says what counts as it is opened, and nothing that is over', () => {
  expect(heard(45, [...everySecond(0, 30 * MIN), ...everySecond(42 * MIN, 50 * MIN)])).toEqual(['soon 42', 'end 45']);
  expect(heard(45, [...everySecond(0, 30 * MIN), ...everySecond(55 * MIN, 60 * MIN)])).toEqual(['end 55']);
});

it('a length chosen when that time is over already rings for nothing', () => {
  expect(heard(30, everySecond(35 * MIN, 50 * MIN))).toEqual([]);
  expect(heard(45, everySecond(41 * MIN, 50 * MIN))).toEqual(['end 45']);
});
