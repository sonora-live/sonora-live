// A sound context stopped by something else (a phone call, another app took the sound, its output failed or was
// unplugged) starts again by itself.
//
// Not while Safari says 'interrupted': the call still has the sound, and asking for it then ends the interruption with
// everything on the page left silent. It says 'suspended' or 'running' when it is over.

/** (the device that takes over needs a moment) */
const AFTER_MS = 300;

export function startsAgain(ctx: AudioContext): void {
  let was = ctx.state;
  ctx.addEventListener('statechange', () => {
    if (was !== 'suspended' && ctx.state === 'suspended')
      setTimeout(() => {
        if (ctx.state === 'suspended') void ctx.resume().catch(() => {});
      }, AFTER_MS);
    was = ctx.state;
  });
}
