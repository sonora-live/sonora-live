// The videos of this page that show a camera or a screen, also those nobody sees: the one the background blur works on, and
// the one that looks whether a camera shows anything. They start by themselves (they are muted). But a phone pauses every
// one of them when it takes the sound away (a call, Siri, an alarm), and does not start them again when a page has asked
// for its sound before that was over: everybody would stand still, and with the background blurred the others would see
// a photo of this person.

const unseen = new Set<HTMLVideoElement>();

/** A video outside the page that plays this track. */
export function unseenVideo(track: MediaStreamTrack): HTMLVideoElement {
  const v = document.createElement('video');
  v.muted = true;
  v.playsInline = true;
  v.srcObject = new MediaStream([track]);
  unseen.add(v);
  return v;
}

/** It is no longer needed. */
export function endVideo(v: HTMLVideoElement): void {
  unseen.delete(v);
  v.srcObject = null;
}

/** All that stand still play again: from a tap, and back on the page (`Session.wake`). */
export function wakePictures(): void {
  for (const v of [...unseen, ...document.querySelectorAll('video')])
    if (v.paused && v.srcObject) void v.play().catch(() => {});
}
