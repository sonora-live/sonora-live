// Stopping a run of the lab half-way: whatever it is waiting for ends at once, as an error called Stopped, and
// every step puts away what it had started (its `finally`) while that error passes through it.

export class Stopped extends Error {
  constructor() {
    super('Stopped');
  }
}

/** `p`, or Stopped as soon as the run is stopped (what `p` brings later is not wanted any more). */
export function orStop<T>(p: Promise<T>, stop: AbortSignal): Promise<T> {
  if (stop.aborted) {
    // (its failure is nobody's either)
    p.catch(() => {});
    return Promise.reject(new Stopped());
  }
  return new Promise<T>((resolve, reject) => {
    const end = () => reject(new Stopped());
    stop.addEventListener('abort', end, { once: true });
    p.then(resolve, reject).finally(() => stop.removeEventListener('abort', end));
  });
}

/** Waits, or ends at once as Stopped. */
export function sleep(ms: number, stop: AbortSignal): Promise<void> {
  let timer: ReturnType<typeof setTimeout>;
  return orStop(new Promise<void>((r) => (timer = setTimeout(r, ms))), stop).finally(() => clearTimeout(timer));
}
