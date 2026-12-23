// The lesson timer's chimes (Timer.tsx): when each is due.

/** Which chime falls into the time from `was` to `is` (the end counts, when both do), in a lesson of `minutes`. */
export function chimeDue(start: number, minutes: number, was: number, is: number): 'soon' | 'end' | null {
  if (!minutes) return null;
  const end = start + minutes * 60_000;
  const falls = (at: number) => was < at && at <= is;
  return falls(end) ? 'end' : falls(end - 5 * 60_000) && is < end ? 'soon' : null;
}
