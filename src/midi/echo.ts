// Loop prevention. Notes from the other side are played on this side's instrument through its MIDI output. Some
// instruments and interfaces send what they receive back out of their MIDI input (MIDI thru, "MIDI echo"), which
// would send the teacher's own notes back to the teacher. Every message written to the output is remembered for a
// moment, and the same message coming back from the input in that window is dropped.

/** an echo is back within this; and within this once the instrument has shown that it echoes (over Bluetooth, on a page
 * that is busy) */
export const ECHO_WINDOW_MS = 120;
export const KNOWN_ECHO_MS = 300;
/** what was sent is remembered for as long as the page may stand still */
const KEPT_MS = 3000;

function key(m: ArrayLike<number>): number {
  let type = m[0] & 0xf0;
  const ch = m[0] & 0x0f;
  let d2 = m[2] ?? 0;
  // instruments may turn a note-off into a note-on with velocity 0 (or the reverse), and change release velocity
  if (type === 0x80 || (type === 0x90 && d2 === 0)) {
    type = 0x80;
    d2 = 0;
  }
  return (type << 16) | (ch << 12) | ((m[1] ?? 0) << 7) | (type === 0x80 ? 0 : d2);
}

export class EchoFilter {
  private recent: { k: number; t: number }[] = [];
  /**
   * This instrument does echo (a note we sent came back identical, velocity included, which a person playing
   * cannot do). Until then only such exact note-ons are dropped: most instruments never echo, and a real release
   * played at the same moment as one we sent must not be mistaken for an echo.
   */
  echoes = false;

  /** `m` was just sent to the instrument. */
  sent(m: ArrayLike<number>, now = performance.now()): void {
    this.prune(now);
    this.recent.push({ k: key(m), t: now });
    if (this.recent.length > 512) this.recent.shift();
  }

  /**
   * `m` came from the instrument: is it the echo of something we sent it? `at`: when it reached the computer, as far as
   * the browser says. A page that stands still for a moment sees it later than that, and sent the teacher's note back to
   * the teacher.
   */
  isEcho(m: ArrayLike<number>, now = performance.now(), at = now): boolean {
    this.prune(now);
    const noteOn = (m[0] & 0xf0) === 0x90 && (m[2] ?? 0) > 0;
    if (!noteOn && !this.echoes) return false;
    const k = key(m);
    const most = this.echoes ? KNOWN_ECHO_MS : ECHO_WINDOW_MS;
    // (either will do: some drivers' clocks are not ours)
    const i = this.recent.findIndex((r) => r.k === k && (now - r.t <= most || (at >= r.t && at - r.t <= most)));
    if (i < 0) return false;
    this.recent.splice(i, 1);
    if (noteOn) this.echoes = true;
    return true;
  }

  /** Another instrument: it has to show again that it echoes. */
  reset(): void {
    this.recent = [];
    this.echoes = false;
  }

  private prune(now: number): void {
    while (this.recent.length && now - this.recent[0].t > KEPT_MS) this.recent.shift();
  }
}
